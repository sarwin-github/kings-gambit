import * as T from "three";
import type { Army } from "../core/armies";
import type { PieceView } from "./pieces";
import type { EffectsSystem } from "./effects";
import { Ease, type TweenManager } from "./tween";
import { audio } from "../audio/audioManager";
import { radialTexture, smokeTexture } from "./textures";
import { hellHands, wizardPull, wizardThrash, WIZARD_DROP } from "./hellHands";
import { templarDust, TEMPLAR_DEATH, FLESH_DISSOLVE, type BodyDissolve } from "./templarDust";

const sat = (x:number) => T.MathUtils.clamp(x,0,1);
const ramp = (t:number,a:number,b:number) => T.MathUtils.smoothstep(t,a,b);
const rupture = .51;
type Tick = (time:number)=>void;

// Each muscle expands across its own bone. Keep elbows, knees and the
// extremities narrow so the silhouette survives up to the instant of rupture.
function monsterPressure(skin:T.SkinnedMesh, local:T.Matrix4, posed:T.BufferGeometry):Tick {
  const {skinIndex,skinWeight}=skin.geometry.attributes;
  const joints=skin.skeleton.bones;
  const positions=new Map(joints.map(b=>[b.name,
    new T.Vector3().setFromMatrixPosition(b.matrixWorld).applyMatrix4(local)]));
  const segments=joints.map(b=>{
    const side=b.name.slice(-1);
    const lag=side==="R" ? .09:0;
    const segment=(end:string, gain:number, delay:number,shoulder=false)=>{
      const start=positions.get(b.name)!, stop=positions.get(end);
      if(!stop)return;
      const axis=stop.clone().sub(start);
      const length=axis.length();
      if(length<.0001)return;
      return {start,axis:axis.normalize(),length,gain,delay,shoulder};
    };
    switch(b.name.slice(0,-1)){
      case "Arm": return segment("Elbow"+side,.74,.02+lag,true);
      case "Elbow": return segment("Wrist"+side,.64,.19+lag);
      case "Boot": return segment("Knee"+side,.59,.11+lag);
      case "Knee": return segment("Foot"+side,.46,.24+lag);
    }
    if(b.name==="Torso")return segment("Head",.31,.15);
  });
  const position=posed.getAttribute("position") as T.BufferAttribute;
  const rest=new Float32Array(position.array);
  const delta=new Float32Array(rest.length);
  const phases=new Uint8Array(position.count);
  const v=new T.Vector3(), radial=new T.Vector3(), displacement=new T.Vector3();
  for(let i=0;i<position.count;i++){
    v.fromArray(rest,i*3);
    displacement.setScalar(0);
    let delay=0, total=0;
    for(let k=0;k<4;k++){
      const weight=skinWeight.getComponent(i,k);
      const s=segments[skinIndex.getComponent(i,k)];
      if(!s || !weight)continue;
      radial.subVectors(v,s.start);
      const along=radial.dot(s.axis);
      const u=along/s.length;
      radial.addScaledVector(s.axis,-along);
      // A separate pulse over the shoulder cap leads the bicep.
      const belly=ramp(u,-.06,.38)*(1-ramp(u,.59,1.04));
      const cap=s.shoulder ? .72*(1-ramp(Math.abs(u),.04,.36)):0;
      const width=radial.length()/s.length;
      const strength=weight*Math.max(cap,belly)*(1-ramp(width,.87,1.55));
      displacement.addScaledVector(radial,s.gain*strength);
      delay+=strength*(cap>belly ? s.delay*.5:s.delay);
      total+=strength;
    }
    displacement.toArray(delta,i*3);
    if(total)phases[i]=Math.round(100*delay/total);
  }
  const pulse=new Float32Array(51);
  let finished=false;
  return time=>{
    if(finished)return;
    for(let i=0;i<pulse.length;i++){
      const start=i*.01;
      pulse[i]=ramp(time,start,start+.17)*.8+ramp(time,.33,rupture)*.2;
    }
    for(let j=0;j<rest.length;j++)position.array[j]=rest[j]+delta[j]*pulse[phases[Math.floor(j/3)]];
    position.needsUpdate=true;
    posed.computeVertexNormals();
    finished=time>=rupture;
  };
}

// Snapshot the actual posed skins. Partition triangles by joint, so there are
// no rubbery strands between flying limbs, and never edit a shared template.
function fracture(piece:PieceView, root:T.Group, metal:boolean, ticks:Tick[]) {
  piece.container.updateWorldMatrix(true,true);
  const local = piece.container.matrixWorld.clone().invert();
  const point = new T.Vector3();
  const chunks = new Map<string,T.Group>();
  piece.visual.traverse(obj=>{
    if (!(obj instanceof T.Mesh) || !obj.visible || Array.isArray(obj.material)) return;
    const src=obj.geometry as T.BufferGeometry;
    const p=src.attributes.position;
    if(!p || !p.count || obj.material.isSpriteMaterial) return;
    const skinned=obj as T.SkinnedMesh;
    const joints=src.attributes.skinIndex,weights=src.attributes.skinWeight;
    const names=skinned.skeleton?.bones.map(b=>b.name);
    const relative=local.clone().multiply(obj.matrixWorld);
    const coords=new Float32Array(p.count*3);
    const buckets=new Map<string,number[]>();
    for(let i=0;i<p.count;i++){
      obj.getVertexPosition(i,point);
      point.applyMatrix4(relative).toArray(coords,3*i);
    }
    const idx=src.index;
    const count=idx?.count ?? p.count;
    for(let i=0;i+2<count;i+=3){
      const a=idx?idx.getX(i):i,b=idx?idx.getX(i+1):i+1,c=idx?idx.getX(i+2):i+2;
      let joint="Torso";
      if(joints && weights && names) {
        let k=0;
        for(let j=1;j<4;j++) if(weights.getComponent(a,j)>weights.getComponent(a,k)) k=j;
        joint=names[joints.getComponent(a,k)] ?? joint;
      }
      if(joint==="Torso" || joint==="Hips"){
        joint+= (coords[3*a]>0?"L":"R")+(coords[3*a+1]>.51*piece.displayedHeight?"high":"low");
      }
      let bin=buckets.get(joint);
      if(!bin) buckets.set(joint,bin=[]);
      bin.push(a,b,c);
    }
    const posed=new T.BufferGeometry();
    posed.setAttribute("position",new T.BufferAttribute(coords,3));
    if(idx) posed.setIndex(idx);
    posed.computeVertexNormals();
    if(!metal && names && joints && weights) ticks.push(monsterPressure(skinned,local,posed));
    const colors=src.attributes.color;
    const mat=new T.MeshStandardMaterial({
      color:obj.material.color ?? 0xffffff, map:obj.material.map ?? null,
      vertexColors:!!colors, roughness:metal ? .51:.33, metalness:metal ? .48:0, side:T.DoubleSide,
    });
    for(const [name,indices] of buckets){
      const geo=new T.BufferGeometry();
      geo.setAttribute("position",posed.attributes.position);
      geo.setAttribute("normal",posed.attributes.normal);
      if(colors) geo.setAttribute("color",colors);
      if(src.attributes.uv) geo.setAttribute("uv",src.attributes.uv);
      geo.setIndex(indices);
      let chunk=chunks.get(name);
      if(!chunk){chunk=new T.Group();chunks.set(name,chunk);root.add(chunk)}
      const mesh=new T.Mesh(geo,mat);
      mesh.frustumCulled=false;
      chunk.add(mesh);
    }
  });
  let i=0;
  for(const chunk of chunks.values()){
    const bounds=new T.Box3();
    for(const object of chunk.children){
      const g=(object as T.Mesh).geometry;
      const index=g.index!;
      for(let j=0;j<index.count;j++)bounds.expandByPoint(point.fromBufferAttribute(g.attributes.position,index.getX(j)));
    }
    const home=bounds.getCenter(new T.Vector3());
    const extent=bounds.getSize(new T.Vector3());
    for(const child of chunk.children) child.position.sub(home);
    const phase=++i*2.39996;
    const radial=Math.hypot(home.x,home.z);
    const angle=radial>.09?Math.atan2(home.z,home.x)+.28*Math.sin(phase):phase;
    const offset=new T.Vector3(Math.cos(angle),0,Math.sin(angle));
    const landing=offset.clone().multiplyScalar((metal ? .24:.31)+.12*Math.sin(phase*5));
    landing.y=Math.min(.085,extent.y*.26);
    const start=metal ? .33:rupture;
    const flight=(metal ? .39:.32)+.16*(1+Math.sin(phase));
    ticks.push(t=>{
      const detach=metal ? ramp(t,0,.25):0;
      const travel=sat((t-start)/flight);
      const f=metal ? travel : 1-(1-travel)**2;
      const bounce=sat((t-start-flight)/.19);
      const shrink=ramp(t,metal ? .73:.87,1.24);
      chunk.position.copy(home).addScaledVector(offset,detach*.066).lerp(landing,f);
      if(metal){
        chunk.position.x=T.MathUtils.clamp(chunk.position.x,-.435,.435);
        chunk.position.z=T.MathUtils.clamp(chunk.position.z,-.435,.435);
      }
      chunk.position.y+=detach*.036*(1-f)+4*f*(1-f)*(.085+.1*Math.cos(phase)**2)+.04*Math.sin(Math.PI*bounce);
      chunk.rotation.set(f*phase*.45,detach*.12+f*3.4,f*Math.cos(phase)*4.7);
      chunk.scale.setScalar((1-shrink)*(1-(metal ? .76:.48)*ramp(f,0,.78)));
      chunk.visible=shrink<.998;
    });
  }
}

// The floor of the square gives way into a burning pit. Cracks glow across the
// stone first, then the slab opens from the middle into a tunnel that falls
// away (tunnel coordinates: depth = k / radius, so the streaks race inward
// and read as a long drop), with a molten lip and a scorched ring around it.
// It closes again into a cooling scorch mark before the attacker steps in.
// Everything is drawn inside the tile; the time uniform follows replay speed
// and hit-stop because the death's own tween drives it.
// A wizard's death plays out over WIZARD_DEATH seconds so each heave of the
// hands reads (hellHands.ts). The pit's fire keeps the pace it had at the old
// 1.65 s length, so slowing the drag never slows the lava.
const WIZARD_DEATH=1.9, FIRE_PACE=WIZARD_DEATH/1.65;

function underworld(root:T.Group,ticks:Tick[]){
  const time={value:0}, flow={value:0};
  const material=new T.ShaderMaterial({
    transparent:true,depthWrite:false,uniforms:{seconds:time,flow},
    vertexShader:`
      varying vec2 tex;
      void main(){
        tex=uv*2.0-1.0;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);
      }`,
    fragmentShader:`
      varying vec2 tex;
      uniform float seconds;
      // The fire's own clock: drifts, flickers and churns at a steady pace
      // however long the drag is drawn out (seconds stays the death's timeline).
      uniform float flow;
      float hash(vec2 p){
        vec3 a=fract(p.xyx*vec3(.1031,.1030,.0973));
        a+=dot(a,a.yzx+33.33);
        return fract((a.x+a.y)*a.z);
      }
      float noise(vec2 p){
        vec2 i=floor(p), f=fract(p);
        f=f*f*(3.0-2.0*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
                   mix(hash(i+vec2(0,1)),hash(i+1.0),f.x),f.y);
      }
      float fbm(vec2 p){
        float v=0.,a=.5;
        for(int i=0;i<4;i++){v+=a*noise(p);p=p*2.03+17.1;a*=.5;}
        return v;
      }
      // Distance to the nearest crack: the gaps between cells of a jittered grid.
      float cracks(vec2 p){
        vec2 i=floor(p),f=fract(p);
        float d1=8.,d2=8.;
        for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
          vec2 g=vec2(x,y);
          vec2 o=vec2(hash(i+g),hash(i+g+19.7));
          float d=length(g+o-f);
          if(d<d1){d2=d1;d1=d;}else if(d<d2){d2=d;}
        }
        return d2-d1;
      }
      // Fire as a temperature ramp, capped below white so it never reads as a sheen.
      vec3 fire(float x){
        x=clamp(x,0.,1.);
        return vec3(.9*x+.1*x*x, .38*x*x*x, .05*pow(x,6.));
      }
      void main(){
        float t=seconds, fl=flow;
        // Phases: the stone cracks, the floor opens, holds, and seals.
        float crackIn=smoothstep(.0,.3,t);
        float open=smoothstep(.16,.44,t)*(1.-smoothstep(.84,1.06,t));
        float scorch=smoothstep(.12,.4,t)*(1.-smoothstep(1.02,1.25,t));
        // A rounded square, so the pit fills the tile rather than a disc in it.
        vec2 q=abs(tex);
        float square=pow(pow(q.x,4.)+pow(q.y,4.),.25);
        float r=length(tex);
        float ragged=.16*(fbm(tex*3.4)-.5)+.04*(noise(tex*17.)-.5);
        float edge=square+ragged;
        float mouth=.72*open;
        float inside=1.-smoothstep(mouth-.02,mouth+.005,edge);

        // The shaft, in tunnel coordinates: depth grows toward the centre.
        // Hell is lit from below, so the rock walls are black at the rim and
        // catch more of the fire the deeper they go.
        float angle=atan(tex.y,tex.x);
        float near=r/max(mouth,.05);
        float deep=1.-near;
        float depth=.32/(r+.06);
        float twist=angle/6.2832+.07/(r+.08);
        // Jagged rock: ledges and fissures in polar cells, slowly turning.
        vec2 rockUv=vec2(twist*16.-fl*.4,depth*2.6);
        float strata=fbm(rockUv);
        float ledge=1.-smoothstep(.0,.08,cracks(rockUv*.9));
        float underlit=pow(clamp(deep,0.,1.),1.6);
        vec3 pit=vec3(.01,.003,.002)+vec3(.16,.05,.03)*strata*(.25+underlit);
        // The fissures between ledges glow from the heat behind them.
        pit+=fire(ledge*underlit*(.55+.45*strata))*.75;
        // Flames licking up the walls: tongues rising toward the rim.
        vec2 flameUv=vec2(twist*10.,depth*1.3+fl*2.8);
        float tongue=fbm(flameUv)*fbm(flameUv*1.9+vec2(4.,fl*1.5));
        float flame=smoothstep(.17,.36,tongue)*smoothstep(.0,.55,deep)*open;
        pit+=fire(flame*(.5+.5*deep))*.9;
        // The lava sea at the bottom: a churning, cracked crust over glowing melt.
        vec2 seaUv=tex*5.5/max(mouth,.2)+vec2(fl*.35,-fl*.25);
        float melt=fbm(seaUv+fbm(seaUv*1.7-fl*.6)*1.4);
        float crustLines=smoothstep(.0,.09,cracks(seaUv*.8+fl*.1));
        float sea=exp(-near*near*7.)*open;
        vec3 lavaSea=mix(fire(.95+.05*melt),fire(.45+.3*melt)*.6,crustLines*.8);
        pit=mix(pit,lavaSea,sea*.85);
        // Embers rising out of the hole: sparse dots climbing toward the rim.
        vec2 cell=vec2(twist*60.,depth*2.4+fl*3.4);
        vec2 id=floor(cell), f=fract(cell)-.5;
        float spark=step(.94,hash(id))*smoothstep(.24,.0,length(f*vec2(1.,.45)));
        pit+=fire(.7+.3*hash(id+4.))*spark*smoothstep(.15,.7,deep)*open;

        // The broken lip: a crust of basalt just outside the mouth, its cracks
        // running with lava and flecked with embers. Rough, never glossy.
        float band=edge-mouth;
        float crust=(1.-smoothstep(.1,.15,band))*step(0.,band)*open;
        float lava=1.-smoothstep(.0,.06,cracks(tex*11.+3.1));
        float fleck=step(.86,noise(tex*60.+fl*.5))*noise(tex*31.);
        float underglow=exp(-max(band,0.)*26.)*open;
        vec3 rock=vec3(.028,.018,.016)*(.6+.8*fbm(tex*14.));
        vec3 lipColor=rock+fire(lava*(1.-band/.15)*.75+fleck*.5)*.8+fire(underglow*.3)*.35;

        // Cracks spreading through the stone before it gives way.
        float c=cracks(tex*3.4+7.3);
        float line=1.-smoothstep(.0,.05,c);
        float reach=1.-smoothstep(.15+1.05*crackIn,.2+1.1*crackIn,edge);
        float heat=line*reach*crackIn*(1.-smoothstep(.95,1.18,t))*(.3+.7*exp(-max(band,0.)*4.));
        heat*=.7+.3*noise(vec2(fl*8.,edge*6.));
        // Scorch: the stone around the pit blackens and smoulders.
        // It reaches the edge of the tile, so no bare marble rims the pit.
        float soot=scorch*(1.-smoothstep(.78,1.,square))*(.55+.45*fbm(tex*6.));

        vec3 stone=vec3(.04,.022,.018)*(.7+.6*fbm(tex*9.));
        vec3 color=stone+fire(heat*.8)*.9;
        float alpha=max(soot*.85,heat*.9);
        color=mix(color,lipColor,crust);
        alpha=max(alpha,crust);
        color=mix(color,pit,inside);
        alpha=mix(alpha,1.,inside);
        // Never draw past the tile.
        alpha*=1.-smoothstep(.95,1.,max(q.x,q.y));
        gl_FragColor=vec4(color,alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const gate=new T.Mesh(new T.PlaneGeometry(1,1),material);
  gate.position.y=.025;
  gate.rotation.x=-Math.PI/2;
  gate.renderOrder=3;
  root.add(gate);
  ticks.push(t=>{time.value=t;flow.value=t*FIRE_PACE;});
}

// All distances here are board units. The moving sparks and fireball fit
// inside a square even when surrounded by other pieces.
export function deathDetails(root:T.Group, army:Army, ticks:Tick[], figure?:T.Object3D, dissolve?:BodyDissolve){
  const textures:T.Texture[]=[];
  const soft=radialTexture("rgba(255,255,255,1)","rgba(255,255,255,0)");
  textures.push(soft);
  const metal=army==="robots",beast=army==="monsters",wizard=army==="wizards";
  const burst=metal ? .33:rupture;
  const sprite=(map:T.Texture,color:number,hot:boolean)=>{
    const s=new T.Sprite(new T.SpriteMaterial({map,color,transparent:true,depthWrite:false,
      blending:hot?T.AdditiveBlending:T.NormalBlending}));
    root.add(s);
    return s;
  };
  const disc=(map:T.Texture,color:number,additive:boolean)=>{
    const mesh=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({
      map,color,side:T.DoubleSide,transparent:true,depthWrite:false,
      blending:additive?T.AdditiveBlending:T.NormalBlending}));
    mesh.rotation.x=-Math.PI/2;mesh.position.y=.014;root.add(mesh);return mesh;
  };
  const contact=disc(soft,metal ? 0xff651a:wizard ? 0xff3a0e:0x100809,metal||wizard);
  contact.scale.setScalar(.88);
  ticks.push(t=>{contact.material.opacity=(metal ? ramp(t,.2,.33)*.33:wizard ? 0:beast ? .24:.16)*(1-ramp(t,wizard ? .84:.71,wizard ? 1.06:1.2))});
  if(metal){
    const smoke=smokeTexture();textures.push(smoke);
    const heart=sprite(soft,0xffcc82,true);
    heart.position.y=.39;
    ticks.push(t=>{
      const flash=ramp(t,.15,.35)*(1-ramp(t,.38,.59));
      heart.scale.setScalar(.19+.73*flash);
      heart.material.opacity=flash*.81;
    });
    for(let i=0;i<22;i++){
      const a=i*2.39996;
      const ember=i<13;
      const cloud=sprite(smoke,ember ? 0xff9e35:0x332c2b,ember);
      const start=burst+(ember ? .009*i:.075+.017*(i-13));
      ticks.push(t=>{
        const age=sat((t-start)/(ember ? .34:.63));
        cloud.visible=age>0&&age<1;
        const r=(.06+.13*age)*Math.sin(i*3.7);
        cloud.position.set(r*Math.cos(a),.24+.21*Math.cos(3*a)**2+age*(ember ? .37:.57),r*Math.sin(a));
        cloud.scale.setScalar(.11+.45*Math.sqrt(age));
        cloud.material.rotation=a+age*.95;
        if(ember) cloud.material.color.setRGB(4,1.9*(1-age)**2+.065,.012);
        cloud.material.opacity=Math.sin(Math.PI*Math.sqrt(age))*(ember ? .97:.59);
      });
    }
  }
  if(wizard){
    underworld(root,ticks);
    // Clawed hands reach up out of the pit and drag the body under.
    root.userData.focus=new T.Vector3();
    hellHands(root,ticks,root.userData.focus,figure);
    // Soot and heat rolling up off the lip while the pit is open.
    const smoke=smokeTexture();textures.push(smoke);
    for(let i=0;i<10;i++){
      const a=i*2.39996, puff=sprite(smoke,i%3?0x1a0d0a:0x5a1608,false);
      const start=.2+.055*i;
      ticks.push(t=>{
        const age=sat((t-start)/.62);
        puff.visible=age>0&&age<1&&t<1.12;
        const r=.36-.08*age;
        puff.position.set(r*Math.cos(a),.05+.42*age,r*Math.sin(a));
        puff.scale.setScalar(.16+.3*age);
        puff.material.rotation=a+age*1.3;
        puff.material.opacity=Math.sin(Math.PI*age)*.55*(1-ramp(t,.95,1.12));
      });
    }
    const glow=sprite(soft,0xff4822,true);glow.position.y=.14;glow.renderOrder=4;
    ticks.push(t=>{
      const size=ramp(t,0,.33)*(1-ramp(t,.8,1.19));
      // A thin heat shimmer over the mouth; a bright sprite here would light the shaft red.
      glow.scale.set(.5*size,.22*size,1);glow.material.opacity=.16*size;
    });
  }
  // The knight rots to a skeleton that crumbles to dust (templarDust.ts); clearDeath calls release.
  if(army==="templars") root.userData.release=templarDust(root,ticks,figure,dissolve);

  // A single instanced draw for heated shavings, wet fragments, ash or spell motes.
  // The Templar death (templarDust.ts) makes its own chips and dust: no gold motes.
  const count=beast ? 68:metal ? 74:wizard ? 95:army==="templars" ? 0:40;
  const bits=new T.InstancedMesh(
    beast ? new T.IcosahedronGeometry(1,1):new T.SphereGeometry(1,5,4),
    beast ? new T.MeshStandardMaterial({roughness:.26,metalness:.04}):
      new T.MeshBasicMaterial({blending:T.AdditiveBlending,transparent:true,depthWrite:false}),
    count);
  bits.frustumCulled=false;
  bits.visible=count>0;
  const dummy=new T.Object3D(),color=new T.Color();
  root.add(bits);
  for(let i=0;i<count;i++){
    const a=i*2.39996;
    const phase=.5+.5*Math.sin(a*9);
    bits.setColorAt(i,color.setHex(beast ? (i%3?0x53131d:0x28182b):wizard ? (i%4?0xff5a16:0xffc46a):
      (i%3?0xffc062:0xfff3d4)).multiplyScalar(beast ? .9:2));
    const start=metal ? (i%3?burst+phase*.09:phase*.28):beast ? burst+phase*.075:wizard ? .06+.68*phase:.06+.56*phase;
    const rise=.5+.5*Math.cos(i*18.193+3),scatter=.5+.5*Math.sin(i*63.913+.3);
    const height=beast ? .36+.32*scatter:.36;
    const arc=beast ? .24+1.77*rise:1.8+phase*1.42;
    const vertical=new T.Vector3(0,1,0), velocity=new T.Vector3();
    const duration=beast ? .31+.36*rise+.09*scatter:metal ? .21+.31*phase:.4;
    ticks.push(t=>{
      const u=sat((t-start)/duration), radius=.13+.3*Math.cos(a*3)**2;
      const theta=wizard ? a+u*3.8:a;
      const r=wizard ? (.34+.11*scatter)*(1-u*u):metal||beast ? radius*u:radius*.65;
      const y=metal||beast ? height*(1-u)+u*.014+arc*u*(1-u):
        wizard ? (.14+.59*rise)*(1-u*u):.05+u*.64;
      dummy.position.set(r*Math.cos(theta),y,r*Math.sin(theta));
      const size=beast ? .005+.023*phase**2:metal ? .005:.007;
      const fade=beast ? (1-ramp(t,.95,1.21)):1-u;
      dummy.scale.setScalar(t<start?0:fade*size);
      dummy.scale.y*=beast ? 1.54:metal ? 9:wizard ? 4:2;
      dummy.rotation.set(a+u*5,theta,a*3-u*4);
      if(metal||beast)dummy.quaternion.setFromUnitVectors(vertical,
        velocity.set(radius*Math.cos(a),-height+arc*(1-2*u),radius*Math.sin(a)).normalize());
      if(beast && u===1){
        dummy.rotation.set(0,-theta,0);
        dummy.scale.set(size*fade*1.8,.004*fade,size*fade);
      }
      dummy.updateMatrix();bits.setMatrixAt(i,dummy.matrix);
    });
  }
  ticks.push(()=>{bits.instanceMatrix.needsUpdate=true});
  if(beast){
    // Globules break up into flattened splashes as they hit the stone.
    const stain=new T.MeshStandardMaterial({color:0x44101c,roughness:.19});
    const shape=new T.SphereGeometry(1,9,6);
    for(let i=0;i<25;i++){
      const drop=new T.Mesh(shape,stain);root.add(drop);
      const a=i*2.4, radius=.13+.263*Math.cos(i*1.84)**2;
      drop.position.set(Math.cos(a)*radius,.012,Math.sin(a)*radius);
      drop.rotation.y=-a;
      ticks.push(t=>{
        const size=ramp(t,burst+.08+radius,burst+.16+radius)*(1-ramp(t,1,1.23));
        drop.scale.set(.079*size,.006*size,.03*size);
      });
    }
  }
  return textures;
}

export function clearDeath(root:T.Group,textures:T.Texture[]) {
  root.removeFromParent();
  (root.userData.release as (()=>void)|undefined)?.();
  const resources=new Set<{dispose():void}>(textures);
  root.traverse(obj=>{
    if(obj instanceof T.InstancedMesh)resources.add(obj);
    if(obj instanceof T.Mesh) resources.add(obj.geometry);
    if(obj instanceof T.Mesh || obj instanceof T.Sprite)resources.add(obj.material);
  });
  resources.forEach(r=>r.dispose());
}

export async function finishArmyDeath(piece:PieceView, army:Army, tweens:TweenManager, fx:EffectsSystem){
  const root=new T.Group(), ticks:Tick[]=[];
  root.name="ArmyDeath";
  piece.container.add(root);
  const robot=army==="robots", monster=army==="monsters";
  const textures=deathDetails(root,army,ticks,piece.visual,piece.dissolveUniforms);
  const origin=piece.container.position.clone();
  let impact=false;
  try {
    if(robot||monster){
      fracture(piece,root,robot,ticks);
      piece.visual.visible=false;
      piece.setAirborne(true);
    }
    const step=(t:number)=>{
      if(!piece.container.parent) return;
      if(!impact && t>=(robot ? .33:monster ? rupture:.12)){
        impact=true;
        if(robot||monster){
          // Under the kill, not over it: the death voice carries this moment.
          audio.impactBoom({timbre:robot ? "machine":"earth",volume:.3,weight:.25});
          if(robot) fx.spawnFlash(origin.clone().setY(.36),.36,.115);
        }
      }
      if(army==="wizards"){
        // The hands reach for wherever the kneeling body actually is.
        const torso=piece.visual.getObjectByName("Torso");
        if(torso&&root.userData.focus) root.worldToLocal(torso.getWorldPosition(root.userData.focus));
        const pull=wizardPull(t);
        if(pull>.09) piece.setAirborne(true);
        // Wrenched side to side and pitched toward the pit on every heave,
        // turning a little as it goes, rather than draining down in a spin.
        const thrash=wizardThrash(t);
        piece.runtime.rotation.set(-.1*Math.abs(thrash),.7*pull,.17*thrash);
        piece.runtime.position.y=.05*Math.sin(Math.PI*pull)-WIZARD_DROP*pull;
        piece.visual.scale.set(1-.88*pull,1-.44*pull,1-.88*pull);
        piece.setDissolve(ramp(t,.66,.98));
      } else if(army==="dinosaurs"){
        piece.setDissolve(ramp(t,.1,.94));
      } else if(army==="templars"){
        // The flesh rots away to the bones (templarDust.ts).
        piece.setDissolve(ramp(t,...FLESH_DISSOLVE));
      }
      for(const tick of ticks) tick(t);
    };
    step(0);
    await tweens.to({duration:army==="wizards"?WIZARD_DEATH:army==="templars"?TEMPLAR_DEATH:1.25,easing:Ease.linear,onUpdate:u=>step(u*1.25)});
  } finally {
    piece.visual.visible=false;
    piece.setAirborne(true);
    clearDeath(root,textures);
  }
}

