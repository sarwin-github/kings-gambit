const fs = require("fs"),
  { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const p = await b.newPage();
    p.on("console", (m) => {
      if (m.text().startsWith("INFO")) console.log(m.text());
    });
    await p.goto(process.env.CHESS_URL || "http://127.0.0.1:5186/");
    const data = await p.evaluate(async () => {
      const T = await import("/node_modules/three/build/three.module.js");
      const { GLTFLoader } =
        await import("/node_modules/three/examples/jsm/loaders/GLTFLoader.js");
      const l = new GLTFLoader();

      const pieces = {};
      for (const [id, name, cx, base, cz, half] of [
        ["sage", "rome/b", 0.061, 1.425, -0.015, 0.105],
        ["lady", "rome/q", 0, 1.402, 0, 0.124],
        ["guard", "rome/r", -0.092, 1.391, -0.018, 0.14],
        ["adept", "egypt/b", 0, 1.416, 0, 0.1],
        ["elder", "sengoku/b", 0, 1.421, -0.02, 0.098],
      ]) {
        const root = (await l.loadAsync("/models/" + name + "-rigged.glb"))
          .scene;
        root.updateMatrixWorld(true);
        const mesh = root.getObjectByProperty("isSkinnedMesh", true),
          geo = mesh.geometry,
          tex = mesh.material.map.image;
        const pts = Array.from(
          { length: geo.attributes.position.count },
          (_, i) =>
            mesh
              .getVertexPosition(i, new T.Vector3())
              .applyMatrix4(mesh.matrixWorld),
        );
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1536;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(tex, 0, 0, 1536, 1536);
        const mask = document.createElement("canvas");
        mask.width = mask.height = 1536;
        const brush = mask.getContext("2d");
        brush.lineWidth = 10;
        brush.lineJoin = "round";
        const remap = new Map(),
          verts = [],
          idx = [];
        const uv = geo.attributes.uv;
        const pixels = ctx.getImageData(0, 0, 1536, 1536).data;
        function beard(i) {
          const n =
            (Math.floor(uv.getY(i) * 1536) * 1536 +
              Math.floor(uv.getX(i) * 1536)) *
            4;
          return (
            pixels[n + 2] <= pixels[n + 1] * 1.15 &&
            pixels[n] <= pixels[n + 1] * 1.36
          );
        }
        const keep = (v) =>
          (v.y >= base ||
            (id === "sage" &&
              v.y > 1.345 &&
              v.z > 0.03 &&
              Math.abs(v.x - cx) < 0.073)) &&
          Math.abs(v.x - cx) < half &&
          (id !== "guard" ||
            (v.y < 1.592 &&
              Math.abs(v.x - cx) < 0.102 &&
              (v.y < 1.558 || Math.abs(v.x - cx) < 0.082)));
        for (let j = 0; j < geo.index.count; j += 3) {
          const ids = [0, 1, 2].map((d) => geo.index.getX(j + d));
          if (!ids.every((i) => keep(pts[i]))) continue;
          if (
            id === "sage" &&
            ids.some((i) => pts[i].y < 1.445) &&
            ids.filter(beard).length < 2
          )
            continue;
          brush.beginPath();
          for (const i of ids) {
            if (!remap.has(i)) {
              remap.set(i, remap.size);
              const v = pts[i],
                n = new T.Vector3()
                  .fromBufferAttribute(geo.attributes.normal, i)
                  .transformDirection(mesh.matrixWorld);
              verts.push(
                ...[
                  v.x - cx,
                  v.y - base,
                  v.z - cz,
                  n.x,
                  n.y,
                  n.z,
                  uv.getX(i),
                  uv.getY(i),
                ].map((a) => Math.round(a * 32000)),
              );
            }
            idx.push(remap.get(i));
            brush.lineTo(uv.getX(i) * 1536, uv.getY(i) * 1536);
          }
          brush.closePath();
          brush.fill();
          brush.stroke();
        }
        ctx.globalCompositeOperation = "destination-in";
        ctx.drawImage(mask, 0, 0);
        if (id === "guard") {
          const im = ctx.getImageData(0, 0, 1536, 1536),
            d = im.data;
          for (let i = 0; i < d.length; i += 4)
            if (d[i] > d[i + 1] * 1.4) {
              d[i] = d[i + 1] = d[i + 2] = d[i] * 0.44;
            }
          ctx.putImageData(im, 0, 0);
        }
        pieces[id] = {
          verts,
          idx,
          tex: canvas.toDataURL("image/webp", 0.94).split(",")[1],
        };
      }
      return pieces;
    });
    const out = {};
    fs.mkdirSync("public/portraits", { recursive: true });
    for (const [id, { verts, idx, tex }] of Object.entries(data)) {
      const encode = (a) => Buffer.from(a.buffer).toString("base64");
      out[id] = {
        v: encode(new Int16Array(verts)),
        i: encode(new Uint16Array(idx)),
      };
      fs.writeFileSync(
        "public/portraits/" + id + ".webp",
        Buffer.from(tex, "base64"),
      );
      console.log(id, verts.length / 8, idx.length / 3, tex.length);
    }
    fs.writeFileSync("src/scene/portraits.json", JSON.stringify(out));
  } finally {
    await b.close();
  }
})();
