import { equipQuiver } from "./quiver";
import { skinSurface } from "./skinSurface";
import { cowl } from "./figureDetails";
import { addPortrait, dress, wizardLift, foldLight } from "./portraits";
import { combatClip } from "./combatMotion";
import { bindArmy, strikeMotion } from "./armyRig";
import { monsters } from "./monsters";
import { robots } from "./robots";
import { wizards } from "./wizards";
import { armorSurfaces, finishPlate, fitPlate } from "./armorSurface";
import { mantleMotion } from "./anatomy/knightCape";
import { templar } from "./templar";
import { KNIGHT_SPEAR } from "./templarArms";
import { bakeOcclusion } from "./anatomy/occlusion";
import { bakeEdges } from "./anatomy/edges";
import { bakeHide, paintOf } from "./anatomy/hide";
import { machinedSurfaces, mapHull } from "./anatomy/machined";
import { supportGrip } from "./anatomy/supportGrip";
import { coreFlame } from "./anatomy/coreFlame";
import { GUN_PITCH, stockPad, supportHold, twoHanded } from "./robotWeapon";
import { tuckUnderCloak } from "./anatomy/cloak";
import { floorLengthRobe } from "./anatomy/robeHem";
import { wizardSleeves } from "./anatomy/sleeves";
import { kingOrbs } from "./anatomy/orbs";
import { addHandProp } from "./anatomy/handProps";
import { addStaffHead, polishShaft, chargeCrook, fitMonocle } from "./anatomy/staffHeads";
import { slimFigure, thinLimbs } from "./anatomy/slim";
import { feminineFrame, strongBack } from "./anatomy/torsoShape";
import { templarQueenShape } from "./anatomy/templarQueenShape";
import { queenVeil } from "./anatomy/queenVeil";
import { FALLEN, skirtFall } from "./anatomy/skirtFall";
import { queenFinish } from "./anatomy/queenFinish";
import { queenGown } from "./anatomy/queenGown";
import { queenFlowers } from "./anatomy/queenFlowers";
import { loinclothFollowsThighs } from "./anatomy/loinStride";
import { gradeWizards } from "./anatomy/gradeWizards";
import { finishWizard } from "./anatomy/wizardFinish";
import { gradeTemplars } from "./anatomy/gradeTemplars";
import { gradeMonsters, TONE } from "./anatomy/gradeMonsters";
import { wingDeathTracks } from "./anatomy/monsterWings";
import { LADY_SKIN } from "./anatomy/ladyBodice";
import { lightCandle } from "./anatomy/candle";
import { stretchFigure } from "./anatomy/stretch";
import { groundStride, lengthenBody, scaleFeet, scaleHead, templarProportions } from "./anatomy/proportions";
import { addRegalia } from "./regalia";
import * as T from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { armies, type Army } from "../core/armies";
import type { PieceKind, Faction } from "../core/types";
// Result-identical, much faster skinned bounds for every figure (see the module).
import "./skinnedBounds";
import { cachedStep } from "./figureCache";

export function figure(
  army: Army,
  side: Faction,
  rank: PieceKind,
  repaint?: () => void,
) {
  const scene = new T.Group();
  const knight = army === "templars";
  scene.userData.integratedEquipment = true;
  const { flame } = armies[army];
  const royal = rank === "k" || rank === "q";
  const bot = army === "robots",
    beast = army === "monsters",
    mage = army === "wizards";
  const fitted = knight && (rank === "b" || rank === "n");
  scene.userData.bootContacts = fitted || (knight && rank === "p");
  const mat = new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: beast ? 0.91 : fitted ? 1.13 : 1,
    ...(beast ? skinSurface() : bot ? machinedSurfaces() : armorSurfaces(knight, fitted)),
    // Robot hulls are machined (anatomy/machined): low grit, so the seams and
    // rivets can take a firmer bump without reading as matted fur.
    bumpScale: beast ? 0.0021 : bot ? 0.0009 : fitted ? 0.00075 : 0.0018,
    envMapIntensity: knight ? 1 : 1.3,
    metalness: beast ? 0.018 : bot ? 0.78 : fitted ? 0.83 : 1,
  });
  const parts: T.BufferGeometry[] = [];
  let holding = false;
  function add(
    shape: T.BufferGeometry,
    color: number,
    x: number,
    y: number,
    z: number,
    tilt = 0,
  ) {
    const g = shape;
    // Keep ring vertices indexed for the GPU. Octahedral gems arrive as triangle lists.
    if (!g.index)
      g.setIndex(
        Array.from({ length: g.getAttribute("position").count }, (_, i) => i),
      );
    g.deleteAttribute("uv");
    g.rotateZ(tilt).translate(x, y, z);
    {
      // Props marked `posed` already carry their final hold (anatomy/mount.ts).
      if (knight && holding && !g.userData.posed) {
        const pivot = new T.Vector3(
          x >= 0
            ? rank === "r"
              ? 0.365
              : rank === "q"
                ? 0.212
                : 0.245
            : rank === "r"
              ? -0.365
              : rank === "q"
                ? -0.212
                : -0.245,
          0.425,
          0.18,
        );
        const right = pivot.x > 0;
        // Grip the prop as one rigid part, independent of the elbow bend.
        g.translate(-pivot.x, -pivot.y, -pivot.z);

        const lowGuard = right && (rank === "p" || rank === "q");
        if (lowGuard) {
          g.rotateX(rank === "q" ? 2.38 : 2.55);
          g.rotateZ(rank === "q" ? 0.53 : 0.36);
        } else {
          g.rotateZ(
            right
              ? rank === "r"
                ? -0.28
                : rank === "b"
                  ? -0.33
                  : -0.19
              : 0.09,
          );
          g.rotateX(right ? 0.18 : -0.09);
        }
        g.translate(
          pivot.x + Math.sign(pivot.x) * 0.048,
          rank === "r" ? 0.436 : 0.476,
          right ? 0.213 : 0.231,
        );
      }
      const weaponUV = g.getAttribute("weaponUV");
      const mailUV = g.getAttribute("mailUV");
      if (weaponUV) {
        g.setAttribute("uv",weaponUV);
        g.deleteAttribute("weaponUV");
      } else if (mailUV) {
        g.setAttribute("uv", mailUV);
        g.deleteAttribute("mailUV");
      } else if (bot && color !== 0x00deff && color !== 0xff9c32) mapHull(g);
      else finishPlate(g, color);
    }
    const c = new T.Color(color);
    const wear = g.getAttribute("weaponWear");
    const rgb = new Float32Array(g.getAttribute("position").count * 3);
    // Bake a subtle underside shade into the vertex colors, without a shadow pass.
    const normals = g.getAttribute("normal");

    const occlusion = g.getAttribute("cavity");
    const drapeShade = g.getAttribute("drapeShade");
    const pos = g.getAttribute("position");
    const uv = g.getAttribute("uv");
    // Limbs wrap the skin around their own axis (a slice-by-slice centre),
    // one repeat per turn so it tiles; a flat projection smears the scales
    // into long streaks down the sides. The seam faces the body.
    let wrapAxis: ((y: number) => [number, number]) | null = null, wrapSide = 1;
    if (beast && g.userData.wrap) {
      const sx = new Map<number, [number, number, number]>();
      for (let i = 0; i < pos.count; i++) {
        const k = Math.round(pos.getY(i) / 0.02), e = sx.get(k) ?? [0, 0, 0];
        sx.set(k, [e[0] + pos.getX(i), e[1] + pos.getZ(i), e[2] + 1]);
      }
      wrapAxis = (y) => {
        const e = sx.get(Math.round(y / 0.02))!;
        return [e[0] / e[2], e[1] / e[2]];
      };
      g.computeBoundingBox();
      wrapSide = Math.sign(g.boundingBox!.min.x + g.boundingBox!.max.x) || 1;
    }
    for (let i = 0; i < normals.count; i++) {
      let shade =
        army === "templars"
          ? (0.79 + 0.21 * normals.getY(i)) *
            (fitted ? 1 : 0.96 + 0.07 * Math.sin(i * 78.23))
          : color === flame
            ? 1.6
            : 0.84 + 0.16 * normals.getY(i);

      if (fitted && (color === 0x979894 || color === 0x65666a)) {
        // Short-range contact shade under the jaw and along the bound seam.
        shade *= 0.98 - 0.28 * T.MathUtils.smoothstep(pos.getY(i), 0.836, 0.908)
          - 0.16 * (1 - T.MathUtils.smoothstep(uv.getX(i), 0.511, 0.531));
      }
      if (beast) {
        const x = pos.getX(i),
          y = pos.getY(i),
          z = pos.getZ(i);

        if (wrapAxis) {
          const [ax, az] = wrapAxis(y);
          uv.setXY(i, Math.atan2(z - az, wrapSide * (x - ax)) / (2 * Math.PI) + 0.5, 1.87 * y);
        } else uv.setXY(i, 2.06 * x + 0.87 * z, 1.87 * y + 0.64 * z - 0.27 * x);
        const grain =
          0.5 +
          0.5 *
            Math.sin(51 * x + 7 * Math.sin(27 * y + 2 * Math.sin(33 * z))) *
            Math.cos(48 * y + 21 * z);
        const mottling =
          0.78 +
          0.16 * Math.sin(23 * x + 7 * z) * Math.sin(18 * y - 4 * x) +
          0.19 * grain;
        const ao = occlusion?.getX(i) ?? 0.87;
        shade *= mottling * ao * (0.9 + 0.18 * normals.getY(i));
      }

      if ([0xf1e8d2, 0x23232a, 0x41414a, 0xb3ac99, 0xe2dace, 0xece0b2, 0x56452a, 0xbca974, 0x6c5834, 0x8d97a6, 0x6c7482, 0x1c2433, 0x2a3242, 0xb8bfca, 0x2f3a4f, 0xe8e0c8, 0x5a1f24, 0xc3cedd, 0x1d2738, 0xd9b5a8, 0x33234a, 0xeee3bb, 0x3e3724, 0x8792a4, 0x2f3c52, 0x9c6f66, 0x4c3868, 0xb9a774, 0x5b4f2e].includes(color))
        shade *= foldLight(g, i);
      // Cloth built with its own fold shading (anatomy/drape).
      if (drapeShade) shade *= drapeShade.getX(i);
      const polish = wear?.getX(i) ?? 0;
      rgb[i * 3] = (c.r + polish*0.54) * shade;
      rgb[i * 3 + 1] = (c.g + polish*0.61) * shade;
      rgb[i * 3 + 2] = (c.b + polish*0.68) * shade;
    }
    g.deleteAttribute("weaponWear");
    g.deleteAttribute("cavity");
    g.deleteAttribute("drapeShade");
    g.setAttribute("color", new T.BufferAttribute(rgb, 3));
    g.setAttribute(
      "prop",
      new T.BufferAttribute(
        new Float32Array(normals.count).fill(bot ? g.userData.port ?? 0 : holding ? 1 : 0),
        1,
      ),
    );
    if (knight && (rank === "p" || rank === "r" || rank === "n"))
      g.setAttribute("mantle", new T.Uint8BufferAttribute(new Uint8Array(normals.count).fill(g.userData.mantle ? 1 : 0), 1));
    if (bot) g.setAttribute("pin", new T.Uint8BufferAttribute(new Uint8Array(normals.count).fill(g.userData.pack ? 1 : 0), 1));
    parts.push(g);
  }
  function joint(name: string, x = 0, y = 0, z = 0) {
    // Fit folds in final model coordinates, after the armor proportions are applied.
    let geo = parts.length ? mergeGeometries(parts.splice(0)) : undefined;
    if (knight) {
      const rook = rank === "r";
      if (geo) fitPlate(geo, name, rook);

      x *= rook ? 1 : 0.795;
      y += Math.min(y, 0.45) * (rook ? 0.09 : 0.29);
    }

    if (name === "Torso" && (mage || (knight && rank !== "r" && rank !== "b" && rank !== "n"))) {
      // The Templar pawn's neck is his draped mail collar (templar.ts): a
      // cloth cowl under it poked out at the shoulders.
      if (!(knight && rank === "p")) cowl(add, mage, royal, side === "w", rank === "q", rank === "k" || rank === "r");
      geo = mergeGeometries(geo ? [geo, ...parts.splice(0)] : parts.splice(0));
    }
    if (!geo && knight && name.startsWith("Boot")) {
      // The textured plate mesh supplies the entire leg. Keep only its pivot.
      const pivot = new T.Object3D();
      pivot.name = name;
      pivot.position.set(x,y,z);
      scene.add(pivot);
      return;
    }
    if (!geo) throw new Error("Empty part " + name);

    // Lengthen the ribcage without scaling hands, the head or the boots.
    if (mage && name === "Torso") {
      const p = geo.getAttribute("position");
      for (let i = 0; i < p.count; i++) {
        const h = p.getY(i);
        p.setY(i, h + wizardLift(h));
      }
      y += wizardLift(y);
    }
    if (bot || beast) {
      const v = geo.getAttribute("position");
      const arm = name.startsWith("Arm"),
        leg = name.startsWith("Boot");
      const sign = name.endsWith("L") ? 1 : -1;
      const limb = geo.getAttribute("shoulderBlend");
      const tone = geo.getAttribute("tone");
      const pack = bot && geo.getAttribute("pin");
      const gun = bot && arm && geo.getAttribute("prop");
      const stretch = rank === "r" ? 0.19 : bot ? 0.51 : 0.39;
      const width = rank === "q" ? 0.845 : rank === "r" ? 0.97 : 0.91;
      const bite = geo.getAttribute("bite");
      if (bite) for (let i = 0; i < bite.count; i++) bite.setX(i, bite.getX(i) * 1.09 * width);
      for (let i = 0; i < v.count; i++) {
        const armWeight = arm ? 1 : limb?.getX(i) ?? 0;
        const direction = beast && armWeight ? Math.sign(v.getX(i)) : sign;
        if (beast) {
          const y = v.getY(i),
            px = v.getX(i);
          const crouch = rank === "p",
            stag = rank === "b",
            brute = rank === "r";
          const lean = T.MathUtils.smoothstep(y, 0.494, 1.07);
          const reach = armWeight * (1 - T.MathUtils.smoothstep(y, 0.256, 0.758));
          const size = stag ? 0.78 : brute ? 1.09 : 1;
          const hunch = (crouch ? 0.24 : brute ? 0.09 : 0) * Math.min(y, 0.52);
          // The brute stands like a gorilla: chest pitched forward, the head
          // slung low between the shoulders, arms bowed out at the elbow with
          // the knuckles planted ahead of the feet, and knees bent and bowed.
          const ape = brute ? 1 : 0;
          // The whole head moves as one, jaw included: only the neck stretches.
          const skull =
            name === "Torso"
              ? (tone?.getX(i) === TONE.skin
                  ? T.MathUtils.smoothstep(y, 0.776, 0.955)
                  : T.MathUtils.smoothstep(y, 0.76, 0.83)) *
                (1 - T.MathUtils.smoothstep(Math.abs(px), 0.15, 0.2)) *
                T.MathUtils.smoothstep(v.getZ(i), -0.17, -0.11) *
                ape
              : 0;
          const bow = armWeight * Math.sin(Math.PI * T.MathUtils.clamp((0.8 - y) / 0.55, 0, 1)) * ape;
          v.setXYZ(
            i,
            px * size +
              direction * reach * (stag ? 0.117 : crouch ? 0.094 : brute ? 0.07 : 0.02) +
              direction * 0.034 * bow,
            y -
              hunch +
              Math.min(0.48, y) * (stag ? 0.27 : 0) -
              reach * (crouch ? 0.106 : stag ? 0.083 : brute ? 0.1 : 0) -
              0.055 * skull,
            v.getZ(i) +
              lean * (crouch ? 0.186 : stag ? 0.117 : brute ? 0.085 : 0) +
              reach * (crouch ? 0.168 : brute ? 0.12 : 0.015) -
              0.02 * bow +
              0.09 * skull,
          );
        }
        // Carry the rigid grip and weapon through the same fit as the wrist.
        if (gun && gun.getX(i)) {
          const wrist = 0.378;
          const reach = 1 - T.MathUtils.smoothstep(wrist,0.35,0.695);
          v.setXYZ(i,(v.getX(i) + sign*reach*0.026)*width,
            v.getY(i)+wrist*stretch-0.058*reach,v.getZ(i)+reach*0.068);
          continue;
        }
        const h = v.getY(i);
        const mounted = pack && pack.getX(i);
        const head =
          name === "Torso" && !mounted ? T.MathUtils.smoothstep(h, 0.845, 1.045) : 0;
        const stride = leg && !beast ? 1 - T.MathUtils.smoothstep(h, 0.02, 0.425) : 0;
        const reach = armWeight * (1 - T.MathUtils.smoothstep(h, 0.35, 0.695));
        const shrink = 1 - head * (bot ? 0.17 : 0.118);
        v.setXYZ(
          i,
          (v.getX(i) * shrink + direction * (stride * 0.042 + reach * 0.026)) *
            width,
          h +
            Math.min(0.45, h) * stretch -
            (mounted ? h - 0.8 : Math.max(0, h - 0.87)) * (bot ? 0.18 : 0.11) -
            0.058 * reach,
          v.getZ(i) * shrink + stride * sign * 0.057 + reach * 0.068,
        );
      }

      if (beast) {
        // Rotate around the actual shoulder after pitching the chest.
        if (arm) z += T.MathUtils.smoothstep(y, 0.494, 1.07) *
          (rank === "p" ? 0.186 : rank === "b" ? 0.117 : rank === "r" ? 0.085 : 0);
        x *= rank === "b" ? 0.78 : rank === "r" ? 1.09 : 1;
        y +=
          Math.min(0.48, y) * (rank === "b" ? 0.27 : 0) -
          (rank === "p" ? 0.24 : rank === "r" ? 0.09 : 0) * Math.min(y, 0.52);
      }
      x *= width;
      y += Math.min(0.45, y) * stretch;
      geo.computeVertexNormals();
    }
    const mesh = new T.Mesh(geo.translate(-x, -y, -z), mat);
    mesh.name = name;
    mesh.position.set(x, y, z);
    scene.add(mesh);
  }
  // Elliptic cross sections from bottom to top. Offsets curve the centreline
  // for horns and cloth. Shared ring vertices give smooth normals at the seam.
  type Ring = [
    y: number,
    radius: number,
    depth: number,
    dx?: number,
    dz?: number,
  ];
  // Robot plates: a superellipse section, between a circle and a square, so
  // the hull reads as pressed and sculpted plate rather than turned or boxed.
  const squircle = (a: number) => {
    const s = Math.sin(a), c = Math.cos(a), e = 2 / 3.2;
    return [Math.sign(s) * Math.abs(s) ** e, Math.sign(c) * Math.abs(c) ** e];
  };
  function sculpt(
    color: number,
    rings: Ring[],
    x = 0,
    z = 0,
    folds = 0,
    count = knight || mage ? 20 : 12,
  ) {
    // Robot shells are pressed plate: a smooth superellipse section, finely
    // divided so the highlights roll. Thin rods (low counts) stay round.
    const angular = bot && count >= 10;
    if (angular) count = 24;
    const v: number[] = [],
      indices: number[] = [];
    rings.forEach(([y, rx, rz, dx = 0, dz = 0], i) => {
      for (let j = 0; j < count; j++) {
        const a = (2 * Math.PI * j) / count;
        const f = 1 + folds * Math.cos(8 * a);
        if (angular) {
          const [ux, uz] = squircle(a);
          v.push(dx + rx * ux, y, dz + rz * uz);
        } else v.push(dx + rx * f * Math.sin(a), y, dz + rz * f * Math.cos(a));
        if (i) {
          const a0 = (i - 1) * count + j,
            b = (i - 1) * count + ((j + 1) % count);
          indices.push(a0, b, a0 + count, b, b + count, a0 + count);
        }
      }
    });
    // Use separate cap vertices to keep planar ends from pulling side normals inward.
    const last = (rings.length - 1) * count;
    const firstCap = v.length / 3;
    if (knight || mage || bot)
      v.push(
        ...v.slice(0, 3 * count),
        ...v.slice(3 * last, 3 * (last + count)),
      );
    for (let j = 1; j < count - 1; j++)
      if (knight || mage || bot)
        indices.push(
          firstCap,
          firstCap + j + 1,
          firstCap + j,
          firstCap + count,
          firstCap + count + j,
          firstCap + count + j + 1,
        );
      else indices.push(0, j + 1, j, last, last + j, last + j + 1);
    const mesh = new T.BufferGeometry();
    mesh.setAttribute("position", new T.Float32BufferAttribute(v, 3));
    mesh.setIndex(indices);
    mesh.computeVertexNormals();
    add(mesh, color, x, 0, z);
  }
  const build = { templars: templar, robots, wizards, monsters }[army];
  build(side, rank, {
    add,
    sculpt,
    joint,
    handProps: (value) => {
      holding = value;
    },
  });
  const torso = scene.getObjectByName("Torso")!;
  if (knight) {
    scene.getObjectByName("BootL")!.rotation.y = 0.22;
    scene.getObjectByName("BootR")!.rotation.y = -0.29;
    scene.getObjectByName("ArmL")!.rotation.z = rank === "r" ? -0.115 : -0.028;
    scene.getObjectByName("ArmR")!.rotation.z = rank === "r" ? 0.08 : 0.035;
  }
  const cycles = bindArmy(scene, army, rank);
  // The loincloth swings with the thighs instead of letting them through.
  if (army === "monsters") {
    groundStride(scene, [cycles.walk, cycles.run]);
    // The rook's belt sits higher after the leg stretch and torso tilt.
    if (rank === "r") loinclothFollowsThighs(scene, 0.493, 0.31, 0.54);
    else loinclothFollowsThighs(scene, 0.44, 0.25, 0.9);
  }
  // The Templar queen's candle flame hangs from her right forearm.
  if (knight && rank === "q") lightCandle(scene);
  if (knight && (rank === "b" || rank === "n")) equipQuiver(scene, rank);
  if (knight && rank === "n") {
    const elbow = scene.getObjectByName("ElbowL")!;
    const spear = makeSpear();
    // Seat the shaft in the fist (templarArms), through the same fit and arm roll.
    const o = KNIGHT_SPEAR.offset;
    const fit = (y: number) => y + Math.min(y, 0.45) * 0.29;
    spear.position
      .set((0.048 + o.x) * 0.795, fit(0.476 + o.y) - fit(0.758), (0.213 + o.z) * 0.9)
      .applyAxisAngle(new T.Vector3(0, 0, 1), -0.028)
      .sub(elbow.position);
    spear.rotation.copy(KNIGHT_SPEAR.rotation);
    elbow.add(spear);
  }
  addPortrait(scene, army, rank, repaint);
  dress(scene, army, rank, side === "w", repaint);
  if (mage && (rank === "k" || rank === "r")) tuckUnderCloak(scene);
  // A floor-length robe over leather shoes, corded at the natural waist
  // (anatomy/robeHem): before the proportion passes, so it stretches with the legs.
  if (mage) floorLengthRobe(scene, side === "w", rank === "p" || rank === "n" || rank === "b");
  // Long, wide bell sleeves over the bare arms (anatomy/sleeves).
  if (mage) wizardSleeves(scene, rank, cycles.idle);
  if (rank === "k") addRegalia(scene, army, side === "w");
  // Staffs that show the caster's power: crystal for the rook, fire for the bishop.
  if (army === "wizards") addStaffHead(scene, rank, side === "w");
  // The king's and queen's gold staffs get one even, polished finish.
  if (army === "wizards" && (rank === "k" || rank === "q")) polishShaft(scene, rank);
  // The queen's legs and torso are longer than the knights' (anatomy/stretch);
  // arms ride up with the shoulders without lengthening.
  const tall = (o: T.Object3D) => new T.Box3().setFromObject(o).max.y;
  const unstretched = tall(scene);
  if (knight && rank === "q")
    stretchFigure(
      scene,
      [{ from: 0.12, to: 0.56, scale: 1.17 }, { from: 0.6, to: 0.9, scale: 1.06 }],
      (bone) => bone.startsWith("Arm") || bone.startsWith("Elbow"),
      0.03,
      // Seat the rounded deltoids beneath the sloping shoulder line.
      0.022,
    );
  // The Templar pawn is a lighter man-at-arms: 10% less bulk through the
  // chest and shoulders (waist to neck), arms and kit drawn in with it.
  if (knight && rank === "p")
    slimFigure(scene, 0.66, 0.95, 0.1, (bone) => bone.startsWith("Arm") || bone.startsWith("Elbow"), 0.045);
  // The Templar knight: 10% less bulk through chest, shoulders and arms.
  // The bishop: shoulders 10% narrower, arms 5% thinner (pauldrons 10%).
  // Gauntlets, shield and spear keep their size (anatomy/slim thinLimbs).
  if (knight && (rank === "n" || rank === "b")) {
    const knightRank = rank === "n";
    const upper = knightRank ? 0.1 : 0.05;
    const cap = 0.1;
    const fore = knightRank ? 0.1 : 0.05;
    thinLimbs(scene, (["L", "R"] as const).flatMap((s) => [
      { bone: "Arm" + s, amount: cap, amountEnd: upper, reach: 0.2, radius: 0.17 },
      { bone: "Elbow" + s, amount: fore, reach: 0.09, radius: 0.1 },
    ]));
    if (knightRank)
      slimFigure(scene, 0.66, 0.95, 0.1, (bone) => bone.startsWith("Arm") || bone.startsWith("Elbow"), 0.045);
    else slimFigure(scene, 0.8, 0.95, 0.1, (bone) => bone.startsWith("Arm") || bone.startsWith("Elbow"), 0.045);
  }
  // Life proportions for the Templars (anatomy/proportions): a smaller head
  // and helm, longer legs and upper arms, smaller feet. A change of ratios,
  // not of size: the board height (heightScale) is measured before it.
  const shaped = tall(scene);
  if (knight) {
    templarProportions(scene, rank);
    // The queen: a slim hourglass, longer legs, a raised waist (anatomy/templarQueenShape).
    if (rank === "q") templarQueenShape(scene);
    // Her veil, draped over the finished head, shoulders and back (anatomy/queenVeil).
    if (rank === "q") queenVeil(scene, side === "w");
    // Longer legs at the same stride angles: re-plant the feet on the floor.
    // (The queen's legs are her own stretch's, and her gown hem trails low.)
    if (rank !== "q") groundStride(scene, [cycles.walk, cycles.run]);
  }
  // Wizard proportions: the knees stood at about a fifth of the height and
  // the waist under half, so the legs read short and the trunk long; the
  // hood made the head read big. Longer legs (the robe lengthens with them;
  // armyRig plants the idle on the same band), a slightly smaller head and
  // hood, smaller feet. Board height is unchanged (heightScale above).
  if (mage) {
    lengthenBody(scene, [{ from: 0.1, to: 0.5, scale: 1.2 }]);
    scaleHead(scene, rank === "q" ? 0.93 : 0.9, -0.06);
    scaleFeet(scene, 0.92);
    groundStride(scene, [cycles.walk, cycles.run]);
  }
  // Wizards: a stronger back under the robe for the men; the queen a
  // woman's frame (anatomy/torsoShape). Arms and staffs ride along.
  if (mage) {
    const armsRigid = (bone: string) => bone.startsWith("Arm") || bone.startsWith("Elbow") || bone.startsWith("Wrist");
    if (rank === "q") feminineFrame(scene, armsRigid);
    // The queen: a fitted gown and girdle in place of the toga and capelet (anatomy/queenGown).
    if (rank === "q") queenGown(scene, side === "w");
    else strongBack(scene, armsRigid);
  }
  const waistY = (scene.getObjectByName("Hips")?.getObjectByName("Torso") ?? torso).position.y;
  // Board height multiplier (pieces.ts normalize): a re-proportioned figure
  // stands taller rather than shrinking its head; knights and the Templar
  // rook are deliberately taller than the base height for their kind, and
  // the monster bishop (the stag-horned shaman) towers 30% over its kind.
  // Whole armies on the board: the monsters 1% smaller (cut 10%, then grown
  // back 10%), the robots 15% larger.
  const armySize = beast ? 0.99 : bot ? 1.15 : 1;
  scene.userData.heightScale =
    (shaped / unstretched) * (rank === "n" ? 1.2 : 1) * (knight && rank === "r" ? 1.15 : 1) * (beast && rank === "b" ? 1.3 : 1) * armySize;
  // The three vertex-colour bakes below only write vertex colours: on the
  // board they replay from the persistent figure cache (figureCache.ts).
  cachedStep(scene, "bakes", () => {
  // Contact shading across separately modelled parts (anatomy/occlusion).
  // Casters' robes hang in deep folds: let their hollows go darker.
  // Robot plates overlap and sit proud of a dark frame: firm contact shadow.
  // Their weathering reads how far these bakes shaded each vertex.
  const bare = bot ? paintOf(scene) : undefined;
  bakeOcclusion(scene, bot ? { cell: 0.008, reach: 0.12, strength: 1.22, floor: 0.2 } : fitted ? { cell: 0.007, reach: 0.14, strength: 1, floor: 0.24 } : mage ? { strength: 1, floor: 0.18 } : { strength: 0.95, floor: 0.32 });
  // Picked-out edges, dark creases and a darker base, like a painted miniature.
  // Monster faces are sculpted from sharp little facets; a full edge lift
  // turns those into bright shards.
  // The robots' darker, dirtier base is part of their weathering (anatomy/hide).
  bakeEdges(scene, bot ? { edge: 0.72, cavity: 1.05, base: 1 } : fitted ? { edge: 0.75, cavity: 0.98, base: 0.61 } : beast ? { edge: 0.55 } : knight && rank === "q" ? { skin: [LADY_SKIN] } : {});
  // Countershaded, mottled hides and weathered, panelled hulls (anatomy/hide).
  if (beast || bot) bakeHide(scene, beast ? "monsters" : "robots", bare);
  });
  // Each army's final colour grade (anatomy/grade*), after every bake.
  if (mage) gradeWizards(scene, rank, side === "w");
  // The bishop's fireball and the knight's tome in the free hand (anatomy/handProps).
  if (mage) addHandProp(scene, rank, side === "w");
  // Real surfaces for every wizard but the queen (anatomy/wizardFinish).
  if (mage) finishWizard(scene, rank, side === "w");
  if (mage && rank === "q") queenFlowers(scene, side === "w");
  if (mage && rank === "k") fitMonocle(scene);
  if (mage && rank === "n") chargeCrook(scene, side === "w");
  // The wizard king: a few glowing orbs hovering behind him (anatomy/orbs).
  if (mage && rank === "k") kingOrbs(scene, side === "w");
  else if (knight) gradeTemplars(scene, rank, side === "w");
  else if (beast) gradeMonsters(scene, rank, side === "w", cycles.idle);
  // The Templar queen's gown slumps over her legs as she falls (anatomy/skirtFall).
  const gown = knight && rank === "q";
  // Her folds, creases and dye baked into the vertex colours (anatomy/queenFinish).
  if (gown) queenFinish(scene, side === "w");
  if (gown) skirtFall(scene);
  // How far the hips drop in death (and the waist rises back by, so the body
  // still lands where it did). Without it a fallen Templar's legs stuck out
  // level at hip height, 35 cm off the floor (the rook's thick legs 19 cm).
  const fall = gown ? 0.35 : knight ? (rank === "r" ? 0.18 : 0.33) : 0;
  const track = (name: string, t: number[], v: number[]) =>
    new T.NumberKeyframeTrack(name + ".rotation[x]", t, v);
  const impact = royal ? 0.56 : 0.42;
  const swing =
    knight && rank === "n"
      ? [0, -2.24, -1.18, -0.32, 0]
      : knight && (rank === "p" || rank === "q")
        ? [0, -1.92, -0.74, -0.21, 0]
        : knight && rank === "b"
          ? [0, -0.82, -1.32, -0.46, 0]
          : knight && rank === "r"
            ? [0, -1.15, 1.24, 0.74, 0]
            : bot
              ? [0, -0.9, -0.68, -0.84, 0]
              : mage
                ? [0, -0.52, 0.74, 0.48, 0]
                : beast
                  // Stop the windup before the upper arm twists the armpit inside out.
                  ? [0, -1.86, -0.78, -0.45, 0]
                  : [0, -0.84, 1.38, 0.99, 0];
  const t = [0, impact - 0.17, impact, 0.73, 1];
  const clips = {
    ...cycles,
    attack: combatClip(army,rank,impact) ?? new T.AnimationClip("attack", 1, [
      strikeMotion(impact),
      ...(knight && (rank === "b" || rank === "n")
        ? [track("Head", t, [0.065, 0.15, -0.14, -0.055, 0.065]),
           new T.NumberKeyframeTrack("Head.rotation[y]", t, [0, -0.16, 0, 0.04, 0])]
        : []),
      ...(knight && rank === "n"
        ? [track("WarSpear", t, [0.26, 3.04, 2.73, 0.68, 0.26])]
        : []),
      track("ArmL", t, swing),
      track(
        "ArmR",
        t,
        knight && rank === "b"
          ? [0, -0.78, -1.15, -0.82, 0]
          : beast || bot
            ? swing
            : swing.map((v) => -0.25 * v),
      ),
      track("Torso", t, [0, -0.13, beast ? 0.44 : 0.18, 0.12, 0]),
    ]),
    death: new T.AnimationClip("death", 0.86, [
      track("Torso", [0, 0.18, 0.72, 0.86], [0, -0.36, -1.65, -1.57]),
      new T.NumberKeyframeTrack(
        "Torso.position[y]",
        [0, 0.18, 0.72, 0.86],
        [waistY, waistY - 0.05, 0.17, 0.22].map((y, i) => y + fall * [0, 0.1, 1, 1][i]),
      ),
      ...["BootL", "BootR"].map((name) =>
        track(name, [0, 0.18, 0.72, 0.86], [0, 0, -1.15, -1.05]),
      ),
      track("ArmL", [0, 0.3, 0.86], [0, -1.6, -0.65]),
      track("ArmR", [0, 0.3, 0.86], [0, -1.3, -0.48]),
      // Templars go down hips and all, so their legs lie on the floor (the
      // body lands where it always did); the queen's gown slumps over hers.
      ...(fall
        ? [new T.NumberKeyframeTrack("Hips.position[y]", [0, 0.18, 0.72, 0.86], [0, -0.1, -1, -1].map((s) => s * fall))]
        : []),
      ...(gown
        ? [new T.NumberKeyframeTrack(`Skirt.morphTargetInfluences[${FALLEN}]`, [0, 0.18, 0.72, 0.86], [0, 0, 0.85, 1])]
        : []),
    ]),
  };
  if (knight && (rank === "p" || rank === "r" || rank === "n"))
    for (const mode of ["idle", "walk", "run", "attack"] as const)
      mantleMotion(clips[mode], rank === "r", mode);
  // The monster queen's wings splay flat as she falls (anatomy/monsterWings).
  if (beast && rank === "q") clips.death.tracks.push(...wingDeathTracks());
  if (mage && rank === "n") {
    for (const clip of [clips.idle, clips.walk, clips.run, clips.attack]) {
      const casting = clip === clips.attack;
      const steps = Math.ceil(clip.duration * 26);
      const times = Array.from({ length: steps + 1 }, (_, i) => clip.duration * i / steps);
      for (let arc = 0; arc < 2; arc++) {
        const power = times.map((time, i) => {
          const phase = i === steps ? 0 : i;
          const surge = casting && time > 0.23 && time < 0.55;
          const crackle = Math.sin(phase * 1.82 + 1.7 * arc) + 0.5 * Math.cos(phase * 0.47);
          return crackle > (surge ? -0.75 : 0.46) ? 1 : 0.001;
        });
        clip.tracks.push(new T.VectorKeyframeTrack("StaticArc" + arc + ".scale", times,
          power.flatMap((s) => [s, s, s]), T.InterpolateDiscrete));
      }
    }
  }
  // Two-handed robot guns: the left arm reaches for the foregrip in every
  // clip (anatomy/supportGrip), its fist already riding the gun.
  // The chest core's burning ring.
  if (bot) coreFlame(scene);
  if (bot && twoHanded(rank)) {
    // Grip-frame directions in the bind frame of the gun arm (robotWeapon part).
    const bind = (v: T.Vector3) => v.clone().applyAxisAngle(new T.Vector3(1, 0, 0), GUN_PITCH);
    supportGrip(scene, [clips.idle, clips.walk, clips.run, clips.attack, clips.death], {
      forearm: bind(supportHold(rank).forearm),
      barrel: bind(new T.Vector3(0, 0, 1)),
      up: bind(new T.Vector3(0, 1, 0)),
      stock: bind(stockPad(rank)),
      lob: rank === "q",
      // The queen's waist is narrower; her chest plates still stand proud.
      clearance: rank === "q" ? 0.2 : 0.18,
    });
  }
  return { scene, clips };
}

function makeSpear() {
  const parts: T.BufferGeometry[] = [];
  function section(g: T.BufferGeometry, y: number, tint: number) {
    const color = new T.Color(tint);
    const rgb = new T.BufferAttribute(
      new Float32Array(g.getAttribute("position").count * 3),
      3,
    );
    for (let i = 0; i < rgb.count; i++)
      rgb.setXYZ(i, color.r, color.g, color.b);
    g.setAttribute("color", rgb);
    parts.push(g.translate(0, y, 0));
  }
  // A war spear, not a brush: a thick ash shaft (wood grain from the graded
  // atlas: keep its hue in the atlas's wood band), a leather grip, an iron
  // butt cap, and a long, narrow, diamond-section leaf head on a tapering
  // riveted socket with langets. Plain iron fittings: no bright brass rings.
  // The tip stays at y 0.81 (royalSpells throwSpear lands it by that).
  const iron = 0x5d6268, steel = 0xb4bcc3;
  // Its end sits inside the socket's mouth (y 0.5 to 0.52), never through it.
  // Below the grip it runs a hand's span shorter than it did: the butt
  // swung through the mantle by the heel in the walk and grazed the quiver.
  section(new T.CylinderGeometry(0.0168, 0.0185, 0.8, 14), 0.12, 0x7a4a2b);
  section(new T.CylinderGeometry(0.021, 0.021, 0.19, 14), 0, 0x322119);
  section(new T.CylinderGeometry(0.0185, 0.009, 0.05, 12), -0.305, iron);
  // The socket: tapering up the shaft's end, a rivet through it each side,
  // and two langets nailed down the shaft.
  section(new T.CylinderGeometry(0.0115, 0.0185, 0.09, 12), 0.545, iron);
  for (const d of [-1, 1]) {
    section(new T.SphereGeometry(0.0042, 8, 5).translate(d * 0.0165, 0, 0), 0.528, iron);
    section(new T.BoxGeometry(0.006, 0.085, 0.003).translate(0, 0, d * 0.0182), 0.468, iron);
  }
  // Leaf blade: widest a third of the way up, diamond in section (four
  // flat faces meeting at the midrib and the edges), tapering to a point.
  const blade = new T.LatheGeometry(
    [
      [0.0105, 0.588],
      [0.017, 0.61],
      [0.0235, 0.645],
      [0.024, 0.672],
      [0.02, 0.71],
      [0.0125, 0.76],
      [0.005, 0.795],
      [0.0004, 0.812],
    ].map(([x, y]) => new T.Vector2(x, y)),
    4,
  )
    .scale(1, 1, 0.3)
    .toNonIndexed();
  // Flat faces for crisp edges, then indexed again (mergeVertices keeps the
  // corners apart, their normals differ) so it merges with the other parts.
  blade.computeVertexNormals();
  section(mergeVertices(blade), 0, steel);
  const mesh = new T.Mesh(
    mergeGeometries(parts),
    new T.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.44,
      roughness: 0.44,
    }),
  );
  mesh.name = "WarSpear";
  return mesh;
}
