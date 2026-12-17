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
      for (const [id, name, cx, base, cz] of [
        ["plate", "rome/r", -0.092, 0, -0.092],
        ["robes", "rome/b", 0.064, 0, -0.032],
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
          idx = [],
          arms = [],
          legs = [];
        const uv = geo.attributes.uv;
        const keep = (v) => {
          const x = Math.abs(v.x - cx),
            y = v.y,
            z = v.z - cz;
          if (id === "plate") {
            if (y > 1.375 || (x < 0.095 && y > 1.343)) return false;
            if (z < -0.155 && y < 1.21)
              return x < 0.27 + 0.16 * (1 - y) && z > -0.44;
            if (y > 1.137) return x < 0.387;
            if (y > 1.093) return x < 0.321;
            if (y > 0.74) return x < 0.208;
            return x < (y < 0.39 ? 0.307 : 0.255);
          }
          return y < 1.458 || x > 0.218;
        };
        for (let j = 0; j < geo.index.count; j += 3) {
          const ids = [0, 1, 2].map((d) => geo.index.getX(j + d));
          if (!ids.every((i) => keep(pts[i]))) continue;
          brush.beginPath();
          for (const i of ids) {
            if (!remap.has(i)) {
              remap.set(i, remap.size);
              if (id === "robes") {
                const sums = [0, 0, 0, 0],
                  lower = [0, 0, 0, 0, 0, 0];
                for (let j = 0; j < 4; j++) {
                  const bone =
                    mesh.skeleton.bones[
                      geo.attributes.skinIndex.getComponent(i, j)
                    ].name;
                  if (/Leg|Foot|Toe/.test(bone)) {
                    const n =
                      (bone.startsWith("Left") ? 0 : 3) +
                      (/UpLeg/.test(bone) ? 0 : /Leg/.test(bone) ? 1 : 2);
                    lower[n] += geo.attributes.skinWeight.getComponent(i, j);
                  }
                  if (!/Arm|Hand/.test(bone)) continue;
                  const n =
                    (bone.startsWith("Left") ? 0 : 2) +
                    (/ForeArm|Hand/.test(bone) ? 1 : 0);
                  sums[n] += geo.attributes.skinWeight.getComponent(i, j);
                }
                const v = pts[i];
                if (v.x < -0.252 && v.z > 0.005 && v.y < 1.04)
                  sums.splice(0, 4, 0, 0, 0, 1);
                legs.push(
                  ...lower.map((x) => Math.round(Math.min(1, x) * 255)),
                );
                arms.push(...sums.map((x) => Math.round(Math.min(1, x) * 255)));
              }
              const v = pts[i],
                n = new T.Vector3()
                  .fromBufferAttribute(geo.attributes.normal, i)
                  .transformDirection(mesh.matrixWorld);
              verts.push(
                ...[
                  v.x - cx,
                  (v.y - base) * 0.5,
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
        {
          const im = ctx.getImageData(0, 0, 1536, 1536),
            d = im.data;
          for (let i = 0; i < d.length; i += 4) {
            const r = d[i],
              g = d[i + 1],
              b = d[i + 2];
            if (id === "robes" && b > g * 1.08) {
              const value = Math.min(
                247,
                Math.max(14, (b * 0.64 + r * 0.36) * 1.58 - 12),
              );
              d[i] = value;
              d[i + 1] = value * 0.963;
              d[i + 2] = value * 0.91;
            }
            if (id === "plate" && r > g * 1.45 && r > 72 && b < g * 0.95) {
              d[i] = d[i + 1] = d[i + 2] = g * 0.61;
            }
            if (id === "plate" && Math.max(r, g, b) < 60) {
              const delta = Math.max(0, 1 - Math.abs(22 - r) / 38) * r * 0.84;
              d[i] += delta;
              d[i + 1] += delta;
              d[i + 2] += delta;
            }
          }
          ctx.putImageData(im, 0, 0);
        }
        pieces[id] = {
          verts,
          idx,
          arms,
          legs,
          tex: canvas.toDataURL("image/webp", 0.94).split(",")[1],
        };
      }
      return pieces;
    });
    const out = {};
    fs.mkdirSync("public/portraits", { recursive: true });
    for (const [id, { verts, idx, arms, legs, tex }] of Object.entries(data)) {
      const encode = (a) => Buffer.from(a.buffer).toString("base64");
      out[id] = {
        legs: encode(new Uint8Array(legs)),
        arms: encode(new Uint8Array(arms)),
        v: encode(new Int16Array(verts)),
        i: encode(new Uint16Array(idx)),
      };
      fs.writeFileSync(
        "public/portraits/" + id + ".webp",
        Buffer.from(tex, "base64"),
      );
      console.log(id, verts.length / 8, idx.length / 3, tex.length);
    }
    fs.writeFileSync("src/scene/garments.json", JSON.stringify(out));
  } finally {
    await b.close();
  }
})();
