import { measureHand } from "./anatomy/handProps";
import * as T from "three";
import type { Army } from "../core/armies";
import type { PieceKind } from "../core/types";

/** The same simulation clock drives the body and the second-stage effect. */
export function lastStand(model: T.Group, army: Army, rank: PieceKind) {
  const mage = army === "wizards";
  const knight = army === "templars";
  const human = mage || knight;
  const times = human ? [0,.12,.32,.56,.71,.92,1.14] : [0,.085,.19,.32];
  const tracks:T.KeyframeTrack[] = [];
  const key = (path:string, values:number[]) => {
    tracks.push(new T.NumberKeyframeTrack(path, times, values, T.InterpolateSmooth));
  };
  const pitch = (bone:string,...v:number[]) => key(bone+".rotation[x]",v);
  if(human) {
    // Right foot forward, opposite knee down. Compute the drop from this rig's
    // thigh and shin lengths so the heavy and light ranks land at the same level.
    model.updateMatrixWorld(true);
    const y = (name:string) => model.getObjectByName(name)!.getWorldPosition(new T.Vector3()).y;
    const leg = y("BootL")-y("FootL");
    const drop = leg*.49;
    const settle = mage ? .146 : 0;
    key("Hips.position[y]",[0,-.014,-drop*.25,-drop*.94-settle*.18,-drop-settle*.55,-drop-settle,-drop-settle]);
    pitch("BootL",.04,.13,.26,.08,-.025,-.06,-.08);
    pitch("KneeL",.18,.27,.75,1.39,1.58,1.6,1.62);
    pitch("FootL",-.22,-.36,-.54,-.59,-.65,-.67,-.67);
    pitch("BootR",-.22,-.38,-.76,-1.39,-1.5,-1.52,-1.52);
    pitch("KneeR",.32,.52,.96,1.48,1.55,1.57,1.57);
    pitch("FootR",-.1,-.14,-.2,-.09,-.05,-.05,-.05);
    if(mage){
      // The sculpt already has a raised palm. Unfold the elbow and shift
      // weight onto that hand, leaving the staff on the opposite side.
      const waist = model.getObjectByName("Torso")!.position;
      // Lower the belt with the chest while keeping the knee on the board.
      for(const leg of ["BootL","BootR"]){
        const hip=model.getObjectByName(leg)!.position.y;
        key(leg+".position[y]",[0,0,0,.18,.55,1,1].map(t=>hip+t*settle));
      }
      key("Torso.position[z]",[0,0,0,-.02,-.068,-.095,-.095].map(d=>waist.z+d));
      pitch("Torso",.08,-.16,.09,.28,.44,.68,.68);
      key("Torso.rotation[z]",[0,.05,0,-.11,-.31,-.61,-.61]);
      key("Torso.rotation[y]",[0,0,0,-.04,-.16,-.355,-.355]);
      pitch("Head",-.05,-.18,.06,.1,-.1,-.36,-.17);
      key("Head.rotation[z]",[0,0,0,.06,.14,.31,.28]);
      // Reach from the supporting shoulder so the neck can stay lifted.
      const shoulder=model.getObjectByName("ArmL")!.position;
      const extension=[0,0,0,.09,.43,1,1];
      key("ArmL.position[y]",extension.map(t=>shoulder.y-.05*t));
      key("ArmL.position[x]",extension.map(t=>shoulder.x+.038*t));
      const elbow=model.getObjectByName("ElbowL")!.position;
      for(const axis of ["x","y","z"] as const)
        key("ElbowL.position["+axis+"]",extension.map(t=>elbow[axis]*(1+.23*t)));
      pitch("ArmL",.14,.23,.1,-.2,-.52,-.93,-.93);
      pitch("ElbowL",-.69,-.53,.02,.52,1.23,1.8,1.8);
      key("ArmL.rotation[z]",[.28,.31,.22,.06,-.12,-.21,-.21]);
      pitch("ArmR",.24,.18,.02,-.4,-.64,-1.1,-1.1);
      pitch("ElbowR",-.04,-.1,-.03,.12,.24,.47,.47);
      // Several stones and orbs share a mesh name. Bind each separately.
      let propId=0;
      model.traverse(node=>{
        if(!/^(HandFireball|HandPebbles|TomeCover|TomeBrass|TomePages|KingOrb)$/.test(node.name)) return;
        node.name+="Release"+propId++;
        tracks.push(new T.VectorKeyframeTrack(node.name+".scale",[0,.24,.54],
          [...node.scale.toArray(),...node.scale.toArray(),0,0,0]));
      });
    } else {
      pitch("Torso",.08,-.2,-.05,.27,.17,.32,.49);
      key("Torso.rotation[z]",[0,.057,.02,-.07,-.035,-.07,-.13]);
      pitch("Head",-.05,-.21,-.12,.17,.06,.31,.52);
      pitch("ArmR",-.31,-.47,-.54,-.52,-.44,-.59,-.7);
      pitch("ElbowR",-.08,-.21,-.19,.03,.09,.13,.21);
      key("ArmR.rotation[z]",[-.12,-.19,-.22,-.21,-.14,-.12,-.09]);
      pitch("ArmL",-.35,-.52,-.76,-.82,-.69,-.84,-.94);
      pitch("ElbowL",-.51,-.62,-.59,-.39,-.35,-.41,-.45);
      key("ArmL.rotation[z]",[.18,.24,.33,.21,.15,.12,.09]);

    }
  } else {
    // A short stagger leaves the chassis or creature upright for the rupture.
    pitch("Torso",.06,-.22,-.09,.21);
    pitch("Head",0,-.18,.05,.28);
    key("Hips.position[y]",[0,-.025,-.046,-.076]);
    for(const s of ["L","R"]){
      pitch("Boot"+s,-.07,-.19,-.27,-.41);
      pitch("Knee"+s,.18,.36,.57,.87);
      pitch("Foot"+s,-.11,-.17,-.3,-.46);
      key("Arm"+s+".rotation[z]",[.12,.34,.48,.54].map(a=>s==="L"?a:-a));
    }
  }
  const clip=new T.AnimationClip("death",times[times.length-1],tracks);
  clip.userData.seconds=clip.duration;
  if(mage || (knight && (rank==="p" || rank==="k"))) brace(model,clip,mage);
  return clip;
}

// Bake the brace once per model. The elbow bends behind the wrist while
// the hand or sword tip stays at the same spot as the shoulders settle.
function brace(model:T.Group,clip:T.AnimationClip,mage:boolean){
  const arm=model.getObjectByName("ArmL")!, elbow=model.getObjectByName("ElbowL")!;
  const blade=model.getObjectByName("BladeTip")?.position;
  const grip=model.getObjectByName("ElbowGrip");
  const hand=mage ? measureHand(model) : null;
  const fore=hand?.tip ?? grip?.position;
  if(!fore || (!mage && !blade))return;
  const V=T.Vector3, Q=T.Quaternion;
  const b=fore.length();
  const anchor=new V(mage ? .327:.266,0,mage ? .19:.325);

  const mixer=new T.AnimationMixer(model);
  const action=mixer.clipAction(clip).setLoop(T.LoopOnce,1);
  action.clampWhenFinished=true;
  action.play();
  const times:number[]=[], upper:number[]=[], lower:number[]=[], wrist:number[]=[];
  const duration=clip.duration;
  for(let i=0;i<=48;i++){
    const t=duration*i/48;
    mixer.setTime(t);
    model.updateMatrixWorld(true);
    const parent=arm.parent!.getWorldQuaternion(new Q());
    const shoulder=arm.getWorldPosition(new V());
    const blend=T.MathUtils.smoothstep(t,mage ? .39:.17,mage ? .92:.69);
    const goal=anchor.clone();
    if(!mage) goal.y=blade!.length();
    const dir=goal.sub(shoulder);
    const a=elbow.position.length();
    const d=T.MathUtils.clamp(dir.length(),Math.abs(a-b)+.001,a+b-.0001);
    dir.normalize();
    const pole=new V(.36,-.42,-1);
    pole.addScaledVector(dir,-pole.dot(dir)).normalize();
    const along=(a*a-b*b+d*d)/(2*d);
    const u=dir.clone().multiplyScalar(along).addScaledVector(pole,Math.sqrt(Math.max(0,a*a-along*along)));
    const v=dir.multiplyScalar(d).sub(u);
    const aim=(bone:T.Vector3,axis:T.Vector3,base:T.Quaternion)=>{
      const old=bone.clone().normalize().applyQuaternion(base);
      return new Q().setFromUnitVectors(old,axis.normalize()).multiply(base);
    };
    const up=arm.getWorldQuaternion(new Q());
    const low=elbow.getWorldQuaternion(new Q());
    const upperWorld=up.clone().slerp(aim(elbow.position,u,up),blend);
    const lowerWorld=low.clone().slerp(aim(fore,v,low),blend);
    times.push(t);
    upper.push(...parent.invert().multiply(upperWorld).toArray());
    lower.push(...upperWorld.invert().multiply(lowerWorld).toArray());
    if(!mage){
      // Tip forward, then down. Keep the guard across the fist throughout
      // the sweep instead of spinning the blade sideways around the arm.
      const arc=T.MathUtils.smoothstep(t,.12,.68);
      const angle=.18+arc*(Math.PI-.18);
      const aligned=new Q().setFromAxisAngle(new V(1,0,0),angle)
        .multiply(new Q().setFromUnitVectors(blade!.clone().normalize(),new V(0,1,0)));
      // Pitch alone turns the gauntlet back inside the cuff. Rotate about
      // the blade axis too, until the knuckles follow the forearm forward.
      const tangent=fore.clone().applyQuaternion(aligned);
      const incoming=fore.clone().applyQuaternion(lowerWorld);
      const axis=blade!.clone().normalize().applyQuaternion(aligned);
      tangent.projectOnPlane(axis).normalize();
      incoming.projectOnPlane(axis).normalize();
      const roll=Math.atan2(axis.dot(tangent.clone().cross(incoming)),tangent.dot(incoming));
      const turn=roll<0 && arc>.52 ? roll+Math.PI*2 : roll;
      const amount=T.MathUtils.smoothstep(arc,.53,.88);
      const twist=arc<.53 ? arc*3.25 : T.MathUtils.lerp(arc*3.25,turn,amount);
      aligned.premultiply(new Q().setFromAxisAngle(axis,twist));
      const local=lowerWorld.invert().multiply(aligned);
      wrist.push(...new Q().slerp(local,T.MathUtils.smoothstep(t,.09,.28)).toArray());
    }
  }
  mixer.stopAllAction();
  model.updateMatrixWorld(true);
  clip.tracks=clip.tracks.filter(t=>!/^((Arm|Elbow)L)\.rotation/.test(t.name));
  clip.tracks.push(new T.QuaternionKeyframeTrack("ArmL.quaternion",times,upper),
    new T.QuaternionKeyframeTrack("ElbowL.quaternion",times,lower));
  if(!mage)clip.tracks.push(new T.QuaternionKeyframeTrack("ElbowGrip.quaternion",times,wrist));
}

