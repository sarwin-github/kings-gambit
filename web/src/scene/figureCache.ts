import * as T from "three";

/**
 * A persistent cache of the figures' heavy, deterministic build steps.
 *
 * Building the twelve procedural figures of a board took most of the boot
 * (about 16 s): voxel occlusion, edge and hide bakes, colour grades,
 * marching-cubes sculpts and texture atlases. Within one build of the game
 * every one of those steps produces the same numbers on every launch, so the
 * production build keeps their results in IndexedDB, keyed by the bundle's
 * own content-hashed file name: any change to the source gives a new name,
 * so a new build never reads an old build's results, and the old ones are
 * deleted.
 *
 * Three kinds of entry:
 * - {@link cachedStep}: a step that only writes vertex attributes (and
 *   bounding volumes, and world matrices) of an existing figure. On a miss it
 *   runs, and its writes are recorded; a step found to touch anything else
 *   (materials, user data, the scene graph, morph targets...) is simply not
 *   cached. On a hit the writes are replayed and the step is skipped.
 * - {@link storedGeometry}/{@link storeGeometry}: keyed procedural meshes.
 * - {@link cachedValue}: plain data (texture atlas bytes).
 *
 * The cache is only active inside {@link withFigureCache} (the board's
 * PieceFactory), in a production build with IndexedDB: the figure lab, the
 * tests and the dev server always build everything. Any entry that does not
 * fit the figure it is replayed onto poisons the cache: it is cleared, the
 * step is built normally and nothing more is cached this session.
 */

type Arr =
  | Float32Array | Float64Array | Uint8Array | Uint8ClampedArray | Uint16Array | Uint32Array | Int8Array | Int16Array | Int32Array;

const VERSION = 1;
let BUILD: string | null = (() => {
  try {
    if (import.meta.env?.DEV || typeof indexedDB === "undefined") return null;
    // In a production build this module lives in a content-hashed chunk.
    const file = new URL(import.meta.url).pathname.split("/").pop() ?? "";
    return /-[\w-]{6,}\.js$/.test(file) ? `v${VERSION}:${file}` : null;
  } catch {
    return null;
  }
})();
const DB = "kingsgambit-figure-cache";
const STORE = "entries";
const SEP = "\u0001";

type AttrClass = new (array: Arr, itemSize: number, normalized?: boolean) => T.BufferAttribute;
const CLASSES: Record<string, AttrClass> = {
  BufferAttribute: T.BufferAttribute as unknown as AttrClass,
  Float32BufferAttribute: T.Float32BufferAttribute as unknown as AttrClass,
  Float16BufferAttribute: T.Float16BufferAttribute as unknown as AttrClass,
  Uint32BufferAttribute: T.Uint32BufferAttribute as unknown as AttrClass,
  Uint16BufferAttribute: T.Uint16BufferAttribute as unknown as AttrClass,
  Uint8BufferAttribute: T.Uint8BufferAttribute as unknown as AttrClass,
  Uint8ClampedBufferAttribute: T.Uint8ClampedBufferAttribute as unknown as AttrClass,
  Int32BufferAttribute: T.Int32BufferAttribute as unknown as AttrClass,
  Int16BufferAttribute: T.Int16BufferAttribute as unknown as AttrClass,
  Int8BufferAttribute: T.Int8BufferAttribute as unknown as AttrClass,
};
const className = (a: object) => {
  for (const [name, cls] of Object.entries(CLASSES)) if (Object.getPrototypeOf(a) === cls.prototype) return name;
  return null;
};

interface StoredAttribute {
  cls: string;
  array: Arr;
  itemSize: number;
  normalized: boolean;
  usage: number;
  name: string;
  gpuType: number;
}
type Change =
  | { op: "set"; g: number; name: string; attr: StoredAttribute }
  | { op: "write"; g: number; name: string; array: Arr }
  | { op: "delete"; g: number; name: string }
  | { op: "bounds"; on: "geometry" | "mesh"; i: number; box: number[] | null; sphere: number[] | null };
interface StepEntry {
  kind: "step";
  counts: number[];
  changes: Change[];
  matrices: boolean;
}
interface GeometryEntry {
  kind: "geometry";
  attributes: Record<string, StoredAttribute>;
}
interface ValueEntry {
  kind: "value";
  value: unknown;
}
type Entry = StepEntry | GeometryEntry | ValueEntry;

// ---------------------------------------------------------------- the store

const loaded = new Map<string, Entry>();
/** Keys loaded or used this session: never loaded (again) from the store. */
const seen = new Set<string>();
const fresh = new Map<string, Entry>();
let poisoned = false;
/** Counters, for the boot probes (window.__kgFigureCache). */
const stats = { hits: 0, misses: 0, uncacheable: 0, loaded: 0, stored: 0, loadMs: 0, missed: [] as string[], skipped: [] as string[] };
if (BUILD) Object.assign(globalThis, { __kgFigureCache: { stats, get poisoned() { return poisoned; }, get pending() { return fresh.size; } } });
let database: Promise<IDBDatabase | null> | null = null;
const loadedRanges = new Map<string, Promise<void>>();

const request = <R>(r: IDBRequest<R>) =>
  new Promise<R>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
function open() {
  if (!BUILD) return Promise.resolve(null);
  return (database ??= new Promise<IDBDatabase | null>((resolve) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => resolve(r.result);
      r.onerror = r.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  }));
}
const scoped = (key: string) => BUILD + SEP + key;

function loadRange(prefix: string) {
  let job = loadedRanges.get(prefix);
  if (!job) loadedRanges.set(prefix, (job = readRange(prefix).catch(() => {})));
  return job;
}
async function readRange(prefix: string) {
  const db = await open();
  if (!db || poisoned) return;
  const range = IDBKeyRange.bound(scoped(prefix), scoped(prefix) + "\uffff");
  const store = db.transaction(STORE, "readonly").objectStore(STORE);
  const [keys, values] = await Promise.all([request<IDBValidKey[]>(store.getAllKeys(range)), request<unknown[]>(store.getAll(range))]);
  if (poisoned) return;
  keys.forEach((k, i) => {
    const key = String(k).slice(BUILD!.length + 1);
    if (seen.has(key)) return;
    seen.add(key);
    loaded.set(key, values[i] as Entry);
    stats.loaded++;
  });
}

/**
 * Loads the cached steps of these armies and sides before their figures are
 * built (the board's load). Never throws, and gives up waiting after a few
 * seconds: a slow or broken store only means a normal build.
 */
export async function loadFigureCache(lineup: { army: string; side: string }[]): Promise<void> {
  if (!BUILD) return;
  const start = performance.now();
  const work = Promise.all(rangesOf(lineup).map((prefix) => loadRange(prefix)));
  await Promise.race([work, new Promise((resolve) => setTimeout(resolve, 5000))]);
  stats.loadMs = Math.round(performance.now() - start);
  // Then every other army's entries, so a lineup chosen in the hall builds
  // from them too (read off the main thread; only their decoding, a few tens
  // of milliseconds, lands on it), and the removal of older builds' entries.
  void loadRange("");
  later(async () => {
    const db = await open();
    if (!db) return;
    const store = db.transaction(STORE, "readwrite").objectStore(STORE);
    store.delete(IDBKeyRange.upperBound(BUILD + SEP, true));
    store.delete(IDBKeyRange.lowerBound(BUILD + SEP + "\uffff", true));
  }, 1500);
}

const rangesOf = (lineup: { army: string; side: string }[]) => [
  ...new Set(lineup.flatMap(({ army, side }) => [`${army}|${side}|`, `${army}|*|`])),
];
/**
 * Starts reading the opening board's entries as soon as the game's code is
 * evaluated, so they are in memory by the time its figures are built: an
 * await that is still pending there lets the render loop run its first,
 * costly frames ahead of the board.
 */
export function preloadFigureCache(lineup: { army: string; side: string }[]) {
  if (BUILD) for (const prefix of rangesOf(lineup)) void loadRange(prefix);
}

function later(work: () => void, delay: number) {
  setTimeout(() => {
    if (typeof requestIdleCallback === "function") requestIdleCallback(() => work(), { timeout: 5000 });
    else work();
  }, delay);
}

let flushing = false;
function scheduleFlush() {
  if (flushing || poisoned || BUILD === "test") return;
  flushing = true;
  later(async () => {
    flushing = false;
    const db = await open();
    if (!db || poisoned || !fresh.size) return;
    try {
      const store = db.transaction(STORE, "readwrite").objectStore(STORE);
      for (const [key, entry] of fresh) store.put(entry, scoped(key));
      stats.stored += fresh.size;
    } catch (error) {
      console.warn("[figures] could not store the figure cache", error);
    }
    fresh.clear();
  }, 4000);
}

function poison(why: string) {
  if (poisoned) return;
  poisoned = true;
  console.warn("[figures] figure cache entry did not fit (" + why + "); clearing the cache");
  loaded.clear();
  fresh.clear();
  void open().then((db) => {
    if (db) db.transaction(STORE, "readwrite").objectStore(STORE).clear();
  });
}

function take(key: string) {
  const entry = loaded.get(key);
  if (entry) loaded.delete(key);
  if (entry) stats.hits++;
  else if (stats.missed.push(key) > 40) stats.missed.shift();
  if (!entry) stats.misses++;
  seen.add(key);
  return entry;
}
function keep(key: string, entry: Entry) {
  if (poisoned) return;
  seen.add(key);
  fresh.set(key, entry);
  scheduleFlush();
}

// ---------------------------------------------------------------- scope

let scope: { army: string; side: string; rank: string; counts: Map<string, number> } | null = null;

/** Runs one figure's build with the cache active (the board's templates). */
export function withFigureCache<R>(army: string, side: string, rank: string, build: () => R): R {
  if (!BUILD || poisoned) return build();
  const outer = scope;
  scope = { army, side, rank, counts: new Map() };
  try {
    return build();
  } finally {
    scope = outer;
  }
}
function stepKey(step: string) {
  if (!scope || poisoned) return null;
  const n = scope.counts.get(step) ?? 0;
  scope.counts.set(step, n + 1);
  return `${scope.army}|${scope.side}|${scope.rank}|${step}#${n}`;
}
/** Shared within an army (both sides, every rank): keyed meshes and atlases. */
const sharedKey = (kind: string, key: string) => (scope && !poisoned ? `${scope.army}|*|${kind}|${key}` : null);

// ---------------------------------------------------------------- values

/**
 * `make()`'s result, or the one it gave in an earlier launch of this build.
 * Structured-cloneable data only (typed arrays, arrays, plain objects).
 */
export function cachedValue<V>(key: string, make: () => V): V {
  const k = sharedKey("value", key);
  if (!k) return make();
  const hit = take(k);
  if (hit?.kind === "value") return hit.value as V;
  if (hit) poison("value " + key);
  const value = make();
  try {
    keep(k, { kind: "value", value: structuredClone(value) });
  } catch {
    /* not cloneable: just not cached */
  }
  return value;
}

// ---------------------------------------------------------------- geometries

function storeAttribute(a: T.BufferAttribute): StoredAttribute | null {
  const cls = className(a);
  if (!cls || !ArrayBuffer.isView(a.array)) return null;
  return {
    cls, array: (a.array as Arr).slice() as Arr, itemSize: a.itemSize, normalized: a.normalized,
    usage: a.usage, name: a.name, gpuType: a.gpuType,
  };
}
function restoreAttribute(s: StoredAttribute): T.BufferAttribute {
  const cls = CLASSES[s.cls];
  if (!cls) throw new Error("attribute class " + s.cls);
  const a = new cls(s.array, s.itemSize, s.normalized);
  a.usage = s.usage as T.Usage;
  a.name = s.name;
  a.gpuType = s.gpuType as T.AttributeGPUType;
  return a;
}

/** A keyed procedural mesh stored by an earlier launch, or undefined. */
export function storedGeometry(kind: string, key: string): T.BufferGeometry | undefined {
  const k = sharedKey(kind, key);
  if (!k) return undefined;
  const hit = take(k);
  if (!hit) return undefined;
  try {
    if (hit.kind !== "geometry") throw new Error("kind");
    const g = new T.BufferGeometry();
    for (const [name, s] of Object.entries(hit.attributes)) {
      if (name === "@index") g.setIndex(restoreAttribute(s));
      else g.setAttribute(name, restoreAttribute(s));
    }
    return g;
  } catch {
    poison("geometry " + key);
    return undefined;
  }
}

/** Keeps a freshly built keyed mesh for later launches (plain meshes only). */
export function storeGeometry(kind: string, key: string, g: T.BufferGeometry) {
  const k = sharedKey(kind, key);
  if (!k) return;
  if (g.groups.length || Object.keys(g.morphAttributes).length || Object.keys(g.userData).length) return;
  if (g.drawRange.start !== 0 || g.drawRange.count !== Infinity || g.boundingBox || g.boundingSphere) return;
  const attributes: Record<string, StoredAttribute> = {};
  for (const [name, a] of Object.entries(g.attributes)) {
    const s = (a as T.BufferAttribute).isBufferAttribute ? storeAttribute(a as T.BufferAttribute) : null;
    if (!s) return;
    attributes[name] = s;
  }
  if (g.index) {
    const s = storeAttribute(g.index);
    if (!s) return;
    attributes["@index"] = s;
  }
  keep(k, { kind: "geometry", attributes });
}

// ---------------------------------------------------------------- steps

const ids = new WeakMap<object, number>();
let nextId = 1;
const idOf = (o: unknown) => {
  if (o === null || o === undefined) return String(o);
  if (typeof o !== "object" && typeof o !== "function") return String(o);
  let id = ids.get(o as object);
  if (id === undefined) ids.set(o as object, (id = nextId++));
  return "#" + id;
};
function hashArray(a: ArrayLike<number> & { buffer?: ArrayBufferLike; byteOffset?: number; byteLength?: number }) {
  let h = 0x811c9dc5;
  if (ArrayBuffer.isView(a)) {
    const view = a as unknown as ArrayBufferView;
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
  } else for (let i = 0; i < a.length; i++) h = Math.imul(h ^ (a[i] * 1e6), 0x01000193);
  return (h >>> 0).toString(36);
}
/** A value's state for the fingerprint: contents of plain data, identities of everything else. */
function describe(value: unknown, depth = 0): string {
  if (value === null || typeof value !== "object") return typeof value === "function" ? "fn" + idOf(value) : String(value);
  if (ArrayBuffer.isView(value)) return `${value.constructor.name}${idOf(value)}:${(value as Arr).length}:${hashArray(value as Arr)}`;
  const v = value as Record<string, unknown> & { isColor?: boolean; isVector2?: boolean; isVector3?: boolean; isTexture?: boolean; version?: number };
  if (v.isColor || v.isVector2 || v.isVector3) return JSON.stringify(value);
  if (v.isTexture) return `tex${idOf(value)}v${v.version}img${idOf((value as T.Texture).image)}`;
  if (depth > 4) return "obj" + idOf(value);
  const proto = Object.getPrototypeOf(value);
  if (Array.isArray(value)) return "[" + value.map((x) => describe(x, depth + 1)).join(",") + "]";
  if (proto !== Object.prototype && proto !== null) return "obj" + idOf(value);
  return "{" + Object.keys(value).sort().map((k) => k + ":" + describe(v[k], depth + 1)).join(",") + "}";
}

/** Object keys of the scene graph's objects handled explicitly by the fingerprint. */
const OBJECT_KEYS = new Set([
  "uuid", "id", "parent", "children", "rotation", "quaternion", "position", "scale", "matrix", "matrixWorld",
  "modelViewMatrix", "normalMatrix", "matrixWorldNeedsUpdate", "userData", "geometry", "material", "skeleton", "bindMatrix",
  "bindMatrixInverse", "boundingBox", "boundingSphere", "layers", "up", "animations", "morphTargetInfluences",
  "morphTargetDictionary",
]);
const MATERIAL_SKIP = new Set(["uuid", "id"]);
const GEOMETRY_KEYS = new Set(["uuid", "id", "attributes", "index", "boundingBox", "boundingSphere", "morphAttributes", "userData"]);

interface Snapshot {
  geometries: T.BufferGeometry[];
  skinned: T.SkinnedMesh[];
  print: string;
  matrices: string;
  attributes: Map<T.BufferGeometry, Map<string, { attr: T.BufferAttribute | T.InterleavedBufferAttribute; array: Arr; copy: Arr; desc: string }>>;
  bounds: string[];
}

function meshesOf(root: T.Object3D) {
  const geometries: T.BufferGeometry[] = [], skinned: T.SkinnedMesh[] = [];
  const seenGeometry = new Set<T.BufferGeometry>();
  root.traverse((o) => {
    const m = o as T.SkinnedMesh;
    if (m.isSkinnedMesh) skinned.push(m);
    if (m.geometry && !seenGeometry.has(m.geometry)) {
      seenGeometry.add(m.geometry);
      geometries.push(m.geometry);
    }
  });
  return { geometries, skinned };
}
const boxOf = (b: T.Box3 | null) => (b ? [...b.min.toArray(), ...b.max.toArray()] : null);
const sphereOf = (s: T.Sphere | null) => (s ? [...s.center.toArray(), s.radius] : null);
const boundsOf = (o: { boundingBox: T.Box3 | null; boundingSphere: T.Sphere | null }) =>
  JSON.stringify([boxOf(o.boundingBox), sphereOf(o.boundingSphere)]);

function snapshot(root: T.Object3D): Snapshot {
  const { geometries, skinned } = meshesOf(root);
  const print: string[] = [], matrices: string[] = [];
  const materials = new Set<T.Material>();
  root.traverse((o) => {
    const parts = [o.type, o.name, idOf(o), idOf(o.parent), o.children.map(idOf).join(" "), o.position.toArray(), o.quaternion.toArray(),
      o.scale.toArray(), o.up.toArray(), o.layers.mask, describe(o.userData), idOf(o.animations), o.animations.length];
    for (const key of Object.keys(o)) if (!OBJECT_KEYS.has(key)) parts.push(key + "=" + describe((o as unknown as Record<string, unknown>)[key]));
    const m = o as T.SkinnedMesh;
    if (m.geometry) parts.push("geo" + idOf(m.geometry));
    if (m.material) {
      const list = Array.isArray(m.material) ? m.material : [m.material];
      parts.push("mat" + list.map(idOf).join(" "));
      list.forEach((x) => materials.add(x));
    }
    if (m.morphTargetInfluences) parts.push("morph" + m.morphTargetInfluences.join(" ") + describe(m.morphTargetDictionary));
    if (m.isSkinnedMesh) {
      const s = m.skeleton;
      parts.push("skel" + idOf(s) + s.bones.map(idOf).join(" ") + s.boneInverses.map((b) => b.elements.join(" ")).join("/"));
      parts.push("bind" + m.bindMatrix.elements.join(" ") + m.bindMatrixInverse.elements.join(" "));
    }
    print.push(parts.join("|"));
    matrices.push(o.matrix.elements.join(" ") + o.matrixWorld.elements.join(" "));
  });
  for (const material of materials) {
    const props = material as unknown as Record<string, unknown>;
    print.push("material" + idOf(material) + Object.keys(props).filter((k) => !MATERIAL_SKIP.has(k)).map((k) => k + "=" + describe(props[k])).join(";"));
  }
  const attributes: Snapshot["attributes"] = new Map();
  const bounds: string[] = [];
  for (const g of geometries) {
    const parts = ["geometry" + idOf(g), describe(g.userData), describe(g.groups), describe(g.drawRange), String(g.morphTargetsRelative)];
    for (const key of Object.keys(g)) if (!GEOMETRY_KEYS.has(key)) parts.push(key + "=" + describe((g as unknown as Record<string, unknown>)[key]));
    for (const [name, list] of Object.entries(g.morphAttributes)) parts.push("morph:" + name + list.map((a) => idOf(a) + describe((a as T.BufferAttribute).array)).join(","));
    print.push(parts.join("|"));
    const own = new Map<string, { attr: T.BufferAttribute | T.InterleavedBufferAttribute; array: Arr; copy: Arr; desc: string }>();
    const entries: [string, T.BufferAttribute | T.InterleavedBufferAttribute][] = Object.entries(g.attributes);
    if (g.index) entries.push(["@index", g.index]);
    for (const [name, attr] of entries) {
      const array = ((attr as T.InterleavedBufferAttribute).isInterleavedBufferAttribute
        ? (attr as T.InterleavedBufferAttribute).data.array
        : (attr as T.BufferAttribute).array) as Arr;
      const desc = `${attr.itemSize}:${attr.normalized}:${attr.count}:${(attr as T.BufferAttribute).usage}:${attr.name}`;
      own.set(name, { attr, array, copy: array.slice() as Arr, desc });
    }
    attributes.set(g, own);
    bounds.push(boundsOf(g));
  }
  for (const m of skinned) bounds.push(boundsOf(m));
  return { geometries, skinned, print: print.join("\n"), matrices: matrices.join("\n"), attributes, bounds };
}

function sameBytes(a: Arr, b: Arr) {
  if (a.byteLength !== b.byteLength) return false;
  const aligned = a.byteOffset % 4 === 0 && b.byteOffset % 4 === 0 && a.byteLength % 4 === 0;
  const x = aligned ? new Uint32Array(a.buffer, a.byteOffset, a.byteLength / 4) : new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const y = aligned ? new Uint32Array(b.buffer, b.byteOffset, b.byteLength / 4) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

/** What the step changed, or null if it changed anything a replay cannot reproduce. */
let rejected = "";
const reject = (why: string) => ((rejected = why), null);
function record(root: T.Object3D, before: Snapshot): StepEntry | null {
  const after = snapshot(root);
  if (after.print !== before.print) {
    const a = after.print.split("\n"), b = before.print.split("\n");
    const i = a.findIndex((line, k) => line !== b[k]);
    return reject("state: " + (a[i] ?? "").slice(0, 160) + " / " + (b[i] ?? "").slice(0, 160));
  }
  if (after.geometries.length !== before.geometries.length || after.geometries.some((g, i) => g !== before.geometries[i])) return reject("geometries");
  const changes: Change[] = [];
  for (let gi = 0; gi < after.geometries.length; gi++) {
    const g = after.geometries[gi];
    const was = before.attributes.get(g)!, now = after.attributes.get(g)!;
    for (const name of new Set([...was.keys(), ...now.keys()])) {
      const b = was.get(name), a = now.get(name);
      if (!a) {
        changes.push({ op: "delete", g: gi, name });
        continue;
      }
      const interleaved = (a.attr as T.InterleavedBufferAttribute).isInterleavedBufferAttribute;
      if (!b || b.attr !== a.attr) {
        if (interleaved) return reject("interleaved " + name);
        const stored = storeAttribute(a.attr as T.BufferAttribute);
        if (!stored) return reject("attribute class " + name);
        changes.push({ op: "set", g: gi, name, attr: stored });
      } else if (a.array !== b.array) return reject("array swapped " + name);
      else if (a.desc !== b.desc) return reject("attribute changed " + name);
      else if (!sameBytes(a.array, b.copy)) {
        if (interleaved) return reject("interleaved write " + name);
        changes.push({ op: "write", g: gi, name, array: a.array.slice() as Arr });
      }
    }
  }
  const objects: (T.BufferGeometry | T.SkinnedMesh)[] = [...after.geometries, ...after.skinned];
  after.bounds.forEach((b, i) => {
    if (b === before.bounds[i]) return;
    const o = objects[i];
    const geometry = i < after.geometries.length;
    changes.push({ op: "bounds", on: geometry ? "geometry" : "mesh", i: geometry ? i : i - after.geometries.length, box: boxOf(o.boundingBox), sphere: sphereOf(o.boundingSphere) });
  });
  const counts = after.geometries.map((g) => g.getAttribute("position")?.count ?? -1);
  return { kind: "step", counts, changes, matrices: after.matrices !== before.matrices };
}

/** Replays a recorded step; false (and nothing touched) if it does not fit this figure. */
function replay(root: T.Object3D, entry: StepEntry) {
  const { geometries, skinned } = meshesOf(root);
  if (geometries.length !== entry.counts.length) return false;
  if (geometries.some((g, i) => (g.getAttribute("position")?.count ?? -1) !== entry.counts[i])) return false;
  for (const c of entry.changes) {
    if (c.op === "bounds") {
      if (c.i >= (c.on === "geometry" ? geometries.length : skinned.length)) return false;
      continue;
    }
    const g = geometries[c.g];
    if (!g) return false;
    if (c.op === "write") {
      const attr = c.name === "@index" ? g.index : g.getAttribute(c.name);
      if (!attr || (attr as T.InterleavedBufferAttribute).isInterleavedBufferAttribute) return false;
      const array = (attr as T.BufferAttribute).array as Arr;
      if (array.length !== c.array.length || array.constructor !== c.array.constructor) return false;
    } else if (c.op === "set") {
      if (!CLASSES[c.attr.cls]) return false;
      const count = g.getAttribute("position")?.count;
      if (c.name !== "@index" && c.attr.array.length !== count * c.attr.itemSize) return false;
    }
  }
  for (const c of entry.changes) {
    if (c.op === "bounds") {
      const o = c.on === "geometry" ? geometries[c.i] : skinned[c.i];
      o.boundingBox = c.box ? new T.Box3(new T.Vector3().fromArray(c.box), new T.Vector3().fromArray(c.box, 3)) : null;
      o.boundingSphere = c.sphere ? new T.Sphere(new T.Vector3().fromArray(c.sphere), c.sphere[3]) : null;
      continue;
    }
    const g = geometries[c.g];
    if (c.op === "delete") {
      if (c.name === "@index") g.setIndex(null);
      else g.deleteAttribute(c.name);
    } else if (c.op === "set") {
      const attr = restoreAttribute(c.attr);
      if (c.name === "@index") g.setIndex(attr);
      else g.setAttribute(c.name, attr);
    } else {
      const attr = (c.name === "@index" ? g.index : g.getAttribute(c.name)) as T.BufferAttribute;
      (attr.array as Arr).set(c.array as never);
      attr.needsUpdate = true;
    }
  }
  if (entry.matrices) root.updateMatrixWorld(true);
  return true;
}

/**
 * Runs `run`, a deterministic step that writes the vertex attributes of the
 * figure under `root`, or replays what it wrote in an earlier launch of this
 * build. Steps are told apart by name and by call order within the figure.
 */
export function cachedStep(root: T.Object3D, step: string, run: () => void): void {
  const key = stepKey(step);
  if (!key) return run();
  const hit = take(key);
  if (hit) {
    if (hit.kind === "step" && replay(root, hit)) return;
    poison("step " + key);
    return run();
  }
  const before = snapshot(root);
  run();
  const entry = record(root, before);
  if (entry) keep(key, entry);
  else {
    stats.uncacheable++;
    if (stats.skipped.push(key + " (" + rejected + ")") > 40) stats.skipped.shift();
    console.debug("[figures] step not cacheable:", key, rejected);
  }
}

/** Tests only: an in-memory cache, and a stand-in for quitting and relaunching. */
export const figureCacheTesting = {
  enable() {
    BUILD = "test";
  },
  relaunch() {
    for (const [key, entry] of fresh) loaded.set(key, entry);
    fresh.clear();
    seen.clear();
  },
  stats,
};
