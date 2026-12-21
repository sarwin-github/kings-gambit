// Run from web/ with the local Vite server up after changing a figure or pose.
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

(async () => {
  const chrome = path.join(process.env.LOCALAPPDATA || "", "KingsGambit", "Runtime", "chrome.exe");
  const browser = await chromium.launch(fs.existsSync(chrome) ? { executablePath: chrome } : {});
  try {
    const p = await browser.newPage();
    await p.route("**/gallery-bake", r => r.fulfill({ contentType:"text/html", body:"<body></body>" }));
    await p.goto((process.env.CHESS_URL || "http://127.0.0.1:5186") + "/gallery-bake");
    const armies = await p.evaluate(async () => {
      const T = await import("/node_modules/three/build/three.module.js");
      const { figure } = await import("/src/scene/armyFigures.ts");
      const { battleStance } = await import("/src/scene/battleStance.ts");
      const renderer = new T.WebGLRenderer({ alpha:true, antialias:true, preserveDrawingBuffer:true });
      renderer.setSize(576,576);
      const scene = new T.Scene();
      const key = new T.DirectionalLight(0xffefd3, 2.8);
      key.position.set(3,4,4);
      const rim = new T.DirectionalLight(0xadcfff,3);
      rim.position.set(-2,2,-3);
      scene.add(key,rim,new T.HemisphereLight(0xffffff,0xdbb7a0,1.65));
      const camera = new T.OrthographicCamera(-1,1,1,-1,.1,20);
      camera.position.set(0,1.4,6);
      camera.lookAt(0,.8,0);
      window.renderFigure = async (army,side,rank) => {
        const start = performance.now();
        const { scene:model, clips } = figure(army,side,rank);
        const bounds = new T.Box3().setFromObject(model);
        battleStance(model,clips,army,rank);
        model.scale.setScalar(1.83/(bounds.max.y-bounds.min.y));
        model.position.y=-.115-bounds.min.y*model.scale.y;
        model.rotation.y=side==="w"?.38:-.38;
        scene.add(model);
        const elapsed = Math.round(performance.now()-start);
        await new Promise(resolve=>setTimeout(resolve,260));
        renderer.render(scene,camera);
        const data=renderer.domElement.toDataURL("image/webp",.95).split(",")[1];
        scene.remove(model);
        model.traverse(o=>{
          if(o.isSkinnedMesh) o.skeleton.dispose();
          if(o.isMesh) {
            o.geometry.dispose();
            for(const m of [o.material].flat()) m.dispose();
          }
        });
        return {data,elapsed};
      };
      return Object.keys((await import("/src/core/armies.ts")).armies);
    });
    fs.mkdirSync("public/gallery",{recursive:true});
    for (const army of armies) for (const rank of "kqbnrp") for (const side of ["w","b"]) {
      const name=army+"-"+side+"-"+rank;
      const {data,elapsed}=await p.evaluate(args=>window.renderFigure(...args),[army,side,rank]);
      const bytes=Buffer.from(data,"base64");
      if(bytes.length<1000 || bytes.toString("ascii",8,12)!=="WEBP") throw Error("Missing preview "+name);
      fs.writeFileSync("public/gallery/"+name+".webp",bytes);
      console.log(name,elapsed,bytes.length);
    }
  } finally { await browser.close(); }
})();
