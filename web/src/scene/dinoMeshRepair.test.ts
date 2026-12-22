import * as T from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { describe, expect, it } from "vitest";
import { collapseStrayHandFaces } from "./dinoMeshRepair";

/** Parses a model's geometry and skeleton; its textures are dropped so node never decodes images. */
async function load(file: string): Promise<T.SkinnedMesh[]> {
  // The app tsconfig carries no node types, so fs is imported untyped.
  const fs = await import(/* @vite-ignore */ "node:fs" as string);
  const buf: Uint8Array = fs.readFileSync(new URL(`../../public/models/dinosaurs/${file}`, import.meta.url));
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(buf.subarray(20, 20 + jsonLength)));
  delete json.images; delete json.textures; delete json.samplers;
  for (const m of json.materials ?? []) {
    for (const k of Object.keys(m)) if (/Texture$/.test(k)) delete m[k];
    for (const k of Object.keys(m.pbrMetallicRoughness ?? {})) if (/Texture$/.test(k)) delete m.pbrMetallicRoughness[k];
    delete m.extensions;
  }
  // Re-pack as a GLB: the new JSON chunk (space padded to 4 bytes), then the original binary chunk.
  let text = JSON.stringify(json);
  while (text.length % 4) text += " ";
  const rest = buf.subarray(20 + jsonLength), body = new TextEncoder().encode(text);
  const glb = new Uint8Array(20 + body.length + rest.length);
  glb.set(body, 20); glb.set(rest, 20 + body.length);
  const out = new DataView(glb.buffer);
  out.setUint32(0, 0x46546c67, true); out.setUint32(4, 2, true); out.setUint32(8, glb.length, true);
  out.setUint32(12, body.length, true); out.setUint32(16, 0x4e4f534a, true);
  const gltf = await new GLTFLoader().parseAsync(glb.buffer, "");
  const meshes: T.SkinnedMesh[] = [];
  gltf.scene.traverse((n) => { if ((n as T.SkinnedMesh).isSkinnedMesh) meshes.push(n as T.SkinnedMesh); });
  return meshes;
}

describe("knight.glb hand faces", () => {
  // The model once shipped 26 claw-textured sheet faces per hand that showed as
  // black rods off the claws whenever the wrist folded. Guards a re-export.
  it("has no stray long faces on either hand", async () => {
    for (const m of await load("knight.glb")) expect(collapseStrayHandFaces(m), m.name).toBe(0);
  }, 60000);
});
