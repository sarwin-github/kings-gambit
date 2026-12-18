import * as T from "three";
import { Ease, type TweenManager } from "./tween";
import type { EffectsSystem } from "./effects";
import type { SpellLight } from "./spells";

const { smoothstep } = T.MathUtils;
const up = new T.Vector3(0,1,0);

// Leave narrow channels between the plates of the crust for the hot core.
function crust(dark = 0x341d17, light = 0x963410) {
  const geo = new T.IcosahedronGeometry(0.32, 2);
  const p = geo.getAttribute("position");
  const centre = new T.Vector3(), v = new T.Vector3();
  const colors: number[] = [];
  for (let i=0; i<p.count; i+=3) {
    centre.set(0,0,0);
    for (let j=i;j<i+3;j++) centre.add(v.fromBufferAttribute(p,j));
    centre.multiplyScalar(1/3);
    const shade = new T.Color(dark).lerp(new T.Color(light),0.45+0.4*Math.cos(i*17));
    for (let j=i;j<i+3;j++) {
      v.fromBufferAttribute(p,j).lerp(centre,0.09);
      v.multiplyScalar(1+0.08*Math.sin(v.x*24+v.z*18)*Math.cos(v.y*17));
      p.setXYZ(j,v.x,v.y,v.z);
      colors.push(shade.r,shade.g,shade.b);
    }
  }
  geo.setAttribute("color", new T.Float32BufferAttribute(colors,3));
  geo.computeVertexNormals();
  return geo;
}

export const METEOR_DURATION = 1.12;

// Sweep a cooling, turbulent wake along the ballistic path. Ring positions
// use seconds of flight, so the flame length follows speed at any frame rate.
function meteorWake() {
  const rows = 18, sides = 9;
  const position = new T.BufferAttribute(new Float32Array((rows + 1) * sides * 3), 3);
  position.setUsage(T.DynamicDrawUsage);
  const colors: number[] = [], indices: number[] = [];
  for (let j = 0; j <= rows; j++) {
    const u = j / rows;
    for (let k = 0; k < sides; k++) {
      colors.push(1, 0.034 + 0.58 * (1 - u) ** 5, 0.008 + 0.14 * (1 - u) ** 9, (0.52 + 0.24 * Math.sin(k * 4.7 + 8 * u)) * (1 - u) ** 1.7);
      const a = j * sides + k, b = j * sides + (k + 1) % sides;
      if (j) indices.push(a - sides, a, b, a - sides, b, b - sides);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", position);
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 4));
  geometry.setIndex(indices);
  const mesh = new T.Mesh(geometry, new T.MeshBasicMaterial({
    vertexColors: true, transparent: true, blending: T.AdditiveBlending, depthWrite: false,
    side: T.DoubleSide, toneMapped: false,
  }));
  mesh.material.forceSinglePass = true;
  mesh.frustumCulled = false;
  const point = new T.Vector3();
  function update(t: number, phase: number, rock: T.Group, path: (t: number, out: T.Vector3) => T.Vector3) {
    for (let j = 0; j <= rows; j++) {
      const u = j / rows, swirl = phase + 12 * u - 24 * t;
      path(Math.max(0, t - 0.34 * u), point).sub(rock.position).divideScalar(rock.scale.x);
      point.x += 0.105 * u * Math.sin(swirl);
      point.z += 0.09 * u * Math.cos(1.4 * swirl);
      const radius = 0.32 * (1 - u) ** 0.76 * (1 + 0.14 * Math.cos(swirl));
      for (let k = 0; k < sides; k++) {
        const a = 2 * Math.PI * k / sides + u;
        const flicker = Math.sin(3 * a + swirl) * Math.cos(5 * a - 0.41 * swirl);
        const width = radius * (0.88 + 0.24 * Math.sin(4 * a + swirl) + 0.38 * flicker);
        position.setXYZ(j * sides + k, point.x + width * Math.cos(a), point.y + u * 0.19 * flicker, point.z + width * Math.sin(a));
      }
    }
    position.needsUpdate = true;
  }
  return {mesh, update};
}

export async function meteorShower(scene:T.Scene, tweens:TweenManager, fx:EffectsSystem, at:T.Vector3, blow:T.Vector3) {
  const hits = await Promise.all([-1,1,0].map((lane,i) => meteor(scene,tweens,fx,at,blow,lane,i)));
  return hits.every(Boolean);
}

async function meteor(scene:T.Scene, tweens:TweenManager, fx:EffectsSystem, at:T.Vector3, blow:T.Vector3, lane:number, order:number) {
  const rock = new T.Group();
  rock.name = "Falling meteor";
  const core = new T.Mesh(new T.IcosahedronGeometry(0.29,2), new T.MeshBasicMaterial({color:0xffac28,toneMapped:false}));
  const shell = new T.Mesh(crust(),new T.MeshStandardMaterial({vertexColors:true,roughness:0.98,emissive:0x340900}));
  const wake = meteorWake(), tail = wake.mesh;
  rock.add(core,shell,tail);
  const side = new T.Vector3(blow.z,0,-blow.x).normalize().multiplyScalar(lane);
  const target = at.clone().addScaledVector(side,0.19);
  const offset = blow.clone().setY(0).normalize().multiplyScalar([-1.48,-0.77,-1.06][order])
    .addScaledVector(side, order === 0 ? 0.96 : 1.22);
  const height = [3.1,3.42,3.76][order];
  const path = (t:number, out:T.Vector3) => {
    out.copy(target).addScaledVector(offset, 1 - t);
    out.y += height * (1 - t) * (1 + 0.82 * t);
    return out;
  };
  const start = [0, 0.17, 0.32][order];
  const end = [0.72, 0.91, METEOR_DURATION][order];
  path(0,rock.position);
  rock.visible=false;
  scene.add(rock);
  let trail = 0.04, landed = false;
  try {
    await tweens.to({duration:end,easing:Ease.linear,onUpdate:progress=>{
      const t = (progress * end - start) / (end - start);
      if (t <= 0) return;
      rock.visible = true;
      landed = progress >= 1;
      path(t,rock.position);
      shell.rotation.set(order + t*4,t*(2 + lane),t*(lane - 1));
      rock.scale.setScalar((lane===0?0.69:0.56)*(0.4+0.6*smoothstep(t,0,0.19)));
      wake.update(t, order * 2.4, rock, path);
      if(!landed && t>=trail) {
        trail=t+0.095;
        fx.spawnBurst(rock.position.clone(),0xff8118,3,{speed:0.64,life:0.26,radius:0.12,gravity:0.4,size:0.066});
        fx.spawnSmoke(rock.position.clone(),{count:1,scale:0.19,life:0.38,growth:2,rise:0.32,color:0x623726,opacity:0.48});
      }
    }});
  } finally {
    if(landed) fx.spawnBurst(target,0xff8822,lane ? 9 : 15,{speed:1.6,life:0.27});
    scene.remove(rock);
    for(const part of [core,shell,tail]) {part.geometry.dispose();part.material.dispose();}
  }
  return landed;
}

// A cupped blade with a raised midrib, rolled edges and a pale rim.
function petal(white:boolean) {
  const points:number[]=[], colors:number[]=[], indices:number[]=[];
  const root = new T.Color(white ? 0x942241 : 0x530c26);
  const tip = new T.Color(white ? 0xffc9ac : 0xff4262);
  for(let i=0;i<=14;i++) {
    const t=i/14, width=0.016+0.32*Math.pow(Math.sin(t*Math.PI),0.64)*(0.6+t*0.66);
    for(let j=0;j<=8;j++) {
      const x=j/4-1;
      points.push(x*width, t, 0.19*t*t*t - 0.11*Math.sin(t*Math.PI) - width*(0.34*x*x+0.07*Math.exp(-40*x*x)));
      const color=root.clone().lerp(tip,0.15+0.84*t).lerp(new T.Color(0xffdf84),i===14?0.85:Math.abs(x)**6*0.39);
      colors.push(color.r,color.g,color.b);
      const k=i*9+j;
      if(i && j) indices.push(k-10,k-9,k,k-10,k,k-1);
    }
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute("position",new T.Float32BufferAttribute(points,3));
  geo.setAttribute("color",new T.Float32BufferAttribute(colors,3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export async function bloom(scene:T.Scene,tweens:TweenManager,fx:EffectsSystem,at:T.Vector3,white:boolean,prime?:()=>Promise<boolean>) {
  const petals=new T.InstancedMesh(petal(white),new T.MeshBasicMaterial({
    vertexColors:true,side:T.DoubleSide,toneMapped:false
  }),24);
  petals.name="Queen's bloom";
  petals.frustumCulled=false;
  petals.position.copy(at).setY(0.055);
  const part=new T.Object3D();
  function pose(t:number,flight:number) {
    for(let i=0;i<24;i++) {
      const tier=Math.floor(i/8);
      const a=i*Math.PI/4+tier*0.42+t*0.32;
      const open=smoothstep(t,0.12+tier*0.115,0.71+tier*0.105);
      const radius=0.11+0.06*open+flight*(1.05+0.55*Math.sin(i*13));
      const height=flight*(1.8+0.64*Math.cos(i*3.9))-1.36*flight*flight;
      part.position.set(Math.sin(a)*radius,Math.max(0,height)+0.05*tier,Math.cos(a)*radius);
      part.rotation.set(-0.18+open*(1.53-tier*0.39)+flight*(3+i%5),a,0.1*Math.sin(i)+flight*5,"YXZ");
      const scale=(0.88-tier*0.105)*smoothstep(t,0,0.36)*(1-smoothstep(flight,0,1));
      part.scale.setScalar(scale);
      part.updateMatrix();
      petals.setMatrixAt(i,part.matrix);
    }
    petals.instanceMatrix.needsUpdate=true;
  }
  pose(0,0);
  scene.add(petals);
  const release=()=>{
    scene.remove(petals);
    petals.dispose();
    petals.geometry.dispose();
    petals.material.dispose();
  };
  let opened=false, scattering=false;
  try {
    await tweens.to({duration:1.03,easing:Ease.linear,onUpdate:t=>{
      pose(t,0);
      petals.userData.opening=t;
      opened=t>=1;
    }});
    if(!opened || (prime && !(await prime()))) return false;
    fx.spawnBurst(at,0xff5472,26,{speed:2.7,life:0.74,gravity:2.4,radius:0.31,size:0.085});
    // The impact and death start immediately while the petals scatter.
    void tweens.to({duration:0.84,easing:Ease.linear,onUpdate:t=>pose(1,t)}).finally(release);
    scattering=true;
    return true;
  } finally {
    if(!scattering) release();
  }
}

export async function poisonCut(scene:T.Scene,tweens:TweenManager,fx:EffectsSystem,at:T.Vector3) {
  const venom = new T.InstancedMesh(new T.SphereGeometry(1,8,6),new T.MeshBasicMaterial({
    color:0xb5ed41,transparent:true,depthWrite:false,toneMapped:false,
  }),16);
  venom.name="Dagger venom";
  venom.frustumCulled=false;
  venom.position.copy(at);
  venom.count=0;
  scene.add(venom);
  const pose=new T.Object3D();
  fx.spawnSmoke(at,{count:7,scale:0.4,growth:1.65,rise:0.5,life:1.1,radius:0.22,color:0x79af21,opacity:0.68});
  try {
    await tweens.to({duration:1.05,easing:Ease.linear,onUpdate:t=>{
      venom.count=16;
      venom.material.opacity=1-smoothstep(t,0.52,1);
      for(let i=0;i<16;i++){
        const angle=i*2.4+t*4;
        const radius=0.12+0.21*Math.sin(t*2.8+i*0.12);
        pose.position.set(Math.cos(angle)*radius,t*(0.54+0.5*Math.sin(i))-0.16,Math.sin(angle)*radius);
        pose.scale.setScalar((0.015+0.009*(i%4))*(1-t*t));
        pose.updateMatrix();
        venom.setMatrixAt(i,pose.matrix);
      }
      venom.instanceMatrix.needsUpdate=true;
    }});
  } finally {
    scene.remove(venom);
    venom.dispose();
    venom.geometry.dispose();
    venom.material.dispose();
  }
}

export async function flamingArrow(scene:T.Scene,tweens:TweenManager,fx:EffectsSystem,source:T.Vector3,target:T.Vector3) {
  const arrow=new T.Group();
  arrow.name="Flaming arrow";
  const shaft=new T.Mesh(new T.CylinderGeometry(0.018,0.018,0.74,8).translate(0,-0.46,0),new T.MeshBasicMaterial({color:0x9e5528}));
  const head=new T.Mesh(new T.ConeGeometry(0.074,0.19,5).translate(0,-0.095,0),new T.MeshBasicMaterial({color:0xffe599,toneMapped:false}));
  const feathers=new T.Mesh(new T.OctahedronGeometry(1).scale(0.058,0.16,0.058).translate(0,-0.74,0),new T.MeshBasicMaterial({color:0xdcc192}));
  const flame=new T.Mesh(new T.SphereGeometry(1,10,8).scale(0.096,0.23,0.096).translate(0,-0.21,0),
    new T.MeshBasicMaterial({color:0xff670b,blending:T.AdditiveBlending,depthWrite:false,transparent:true}));
  arrow.add(shaft,head,feathers,flame);
  arrow.visible=false;
  scene.add(arrow);
  const direction=target.clone().sub(source), tangent=new T.Vector3();
  let trail=0;
  try {
    await tweens.to({duration:T.MathUtils.clamp(direction.length()*0.105,0.42,0.72),easing:Ease.linear,onUpdate:t=>{
      arrow.visible=true;
      arrow.position.lerpVectors(source,target,t);
      arrow.position.y+=0.86*t*(1-t);
      tangent.copy(direction);
      tangent.y+=0.86*(1-2*t);
      arrow.quaternion.setFromUnitVectors(up,tangent.normalize());
      flame.scale.y=1+0.23*Math.sin(75*t);
      if(t>=trail){
        trail=t+0.052;
        const fire=arrow.position.clone().addScaledVector(tangent,-0.14);
        fx.spawnBurst(fire,0xff7516,5,{speed:0.36,life:0.21,rise:0.36,radius:0.056,size:0.095});
        fx.spawnSmoke(fire,{count:1,scale:0.16,life:0.28,growth:1.45,rise:0.3,color:0xff7211,opacity:0.72});
      }
    }});
  } finally {
    scene.remove(arrow);
    for(const part of [shaft,head,feathers,flame]){part.geometry.dispose();part.material.dispose();}
  }
}

export async function throwSpear(scene:T.Scene,tweens:TweenManager,held:T.Mesh,target:T.Vector3) {
  // Share the exact held geometry and material, without copying the piece's circular userData.
  const spear=new T.Mesh(held.geometry,held.material);
  spear.name="Thrown spear";
  held.updateWorldMatrix(true,false);
  held.matrixWorld.decompose(spear.position,spear.quaternion,spear.scale);
  const source=spear.position.clone();
  const start=spear.quaternion.clone();
  const direction=target.clone().sub(source);
  const tangent=new T.Vector3(), aim=new T.Quaternion();
  const reach = 0.81 * spear.scale.y;
  const duration = T.MathUtils.clamp(direction.length() / 8.5, 0.21, 0.32);
  const lift = 9.81 * duration * duration / 8;
  let landed = false;
  const restore = () => {
    scene.remove(spear);
    held.visible = true;
  };
  held.visible=false;
  scene.add(spear);
  try {
    await tweens.to({duration,easing:Ease.linear,onUpdate:t=>{
      tangent.copy(direction);
      tangent.y+=4*lift*(1-2*t);
      aim.setFromUnitVectors(up,tangent.normalize());
      spear.quaternion.slerpQuaternions(start,aim,smoothstep(t,0,0.19));
      spear.position.lerpVectors(source,target,t).addScaledVector(tangent,-reach*t);
      spear.position.y+=4*lift*t*(1-t);
      landed = t >= 1;
    }});
  } finally {
    if (!landed) restore();
  }
  if (!landed) return false;
  // Resolve at tip contact so the impact and victim reaction start together.
  // Carry the shaft a short distance through the hit before recovering it.
  const contact = spear.position.clone();
  void tweens.to({ duration: 0.105, easing: Ease.outCubic, onUpdate: t => {
    spear.position.copy(contact).addScaledVector(tangent, 0.19 * t);
  }}).finally(restore);
  return true;
}

// --- Royal judgments ------------------------------------------------------

/**
 * The Templar king's judgment: a giant sword drops point-first out of the sky
 * and lands on the condemned exactly as the king's own blow does (`fall`
 * seconds after the call). Resolves on landing; the blade lingers, then fades.
 */
export async function fallingSword(scene:T.Scene,tweens:TweenManager,fx:EffectsSystem,ground:T.Vector3,white:boolean,fall:number) {
  const sword=new T.Group();
  sword.name="Judgment sword";
  const steel=new T.MeshStandardMaterial({color:0xe4e9f1,metalness:0.92,roughness:0.22,emissive:0x2a3550,transparent:true});
  const gold=new T.MeshStandardMaterial({color:0xd9b25c,metalness:0.88,roughness:0.3,emissive:0x3a2606,transparent:true});
  const grip=new T.MeshStandardMaterial({color:white?0x4a2c1a:0x1d1714,roughness:0.8,transparent:true});
  const aura=new T.MeshBasicMaterial({color:white?0xfff0b8:0xffb070,transparent:true,opacity:0.3,blending:T.AdditiveBlending,depthWrite:false,toneMapped:false});
  // Diamond-section blade with its point at the group origin.
  const blade=new T.CylinderGeometry(0.085,0.004,1.7,4,1).scale(1,1,0.26).translate(0,0.85,0);
  const parts=[
    new T.Mesh(blade,steel),
    new T.Mesh(blade.clone().scale(1.7,1.02,2.4),aura),
    new T.Mesh(new T.BoxGeometry(0.62,0.07,0.09).translate(0,1.72,0),gold),
    new T.Mesh(new T.SphereGeometry(0.05,10,8).scale(1,1,0.8).translate(-0.31,1.72,0),gold),
    new T.Mesh(new T.SphereGeometry(0.05,10,8).scale(1,1,0.8).translate(0.31,1.72,0),gold),
    new T.Mesh(new T.CylinderGeometry(0.038,0.042,0.38,10).translate(0,1.95,0),grip),
    new T.Mesh(new T.SphereGeometry(0.075,12,10).translate(0,2.18,0),gold),
  ];
  sword.add(...parts);
  const land=ground.clone().setY(ground.y-0.22);
  const drop=5.6;
  sword.position.copy(land).setY(land.y+drop);
  sword.rotation.y=Math.PI/4;
  sword.visible=false;
  scene.add(sword);
  const opacity=(o:number)=>{for(const m of [steel,gold,grip]) m.opacity=o; aura.opacity=0.3*o;};
  const dispose=()=>{scene.remove(sword);blade.dispose();for(const p of parts){if(p.geometry!==blade)p.geometry.dispose();}for(const m of [steel,gold,grip,aura])m.dispose();};
  let trail=0, landed=false;
  try {
    await tweens.to({duration:Math.max(0.32,fall),easing:Ease.linear,onUpdate:t=>{
      sword.visible=true;
      // Hangs a beat as it materialises, then falls ever faster.
      const fallT=smoothstep(t,0,0.3)*0.04+Math.pow(Math.max(0,(t-0.3)/0.7),2.2)*0.96;
      sword.position.y=land.y+drop*(1-fallT);
      opacity(smoothstep(t,0,0.22));
      aura.opacity=0.3*smoothstep(t,0,0.22)*(0.8+0.2*Math.sin(t*40));
      if(t>=trail&&t>0.3){
        trail=t+0.07;
        fx.spawnBurst(sword.position.clone().setY(sword.position.y+1.2),white?0xffe9a6:0xffa45e,3,{speed:0.4,life:0.3,radius:0.1,gravity:-0.6,size:0.06});
      }
    }});
    landed=true;
  } finally {
    if(!landed){dispose();}
  }
  sword.position.y=land.y;
  const hit=ground.clone().setY(ground.y+0.3);
  fx.spawnFlash(hit,4.2,0.32);
  fx.spawnBurst(hit,white?0xffe2a0:0xff9a4a,34,{speed:3.2,life:0.6,radius:0.2,gravity:2.6,size:0.08});
  fx.spawnSmoke(ground.clone().setY(ground.y+0.08),{count:8,radius:0.42,scale:0.34,growth:2.2,life:1.1,speed:0.9,rise:0.18,color:0x8f826f,opacity:0.6});
  // It stays driven into the square for a moment, then dissolves.
  void tweens.to({duration:1.15,easing:Ease.linear,onUpdate:t=>{
    opacity(1-smoothstep(t,0.42,1));
    sword.position.y=land.y-0.06*smoothstep(t,0,0.12);
  }}).finally(dispose);
}

/**
 * Three descending strikes. Reuse the beam, halo and pool between pulses,
 * resolving on the last impact so the fall stays in sync.
 */
export async function holyLight(scene:T.Scene,tweens:TweenManager,fx:EffectsSystem,ground:T.Vector3) {
  const group=new T.Group();
  group.name="Holy light";
  group.position.copy(ground);
  const glow=(color:number,opacity:number)=>new T.MeshBasicMaterial({color,transparent:true,opacity,blending:T.AdditiveBlending,depthWrite:false,toneMapped:false,side:T.DoubleSide});
  const height=6.5;
  const outer=new T.Mesh(new T.CylinderGeometry(0.5,0.62,height,28,1,true).translate(0,-height/2,0),glow(0xffe8a8,0.32));
  const core=new T.Mesh(new T.CylinderGeometry(0.13,0.16,height,16,1,true).translate(0,-height/2,0),glow(0xffffff,0.85));
  const beam=new T.Group();
  beam.add(outer,core);
  beam.position.y=height;
  const pool=new T.Mesh(new T.CircleGeometry(0.75,40).rotateX(-Math.PI/2),glow(0xffe6a0,0.5));
  pool.position.y=0.02;
  const halo=new T.Mesh(new T.TorusGeometry(0.42,0.018,8,40).rotateX(Math.PI/2),glow(0xfff3c4,0.9));
  group.add(beam,pool,halo);
  scene.add(group);
  const parts=[outer,core,pool,halo];
  const dispose=()=>{scene.remove(group);for(const p of parts){p.geometry.dispose();p.material.dispose();}};
  const hits = [
    { start: 0, land: 0.16, x: -0.19, z: 0.09, size: 0.48 },
    { start: 0.31, land: 0.47, x: 0.18, z: -0.085, size: 0.62 },
    { start: 0.64, land: 1, x: 0, z: 0, size: 1 },
  ];
  let next = 0;
  const pose = (t: number, fade: number) => {
    const i = t < hits[1].start ? 0 : t < hits[2].start ? 1 : 2;
    const pulse = hits[i];
    const phase = (t - pulse.start) / (pulse.land - pulse.start);
    const reach = smoothstep(phase, 0, 1);
    const falloff = i === 2 ? fade : 1 - smoothstep(t, pulse.land + 0.025, hits[i + 1].start);
    const width = pulse.size * (0.25 + 0.75 * reach);
    group.position.set(ground.x + pulse.x, ground.y, ground.z + pulse.z);
    beam.scale.set(width, reach, width);
    outer.material.opacity = 0.31 * falloff;
    core.material.opacity = (0.55 + 0.4 * reach) * falloff;
    pool.scale.setScalar(pulse.size * (0.42 + 0.62 * reach));
    pool.material.opacity = 0.55 * reach * falloff;
    halo.position.y = 0.16 + 2.3 * (1 - reach);
    halo.scale.setScalar(width * (1 + 0.4 * (1 - falloff)));
    halo.material.opacity = 0.86 * falloff;
  };
  pose(0, 1);
  let landed = false;
  try {
    await tweens.to({duration:0.95,easing:Ease.linear,onUpdate:t=>{
      pose(t, 1);
      // A dropped frame may cross an impact between updates.
      while (next < 2 && t >= hits[next].land) {
        const pulse = hits[next++];
        const at = ground.clone().add(new T.Vector3(pulse.x, 0.18, pulse.z));
        fx.spawnFlash(at, 1.3 * pulse.size, 0.13);
        fx.spawnBurst(at, 0xffde86, 12, {speed:1.5,life:0.32,radius:0.18,gravity:1.4,size:0.044});
      }
      landed = t === 1;
    }});
  } finally {
    if (!landed) dispose();
  }
  if (!landed) return false;
  const hit=ground.clone().setY(ground.y+0.55);
  fx.spawnFlash(hit,2.65,0.3);
  fx.spawnBurst(hit,0xfff2c0,40,{speed:2.8,life:0.75,radius:0.25,gravity:-0.4,size:0.075});
  fx.spawnBurst(ground.clone().setY(ground.y+0.1),0xffd774,24,{speed:2.2,life:0.6,radius:0.5,gravity:1.2,size:0.06});
  void tweens.to({duration:0.6,easing:Ease.linear,onUpdate:t=>pose(1,1-t)}).finally(dispose);
  return true;
}

/**
 * The wizard knight's lance of red light: a hot core inside a crimson sheath,
 * leaving smoke along its path and boiling up where it strikes.
 */
export async function crimsonBeam(scene:T.Scene,tweens:TweenManager,fx:EffectsSystem,source:T.Vector3,target:T.Vector3) {
  const axis=target.clone().sub(source);
  const length=axis.length();
  const glow=(color:number,opacity:number)=>new T.MeshBasicMaterial({color,transparent:true,opacity,blending:T.AdditiveBlending,depthWrite:false,toneMapped:false});
  const core=new T.Mesh(new T.CylinderGeometry(0.026,0.026,length,10,1,true),glow(0xffe0d4,1));
  const sheath=new T.Mesh(new T.CylinderGeometry(0.085,0.085,length,14,1,true),glow(0xff1e10,0.55));
  const beam=new T.Group();
  beam.name="Crimson beam";
  beam.add(core,sheath);
  beam.position.lerpVectors(source,target,0.5);
  beam.quaternion.setFromUnitVectors(up,axis.clone().normalize());
  scene.add(beam);
  fx.spawnFlash(source,1.2,0.2);
  let puff=0;
  try {
    await tweens.to({duration:0.5,easing:Ease.linear,onUpdate:t=>{
      const on=smoothstep(t,0,0.12)*(1-smoothstep(t,0.78,1));
      const flicker=0.85+0.15*Math.sin(t*90);
      beam.scale.set((0.6+0.6*on)*flicker,1,(0.6+0.6*on)*flicker);
      core.material.opacity=on;
      sheath.material.opacity=0.55*on*flicker;
      if(t>=puff){
        puff=t+0.06;
        const along=source.clone().lerp(target,0.2+0.75*Math.random());
        fx.spawnSmoke(along,{count:1,scale:0.16,growth:1.9,life:0.7,rise:0.35,radius:0.05,color:0x4a2622,opacity:0.45});
        fx.spawnBurst(target,0xff3a22,4,{speed:1.6,life:0.3,radius:0.06,size:0.06});
      }
    }});
  } finally {
    scene.remove(beam);
    for(const p of [core,sheath]){p.geometry.dispose();p.material.dispose();}
  }
  fx.spawnFlash(target,2.6,0.26);
  fx.spawnBurst(target,0xff2a18,26,{speed:2.6,life:0.55,radius:0.14,size:0.07});
  fx.spawnSmoke(target,{count:7,scale:0.3,growth:2,life:1.2,rise:0.55,radius:0.2,color:0x3c2524,opacity:0.6});
}

// --- The Templar queen's poison --------------------------------------------

/** Venom beads on the dagger and drips from its point while she winds up. */
export async function venomDrip(scene:T.Scene,tweens:TweenManager,fx:EffectsSystem,tip:T.Object3D,duration:number) {
  const glow=new T.Mesh(new T.SphereGeometry(0.05,12,8),new T.MeshBasicMaterial({
    color:0x9ee83a,transparent:true,opacity:0,blending:T.AdditiveBlending,depthWrite:false,toneMapped:false,
  }));
  glow.name="Venom glow";
  scene.add(glow);
  const at=new T.Vector3();
  let drip=0;
  try {
    await tweens.to({duration:Math.max(0.2,duration),easing:Ease.linear,onUpdate:t=>{
      tip.getWorldPosition(at);
      glow.position.copy(at);
      glow.scale.setScalar(0.7+0.5*smoothstep(t,0,0.6)+0.15*Math.sin(t*40));
      glow.material.opacity=0.55*smoothstep(t,0,0.25);
      if(t>=drip){
        drip=t+0.045;
        fx.spawnBurst(at,0xa8f03c,2,{speed:0.12,life:0.55,gravity:5,size:0.04,radius:0.015});
        if(Math.random()<0.35) fx.spawnSmoke(at,{count:1,scale:0.07,growth:1.6,life:0.45,rise:0.25,radius:0.01,color:0x6fa21c,opacity:0.5});
      }
    }});
  } finally {
    scene.remove(glow);
    glow.geometry.dispose();
    glow.material.dispose();
  }
}

/**
 * The venom takes hold: the victim shudders and chokes in a sickly light,
 * bubbles boiling off it, before it falls. Resolves when the throes end.
 */
export async function venomThroes(tweens:TweenManager,fx:EffectsSystem,body:T.Object3D,at:T.Vector3,light:SpellLight|null,duration=0.62) {
  // A pooled light: adding a new one would change the scene's light count and
  // recompile every lit material mid-fight.
  const glowAt=at.clone().setY(at.y+0.5);
  let bubble=0;
  const rest=body.rotation.clone();
  try {
    await tweens.to({duration,easing:Ease.linear,onUpdate:t=>{
      // Fits that grow, then weaken as the poison wins.
      const fit=Math.sin(Math.PI*Math.min(1,t*1.15));
      body.rotation.x=rest.x+0.07*fit*Math.sin(t*61);
      body.rotation.z=rest.z+0.09*fit*Math.sin(t*47+1.3);
      light?.set(glowAt,2.4*fit*(0.75+0.25*Math.sin(t*33)));
      if(t>=bubble){
        bubble=t+0.05;
        const p=at.clone().add(new T.Vector3((Math.random()-0.5)*0.3,0.2+Math.random()*0.55,(Math.random()-0.5)*0.3));
        fx.spawnBurst(p,0xb8ff4a,3,{speed:0.25,life:0.6,gravity:-1.4,size:0.05,radius:0.05});
        fx.spawnSmoke(p,{count:1,scale:0.14,growth:2,life:0.8,rise:0.45,radius:0.04,color:0x5f8f1a,opacity:0.45});
      }
    }});
  } finally {
    body.rotation.copy(rest);
    light?.release();
  }
}

/** A toxic puddle spreads where the victim fell, bubbling and steaming, then dries away. */
export function toxicPool(scene:T.Scene,tweens:TweenManager,fx:EffectsSystem,ground:T.Vector3) {
  const shape=new T.Shape();
  for(let i=0;i<=48;i++){
    const a=i/48*Math.PI*2;
    const r=0.36*(1+0.13*Math.sin(5*a+1)+0.08*Math.sin(11*a+2.3)+0.05*Math.cos(17*a));
    if(i===0) shape.moveTo(r*Math.cos(a),r*Math.sin(a)); else shape.lineTo(r*Math.cos(a),r*Math.sin(a));
  }
  const pool=new T.Mesh(new T.ShapeGeometry(shape,2).rotateX(-Math.PI/2),new T.MeshStandardMaterial({
    color:0x3f6a12,emissive:0x5c9a14,emissiveIntensity:0.7,roughness:0.15,metalness:0,transparent:true,opacity:0,depthWrite:false,
    polygonOffset:true,polygonOffsetFactor:-2,
  }));
  pool.name="Toxic pool";
  pool.position.copy(ground).setY(ground.y+0.006);
  pool.rotation.y=Math.random()*Math.PI*2;
  scene.add(pool);
  const bubbles=new T.InstancedMesh(new T.SphereGeometry(1,10,6),new T.MeshStandardMaterial({
    color:0x9be03a,emissive:0x6fb51f,emissiveIntensity:0.9,roughness:0.1,transparent:true,opacity:0.85,
  }),10);
  bubbles.frustumCulled=false;
  bubbles.position.copy(pool.position);
  scene.add(bubbles);
  const seeds=Array.from({length:10},(_,i)=>({a:i*2.4,r:0.05+0.24*((i*0.618)%1),phase:(i*0.37)%1,size:0.016+0.014*((i*0.53)%1)}));
  const pose=new T.Object3D();
  let steam=0;
  void tweens.to({duration:2.6,easing:Ease.linear,onUpdate:t=>{
    const spread=smoothstep(t,0,0.22);
    const fade=1-smoothstep(t,0.7,1);
    pool.scale.setScalar(0.3+0.7*spread);
    pool.material.opacity=0.82*spread*fade;
    for(let i=0;i<seeds.length;i++){
      const s=seeds[i];
      // Each bubble swells and pops on its own cycle.
      const c=(t*3.2+s.phase)%1;
      const r=s.r*(0.3+0.7*spread);
      pose.position.set(Math.cos(s.a)*r,0.004,Math.sin(s.a)*r);
      pose.scale.set(s.size,s.size*0.6,s.size).multiplyScalar(smoothstep(c,0,0.85)*(c<0.92?1:0)*fade*spread);
      pose.updateMatrix();
      bubbles.setMatrixAt(i,pose.matrix);
    }
    bubbles.instanceMatrix.needsUpdate=true;
    if(t>=steam&&fade>0.2){
      steam=t+0.09;
      const a=Math.random()*Math.PI*2, r=Math.random()*0.3*spread;
      fx.spawnSmoke(pool.position.clone().add(new T.Vector3(Math.cos(a)*r,0.03,Math.sin(a)*r)),{count:1,scale:0.12,growth:2.2,life:0.9,rise:0.35,radius:0.03,color:0x6e9c26,opacity:0.35});
    }
  }}).finally(()=>{
    scene.remove(pool,bubbles);
    pool.geometry.dispose();pool.material.dispose();
    bubbles.dispose();bubbles.geometry.dispose();bubbles.material.dispose();
  });
}

/**
 * The monster pawn's heave: the flagstone under the victim is torn up and
 * flipped end over end away from the attacker, like a table thrown over.
 */
export function flippedSlab(scene:T.Scene,tweens:TweenManager,fx:EffectsSystem,ground:T.Vector3,blow:T.Vector3) {
  const slab=new T.Mesh(new T.BoxGeometry(0.62,0.06,0.62,4,1,4),new T.MeshStandardMaterial({color:0x5e554a,roughness:0.92,transparent:true}));
  const pos=slab.geometry.getAttribute("position");
  for(let i=0;i<pos.count;i++){
    // Chipped, uneven stone rather than a clean box.
    const x=pos.getX(i),z=pos.getZ(i);
    pos.setY(i,pos.getY(i)+0.012*Math.sin(x*23+z*17)*Math.cos(z*29));
  }
  slab.geometry.computeVertexNormals();
  slab.name="Flipped slab";
  slab.castShadow=true;
  const dir=blow.clone().setY(0).normalize();
  const axis=new T.Vector3(dir.z,0,-dir.x);
  const pivot=new T.Group();
  pivot.position.copy(ground).setY(ground.y+0.03);
  pivot.add(slab);
  scene.add(pivot);
  fx.spawnBurst(ground.clone().setY(ground.y+0.1),0x8c7a62,26,{speed:3.4,life:0.8,radius:0.3,gravity:7,size:0.07,rise:2.2});
  fx.spawnSmoke(ground.clone().setY(ground.y+0.08),{count:7,radius:0.35,scale:0.4,growth:2.6,life:1.2,speed:1.6,rise:0.25,color:0x9c8f7d,opacity:0.55});
  const q=new T.Quaternion();
  let landed=false;
  void tweens.to({duration:1.05,easing:Ease.linear,onUpdate:t=>{
    const fly=Math.min(1,t/0.72);
    pivot.position.copy(ground).addScaledVector(dir,0.75*fly);
    pivot.position.y=ground.y+0.03+1.15*fly*(1-fly)*1.6;
    pivot.quaternion.copy(q.setFromAxisAngle(axis,-Math.PI*1.15*Math.pow(fly,0.8)));
    slab.material.opacity=1-smoothstep(t,0.78,1);
    if(!landed&&fly>=1){
      landed=true;
      fx.spawnBurst(pivot.position.clone().setY(ground.y+0.08),0x8c7a62,18,{speed:2.2,life:0.6,radius:0.25,gravity:6,size:0.06,rise:1});
      fx.spawnSmoke(pivot.position.clone().setY(ground.y+0.06),{count:5,radius:0.3,scale:0.35,growth:2.4,life:0.9,speed:1.2,rise:0.15,color:0x9c8f7d,opacity:0.5});
    }
  }}).finally(()=>{scene.remove(pivot);slab.geometry.dispose();slab.material.dispose();});
}

// --- The wizard rook's rockfall ----------------------------------------------

/**
 * Boulders called down out of the sky onto the target: they drop steeply,
 * tumbling and trailing dust, and burst into chips where they land. The last
 * and largest is the one that kills; it resolves when that one lands.
 */
export async function rockfall(scene:T.Scene,tweens:TweenManager,fx:EffectsSystem,at:T.Vector3,blow:T.Vector3) {
  const side=new T.Vector3(blow.z,0,-blow.x);
  const drops=[
    {lane:-0.9,depth:0.25,size:0.42,delay:0},
    {lane:0.75,depth:-0.3,size:0.38,delay:0.09},
    {lane:-0.25,depth:-0.55,size:0.34,delay:0.18},
    {lane:0.45,depth:0.5,size:0.36,delay:0.25},
    {lane:-0.6,depth:-0.1,size:0.3,delay:0.32},
    {lane:0,depth:0,size:0.66,delay:0.42},
  ];
  await Promise.all(drops.map((d,i)=>boulder(scene,tweens,fx,
    at.clone().addScaledVector(side,d.lane*0.42).addScaledVector(blow,d.depth*0.42),
    blow,d.size,d.delay,i===drops.length-1)));
}

async function boulder(scene:T.Scene,tweens:TweenManager,fx:EffectsSystem,target:T.Vector3,blow:T.Vector3,size:number,delay:number,last:boolean) {
  const rock=new T.Mesh(crust(0x3b3733,0x8a8174),new T.MeshStandardMaterial({vertexColors:true,roughness:0.95,flatShading:true}));
  rock.name="Falling boulder";
  rock.castShadow=true;
  const ground=target.clone().setY(Math.max(0.05,target.y-0.45));
  const start=ground.clone().addScaledVector(blow,-0.55).setY(ground.y+4.4);
  const spin=new T.Vector3(Math.random()*6-3,Math.random()*6-3,Math.random()*6-3);
  rock.visible=false;
  scene.add(rock);
  let trail=0;
  try {
    await tweens.to({duration:0.5,delay,easing:Ease.linear,onUpdate:t=>{
      rock.visible=true;
      // Accelerates as it falls.
      const k=t*t;
      rock.position.lerpVectors(start,ground,k);
      rock.position.y+=size*0.48;
      rock.rotation.set(spin.x*t,spin.y*t,spin.z*t);
      rock.scale.setScalar(1.5*size*(0.4+0.6*smoothstep(t,0,0.25)));
      if(t>=trail){
        trail=t+0.09;
        fx.spawnSmoke(rock.position.clone(),{count:1,scale:0.14+0.18*size,life:0.45,growth:2,rise:0.25,color:0x8a8070,opacity:0.4});
      }
    }});
  } finally {
    scene.remove(rock);
    rock.geometry.dispose();
    rock.material.dispose();
  }
  const hit=ground.clone().setY(ground.y+0.08);
  fx.spawnBurst(hit,0x7d746a,Math.round(10+22*size),{speed:1.6+2.4*size,life:0.6,radius:0.1,gravity:7,size:0.05+0.04*size,rise:1.2});
  fx.spawnSmoke(hit,{count:Math.round(3+5*size),radius:0.2+0.3*size,scale:0.25+0.3*size,growth:2.4,life:1,speed:1.2+size,rise:0.18,color:0x9c8f7d,opacity:0.5});
  if(last) fx.spawnFlash(hit.clone().setY(hit.y+0.3),2.2,0.2);
}
