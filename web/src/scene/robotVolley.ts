import * as T from "three";
import type { PieceKind } from "../core/types";
import type { EffectsSystem } from "./effects";
import { Ease, type TweenManager } from "./tween";

const up = new T.Vector3(0,1,0);
const smooth = T.MathUtils.smoothstep;
type Rank = Exclude<PieceKind, "n">;

export interface VolleyHooks {
  /** A round or rocket ahead of the killing one strikes (pawn, rook). The last one is the volley resolving. */
  onHit?: (at:T.Vector3, index:number) => void;
}

// All temporary geometry belongs to one tween. Cancelling resolves the
// promise without crossing the hit frame, even partway through a salvo.
export async function robotVolley(scene:T.Scene, clock:TweenManager, fx:EffectsSystem,
  rank:Rank, figure:T.Object3D, fallback:T.Vector3, target:T.Vector3,
  report:(at:T.Vector3)=>void, hooks:VolleyHooks={}) {
  const group = new T.Group();
  scene.add(group);
  const mesh = (geometry:T.BufferGeometry, color:number, glow=true) => {
    const m = new T.Mesh(geometry,new T.MeshBasicMaterial({
      color, transparent:true, depthWrite:false,
      blending:glow ? T.AdditiveBlending : T.NormalBlending,
    }));
    group.add(m);
    return m;
  };
  const ray = (color:number) => mesh(new T.CylinderGeometry(1,1,1,12),color);
  const line = (m:ReturnType<typeof ray>, a:T.Vector3,b:T.Vector3,r:number) => {
    const direction = b.clone().sub(a);
    m.position.lerpVectors(a,b,0.5);
    m.scale.set(r,Math.max(0.0001,direction.length()),r);
    m.quaternion.setFromUnitVectors(up,direction.normalize());
  };
  // Soften the edge of luminous volumes at grazing angles.
  const glow = (m: ReturnType<typeof mesh>) => {
    m.material.onBeforeCompile = shader => {
      shader.vertexShader = "varying float facing;\n" + shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\n facing = abs(normalize(normalMatrix * normal).z);");
      shader.fragmentShader = "varying float facing;\n" + shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        "diffuseColor.a *= pow(clamp(facing, 0.0, 1.0), 3.5);\n#include <opaque_fragment>");
    };
  };
  const muzzle = figure.getObjectByName("Muzzle");
  const source = () => muzzle?.getWorldPosition(new T.Vector3()) ?? fallback.clone();
  const sparks = (at:T.Vector3) => fx.spawnBurst(at,0xffad45,7,{speed:1.8,life:0.22,size:0.035});
  const duration = {p:0.64,b:0.53,r:0.92,q:0.84,k:0.94}[rank];
  let update:(t:number)=>void;
  if (rank === "p") {
    const rounds = Array.from({length:7},(_,i) => {
      const tracer = ray(0xffc567);
      tracer.visible = false;
      const hit = target.clone();
      if (i<6) hit.add(new T.Vector3(0.09*Math.sin(i*2),0.13*Math.cos(i*3),0.08*Math.cos(i)));
      return {tracer,hit,start:null as T.Vector3|null,spent:false};
    });
    update = t => rounds.forEach((shot,i) => {
      const u = (t-0.125*i)*4;
      if (u<0 || shot.spent) return;
      if (!shot.start) {
        shot.start = source();
        report(shot.start);
        fx.spawnFlash(shot.start,0.39,0.065);
      }
      shot.tracer.visible = u<1;
      if (u>=1) {
        shot.spent = true;
        sparks(shot.hit);
        if (i<rounds.length-1) hooks.onHit?.(shot.hit.clone(),i);
      } else line(shot.tracer,shot.start.clone().lerp(shot.hit,Math.max(0,u-0.24)),
        shot.start.clone().lerp(shot.hit,u),0.014);
    });
  } else if (rank === "r") {
    const rockets = Array.from({length:4},(_,i) => {
      const socket = figure.getObjectByName("Rack"+(i+1));
      const body = mesh(new T.CylinderGeometry(0.039,0.043,0.21,10),0xb2aba2,false);
      const tip = mesh(new T.ConeGeometry(0.041,0.107,10),0xb13b1e,false);
      const flame = mesh(new T.ConeGeometry(0.043,0.21,10).rotateX(Math.PI),0xff8620);
      body.visible = tip.visible = flame.visible = false;
      return {socket,body,tip,flame,curve:null as T.CubicBezierCurve3|null,puff:-1,spent:false};
    });
    const across = target.clone().sub(fallback).cross(up).normalize();
    update = t => rockets.forEach((rocket,i) => {
      const u = Math.min(1,(t-i*0.1)/0.7);
      if (u<0 || rocket.spent) return;
      const {body,tip,flame} = rocket;
      if (!rocket.curve) {
        const a = rocket.socket?.getWorldPosition(new T.Vector3()) ?? fallback.clone();
        const lane = (i%2 ? 1 : -1)*(0.24+i*0.055);
        const apex = 1.12+i*0.17;
        rocket.curve = new T.CubicBezierCurve3(a,
          a.clone().addScaledVector(up,apex).addScaledVector(across,lane),
          target.clone().addScaledVector(up,apex).addScaledVector(across,lane),target);
        report(a);
        fx.spawnFlash(a,0.48,0.12);
      }
      body.visible = tip.visible = flame.visible = u<1;
      const at = rocket.curve.getPoint(u), dir = rocket.curve.getTangent(u);
      body.position.copy(at);
      tip.position.copy(at).addScaledVector(dir,0.153);
      flame.position.copy(at).addScaledVector(dir,-0.198);
      for (const m of [body,tip,flame]) m.quaternion.setFromUnitVectors(up,dir);
      if (Math.floor(u*10)>rocket.puff) {
        rocket.puff = Math.floor(u*10);
        fx.spawnSmoke(flame.position.clone(),{count:1,scale:0.11,growth:1.5,life:0.38,rise:0.12,opacity:0.36,color:0xa29b8e});
      }
      if (u>=1) {
        rocket.spent = true;
        sparks(at);
        fx.spawnFlash(at,1.1,0.13);
        if (i<rockets.length-1) hooks.onHit?.(at.clone(),i);
      }
    });
  } else if (rank === "q") {
    // The payload falls through contracting targeting rings before ignition.
    const charge = mesh(new T.IcosahedronGeometry(1,2),0xffde91);
    const ring = mesh(new T.TorusGeometry(1,0.022,6,48).rotateX(Math.PI/2),0xff8336);
    glow(charge);
    const drop = mesh(new T.CylinderGeometry(0.075,0.064,0.27,12),0x64534b,false);
    const nose = mesh(new T.SphereGeometry(0.075,12,8),0xe76724,false);
    const origin = source();
    report(origin);
    update = t => {
      const y = 3.6*(1-t*t);
      drop.position.copy(target).y += y+0.14;
      nose.position.copy(target).y += y;
      ring.position.copy(target);
      ring.scale.setScalar(0.11+0.86*(1-t));
      charge.position.copy(nose.position);
      charge.scale.setScalar(0.04+0.38*smooth(t,0.8,1));
    };
  } else {
    const orbital = rank === "k";
    const core = ray(0xe0ffff), halo = ray(orbital ? 0x4e90ff : 0x18dbff);
    const focus = mesh(new T.SphereGeometry(1,12,8),0x9deaff);
    glow(halo);
    glow(focus);
    halo.material.opacity = 0.54;
    const base = target.clone();
    if (orbital) base.y = 0.04;
    report(orbital ? target : source());
    update = t => {
      const start = orbital ? target.clone().addScaledVector(up,7) : source();
      const end = start.clone().lerp(base,smooth(t,0,0.18));
      const radius = orbital ? 0.009+0.25*smooth(t,0.23,1)**2 : 0.012+0.022*Math.sin(Math.PI*t)**2;
      line(halo,start,end,radius*3.1);
      line(core,start,end,radius);
      focus.position.copy(end);
      focus.scale.setScalar(radius*1.85);
    };
  }
  let landed = false;
  try {
    await clock.to({duration,easing:Ease.linear,onUpdate:t=>{
      update(t);
      landed = t>=1;
    }});
    return landed;
  } finally {
    scene.remove(group);
    for (const child of group.children) {
      const m = child as ReturnType<typeof mesh>;
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}

// A short-lived rising stem and rolling cap. One instanced draw for the cloud.
export async function atomicCloud(scene:T.Scene, clock:TweenManager, at:T.Vector3) {
  const material = new T.MeshLambertMaterial({transparent:true,depthWrite:false,emissive:0xff5715});
  const billow = new T.IcosahedronGeometry(1,2);
  const pos = billow.getAttribute("position");
  for (let i=0; i<pos.count; i++) {
    const x=pos.getX(i), y=pos.getY(i), z=pos.getZ(i);
    const r=1+0.11*Math.sin(7*x+3*z)*Math.cos(8*y+4*x);
    pos.setXYZ(i,x*r,y*r,z*r);
  }
  billow.computeVertexNormals();
  const cloud = new T.InstancedMesh(billow,material,30);
  cloud.frustumCulled = false;
  const dummy = new T.Object3D(), hot = new T.Color(0xffdb78), ash = new T.Color(0x423832);
  cloud.position.copy(at);
  cloud.visible = false;
  scene.add(cloud);
  try {
    await clock.to({duration:1.35,easing:Ease.linear,onUpdate:t=>{
      cloud.visible = true;
      material.emissiveIntensity = 1.25*(1-smooth(t,0.1,0.44));
      material.opacity = 0.92*(1-smooth(t,0.43,1));
      const rise = Ease.outCubic(t), spread = smooth(t,0,0.64);
      for(let i=0;i<cloud.count;i++) {
        const stem = i<6, angle = i*2.4, r = stem ? 0.05 : (i%3===0 ? 0.24 : 0.65)*spread;
        dummy.position.set(Math.cos(angle)*r,stem ? rise*i*0.27 : (i%3===0 ? 1.63 : 1.38)*rise+0.1*Math.sin(angle*4+t*6),Math.sin(angle)*r);
        dummy.scale.setScalar((stem ? 0.19 : 0.36+0.08*Math.sin(i))*smooth(t,0,0.16));
        dummy.rotation.set(angle,t*3,angle+t);
        dummy.updateMatrix();
        cloud.setMatrixAt(i,dummy.matrix);
        cloud.setColorAt(i,hot.clone().lerp(ash,T.MathUtils.clamp(smooth(t,0.08,0.58)+0.19*Math.sin(angle)+0.12,0,1)));
      }
      cloud.instanceMatrix.needsUpdate = true;
      cloud.instanceColor!.needsUpdate = true;
    }});
  } finally {
    scene.remove(cloud);
    cloud.dispose();
    cloud.geometry.dispose();
    material.dispose();
  }
}

