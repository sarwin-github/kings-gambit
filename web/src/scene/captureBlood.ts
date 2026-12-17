import * as THREE from "three";
import { rng } from "../core/rng";

const random = rng.fork("effects:blood");
const limit = 6;
const up = new THREE.Vector3(0,1,0);

// The pool and its satellite drops fit inside a radius of 0.29 board units.
function stainMap() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  ctx.translate(128,128);
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  for (let i=0; i<160; i++) {
    const a = i * Math.PI / 80;
    const r = 63 + 8*Math.sin(5*a) + 6*Math.cos(9*a) + 4*Math.sin(17*a) + random.range(-3,3);
    ctx.lineTo(r*Math.cos(a), 0.72*r*Math.sin(a));
  }
  ctx.fill();
  for (let i=0; i<44; i++) {
    const a = random.range(0, Math.PI*2);
    const r = random.range(48,112);
    const size = random.range(1.4,6);
    ctx.beginPath();
    ctx.ellipse(Math.cos(a)*r, Math.sin(a)*r*0.85, size*1.65, size, a, 0, 2*Math.PI);
    ctx.fill();
  }
  const map = new THREE.CanvasTexture(canvas);
  map.anisotropy = 2;
  return map;
}

export class CaptureBlood {
  readonly group = new THREE.Group();
  private readonly map = stainMap();
  private readonly plane = new THREE.PlaneGeometry(0.58,0.58);
  private readonly marks = Array.from({length:limit}, () => {
    const mesh = new THREE.Mesh(this.plane, new THREE.MeshBasicMaterial({
      map:this.map, color:0x810c12, transparent:true, depthWrite:false, toneMapped:false,
    }));
    mesh.name = "capture stain";
    mesh.visible = false;
    mesh.rotation.x = -Math.PI/2;
    return {mesh, age:0, x:0, z:0, size:1};
  });
  private readonly drops = Array.from({length:12}, () => ({
    position:new THREE.Vector3(), velocity:new THREE.Vector3(), size:0,
  }));
  private readonly spray = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1,6,4), new THREE.MeshBasicMaterial({color:0xaa1016,toneMapped:false}), this.drops.length,
  );
  private readonly direction = new THREE.Vector3();
  private readonly transform = new THREE.Object3D();

  constructor() {
    this.group.name = "capture blood";
    this.spray.name = "blood droplets";
    this.spray.frustumCulled = false;
    this.group.add(this.spray,...this.marks.map(m=>m.mesh));
    this.clear();
  }

  hit(at: THREE.Vector3, blow: THREE.Vector3) {
    // Replace an existing stain on this tile; otherwise recycle the oldest.
    const index = this.marks.findIndex(m=>m.age>=0 && Math.hypot(at.x-m.x,at.z-m.z)<0.5);
    const mark = this.marks.splice(index<0 ? limit-1 : index,1)[0];
    this.marks.unshift(mark);
    mark.age = 0;
    mark.x = at.x;
    mark.z = at.z;
    // Every kill bleeds differently: mostly modest pools, now and then a large
    // one, each stretched and turned its own way.
    const heavy = random.next();
    mark.size = 0.5 + 1.15 * heavy * heavy;
    const angle = Math.atan2(blow.z,blow.x) + random.range(-0.32,0.32);
    const reach = 0.205 * (0.7 + 0.45 * mark.size);
    mark.mesh.position.set(at.x+reach*Math.cos(angle), at.y+0.003, at.z+reach*Math.sin(angle));
    mark.mesh.rotation.z = -angle + random.range(-0.5,0.5);
    mark.mesh.userData.stretch = random.range(0.75,1.3);
    mark.mesh.visible = false;
    for (const d of this.drops) {
      const a = angle + random.range(-1.1,1.1);
      const speed = random.range(0.55,1.65);
      d.position.copy(at);
      d.position.y += random.range(0.42,0.61);
      d.velocity.set(speed*Math.cos(a),random.range(-0.55,1.25),speed*Math.sin(a));
      // Skewed toward fine spray, with the odd heavy drop among it.
      const r = random.next();
      d.size = 0.007 + 0.042 * r * r * r;
    }
    this.spray.visible = true;
    this.update(0);
  }

  update(dt:number) {
    if (this.spray.visible) {
      let n = 0;
      for (const d of this.drops) {
        if (d.position.y<=0) continue;
        d.position.addScaledVector(d.velocity,dt);
        d.position.y -= 5*dt*dt;
        d.velocity.y -= 10*dt;
        if (d.position.y<=0) continue;
        const t = this.transform;
        t.scale.set(d.size,d.size*1.85,d.size);
        t.quaternion.setFromUnitVectors(up,this.direction.copy(d.velocity).normalize());
        t.position.copy(d.position);
        t.updateMatrix();
        this.spray.setMatrixAt(n++,t.matrix);
      }
      this.spray.count = n;
      this.spray.visible = n>0;
      this.spray.instanceMatrix.needsUpdate = true;
    }
    for (let i=0;i<limit;i++) {
      const mark = this.marks[i];
      if (mark.age<0) continue;
      mark.age += dt;
      const spread = THREE.MathUtils.smoothstep(mark.age,0.23,0.55);
      mark.mesh.visible = spread>0;
      const grown = (0.25+0.75*spread) * mark.size;
      mark.mesh.scale.set(grown * (mark.mesh.userData.stretch ?? 1), grown, 1);
      const fresh = 1-THREE.MathUtils.smoothstep(mark.age,1,9);
      mark.mesh.material.opacity = (0.57+0.24*fresh)*spread*(1-i*0.14);
    }
  }

  clear() {
    for (const m of this.marks) {
      m.age = -1;
      m.mesh.visible = false;
    }
    this.spray.visible = false;
    this.spray.count = 0;
  }

  dispose() {
    this.spray.dispose();
    this.spray.geometry.dispose();
    this.spray.material.dispose();
    this.plane.dispose();
    this.map.dispose();
    for (const m of this.marks) m.mesh.material.dispose();
    this.group.clear();
  }
}
