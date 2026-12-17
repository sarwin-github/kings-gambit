const T = require("three"),
  fs = require("fs");
const { GLTFLoader } = require("three/examples/jsm/loaders/GLTFLoader.js");
async function loadMotion(name) {
  const f = fs.readFileSync("public/models/" + name + ".glb");
  const { scene, animations } = await new GLTFLoader().parseAsync(
    f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength),
    "",
  );
  const clip = animations[0],
    mixer = new T.AnimationMixer(scene);
  mixer.clipAction(clip).play();
  const point = (name) =>
    scene.getObjectByName(name).getWorldPosition(new T.Vector3());
  const dir = (a, b) => point(b).sub(point(a)).normalize();
  const frames = [];
  for (let i = 0; i <= 24; i++) {
    mixer.setTime((clip.duration * i) / 24);
    const hip = point("Hips"),
      back = dir("Hips", "neck"),
      shoulders = dir("RightArm", "LeftArm");
    const row = [
      hip.y,
      Math.atan2(back.z, back.y),
      Math.asin(shoulders.z),
      Math.asin(shoulders.y),
    ];
    for (const side of ["Left", "Right"]) {
      for (const [a, b] of [
        ["UpLeg", "Leg"],
        ["Leg", "Foot"],
        ["Arm", "ForeArm"],
        ["ForeArm", "Hand"],
      ]) {
        let v = dir(side + a, side + b);
        row.push(Math.atan2(-v.z, -v.y));
      }
    }
    frames.push(row.map((x) => Number(x.toFixed(4))));
  }
  return { duration: clip.duration, frames };
}

(async () => {
  const sources = {
    walk: "egypt/b-walk",
    guard: "rome/p-idle",
    heavy: "sengoku/r-idle",
    cast: "egypt/q-idle",
    strike: "rome/p-attack",
  };
  const baked = {};
  for (const [key, src] of Object.entries(sources)) {
    const clip = await loadMotion(src);
    baked[key] = clip.frames;
  }
  fs.writeFileSync("src/scene/periodMotion.json", JSON.stringify(baked));
})();
