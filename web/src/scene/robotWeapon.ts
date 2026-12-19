import * as T from "three";
import type { PieceKind } from "../core/types";
import type { Tools } from "./templar";
import { buildHand } from "./anatomy/hands";
import { handMatrix, placeHand } from "./anatomy/mount";

// Three finishes, one per atlas tile (anatomy/machined): "coat" is the dark
// ceramic-coated frame, "bare" is machined steel or brass, and "hull" is the
// robot's own painted shell plating (mapHull), so the gun reads as part of
// the same machine. Cyan parts are the energy cells and coils (unlit tint).
type Finish = "coat" | "bare" | "hull";
const GLOW = 0x00deff;

/** Guns carried in both hands: the left fist rides a foregrip (anatomy/supportGrip). */
export const twoHanded = (kind: PieceKind) => kind === "p" || kind === "b" || kind === "q";
/** The firing hand's wrist angle at the pistol grip (robots.ts). */
export const GUN_PITCH = 1.19;

/** The butt pad's centre in the grip frame (anatomy/supportGrip aims it). */
export const stockPad = (kind: PieceKind) => new T.Vector3(0, 0.089, (kind === "b" ? -0.225 : -0.175) - 0.004);

/**
 * The foregrip, in the grip frame: an angled grip under the handguard, raked
 * forward, as on a carbine with a vertical foregrip. The support fist closes
 * on it with the forearm rising into it from an elbow held low under the gun
 * and out to the figure's left (+X): the M4/M16 support-hand position.
 */
export function supportHold(kind: PieceKind) {
  const top = new T.Vector3(0, kind === "q" ? 0.066 : 0.072, kind === "b" ? 0.2 : kind === "q" ? 0.232 : 0.205);
  const axis = new T.Vector3(0, 1, -0.26).normalize();
  const length = 0.084;
  return {
    top, axis, length,
    centre: top.clone().addScaledVector(axis, -length*0.52),
    forearm: new T.Vector3(-0.42, 0.48, 0.77).normalize(),
  };
}

// Model in the grip frame. +Y runs up the handle, +Z points downrange.
// Parts travel as one with the fist, independent of the bicep and torso.
export function robotWeapon(add: Tools["add"], kind: PieceKind, side: number,
  grip: T.Vector3, pitch: number, trim: number, paint: number,
  frame?: { steel: number; iron: number }) {
  const iron = 0x3b4248, dark = 0x17191c, steel = 0x737d84, edge = 0xbac3c8, rubber = 0x111316;
  const bare = (c: number) => c === steel || c === edge || c === trim || c === 0xe6edef;
  const part = (g: T.BufferGeometry, c: number, x: number, y: number, z: number,
    finish: Finish = bare(c) ? "bare" : "coat", port = 6) => {
    g.userData.port = port;
    g.translate(x,y,z);
    // Painted plating takes the hull projection instead (armyFigures mapHull).
    if (c !== GLOW && finish !== "hull") {
      const p = g.getAttribute("position"), n = g.getAttribute("normal");
      const uv = new Float32Array(p.count*2), wear = new Float32Array(p.count);
      const honed = finish === "bare";
      for (let i=0;i<p.count;i++) {
        const px=p.getX(i), py=p.getY(i), pz=p.getZ(i);
        const along = kind==="n" ? py : pz;
        const across = kind==="n" ? pz : py;
        uv[2*i] = ((honed ? 3 : 2) + T.MathUtils.clamp(0.42 + along*0.92 + px*0.33,0.025,0.975))/4;
        uv[2*i+1] = across*3.9 + px*2.6;
        // Only the chamfers on the machined slabs show bare, polished edges.
        if (g.type==="ExtrudeGeometry") {
          const facing = Math.abs(n.getX(i));
          if (facing>0.12 && facing<0.95)
            wear[i] = (honed ? 0.1 : 0.17) + 0.06*Math.sin(320*along + 183*across);
        }
      }
      g.setAttribute("weaponUV",new T.BufferAttribute(uv,2));
      g.setAttribute("weaponWear",new T.BufferAttribute(wear,1));
    }
    add(g.rotateX(pitch),c,grip.x,grip.y,grip.z);
  };
  const block = (c: number, w: number, h: number, l: number, y: number, z: number, x=0, angle=0, finish?: Finish) =>
    part(new T.BoxGeometry(w,h,l).rotateX(angle),c,x,y,z,finish);
  const tube = (c: number, r: number, l: number, y: number, z: number, x=0, finish?: Finish) =>
    part(new T.CylinderGeometry(r,r,l,12).rotateX(Math.PI/2),c,x,y,z,finish);
  const axle = (c: number, r: number, w: number, y: number, z: number, x=0, finish?: Finish) =>
    part(new T.CylinderGeometry(r,r,w,16).rotateZ(Math.PI/2),c,x,y,z,finish);
  // Flat-faceted barrel shrouds and housings: each face keeps its own normal.
  const prism = (r: number, l: number, sides: number, front = r) => {
    const g = new T.CylinderGeometry(front,r,l,sides,1,false,Math.PI/sides).toNonIndexed();
    g.computeVertexNormals();
    return g;
  };
  const shroud = (c: number, r: number, l: number, y: number, z: number, sides=8, front=r, x=0, finish?: Finish) =>
    part(prism(r,l,sides,front).rotateX(Math.PI/2),c,x,y,z,finish);
  const coil = (c: number, r: number, t: number, y: number, z: number, x=0) =>
    part(new T.TorusGeometry(r,t,6,20),c,x,y,z,c===GLOW ? "coat" : "bare");
  // A rectangle in profile (z, y) with its four corners cut.
  const rect = (z0: number, y0: number, z1: number, y1: number, k=0.005) =>
    [[z0+k,y0],[z1-k,y0],[z1,y0+k],[z1,y1-k],[z1-k,y1],[z0+k,y1],[z0,y1-k],[z0,y0+k]];
  // A plate cut to a side profile, extruded across x with chamfered rims.
  function slab(c: number, w: number, points: number[][], x=0, finish?: Finish, holes: number[][][] = []) {
    const shape = new T.Shape(points.map(([z,y])=>new T.Vector2(z,y)));
    for (const hole of holes) shape.holes.push(new T.Path(hole.map(([z,y])=>new T.Vector2(z,y))));
    const bevel = Math.min(0.0022, w*0.3), depth = w - 2*bevel;
    const g = new T.ExtrudeGeometry(shape,{depth,curveSegments:4,bevelSegments:1,bevelSize:bevel,bevelThickness:bevel});
    part(g.translate(0,0,-depth/2).rotateY(-Math.PI/2),c,x,0,0,finish);
  }
  // Mirrored pair of slabs, e.g. the side shells either side of a receiver.
  const pair = (c: number, w: number, points: number[][], x: number, finish?: Finish) => {
    for (const d of [-1,1]) slab(c,w,points,d*x,finish);
  };
  const screw = (y: number, z: number, x: number) => axle(steel,0.0032,0.004,y,z,x);
  function muzzle(z: number, y: number, r: number, x=0) {
    tube(0x080b0d,r*0.92,0.002,y,z-0.001,x);
    tube(0x343039,r*1.015,0.009,y,z-0.005,x);
    part(new T.RingGeometry(r*0.73,r,16),edge,x,y,z,"bare",side<0 ? 5 : 6);
  }

  // The grip core inside the fist, ribbed and capped in brass.
  part(new T.CylinderGeometry(0.014,0.016,0.13,10),rubber,0,0,0);
  for (let j=-3;j<=3;j++) part(new T.CylinderGeometry(0.016,0.016,0.005,10),dark,0,j*0.014,0);
  for (const y of [-0.056,0.055]) part(new T.CylinderGeometry(0.02,0.02,0.012,10),trim,0,y,0);

  if (kind === "n") {
    // A segmented chain-saber and a shorter reverse-grip knife: stacked
    // armour plates on a dark core, each with a hooked tooth tipped in cyan
    // along the edge, a lit slit, and a honed edge strip with a light line.
    // A black guard with a forward prong, a D-shaped knuckle bow and an
    // angled pommel close the hilt.
    const knife = side>0, sign = knife ? -1 : 1;
    const sc = knife ? 0.78 : 1;
    const length = knife ? 0.242 : 0.447;
    const h = 0.029*sc, u0 = 0.098, top = 0.083 + length;
    const tipLength = knife ? 0.066 : 0.088, count = knife ? 4 : 6;
    const L = (top - tipLength - u0)/count, slant = 0.007*sc, gap = 0.0035;
    // A slight backward sweep toward the point.
    const bend = (u: number) => -0.02*sc*Math.max(0,(u-u0)/(top-u0))**2;
    // Profiles are written as (across, along) and placed on either side of the fist.
    const at = (pts: number[][]) => pts.map(([z,u]) => [z + bend(u), sign*u]);
    const armour = 0x8c949a;
    const plate = (c: number, w: number, pts: number[][], x=0, finish?: Finish) => slab(c,w,at(pts),x,finish);
    // Dark core under the plates, showing in the seams.
    const spine: number[][] = [], front: number[][] = [];
    for (let i=0;i<=8;i++) {
      const u = u0 - 0.008 + (top - 0.024 - u0 + 0.008)*i/8;
      spine.push([-h+0.004,u]);
      front.unshift([h-0.005,u]);
    }
    plate(dark,0.0075,[...spine,...front]);
    const tooth = (a: number, size: number) => {
      plate(iron,0.0088,[[h-0.004,a+0.022*size],[h+0.011*size,a+0.011*size],[h+0.009*size,a-0.0015],[h-0.004,a+0.002]]);
      plate(GLOW,0.0092,[[h+0.011*size,a+0.011*size],[h+0.023*size,a-0.009*size],[h+0.009*size,a-0.0015]]);
    };
    // The sharp edge runs lit, one run per plate, on a honed bevel.
    const edgeRun = (a: number, b: number) => {
      plate(0xe6edef,0.0062,[[h-0.004,a],[h+0.001,a+0.002],[h+0.001,b-0.002],[h-0.004,b]]);
      plate(GLOW,0.0032,[[h,a+0.002],[h+0.0055,a+0.005],[h+0.0055,b-0.005],[h,b-0.002]]);
    };
    for (let i=0;i<count;i++) {
      const a = u0 + i*L, b = a + L - gap;
      plate(armour,0.011,[[-h-0.005*sc,a+slant],[-h+0.001,b+slant],[h-0.007,b-slant],[h-0.001,b-slant-0.008],
        [h-0.001,a-slant+0.006],[h-0.005,a-slant]],0,"coat");
      edgeRun(a-slant+0.007,b-slant-0.009);
      tooth(a-slant,sc);
      const mid = (a+b)/2;
      for (const d of [-1,1]) {
        block(GLOW,0.0012,0.017*sc,0.0034,sign*(mid+slant*0.4),-h*0.42+bend(mid),d*0.0061,sign*0.3);
        if (i%2===0) screw(sign*(a+L*0.24+slant),-h*0.62+bend(a),d*0.0064);
      }
    }
    // The point: a beaked end plate hooking forward over the edge.
    const a = u0 + count*L, beak = a + (top-a)*0.42;
    plate(armour,0.011,[[-h-0.005*sc,a+slant],[-h+0.004,top-0.03*sc],[-h+0.013*sc,top],[-0.003,top-0.011*sc],
      [h*0.55,top-0.012*sc],[h+0.016*sc,beak+0.004],[h-0.001,beak-0.004],[h-0.001,a-slant+0.006],[h-0.005,a-slant]],0,"coat");
    plate(GLOW,0.0094,[[h+0.006*sc,beak+0.006],[h+0.028*sc,beak-0.014*sc],[h+0.003,beak-0.006]]);
    edgeRun(a-slant+0.007,beak-0.008);
    tooth(a-slant,sc);
    for (const d of [-1,1]) {
      block(GLOW,0.0012,0.02*sc,0.0034,sign*(a+(top-a)*0.45),-h*0.4+bend(a),d*0.0061,sign*0.3);
      screw(sign*(top-0.03*sc),-h*0.45+bend(top),d*0.0064);
    }
    // Guard: a black block with a forward prong lit at its tip.
    plate(dark,0.026,[[-0.036*sc,0.058],[-0.04*sc,0.082],[-0.031*sc,0.098],[0.016*sc,0.1],[0.03*sc,0.112],
      [0.034*sc,0.1],[0.05*sc,0.091],[0.052*sc,0.068],[0.043*sc,0.057]]);
    plate(GLOW,0.0094,[[0.026*sc,0.104],[0.035*sc,0.122],[0.039*sc,0.098]]);
    for (const d of [-1,1]) {
      const x = d*0.0134;
      part(new T.TorusGeometry(0.0058*sc,0.0011,6,18).rotateY(Math.PI/2),0xe6edef,x,sign*0.077,-0.017*sc);
      block(GLOW,0.0012,0.0026,0.0026,sign*0.077,-0.017*sc,x);
      for (const y of [0.081,0.074]) block(0xe6edef,0.0012,0.0017,0.009*sc,sign*y,0.006*sc,x);
      block(0xe6edef,0.0012,0.0125,0.0019,sign*0.0775,0.016*sc,x);
      block(GLOW,0.0012,0.004,0.004,sign*0.064,0.034*sc,x);
    }
    // D-shaped knuckle bow from the guard to the pommel on the edge side.
    plate(dark,0.012,[[0.044*sc,0.06],[0.06*sc,0.05],[0.064*sc,0.012],[0.058*sc,-0.036],[0.044*sc,-0.068],[0.024*sc,-0.088],
      [0.016*sc,-0.077],[0.033*sc,-0.06],[0.046*sc,-0.032],[0.051*sc,0.012],[0.048*sc,0.046]]);
    for (const d of [-1,1]) for (const y of [0.022,-0.004,-0.03])
      block(GLOW,0.0012,0.0036,0.0036,sign*y,0.0575*sc,d*0.0065);
    // Angled pommel with a cyan strip.
    plate(dark,0.022,[[-0.022*sc,-0.062],[0.026*sc,-0.07],[0.031*sc,-0.09],[-0.004*sc,-0.096],[-0.024*sc,-0.08]]);
    for (const d of [-1,1]) block(GLOW,0.0012,0.012,0.0042,sign*-0.084,0.006*sc,d*0.0115,sign*-0.35);
    return;
  }

  const royal = kind==="k", launcher = kind==="q", marksman = kind==="b", rifle = !royal && !launcher;
  if (frame && side < 0 && twoHanded(kind)) {
    // The foregrip and the support fist closed on it, both rigid with the
    // gun. The fist's wrist coupling (port 7) is where the left forearm meets
    // it in every clip (anatomy/supportGrip).
    const hold = supportHold(kind), up = new T.Vector3(0,1,0);
    const along = new T.Quaternion().setFromUnitVectors(up,hold.axis);
    const mid = hold.top.clone().addScaledVector(hold.axis,-hold.length/2);
    part(prism(0.0125,hold.length,8).applyQuaternion(along),iron,mid.x,mid.y,mid.z);
    for (const t of [0.3,0.55,0.8]) {
      const at = hold.top.clone().addScaledVector(hold.axis,-hold.length*t);
      part(prism(0.0133,0.004,8).applyQuaternion(along),dark,at.x,at.y,at.z);
    }
    const foot = hold.top.clone().addScaledVector(hold.axis,-hold.length-0.003);
    part(prism(0.0145,0.008,8,0.0125).applyQuaternion(along),steel,foot.x,foot.y,foot.z);
    block(dark,0.022,0.01,0.04,hold.top.y+0.002,hold.top.z+0.004);
    const hand = buildHand("mech",{ kind: "grip", radius: 0.0125 },1,0.125);
    for (const p of hand.parts) p.geometry.scale(1,1.15,1.08);
    hand.wrist.y *= 1.15;
    hand.wrist.z *= 1.08;
    placeHand(hand,handMatrix(1,hold.centre,hold.axis,hold.forearm));
    for (const p of hand.parts) part(p.geometry,p.role === "joint" ? frame.iron : frame.steel,0,0,0,"hull");
    const cuff = new T.CylinderGeometry(0.03,0.033,0.022,12)
      .applyQuaternion(new T.Quaternion().setFromUnitVectors(up,hold.forearm));
    const at = hand.wrist.clone().addScaledVector(hold.forearm,-0.006);
    part(cuff,frame.iron,at.x,at.y,at.z,"hull",7);
  }
  // One monolithic receiver: a raked nose, an angled underside and a flat
  // top. The wrist sits behind and below it, clear of the open stock.
  slab(iron,0.04,[[-0.062,0.046],[-0.022,0.036],[0.088,0.036],[0.15,0.06],[0.158,0.086],
    [0.15,0.118],[0.02,0.122],[-0.05,0.122],[-0.064,0.11]]);
  // Finger guard in front of the fist.
  slab(dark,0.009,[[0.004,0.04],[0.07,0.04],[0.064,-0.002],[0.008,-0.002]],0,undefined,
    [[[0.016,0.032],[0.056,0.032],[0.053,0.007],[0.017,0.007]]]);
  // Painted shell panels in the robot's livery, split by a panel line.
  pair(paint,0.006,[[-0.046,0.09],[-0.032,0.077],[0.05,0.077],[0.05,0.124],[-0.032,0.124],[-0.046,0.112]],0.0225,"hull");
  pair(paint,0.006,[[0.056,0.077],[0.082,0.077],[0.126,0.091],[0.142,0.11],[0.13,0.124],[0.056,0.124]],0.0225,"hull");
  for (const d of [-1,1]) {
    // A status slit and hex screws on each side shell (the rifles carry a
    // readout panel instead, below).
    if (!rifle) block(GLOW,0.0015,0.0035,0.034,0.101,0.012,d*0.0268);
    for (const [y,z] of [[0.115,-0.03],[0.085,0.036],[0.115,0.07],[0.085,0.12]]) screw(y,z,d*0.0262);
  }
  // Flat-top rail with cross slots. On the rifles it starts ahead of the
  // energy-cell rack set into the top of the receiver.
  const railFrom = rifle ? 0.044 : -0.05;
  slab(dark,0.022,rect(railFrom,0.122,0.15,0.132,0.003));
  for (let j=0;j<11;j++) if (-0.042+j*0.018 > railFrom+0.01) block(iron,0.024,0.004,0.006,0.134,-0.042+j*0.018);
  if (rifle) {
    // Energy-cell rack: five lit capsules standing in a slotted steel cage,
    // capped top and bottom, seen through windows down each side.
    const cell = (j: number) => -0.026 + j*0.012;
    const windows = [0,1,2,3,4].map((j) => rect(cell(j)-0.0048,0.125,cell(j)+0.0048,0.14,0.0015));
    for (const d of [-1,1]) slab(iron,0.004,rect(-0.037,0.118,0.033,0.144,0.004),d*0.0125,"coat",windows);
    block(dark,0.021,0.006,0.068,0.121,-0.002);
    for (let j=0;j<5;j++) {
      part(new T.CapsuleGeometry(0.0042,0.011,3,10),GLOW,0,0.131,cell(j));
      for (const y of [0.1235,0.1405]) part(new T.CylinderGeometry(0.0053,0.0053,0.003,10),steel,0,y,cell(j));
    }
    // Readout panel on the right-hand shell: a small screen in a dark bezel
    // with lit lines and a bar graph, three function buttons and status lamps.
    const x = -0.0265;
    if (marksman) {
      block(dark,0.002,0.021,0.038,0.104,-0.009,x);
      block(0x0b2a30,0.001,0.016,0.032,0.104,-0.009,x-0.0015);
      block(GLOW,0.0008,0.0022,0.019,0.1085,-0.0155,x-0.0024);
      block(GLOW,0.0008,0.0022,0.011,0.1035,-0.0195,x-0.0024);
      for (let j=0;j<4;j++) block(GLOW,0.0008,0.003+j*0.002,0.0022,0.0985+j*0.001,0.0005+j*0.0034,x-0.0024);
      for (let j=0;j<3;j++) axle(edge,0.0022,0.003,0.0875,-0.02+j*0.01,x-0.0005);
    }
    for (let j=0;j<3;j++) {
      const c = j===2 ? trim : GLOW;
      if (marksman) block(c,0.0012,0.0032,0.0032,0.111-j*0.0075,0.02,x+0.0003);
      else block(c,0.0012,0.0035,0.0062,0.101,-0.006+j*0.01,x+0.0003);
    }
  }

  if (launcher) {
    // Skeletal stock: an open frame with a rubber butt pad and a steel spine.
    const back = -0.175;
    slab(iron,0.03,[[back,0.05],[back,0.128],[back+0.03,0.13],[-0.05,0.12],[-0.05,0.09],
      [back+0.05,0.072],[back+0.03,0.05]],0,undefined,
      [[[back+0.022,0.064],[back+0.045,0.08],[-0.07,0.098],[-0.07,0.112],[back+0.022,0.112]]]);
    // The butt pad (port 9) is what the firing arm sets in the shoulder.
    part(new T.BoxGeometry(0.034,0.084,0.012),rubber,0,0.089,back-0.004,"coat",9);
    tube(steel,0.006,-back-0.05,0.134,(back-0.04)/2);
    for (const d of [-1,1]) block(GLOW,0.0015,0.004,0.03,0.118,back+0.06,d*0.0158);
  } else if (rifle) {
    const back = marksman ? -0.225 : -0.175;
    if (marksman) {
      // Compact stock bored with three graduated round lightening holes,
      // a painted cheek rest and a hazard-striped strip beside the pad.
      const bore = (z: number, y: number, r: number) =>
        Array.from({ length: 16 }, (_, i) => [z + r*Math.cos(i*Math.PI/8), y + r*Math.sin(i*Math.PI/8)]);
      slab(iron,0.03,[[back,0.048],[back,0.13],[back+0.02,0.134],[-0.05,0.126],[-0.05,0.086],
        [back+0.06,0.062],[back+0.026,0.048]],0,undefined,
        [bore(back+0.041,0.093,0.019),bore(back+0.085,0.098,0.0145),bore(back+0.122,0.102,0.011)]);
      slab(paint,0.034,[[back+0.04,0.13],[-0.07,0.124],[-0.082,0.138],[back+0.05,0.146]],0,"hull");
      const x = -0.0156;
      block(trim,0.0012,0.052,0.014,0.092,back+0.011,x);
      for (let j=0;j<4;j++) {
        const y = 0.068 + j*0.012;
        slab(dark,0.0008,[[back+0.004,y],[back+0.018,y+0.006],[back+0.018,y+0.0115],[back+0.004,y+0.0055]],x-0.001);
      }
    } else {
      // Skeletal stock: a triangulated frame (a diagonal strut between two
      // open bays), a steel spine and a lit strip down the butt post.
      slab(iron,0.03,[[back,0.046],[back,0.13],[back+0.025,0.134],[-0.05,0.124],[-0.05,0.092],
        [back+0.06,0.064],[back+0.035,0.046]],0,undefined,
        [[[back+0.012,0.078],[back+0.012,0.12],[back+0.09,0.12]],
         [[back+0.053,0.074],[-0.068,0.097],[-0.068,0.113],[back+0.053,0.086]]]);
      tube(steel,0.006,-back-0.05,0.134,(back-0.04)/2);
      for (const d of [-1,1]) block(GLOW,0.0015,0.03,0.004,0.1,back+0.006,d*0.0158);
    }
    // The butt pad (port 9) is what the firing arm sets in the shoulder.
    part(new T.BoxGeometry(0.034,0.084,0.012),rubber,0,0.089,back-0.004,"coat",9);
  }

  if (launcher || royal) {
    // Octagonal drum: dark frame plates with painted inserts between
    // panel lines, glowing indexing rings and chamber mouths on each end.
    const drum = launcher ? 0.083 : 0.058, dy = 0.058, dz = 0.137, wide = 0.092;
    axle(dark,drum*0.9,wide*0.96,dy,dz);
    for (let j=0;j<8;j++) {
      const a=j*Math.PI/4, r=drum*0.92, s=2*drum*Math.tan(Math.PI/8);
      block(iron,wide,0.012,s,dy+r*Math.cos(a),dz+r*Math.sin(a),0,a);
      block(paint,wide*0.78,0.004,s*0.7,dy+(r+0.007)*Math.cos(a),dz+(r+0.007)*Math.sin(a),0,a,"hull");
    }
    for (const d of [-1,1]) {
      axle(iron,drum*0.86,0.008,dy,dz,d*0.049);
      axle(steel,drum*0.36,0.014,dy,dz,d*0.052);
      axle(trim,drum*0.18,0.008,dy,dz,d*0.06);
      part(new T.TorusGeometry(drum*0.56,0.0028,5,24).rotateY(Math.PI/2),GLOW,d*0.054,dy,dz);
      for (let j=0;j<8;j++) {
        const a=j*Math.PI/4+Math.PI/8;
        axle(0x07090b,drum*0.12,0.004,dy+drum*0.72*Math.sin(a),dz+drum*0.72*Math.cos(a),d*0.053);
      }
    }
    if (launcher) {
      // A heavy octagonal bore with clamp bands, painted cheek panels, top
      // vents and a raked blast face. The chamber glows behind it.
      coil(GLOW,0.04,0.003,0.11,0.176);
      shroud(iron,0.046,0.17,0.11,0.255);
      for (const z of [0.188,0.306]) shroud(steel,0.0505,0.014,0.11,z);
      pair(paint,0.006,rect(0.2,0.088,0.294,0.132,0.008),0.043,"hull");
      for (let j=0;j<4;j++) block(dark,0.026,0.004,0.009,0.156,0.214+j*0.022);
      shroud(steel,0.052,0.022,0.11,0.326,8,0.043);
      muzzle(0.338,0.11,0.04);
      // Carry rail and leaf sight.
      block(steel,0.024,0.014,0.116,0.157,0.173);
      for (const z of [0.142,0.202]) block(iron,0.02,0.023,0.016,0.143,z);
      slab(iron,0.012,[[0.262,0.156],[0.284,0.156],[0.28,0.206],[0.266,0.206]]);
      block(GLOW,0.004,0.004,0.004,0.21,0.273);
    } else {
      // Rotary cannon: a finned motor housing with painted cheeks, six
      // barrels through two hex clamp plates, and a glowing spindle core.
      shroud(iron,0.064,0.096,0.102,0.15);
      for (let j=0;j<4;j++) shroud(steel,0.069,0.004,0.102,0.112+j*0.014);
      pair(paint,0.006,rect(0.158,0.068,0.198,0.136,0.007),0.06,"hull");
      shroud(iron,0.058,0.012,0.102,0.205,6);
      tube(dark,0.012,0.2,0.102,0.295);
      for (let i=0;i<6;i++) {
        const a=i*Math.PI/3, x=0.038*Math.cos(a), y=0.102+0.038*Math.sin(a);
        part(new T.CylinderGeometry(0.0115,0.0115,0.185,10).rotateX(Math.PI/2),steel,x,y,0.3);
        muzzle(0.392,y,0.0115,x);
      }
      for (const z of [0.262,0.364]) shroud(iron,0.056,0.012,0.102,z,6);
      shroud(trim,0.06,0.006,0.102,0.371,6);
      tube(GLOW,0.0085,0.003,0.102,0.394);
      // Angular carry handle over the housing.
      slab(iron,0.012,[[0.06,0.152],[0.09,0.188],[0.2,0.188],[0.226,0.164],[0.21,0.152],
        [0.19,0.17],[0.1,0.17],[0.08,0.152]]);
      for (let j=0;j<6;j++) block(steel,0.04,0.004,0.006,0.182,0.07+j*0.012);
    }
    return;
  }

  // Coil carbine and rail rifle: an open coil section between two rails,
  // a raked box magazine with a lit base, and a vented muzzle block with a
  // slim barrel tip.
  const end = marksman ? 0.5 : 0.362, y0 = 0.104, white = 0xe6edef;
  // Magazine: a magwell collar under the receiver, then a raked, ribbed box
  // with a white stripe band and a steel base plate lit along each side.
  const mz = (y: number) => 0.09 + (0.03-y)*0.21;
  slab(iron,0.032,[[0.082,0.026],[0.144,0.026],[0.148,0.032],[0.148,0.056],[0.088,0.04],[0.082,0.034]]);
  slab(dark,0.026,[[mz(0.028),0.028],[mz(0.028)+0.046,0.028],[mz(-0.046)+0.046,-0.046],[mz(-0.046),-0.046]]);
  slab(white,0.0272,[[mz(0.01),0.01],[mz(0.01)+0.046,0.01],[mz(0.002)+0.046,0.002],[mz(0.002),0.002]]);
  for (const y of [-0.014,-0.025,-0.036]) block(iron,0.0284,0.0022,0.038,y,mz(y)+0.023);
  slab(steel,0.03,[[mz(-0.045)-0.003,-0.045],[mz(-0.045)+0.05,-0.045],[mz(-0.059)+0.05,-0.059],[mz(-0.059)-0.001,-0.059]]);
  for (const d of [-1,1]) block(GLOW,0.0012,0.0034,0.042,-0.052,mz(-0.052)+0.024,d*0.016);
  tube(steel,0.009,end-0.15,y0,(end+0.15)/2);
  slab(iron,0.026,[[0.13,0.122],[end-0.048,0.122],[end-0.04,0.128],[end-0.048,0.136],[0.14,0.136]]);
  slab(iron,0.02,[[0.13,0.07],[end-0.048,0.07],[end-0.04,0.076],[end-0.048,0.082],[0.15,0.082]]);
  const first = 0.172, last = marksman ? 0.322 : end-0.07, count = Math.round((last-first)/0.025);
  for (let j=0;j<=count;j++) {
    const z = first + (last-first)*j/count;
    coil(trim,0.0165,0.0052,y0,z);
    if (j<count) coil(GLOW,0.0118,0.0022,y0,z+(last-first)/count/2);
  }
  for (let j=0;j<(marksman ? 6 : 9);j++) block(steel,0.03,0.012,0.003,0.143,0.17+j*0.014);
  // Muzzle block: octagonal, vented on the sides, a white band, steel crown,
  // and a slim barrel tip with a lit collar and its own crowned muzzle.
  shroud(iron,0.025,0.052,y0,end-0.034);
  for (const d of [-1,1]) for (let j=0;j<3;j++) block(dark,0.004,0.018,0.006,y0,end-0.05+j*0.013,d*0.0225);
  shroud(white,0.0262,0.004,y0,end-0.0145);
  shroud(steel,0.021,0.01,y0,end-0.004,8,0.018);
  tube(dark,0.0088,0.006,y0,end+0.003);
  coil(GLOW,0.0072,0.0012,y0,end+0.0068);
  tube(steel,0.0052,0.03,y0,end+0.016);
  shroud(steel,0.0075,0.008,y0,end+0.031,8,0.0066);
  muzzle(end+0.0352,y0,0.0064);

  if (marksman) {
    // Ribbed handguard over the forward barrel: a livery sleeve with raised
    // dark ribs, closed by white bands.
    shroud(paint,0.021,0.108,y0,0.384,8,0.021,0,"hull");
    for (let j=0;j<7;j++) shroud(dark,0.0232,0.0048,y0,0.343+j*0.0137);
    for (const z of [0.3315,0.4365]) shroud(white,0.0238,0.004,y0,z);
    // Digital optic: a chamfered box camera on two rail clamps, a front lens
    // in an octagonal bezel, a rear display face in a rubber hood, painted
    // cheeks with a stencilled ID, a white band and top buttons.
    for (const z of [0.064,0.124]) slab(steel,0.016,rect(z-0.009,0.13,z+0.009,0.152,0.003));
    block(steel,0.004,0.009,0.012,0.141,0.124,0.0108);
    const oy = 0.176;
    slab(iron,0.036,[[-0.004,0.158],[0.004,0.152],[0.14,0.152],[0.148,0.158],[0.148,0.194],[0.14,0.2],
      [0.012,0.2],[-0.004,0.192]]);
    pair(paint,0.004,rect(0.022,0.16,0.118,0.192,0.006),0.0185,"hull");
    block(white,0.0405,0.0545,0.005,oy,0.132);
    shroud(iron,0.017,0.02,oy,0.158,8,0.0172);
    coil(edge,0.0145,0.0016,oy,0.1682);
    tube(0x0b2a30,0.0135,0.002,oy,0.168);
    coil(GLOW,0.0095,0.0011,oy,0.1695);
    for (const [w,h,y,x] of [[0.034,0.004,0.198,0],[0.034,0.004,0.154,0],[0.004,0.044,oy,0.016],[0.004,0.044,oy,-0.016]])
      block(rubber,w,h,0.01,y,-0.0105,x);
    block(GLOW,0.026,0.032,0.0012,oy,-0.0068);
    block(dark,0.016,0.0012,0.0008,oy,-0.0078);
    block(dark,0.0012,0.016,0.0008,oy,-0.0078);
    for (const z of [0.03,0.044]) part(new T.CylinderGeometry(0.0026,0.0026,0.003,10),edge,0,0.2032,z);
    block(GLOW,0.004,0.0012,0.004,0.2026,0.058);
    axle(trim,0.0068,0.006,oy,0.07,0.0222);
    stencil("b-07",dark,-0.0209,oy,0.036,0.011);
    // Folded bipod under the rail.
    for (const d of [-1,1]) block(steel,0.004,0.005,0.15,0.064,end-0.16,d*0.008);
    block(dark,0.024,0.01,0.016,0.068,end-0.08);
  } else {
    // Carry handle: a chamfered loop over the cell rack, ribbed on top.
    slab(iron,0.011,[[-0.051,0.12],[-0.039,0.12],[-0.034,0.149],[0.031,0.149],[0.036,0.12],[0.048,0.12],
      [0.043,0.156],[0.035,0.162],[-0.037,0.162],[-0.046,0.156]]);
    for (let j=0;j<5;j++) block(dark,0.0118,0.0014,0.004,0.1648,-0.02+j*0.01);
    // Holographic sight ahead of it: a steel hood over a cyan lens.
    block(dark,0.02,0.016,0.04,0.141,0.1);
    for (const d of [-1,1]) slab(iron,0.003,[[0.084,0.149],[0.12,0.149],[0.116,0.18],[0.09,0.18]],d*0.0115);
    block(iron,0.026,0.004,0.036,0.182,0.102);
    block(GLOW,0.019,0.024,0.0015,0.165,0.096,0,0.12);
  }

  // A tiny ID in seven-segment strokes on a side face at x, reading toward +z.
  function stencil(text: string, c: number, x: number, y: number, z: number, h: number) {
    const glyphs: Record<string, string> = { "0": "abcdef", "7": "abc", "b": "cdefg", "-": "g" };
    const w = h*0.55, t = h*0.15;
    const at: Record<string, [number, number, boolean]> = { a: [h/2,0,true], g: [0,0,true], d: [-h/2,0,true],
      b: [h/4,w/2,false], c: [-h/4,w/2,false], e: [-h/4,-w/2,false], f: [h/4,-w/2,false] };
    for (const ch of text) {
      for (const s of glyphs[ch] ?? "") {
        const [dy, dz, across] = at[s];
        if (across) block(c,0.0008,t,w+t,y+dy,z+dz,x);
        else block(c,0.0008,h/2+t,t,y+dy,z+dz,x);
      }
      z += w*1.75;
    }
  }
}

