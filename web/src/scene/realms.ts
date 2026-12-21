import * as T from "three";
import { fieldstone } from "./stone";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { isRealm, type ArenaLook, type RealmId } from "./arena";

type XYZ = [number,number,number];
const V = (x:number,y:number,z:number) => new T.Vector3(x,y,z);
const iron = 0x272830, gold = 0xbb8546, stone = 0x696078;
const floor = -0.32;

// Static architecture is baked into vertex-coloured batches per camera sector.
// Keep built maps detached while inactive. Yield between sectors on first use,
// so a second selection can supersede the pending one before the scene swaps.
export class RealmOverlay {
  readonly group = new T.Group();
  private readonly cache = new Map<RealmId, RealmScene>();
  private current?: RealmScene;

  private get(id: RealmId) {
    let scene = this.cache.get(id);
    if (!scene) {
      scene = new RealmScene(id);
      this.cache.set(id, scene);
    }
    return scene;
  }

  async prepare(id: ArenaLook["id"], cancelled: () => boolean) {
    if (!isRealm(id)) return;
    const scene = this.get(id);
    while (!cancelled() && !scene.advance(6)) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
    return scene.group;
  }

  applyArena(look: ArenaLook) {
    this.group.clear();
    this.current = isRealm(look.id) ? this.get(look.id) : undefined;
    this.group.visible = !!this.current;
    if (this.current) {
      this.current.advance(Infinity);
      this.group.add(this.current.group);
    }
  }

  update(delta: number, camera: T.Camera) {
    this.current?.update(delta, camera);
  }

  dispose() {
    for (const scene of this.cache.values()) scene.dispose();
    this.cache.clear();
    this.group.clear();
    this.current = undefined;
  }
}

class RealmScene {
  readonly group = new T.Group();
  private ticks: ((time:number)=>void)[] = [];
  private sectors: { group:T.Group; x:number; z:number }[] = [];
  private time = 0;

  private pending?: Generator<void>;
  constructor(id: RealmId) {
    this.pending = this.build(id);
  }

  advance(budget: number) {
    const end = performance.now() + budget;
    while (this.pending) {
      if (this.pending.next().done) this.pending = undefined;
      else if (performance.now() >= end) return false;
    }
    return true;
  }

  update(delta:number,camera:T.Camera) {
    if (!this.group.visible) return;
    this.time += delta;
    for (const tick of this.ticks) tick(this.time);
    const {x,z} = camera.position;
    for (const s of this.sectors) {
      // Drop foreground walls when orbiting through them.
      s.group.visible = x*s.x + z*s.z < 0.45 * (s.x*s.x + s.z*s.z);
    }
  }

  dispose() {
    const resources = new Set<{dispose():void}>();
    this.group.traverse(obj=>{
      if(obj instanceof T.Mesh || obj instanceof T.Sprite){
        if(obj instanceof T.Mesh) resources.add(obj.geometry);
        resources.add(obj.material);
        if(obj.material.map) resources.add(obj.material.map);
        if(obj.material.normalMap) resources.add(obj.material.normalMap);
      }
    });
    resources.forEach(r=>r.dispose());
    this.group.clear();
    this.ticks = [];
    this.sectors = [];
  }

  private *build(id:RealmId): Generator<void> {
    let seed = 123;
    const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const lit = new T.MeshStandardMaterial({vertexColors:true, roughness:0.83});
    const bright = new T.MeshBasicMaterial({vertexColors:true});
    let group = this.group;
    const city=id==="machine", castle=id==="arcane";
    const loader = new T.TextureLoader();
    const surface = (name:string, scale:number, normalStrength:number, roughness:number) => {
      const load = (channel:string) => {
        const tex=loader.load(import.meta.env.BASE_URL+"realms/"+name+"-"+channel+".jpg");
        tex.wrapS=tex.wrapT=T.RepeatWrapping;
        tex.repeat.set(1/scale,1/scale);
        tex.anisotropy=4;
        return tex;
      };
      const map=load("Diffuse");
      map.colorSpace=T.SRGBColorSpace;
      return new T.MeshStandardMaterial({map,normalMap:load("nor_gl"),vertexColors:true,
        normalScale:new T.Vector2(normalStrength,normalStrength),roughness});
    };
    const structure=city?surface("rusty_metal_02",2.6,.58,.61):
      castle?surface("castle_brick_01",3.8,.55,.77):surface("bark_brown_02",2.4,.86,.84);
    const carpet=castle?surface("quatrefoil_jacquard_fabric",1.7,.45,.91):null;
    if(carpet) carpet.side=T.DoubleSide;
    const ground=city?surface("asphalt_02",4.2,.7,.74):
      castle?surface("stone_floor",5.4,.62,.64):surface("mossy_rock",2.5,.82,.62);
    if(city) structure.metalness=.26;
    const batches = new Map<T.Material,T.BufferGeometry[]>();
    const flush = () => {
      for(const [mat,parts] of batches){
        const mesh = new T.Mesh(mergeGeometries(parts),mat);
        mesh.receiveShadow = mat === lit;
        group.add(mesh);
        parts.forEach(g=>g.dispose());
      }
      batches.clear();
    };
    const sector = (x:number,z:number,angle=0,hide=true) => {
      flush();
      group = new T.Group();
      this.group.add(group);
      group.position.set(x,0,z);
      group.rotation.y = angle;
      if(hide) this.sectors.push({group,x,z});
    };
    function add(g:T.BufferGeometry,color:number,mat:T.Material=lit){
      const geo = g.index ? g.toNonIndexed() : g;
      // Project in scene units to keep block courses aligned across adjacent meshes.
      const {position,normal}=geo.attributes;
      const uv=new Float32Array(position.count*2);
      for(let i=0;i<position.count;i++){
        const nx=Math.abs(normal.getX(i)),ny=Math.abs(normal.getY(i)),nz=Math.abs(normal.getZ(i));
        uv[2*i]=nx>ny && nx>nz ? position.getZ(i) : position.getX(i);
        uv[2*i+1]=ny>nx && ny>nz ? -position.getZ(i) : position.getY(i);
      }
      geo.setAttribute("uv",new T.BufferAttribute(uv,2));
      if(mat===lit){
        if(city && [iron,0x763729,0x585d5f,0x231f24,0x937150,0x9f6234].includes(color)){
          mat=structure;
          color=color===iron?0x8f959b:color===0x231f24?0x73747a:color===0x763729?0x965545:0x858581;
        } else if(castle && [stone,0x3e3548].includes(color)){
          mat=structure;
          color=color===stone?0xd0c5bc:0x887f90;
        } else if(color===0x201e1b){
          mat=structure;
          color=0xb5bcb1;
        }
      }
      const tint = new T.Color(color);
      const rgb = new Float32Array(geo.attributes.position.count*3);
      for(let i=0;i<rgb.length;i+=3){
        const shade=geo.attributes.color?.getX(i/3) ?? 1;
        rgb[i]=tint.r*shade;rgb[i+1]=tint.g*shade;rgb[i+2]=tint.b*shade;
      }
      geo.setAttribute("color",new T.BufferAttribute(rgb,3));
      if(!batches.has(mat)) batches.set(mat,[]);
      batches.get(mat)!.push(geo);
    }
    const box = (x:number,y:number,z:number,w:number,h:number,d:number,c:number,a=0,m=lit as T.Material) =>
      add(new T.BoxGeometry(w,h,d).rotateZ(a).translate(x,y,z),c,m);
    const orb = (x:number,y:number,z:number,w:number,h:number,d:number,c:number,m=lit as T.Material) =>
      add(new T.SphereGeometry(1,12,8).scale(w,h,d).translate(x,y,z),c,m);
    function rod(a:XYZ,b:XYZ,r:number,c:number,end=r,n=8) {
      const v=V(...b).sub(V(...a));
      const mid=V(...a).lerp(V(...b),0.5);
      add(new T.CylinderGeometry(end,r,v.length(),n)
        .applyQuaternion(new T.Quaternion().setFromUnitVectors(V(0,1,0),v.normalize()))
        .translate(mid.x,mid.y,mid.z),c);
    }
    const texture = () => {
      const canvas=document.createElement("canvas");
      canvas.width=canvas.height=128;
      const ctx=canvas.getContext("2d")!;
      const grad=ctx.createRadialGradient(64,64,0,64,64,64);
      grad.addColorStop(0,"white");grad.addColorStop(0.36,"#ffffff77");grad.addColorStop(1,"#ffffff00");
      ctx.fillStyle=grad;ctx.fillRect(0,0,128,128);
      const tex=new T.CanvasTexture(canvas);tex.colorSpace=T.SRGBColorSpace;return tex;
    };
    const soft=texture();
    const sprite=(x:number,y:number,z:number,w:number,h:number,c:number,opacity:number,glow=true,map=soft)=>{
      const mat=new T.SpriteMaterial({map,color:c,transparent:true,opacity,depthWrite:false,
        blending:glow?T.AdditiveBlending:T.NormalBlending});
      const s=new T.Sprite(mat);s.position.set(x,y,z);s.scale.set(w,h,1);group.add(s);return s;
    };
    function pool(x:number,z:number,width:number,length:number,color=0x000000,y=floor+.012){
      const mesh=new T.Mesh(new T.PlaneGeometry(width,length),new T.MeshBasicMaterial({
        color,map:soft,transparent:true,depthWrite:false,opacity:.86,
        blending:color?T.AdditiveBlending:T.NormalBlending}));
      mesh.rotation.x=-Math.PI/2;mesh.position.set(x,y,z);group.add(mesh);
    }
    // Animate turbulent density within the flame instead of scaling a rigid outline.
    const clock={value:0};
    if(city || castle) this.ticks.push(t=>{clock.value=t});
    const fire=(x:number,y:number,z:number,size:number)=>{
      const phase=rand()*12;
      const f=sprite(x,y+size*.36,z,size*.93,size,0xffffff,city ? .78 : 1,true,soft);
      f.material.onBeforeCompile=shader=>{
        shader.uniforms.burnTime=clock;
        shader.uniforms.seed={value:phase};
        shader.fragmentShader=`
          uniform float burnTime, seed;
          float hashFire(vec2 p){
            vec3 a=fract(p.xyx*vec3(.1031,.103,.0973));
            a+=dot(a,a.yzx+33.33);
            return fract((a.x+a.y)*a.z);
          }
          float flameNoise(vec2 p){
            vec2 i=floor(p), f=fract(p);
            f=f*f*(3.-2.*f);
            return mix(mix(hashFire(i),hashFire(i+vec2(1,0)),f.x),
                       mix(hashFire(i+vec2(0,1)),hashFire(i+1.),f.x),f.y);
          }
        `+shader.fragmentShader.replace("#include <map_fragment>",`
          vec2 p=vMapUv;
          float h=p.y;
          float t=burnTime*2.3+seed;
          vec2 q=vec2(p.x*5.+seed,h*3.1-t);
          q.x+=.78*sin(q.y*1.4+seed)*h+.46*flameNoise(q*1.3);
          float n=flameNoise(q)*.43+flameNoise(q*2.2+vec2(t*.27,0.))*.29+
            flameNoise(q*5.)*.18+flameNoise(q*10.4)*.1;
          float x=p.x-.5+(flameNoise(q*.65)-.5)*h*.46;
          float density=1.-h*1.16-abs(x)*2.6+(n-.54)*1.72;
          float edge=smoothstep(.0,.17,h)*(1.-smoothstep(.78,1.,h))*
                     (1.-smoothstep(.33,.49,abs(p.x-.5)));
          diffuseColor.rgb=mix(vec3(1.,.045,.003),vec3(1.,.45,.017),smoothstep(.05,.52,density));
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(1.,.94,.56),smoothstep(.48,.88,density));
          diffuseColor.a*=edge*smoothstep(.055,.33,density);
        `);
      };
      const halo=sprite(x,y+size*.27,z,size*1.8,size*1.8,0xff580c,.46);
      this.ticks.push(t=>{
        const k=Math.sin(phase+t*9)+.5*Math.sin(phase*3+t*14);
        halo.material.opacity=(city ? .20 : .36)+k*.08;
      });
    };
    if(city || castle){
      box(0,floor-.1,0,92,.2,92,city?0xaaa6a1:0xb1a8ab,0,ground);
    } else {
      // Periodic waves at multiple frequencies, sampled twice in opposing currents.
      const size=256, pixels=new Uint8Array(size*size*4);
      const heights=new Float32Array(size*size);
      for(const n of [4,8,16,32,64]){
        const grid=Float32Array.from({length:n*n},()=>rand()-.5);
        const at=(i:number,j:number)=>grid[(j%n)*n+i%n];
        for(let j=0;j<size;j++)for(let i=0;i<size;i++){
          const x=i*n/size,y=j*n/size,u=Math.floor(x),v=Math.floor(y);
          const a=T.MathUtils.smootherstep(x-u,0,1),b=T.MathUtils.smootherstep(y-v,0,1);
          heights[j*size+i]+=T.MathUtils.lerp(
            T.MathUtils.lerp(at(u,v),at(u+1,v),a),
            T.MathUtils.lerp(at(u,v+1),at(u+1,v+1),a),b)/Math.pow(n,.84);
        }
      }
      for(let j=0;j<size;j++)for(let i=0;i<size;i++){
        const h=heights[j*size+i];
        const dx=h-heights[j*size+(i+1)%size],dy=h-heights[((j+1)%size)*size+i];
        pixels.set([128+dx*2160,128+dy*3490,248,Math.min(255,Math.max(0,128+h*492))],4*(j*size+i));
      }
      const waves=new T.DataTexture(pixels,size,size);
      waves.wrapS=waves.wrapT=T.RepeatWrapping;
      waves.repeat.set(.126,.224);
      waves.magFilter=waves.minFilter=T.LinearFilter;
      waves.needsUpdate=true;
      this.ticks.push(t=>{waves.offset.set(.006*t,.012*t)});
      const water=new T.MeshStandardMaterial({color:0x142c26,roughness:.32,metalness:.14,
        normalMap:waves,normalScale:new T.Vector2(.83,.83)});
      water.onBeforeCompile=shader=>{
        const wavesCode=T.ShaderChunk.normal_fragment_maps.replace("mapN.xy *= normalScale;",`
          vec4 eddy=texture2D(normalMap,vec2(-vNormalMapUv.y,vNormalMapUv.x)*1.71);
          mapN.xy=(mapN.xy + (eddy.yx-.5)*1.3)*normalScale;
          diffuseColor.rgb*=.58+eddy.a*.88;
        `);
        shader.fragmentShader=shader.fragmentShader.replace("#include <normal_fragment_maps>",wavesCode);
      };
      box(0,floor-.1,0,92,.2,92,0xffffff,0,water);
      for(let i=0;i<52;i++){
        yield;
        const a=i*2.4,r=6.2+rand()*4.6;
        const x=r*Math.cos(a),z=r*Math.sin(a);
        if(Math.max(Math.abs(x),Math.abs(z))<5.2 || Math.abs(x)<2.5)continue;
        add(fieldstone(.34+rand()*.58,10).scale(1,.3+rand()*.61,.53+rand()*.47).rotateY(a)
          .translate(x,floor-.08,z),0x809583,ground);
      }
    }
    if(city){
      for(let i=-10;i<=10;i++){
        for(const side of [-1,1]) box(side*4.98,floor+.004,i*2,.105,.006,1.28,0xc29753);
        box(0,floor+.004,i*2,.13,.006,1.3,0xb3a690);
      }
      for(let i=0;i<380;i++){
        yield;
        const x=rand()*20-10,z=rand()*20-10;
        if(Math.max(Math.abs(x),Math.abs(z))<4.65)continue;
        const r=.02+rand()**3*.22;
        add(fieldstone(r,6).scale(1,.55,.8).rotateY(i).translate(x,floor,z),rand()<.5?0xb7a49a:0xe2cebd,ground);
      }
      // Broken roof lines, open storeys and a separate, hazier skyline.
      for(let i=0;i<44;i++){
        const a=i*2.4,r=26+rand()*10, height=3+rand()**2*13;
        const x=r*Math.cos(a),z=r*Math.sin(a),width=1.4+rand()*4;
        box(x,height/2-.35,z,width,height,width*.84,0x353238);
        if(i%3===0){
          box(x,height,z,width*.49,1.35,width*.51,0x343234);
          rod([x,height,z],[x,height+2.3,z],.056,iron,.021);
        }
      }
      for(let i=0;i<24;i++){
        yield;
        const a=i*Math.PI/12,r=14.8+rand()*3.2;
        const floors=2+Math.floor(rand()**1.8*8), bays=3+Math.floor(rand()*4);
        const pitch=.58+rand()*.24,width=bays*pitch, level=.76+rand()*.34;
        sector(r*Math.sin(a),r*Math.cos(a),a+Math.PI);
        const breakAt=Math.floor(rand()*bays);
        const tint=[0x443e3b,0x343032,0x4e4742,0x2c2a2b][i%4];
        for(let j=0;j<bays;j++){
          const x=(j-(bays-1)/2)*pitch;
          const count=Math.max(1,floors-Math.max(0,3-Math.abs(breakAt-j))+Math.floor(rand()*2));
          const top=count*level;
          box(x,top/2-.2,0,pitch+.01,top+.39,3.5,tint);
          box(x-pitch*.49,top/2,1.83,.095,top+.32,.23,iron);
          for(let k=0;k<count;k++){
            const y=k*level;
            box(x,y,1.86,pitch+.025,.09,.47,0x585050);
            const burning=rand()<(k<2?.3:.115);
            const glass=burning ? (rand()<.5?0xec5517:0x93351b) : 0x15151a;
            box(x,y+level*.46,1.77,pitch*.79,level*.68,.03,glass,0,bright);
            if(rand()<.56)box(x-.077,y+level*.48,1.8,.03,level*.7,.032,iron,.08);
            if(burning && j===breakAt)sprite(x,y+.42,1.95,1.6,1.5,0xff530f,.51);
          }
          if(rand()<.72){
            box(x,top,1.68,pitch,.115,.91,0x574b45,rand()*.56-.28);
            rod([x,top-.1,1.7],[x+rand()*.54-.27,top+rand()*.81,1.72],.022,iron);
          }
          if(j===0 && i%4===0){
            rod([x,top,0],[x,top+2.7,0],.28,iron,.22,12);
            rod([x,top+2.54,0],[x,top+2.67,0],.27,0x525152);
          }
        }
        if(i%2===0){
          pool(0,2.4,6,6,0xf6430a);
          for(let k=0;k<4;k++){
            const x=rand()*3-1.5;
            add(new T.DodecahedronGeometry(.43).scale(1.3,.72,1).rotateZ(rand()).translate(x,-.11,2.5),iron);
            fire(x,.06,2.91,1.1+rand()*1.95);
          }
        }
      }
      for(const s of [-1,1]){
        for(const side of [-1,1]){
          yield;
          sector(side*3.1,s*6.12,side*s*.38+(side<0?Math.PI:0),false);
          pool(0,0,5,2.6);
          pool(0,0,3.7,1.74);
          // Loft a car shell from cross-sections along the wheelbase.
          const paint=side>0?0x763729:0x585d5f;
          const shell=(rows:number[][],color:number)=>{
            const points:number[]=[];
            const ring=([x,b,t,w]:number[])=>Array.from({length:16},(_,i)=>{
              const a=i*Math.PI/8;
              const curve=(v:number)=>Math.sign(v)*Math.pow(Math.abs(v),.52);
              return [x,(b+t)/2+(t-b)*.5*curve(Math.cos(a)),w*curve(Math.sin(a))];
            });
            const rings=rows.map(ring);
            for(let i=1;i<rings.length;i++)for(let j=0;j<16;j++){
              const k=(j+1)%16,a=rings[i-1],b=rings[i];
              points.push(...a[j],...a[k],...b[k],...a[j],...b[k],...b[j]);
            }
            for(const end of [0,rings.length-1]){
              const row=rings[end];
              for(let j=1;j<15;j++) points.push(...row[0],...row[end?j:j+1],...row[end?j+1:j]);
            }
            const geo=new T.BufferGeometry();
            geo.setAttribute("position",new T.Float32BufferAttribute(points,3));
            geo.computeVertexNormals();
            add(geo,color);
          };
          shell([[-1.57,-.025,.15,.44],[-1.46,-.105,.27,.555],[-1.12,-.13,.31,.615],
            [-.48,-.135,.26,.62],[.35,-.145,.235,.62],[.94,-.12,.255,.613],
            [1.31,-.096,.195,.574],[1.52,-.045,.095,.48]],paint);
          const roof=side>0?.67:.57;
          shell([[-.95,roof-.06,roof-.044,.4],[-.78,roof-.033,roof+.022,.48],
            [-.37,roof-.044,roof+.043,.505],[.06,roof-.04,roof+.018,.486],
            [.24,roof-.05,roof-.022,.438]],paint);
          // Open cabin, charred seats, bent door frames and exposed rims.
          for(const d of [-1,1]){
            orb(-.17,.33,d*.26,.095,.225,.18,0x171517);
            orb(-.2,.54,d*.26,.07,.08,.115,0x191819);
            rod([-.89,roof-.046,d*.407],[-1.29,.24,d*.54],.064,paint,.11);
            rod([-.39,roof,d*.48],[-.41,.21,d*.61],.037,iron,.051);
            rod([.19,roof-.032,d*.46],[.76,.205,d*.565],.032,paint,.055);
            rod([-1.23,.241,d*.55],[.74,.192,d*.56],.027,iron);
            rod([-.65,-.092,d*.593],[.65,-.092,d*.593],.042,iron);
            rod([-.41,.2,d*.604],[-.4,-.085,d*.615],.011,0x161516);
            rod([.58,.185,d*.605],[.51,-.07,d*.608],.012,0x161516);
            orb(.53,.25,.647*d,.084,.04,.058,iron);
            orb(1.427,.087,.365*d,.071,.048,.121,0x86735b);
            orb(-1.493,.135,.395*d,.054,.052,.125,0x63180e);
            for(const x of [-.997,.961]){
              const z=d*.598;
              add(new T.TorusGeometry(.272,.04,6,20,Math.PI).translate(x,-.04,z),iron);
              add(new T.TorusGeometry(.214,.072,9,24).translate(x,-.035,z),0x171719);
              rod([x,-.035,z],[x,-.035,z+d*.065],.166,0x504337,.166,20);
              add(new T.TorusGeometry(.143,.014,6,20).translate(x,-.035,z+d*.07),0xa68d71);
              for(let k=0;k<8;k++){
                const a=k*Math.PI/4;
                orb(x+.097*Math.cos(a),-.035+.097*Math.sin(a),z+d*.067,.03,.03,.011,0x151317);
              }
              orb(x,-.035,z+d*.076,.049,.049,.021,iron);
            }
          }
          shell([[.69,.215,.235,.51],[.89,.27,.306,.535],[1.24,.305,.355,.49],[1.42,.31,.32,.38]],iron);
          orb(1.505,.028,0,.053,.079,.292,0x120f0d);
          for(let k=-3;k<=3;k++)rod([1.54,-.018,k*.064],[1.54,.078,k*.064],.009,0x756451);
          rod([1.465,-.062,-.451],[1.527,-.087,.431],.04,iron);
          pool(1,0,4.1,3.4,0xb73c08);
          for(let j=0;j<4;j++) fire(.81+rand()*.58,.32,rand()*.89-.44,.56+rand()*.93);
          for(let j=0;j<5;j++){
            const smoke=sprite(1,1,0,2,2,0x100e12,.86,false);
            smoke.material.fog=false;
            this.ticks.push(t=>{
              const f=(t*.28+j*.2)%1;
              smoke.position.set(1+f*.7+Math.sin(t+j)*.18,1+f*3.4,0);
              smoke.scale.setScalar(1.5+f*2);smoke.material.opacity=1.0*Math.sin(f*Math.PI);
            });
          }
        }
        // Split chassis with rotary drives, hydraulic tie rods and padded feet.
        sector(5.96*s,0,-s*Math.PI/2+.31*s);
        pool(0,0,3.6,3.4);
        orb(0,.66,0,.41,.29,.726,0x181b20);
        orb(0,.82,-.07,.435,.24,.643,iron);
        for(let i=-3;i<=3;i++){
          rod([-.29,.999,i*.083-.12],[.29,.999,i*.083-.12],.026,0x151719);
        }
        rod([0,.76,.29],[0,.952,.58],.168,0x393a3c);
        orb(0,.957,.57,.321,.208,.286,iron);
        rod([0,.957,.717],[0,.957,.881],.154,0x161619,.141,18);
        add(new T.TorusGeometry(.117,.018,7,20).translate(0,.957,.884),0x967353);
        orb(0,.957,.891,.083,.083,.033,0xfa2907,bright);
        sprite(0,.957,.926,.68,.22,0xff2800,.81);
        for(const d of [-1,1]){
          rod([d*.244,.899,-.46],[d*.32,1.384,-.57],.021,iron,.009);
          for(const k of [-1,1]){
            const hip:XYZ=[d*.404,.725,k*.4],knee:XYZ=[d*.815,.473,k*.79];
            const ankle:XYZ=[d*.91,-.222,k*.58];
            rod([0,.66,k*.39],hip,.153,0x2b2b2d);
            rod(hip,knee,.119,0x937150,.083,12);
            rod(knee,ankle,.081,0x2f3133,.052);
            rod([d*.545,.641,k*.424],[d*.811,.288,k*.645],.033,0xa79382);
            rod([d*.742,.47,k*.71],[d*.839,-.129,k*.565],.029,0xb0a192);
            for(const [x,y,z] of [hip,knee]){
              rod([x-d*.105,y,z],[x+d*.105,y,z],.144,iron,.144,16);
              rod([x+d*.104,y,z],[x+d*.125,y,z],.099,0x15191d,.099,16);
              rod([x+d*.125,y,z],[x+d*.134,y,z],.059,0x987049);
            }
            orb(...ankle,.088,.095,.092,iron);
            orb(ankle[0],-.276,ankle[2],.117,.049,.152,0x191816);
          }
        }
      }
    }
    if(castle){
      box(0,floor+.024,0,4,.035,33,0xac3c4b,0,carpet!);
      // Repeated brass compass inlays on the runner, clear of the playing surface.
      for(const end of [-1,1])for(const offset of [6.28,10.4,14.45]){
        const z=end*offset;
        for(const r of [1.04,1.21,1.28])add(new T.TorusGeometry(r,.018,5,48)
          .rotateX(Math.PI/2).translate(0,floor+.052,z),gold);
        for(let j=0;j<16;j++){
          const a=j*Math.PI/8;
          const radial=(angle:number,r:number):XYZ=>[r*Math.cos(angle),floor+.061,z+r*Math.sin(angle)];
          const tip=radial(a,j%2?.68:1.19);
          for(const d of [-1,1])rod(radial(a+d*.195,.31),tip,.014,gold,.009,5);
        }
      }

      for(const d of [-1,1]) {
        for(const x of [1.68,1.86])box(d*x,floor+.046,0,.048,.006,33,gold);
        for(let j=-17;j<=17;j++)box(d*1.77,floor+.051,j*.85,.105,.008,.105,gold);
        sector(0,d*16,d===1?Math.PI:0);
        box(0,6,0,21,14,.6,stone);
        for(let j=-2;j<=2;j++){
          const x=j*2.55;
          box(x,4,.36,1.9,7,.18,iron);
          for(let k=-2;k<=2;k++)box(x+k*.34,4,.48,.29,6-Math.abs(k)*.82,.06,k%2?0x483759:0x485f88,0,bright);
          orb(x,5,.56,.69,.69,.09,gold);
          orb(x,5,.63,.57,.57,.06,0x718bc1,bright);
          for(let k=0;k<8;k++){
            const angle=k*Math.PI/4;
            box(x+Math.sin(angle)*.32,5+Math.cos(angle)*.32,.71,.046,.71,.025,iron,-angle);
          }
          orb(x,5,.72,.155,.155,.04,gold);
          for(let k=0;k<9;k++)box(x,1.92+k*.56,.584,1.79,.038,.032,iron);
          for(const d of [-1,1])box(x+.43*d,6.86,.59,.092,2.19,.065,iron,d*.425);
          sprite(x,5,.85,4,7,0x897bff,.27);
        }
        sector(d*9,0);
        box(0,5,0,.65,12,33,0x3e3548);
        for(let i=-4;i<=4;i++){
        yield;
          const z=i*3.35;
          sector(d*6,z);
          pool(0,0,3,3);
          rod([0,floor,0],[0,5,0],.48,stone,.4,16);
          for(let j=0;j<8;j++){
            const x=.44*Math.cos(j*Math.PI/4),w=.44*Math.sin(j*Math.PI/4);
            rod([x,0,w],[x,4.8,w],.092,stone);
          }
          for(const y of [-.12,.14,.36,4.55,4.87]){
            const r=y===-.12 || y>4.8?.82:.65;
            box(0,y,0,r*2,.25,r*2,stone);
            box(0,y+.13,0,r*2,.045,r*2,gold);
          }
          if(i<4){
            add(new T.TorusGeometry(1.675,.24,8,24,Math.PI).rotateY(Math.PI/2).translate(0,4.85,1.675),stone);
            // Twin mouldings and a keystone along each gallery arch.
            for(const radius of [1.45,1.84]){
              add(new T.TorusGeometry(radius,.058,6,24,Math.PI).rotateY(Math.PI/2)
                .translate(-d*.18,4.85,1.675),gold);
            }
            box(0,6.52,1.675,.67,.62,.34,stone);
            // A suspended, scalloped banner fills every other bay.
            if(i%2===0){
              rod([0,4.65,.14],[0,4.65,3.2],.045,gold);
              const cloth=new T.PlaneGeometry(1.73,3.19,18,8);
              const p=cloth.attributes.position;
              for(let n=0;n<p.count;n++){
                const x=p.getX(n),y=p.getY(n);
                p.setXYZ(n,Math.sin(x*11)*.059,y+Math.abs(x)*.68*(1.595-y)/3.19,x);
              }
              cloth.computeVertexNormals();
              if(d<0)cloth.rotateY(Math.PI);
              add(cloth.translate(0,3.05,1.675),0x8a2034,carpet!);
              const face=-d*.073;
              add(new T.TorusGeometry(.443,.028,6,32).rotateY(Math.PI/2).translate(face,3.19,1.675),gold);
              for(let j=0;j<8;j++){
                const a=j*Math.PI/4;
                rod([face,3.19,1.675],[face,3.19+.61*Math.cos(a),1.675+.61*Math.sin(a)],.054,gold,.006);
              }
            }
          }
          rod([0,.6,0],[-d*.91,1.14,0],.07,iron);
          rod([-d*.91,1.04,0],[-d*.91,1.31,0],.09,gold,.28);
          fire(-d*.91,1.28,0,1.06);
          sprite(-d*.63,1.52,0,2.65,3.5,0xff7625,.46);
          pool(-d*.82,0,3.6,4,0xbd6325);
        }
      }
      for(const side of [-1,1])for(const d of [-1,1]){
        sector(side*3.62,d*5.85,0,false);
        pool(0,0,3,3,0xff882c);
        for(let j=0;j<6;j++){
          const x=rand()-.5,z=rand()-.5,h=rand()*.57;
          rod([x,floor,z],[x,h,z],.085,0xffdeac);
          fire(x,h,z,.29);
        }
      }
    }
    if(id==="marsh"){
      for(let j=0;j<2;j++){
        for(let k=0;k<5;k++){
          add(new T.TorusGeometry(1.2+k*.28,.017,4,48).rotateX(Math.PI/2)
            .scale(1,.5,.64).translate(0,floor+.012,j?6.38:-6.38),0x407471);
        }
      }
      // Arching marsh leaves, grouped at the waterline and shaded along the fold.
      const leaves:number[]=[], leafColors:number[]=[];
      for(let i=0;i<95;i++){
        yield;
        const a=i*2.4,r=6.2+rand()*5.7,x=r*Math.sin(a),z=r*Math.cos(a);
        if(Math.max(Math.abs(x),Math.abs(z))<5.2 || Math.abs(x)<2.4)continue;
        for(let j=0;j<19;j++){
          const u=x+rand()*.94,v=z+rand()*.82,angle=rand()*6.28;
          const dx=Math.cos(angle),dz=Math.sin(angle),w=.026+rand()*.069;
          const h=.25+rand()*.81, reach=.2+rand()*.62;
          const tint=new T.Color().setHSL(.16+rand()*.105,.27+rand()*.28,.19+rand()*.165);
          const point=(t:number,side:number)=>{
            const width=w*Math.sin(t*2.95+.19)*side;
            leaves.push(u+reach*t*t*dx+width*dz,floor+h*(t-.44*t**4)-Math.abs(width)*.42,
              v+reach*t*t*dz-width*dx);
            const l=(.22+t)*(side===0?1.29:side<0 ? .67 : .94);
            leafColors.push(tint.r*l,tint.g*l,tint.b*l);
          };
          for(let k=0;k<4;k++)for(const s of [-1,1]){
            const t=k/4,n=t+.25;
            point(t,0);point(t,s);point(n,s);
            point(t,0);point(n,s);point(n,0);
          }
          if(j===0){
            rod([u,floor,v],[u+.085,.54,v],.013,0x716b40);
            rod([u+.085,.54,v],[u+.1,.76,v],.038,0x533521,.032);
          }
        }
        for(let j=0;j<4;j++){
          const radius=.081+rand()*.16;
          add(new T.CircleGeometry(radius,15,.16,5.94).rotateX(-Math.PI/2)
            .rotateY(rand()*6.28).translate(x+rand()*.86,floor+.012+j*.004,z+rand()*.83),0x60713e);
        }
      }
      const blades=new T.BufferGeometry();
      blades.setAttribute("position",new T.Float32BufferAttribute(leaves,3));
      blades.setAttribute("color",new T.Float32BufferAttribute(leafColors,3));
      blades.computeVertexNormals();
      group.add(new T.Mesh(blades,new T.MeshStandardMaterial({side:T.DoubleSide,vertexColors:true,roughness:.65})));
      // A broken far bank closes off the waterline beyond the near trees.
      sector(0,0,0,false);
      for(let i=0;i<74;i++){
        yield;
        const a=i*2.4,r=20+rand()*9;
        const u=r*Math.sin(a), v=r*Math.cos(a);
        orb(u,-.66,v,3.6,1.3+rand()*1.5,3.6,0x202c22);
        for(let k=0;k<4;k++){
          const x=rand()*4-2;
          rod([x+u,0,v],[x+u+rand()*2-1,4+rand()*8,v],.32,0x201e1b,.045,5);
        }
      }
      for(let i=0;i<36;i++){
        yield;
        const a=i*2.4,r=8.6+rand()*11;
        sector(r*Math.sin(a),r*Math.cos(a),a);
        const bark=0x201e1b;
        const h=3+rand()*5;
        group.rotation.y+=rand()*1.7;
        group.scale.x=.62+rand()*.8;
        const trunk=new T.CatmullRomCurve3([
          V(0,-.55,0),V(.13,.68,0),V(.45,h*.38,.14),V(-.11,h*.67,.22),
          V(.13,h*.85,-.04),V(rand()-.84,h,.25)]);
        const limb=(path:T.CatmullRomCurve3,start:number,end:number,segments:number,color=bark)=>{
          const sides=segments>8?8:5;
          const geo=new T.TubeGeometry(path,segments,start,sides);
          const p=geo.attributes.position;
          for(let j=0;j<=segments;j++){
            const t=j/segments,center=path.getPointAt(t);
            const taper=(1-end/start)*Math.pow(t,.74);
            for(let k=0;k<=sides;k++){
              const index=j*(sides+1)+k;
              const point=new T.Vector3().fromBufferAttribute(p,index).lerp(center,taper);
              p.setXYZ(index,point.x,point.y,point.z);
            }
          }
          geo.computeVertexNormals();
          add(geo,color);
        };
        limb(trunk,.61,.022,14);
        for(let j=0;j<6;j++){
          const a=j*1.047, dx=Math.cos(a),dz=Math.sin(a);
          limb(new T.CatmullRomCurve3([trunk.getPointAt(.16),V(dx*.54,.11,dz*.53),
            V(dx*.98,.02,dz*.85),V(dx*1.44,floor-.17,dz*1.3)]),.23,.056,5);
        }
        for(let j=0;j<7;j++){
          const start=trunk.getPointAt(.30+j*.085+rand()*.055);
          const angle=j*2.4+rand()*.6, length=.9+rand()*1.65;
          const at=(fraction:number,lift:number,turn=0)=>start.clone().add(
            V(length*fraction*Math.cos(angle+turn),lift,length*fraction*Math.sin(angle+turn)));
          const fork=at(.68,.54,.17);
          const branch=new T.CatmullRomCurve3([start,at(.35,.32,-.12),fork,at(.92,.51),at(1.14,.95+rand())]);
          limb(branch,.153,.009,7);
          limb(new T.CatmullRomCurve3([fork,at(.76,1.03,.44),at(.89,1.47+rand()*.63,.58)]),.079,.007,4);
          if(j%2===0) for(let k=0;k<5;k++){
            const root=branch.getPointAt(.48+k*.055);
            const drop=.44+rand()*1.42;
            limb(new T.CatmullRomCurve3([root,root.clone().add(V(.07,-drop*.43,.015)),
              root.clone().add(V(-.075,-drop,.11))]),.037,.004,4,0x39422b);
          }
        }
        const mist=sprite(0,.18,0,10,1.6,0x6aafab,.24);
        this.ticks.push(t=>{mist.position.x=Math.sin(t*.19+i)*1.25});

      }
      for(const side of [-1,1]){
        sector(0,side*6.38,side>0?Math.PI:0,false);
        const stakes=group;
        const creature=new T.Group();
        stakes.add(creature);
        group=creature;
        orb(0,-.23,0,1.15,.77,.72,0x151d1c);
        for(let i=-4;i<=4;i++){
          const x=i*.21;
          rod([x,.07,0],[x*1.42,.92-Math.abs(x)*.6,-.4],.15,0x303933,.006);
        }
        for(const d of [-1,1]){
          for(let j=0;j<3;j++){
            const x=d*(.22+j*.15),y=.19-j*.058,z=.627-.012*j;
            orb(x,y,z,.055,.037,.042,0xffc048,bright);
            sprite(x,y,z+.055,.34,.24,0xff711e,.78);
          }
          for(let j=0;j<3;j++){
            const x=d*(.56+j*.42);
            const curve=new T.CatmullRomCurve3([V(x,-.62,0),V(x*1.34,.33-j*.12,.08),
              V(x*1.31,.78+j*.15,-.24),V(x*1.12,.99+j*.1,-.19)]);
            const tube=new T.TubeGeometry(curve,14,.135,7);
            const pos=tube.attributes.position;
            for(let k=0;k<pos.count;k++){
              const t=Math.floor(k/8)/14,center=curve.getPointAt(t);
              const v=new T.Vector3().fromBufferAttribute(pos,k).lerp(center,t*t*.965);
              pos.setXYZ(k,v.x,v.y,v.z);
            }
            add(tube,0x1a302b);
          }
          flush();
          group=stakes;
          for(let k=0;k<5;k++){
            const x=d*(3+rand()*1.9),z=rand()-.54;
            rod([x,floor,z],[x+.2,.74,z],.057,0x463729);
            if(k%2===0){
              orb(x+.18,.68,z,.16,.19,.14,0xbbad85);
              for(const dx of [-.068,.068])orb(x+.18+dx,.7,z+.117,.048,.054,.024,0x100d10);
            }
          }
          flush();
          group=creature;
        }
        this.ticks.push(t=>{creature.position.y=.048*Math.sin(1.4*t+side)});
      }
      sector(0,0,0,false);
      for(let i=0;i<48;i++){
        const a=i*2.4,r=6.6+rand()*3;
        const w=sprite(Math.sin(a)*r,.6,Math.cos(a)*r,.18,.18,0xbaff66,.8);
        this.ticks.push(t=>{w.position.y=.56+.46*Math.sin(t+i);w.material.opacity=.55+.43*Math.sin(t*2+i)});
      }
    }
    flush();
  }
}

