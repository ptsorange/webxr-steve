import * as THREE from 'three';

export interface ModelModule {
  spawn(): THREE.Object3D;
  update?(obj: THREE.Object3D, elapsed: number, delta: number): void;
}
interface Entry {
  mod: ModelModule;
  obj: THREE.Object3D;
  /** spawn 直後の y。config の y(絶対値)との差を、update の後に足して高さを変える */
  baseY: number;
  /** spawn 直後の scale。config の scale(倍率)を掛けて大きさを変える */
  baseScale: THREE.Vector3;
  /** いま obj.position.y に足している y のずれ(次のフレームの update の前に引く) */
  appliedY: number;
}
interface Label {
  sprite: THREE.Sprite;
  canvas: HTMLCanvasElement;
  target: THREE.Object3D;
  /** scale=1 のときの、モデルの位置からモデルの一番上までの高さ(m) */
  topUnit: number;
  /** いま描いている文字(変わったときだけ描き直す) */
  text: string;
}

/**
 * models/config.json に保存する、モデルごとの配置。
 * 各モデルの update が位置を毎フレーム上書きするので、update の後に毎フレーム適用する。
 * y / scale は後から足した項目なので、無い(古い config.json)ときはモデルのファイルの値のまま。
 */
export interface Pose { x: number; z: number; rotY: number; y?: number; scale?: number }
export type ModelConfig = Record<string, Pose>;

/**
 * AI や Web の設定画面から見る姿勢。人が読みやすい単位にしてある。
 * x, y, z: メートル / size: 元の大きさに対する倍率(1 = 元のまま) / rotate: Y軸回転(度)
 */
export interface ModelPose { x: number; y: number; z: number; size: number; rotate: number }

const CONFIG_URL = '/api/models/config'; // vite.config.ts の dev サーバーが src/models/config.json を読み書きする
const SAVE_DEBOUNCE_MS = 300;
const MIN_SIZE = 0.01;
const MAX_SIZE = 100;
const RAD2DEG = 180 / Math.PI;

// HMR で再評価されても保持する状態
const state: {
  scene?: THREE.Scene;
  entries: Map<string, Entry>;
  config: ModelConfig;
  configRequested?: boolean;
  saveTimer?: ReturnType<typeof setTimeout>;
  /** モデルの上に出すファイル名のラベル(モデルコンフィグを開いている間だけ) */
  labels: Map<string, Label>;
  labelsOpen: boolean;
  /** モデルの増減・配置の変更・コンフィグの開閉を知りたい人(Web の設定画面) */
  listeners: Set<() => void>;
} = import.meta.hot?.data.state ?? {
  entries: new Map(),
  config: {},
  labels: new Map(),
  labelsOpen: false,
  listeners: new Set(),
};
state.config ??= {};
state.labels ??= new Map();
state.labelsOpen ??= false;
state.listeners ??= new Set();
if (import.meta.hot) import.meta.hot.data.state = state;

/** 配置・モデルの増減・コンフィグの開閉が変わったときに呼ばれる関数を登録する。解除用の関数を返す。 */
export function onModelConfigChange(fn: () => void): () => void {
  state.listeners.add(fn);
  return () => state.listeners.delete(fn);
}

function notify(): void {
  for (const fn of state.listeners) fn();
}

/** './models/house.ts' → 'house'(config.json のキー) */
function keyOf(path: string): string {
  return path.replace(/^.*\//, '').replace(/\.ts$/, '');
}

function findEntry(key: string): Entry | null {
  for (const [path, e] of state.entries) if (keyOf(path) === key) return e;
  return null;
}

function clearYOffset(e: Entry): void {
  e.obj.position.y -= e.appliedY;
  e.appliedY = 0;
}

function applyPose(key: string, e: Entry): void {
  const pose = state.config[key];
  if (!pose) return;
  const obj = e.obj;
  // 水平位置と向きは config の値で上書きする
  obj.position.x = pose.x;
  obj.position.z = pose.z;
  obj.rotation.y = pose.rotY;
  // y は update(上下の揺れなど)を活かすため、上書きではなく「spawn 時の高さとのずれ」を足す
  clearYOffset(e);
  if (pose.y !== undefined) {
    e.appliedY = pose.y - e.baseY;
    obj.position.y += e.appliedY;
  }
  if (pose.scale !== undefined) obj.scale.copy(e.baseScale).multiplyScalar(pose.scale);
}

function sanitizeConfig(data: unknown): ModelConfig {
  const out: ModelConfig = {};
  if (typeof data !== 'object' || data === null) return out;
  const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
  for (const [key, v] of Object.entries(data as Record<string, unknown>)) {
    const p = v as Partial<Pose> | null;
    if (p && finite(p.x) && finite(p.z) && finite(p.rotY)) {
      const pose: Pose = { x: p.x, z: p.z, rotY: p.rotY };
      if (finite(p.y)) pose.y = p.y;
      if (finite(p.scale) && p.scale > 0) pose.scale = p.scale;
      out[key] = pose;
    }
  }
  return out;
}

async function loadConfig(): Promise<void> {
  try {
    const res = await fetch(CONFIG_URL);
    if (!res.ok) return;
    // 読み込み中に動かされたぶんは、動かした側を優先する
    state.config = { ...sanitizeConfig(await res.json()), ...state.config };
    for (const [path, e] of state.entries) applyPose(keyOf(path), e);
    notify();
  } catch (err) {
    console.warn('models config を読み込めませんでした(dev サーバー以外では保存されません):', err);
  }
}

function scheduleSave(): void {
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(async () => {
    try {
      const res = await fetch(CONFIG_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state.config),
      });
      if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
    } catch (err) {
      console.warn('models config を保存できませんでした:', err);
    }
  }, SAVE_DEBOUNCE_MS);
}

// ===== 配置の読み書き(AI ツール・Web の設定画面用) =====

/** config にあればその値、なければモデルのファイルが決めた今の値(ラジアン・倍率) */
function rawPose(key: string, e: Entry): Required<Pose> {
  const c = state.config[key];
  return {
    x: c?.x ?? e.obj.position.x,
    y: c?.y ?? e.baseY,
    z: c?.z ?? e.obj.position.z,
    scale: c?.scale ?? 1,
    rotY: c?.rotY ?? e.obj.rotation.y,
  };
}

const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits;
/** 角度を -180〜180 に収める */
const wrapDeg = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

function poseOf(key: string, e: Entry): ModelPose {
  const r = rawPose(key, e);
  return {
    x: round(r.x, 3),
    y: round(r.y, 3),
    z: round(r.z, 3),
    size: round(r.scale, 3),
    rotate: round(wrapDeg(r.rotY * RAD2DEG), 1),
  };
}

/** 名前(house など)で指定したモデルの、今の配置。なければ null。 */
export function getModelPose(key: string): ModelPose | null {
  const e = findEntry(key);
  return e ? poseOf(key, e) : null;
}

/** 全モデルの今の配置。 */
export function listModelPoses(): Record<string, ModelPose> {
  const out: Record<string, ModelPose> = {};
  for (const [path, e] of state.entries) out[keyOf(path)] = poseOf(keyOf(path), e);
  return out;
}

export interface ChangedPose { name: string; before: ModelPose; after: ModelPose }

/**
 * 指定した項目だけ書き換えて、config.json に保存する(省略した項目は今のまま)。
 * そんな名前のモデルがなければ null。
 */
export function setModelPose(key: string, patch: Partial<ModelPose>): ChangedPose | null {
  const e = findEntry(key);
  if (!e) return null;

  const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  const before = poseOf(key, e);
  const raw = rawPose(key, e);
  state.config[key] = {
    x: num(patch.x, raw.x),
    y: num(patch.y, raw.y),
    z: num(patch.z, raw.z),
    scale: Math.min(MAX_SIZE, Math.max(MIN_SIZE, num(patch.size, raw.scale))),
    rotY: patch.rotate === undefined ? raw.rotY : num(patch.rotate, raw.rotY * RAD2DEG) / RAD2DEG,
  };
  applyPose(key, e); // 次のフレームを待たず、この場で反映
  scheduleSave();
  notify();
  return { name: key, before, after: poseOf(key, e) };
}

// ===== モデルコンフィグ(各モデルの上にファイル名と配置を出す) =====
const LABEL_WIDTH = 1.2;   // ラベルの幅(m)
const LABEL_PX_W = 512;
const LABEL_PX_H = 208;
const LABEL_GAP = 0.45;    // モデルの一番上からラベルの中心までの距離(m)

function labelLines(key: string, e: Entry): string[] {
  const p = poseOf(key, e);
  return [
    `${key}.ts`,
    `x ${p.x.toFixed(2)}  y ${p.y.toFixed(2)}  z ${p.z.toFixed(2)}`,
    `size ${p.size.toFixed(2)}  rotate ${p.rotate.toFixed(1)}°`,
  ];
}

function drawLabel(canvas: HTMLCanvasElement, lines: string[]): void {
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(20, 20, 24, 0.88)';
  ctx.strokeStyle = '#ffd60a';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.roundRect(4, 4, canvas.width - 8, canvas.height - 8, 24);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 56px sans-serif';
  ctx.fillText(lines[0], canvas.width / 2, 54);
  ctx.font = 'bold 36px monospace';
  ctx.fillText(lines[1], canvas.width / 2, 116);
  ctx.fillText(lines[2], canvas.width / 2, 164);
}

function createLabelSprite(canvas: HTMLCanvasElement): THREE.Sprite {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }) // 他のものに隠れないように
  );
  sprite.scale.set(LABEL_WIDTH, (LABEL_WIDTH * LABEL_PX_H) / LABEL_PX_W, 1);
  sprite.renderOrder = 10;
  return sprite;
}

function removeLabel(label: Label): void {
  label.sprite.removeFromParent();
  label.sprite.material.map?.dispose();
  label.sprite.material.dispose();
}

/** 開いているかどうかと、今あるモデルに合わせてラベルを作る・消す */
function syncLabels(): void {
  const scene = state.scene;
  if (!scene) return;

  for (const [path, label] of state.labels) {
    if (!state.labelsOpen || state.entries.get(path)?.obj !== label.target) {
      removeLabel(label);
      state.labels.delete(path);
    }
  }
  if (!state.labelsOpen) return;

  for (const [path, entry] of state.entries) {
    if (state.labels.has(path)) continue;
    const box = new THREE.Box3().setFromObject(entry.obj);
    const topUnit = box.isEmpty() ? 1 : (box.max.y - entry.obj.position.y) / (entry.obj.scale.y || 1);
    const canvas = document.createElement('canvas');
    canvas.width = LABEL_PX_W;
    canvas.height = LABEL_PX_H;
    const lines = labelLines(keyOf(path), entry);
    drawLabel(canvas, lines);
    const sprite = createLabelSprite(canvas);
    scene.add(sprite);
    state.labels.set(path, { sprite, canvas, target: entry.obj, topUnit, text: lines.join('\n') });
  }
}

function updateLabels(): void {
  for (const [path, label] of state.labels) {
    const e = state.entries.get(path);
    if (!e) continue;

    // 配置が変わったら(AI・Web・ピンチ移動のどれでも)文字を描き直す
    const lines = labelLines(keyOf(path), e);
    const text = lines.join('\n');
    if (text !== label.text) {
      label.text = text;
      drawLabel(label.canvas, lines);
      if (label.sprite.material.map) label.sprite.material.map.needsUpdate = true;
    }

    const top = label.topUnit * e.obj.scale.y;
    label.sprite.position.set(e.obj.position.x, e.obj.position.y + top + LABEL_GAP, e.obj.position.z);
  }
}

/** 各モデルの上にファイル名(house.ts など)と配置を出す。出したモデルの名前(拡張子なし)を返す。 */
export function showModelLabels(): string[] {
  state.labelsOpen = true;
  syncLabels();
  notify();
  return listModelKeys();
}

/** ラベルを消す。開いていたなら true。 */
export function hideModelLabels(): boolean {
  const wasOpen = state.labelsOpen;
  state.labelsOpen = false;
  syncLabels();
  if (wasOpen) notify();
  return wasOpen;
}

export function isModelLabelsOpen(): boolean {
  return state.labelsOpen;
}

function disposeObject(root: THREE.Object3D): void {
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.geometry.dispose();
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
  });
}

function reconcile(): void {
  const scene = state.scene;
  if (!scene) return;

  // 消えた・差し替わった(編集された)モデルを外す
  for (const [path, e] of state.entries) {
    if (import.meta.glob<ModelModule>('./models/*.ts', { eager: true })[path] !== e.mod) {
      scene.remove(e.obj);
      disposeObject(e.obj);
      state.entries.delete(path);
    }
  }
  // 新しく出た・作り直しのモデルを spawn する
  for (const [path, mod] of Object.entries(import.meta.glob<ModelModule>('./models/*.ts', { eager: true }))) {
    if (state.entries.has(path)) continue;
    try {
      const obj = mod.spawn();
      const entry: Entry = { mod, obj, baseY: obj.position.y, baseScale: obj.scale.clone(), appliedY: 0 };
      applyPose(keyOf(path), entry); // 保存済みの配置があればそちらを使う
      scene.add(obj);
      state.entries.set(path, entry);
    } catch (err) {
      console.error(`spawn failed: ${path}`, err);
    }
  }
  syncLabels(); // 開いている間にモデルが増減・作り直されたら、ラベルも合わせる
  notify();
}

export function initModels(scene: THREE.Scene): void {
  state.scene = scene;
  reconcile();
  if (!state.configRequested) {
    state.configRequested = true;
    void loadConfig();
  }
}

export function updateModels(elapsed: number, delta: number): void {
  for (const [path, e] of state.entries) {
    clearYOffset(e); // update が y を足し算で動かしても、config のずれが積み重ならないように
    e.mod.update?.(e.obj, elapsed, delta);
    applyPose(keyOf(path), e);
  }
  updateLabels(); // モデルの動きにラベルを追従させる
}

/** AI が選べるモデルの名前(src/models/*.ts のファイル名。house.ts なら 'house')。 */
export function listModelKeys(): string[] {
  return Object.keys(import.meta.glob<ModelModule>('./models/*.ts', { eager: true })).map(keyOf).filter((k) => k !== 'config').sort();
}

export interface MovedModelInfo {
  name: string;
  from: { x: number; y: number; z: number };
  to: { x: number; y: number; z: number; rotY: number };
}

/**
 * 名前(house など)で指定したモデルの位置(XZ)と向き(Y軸回転)を指定のものにして、
 * config.json に保存する(y と size は今のまま)。そんな名前のモデルがなければ null。
 */
export function moveModelTo(key: string, point: THREE.Vector3, rotY: number): MovedModelInfo | null {
  const e = findEntry(key);
  if (!e) return null;

  const obj = e.obj;
  const from = { x: obj.position.x, y: obj.position.y, z: obj.position.z };

  state.config[key] = { ...rawPose(key, e), x: point.x, z: point.z, rotY };
  applyPose(key, e); // 次のフレームを待たず、この場で反映
  scheduleSave();
  notify();

  return {
    name: key,
    from,
    to: { x: point.x, y: obj.position.y, z: point.z, rotY },
  };
}

if (import.meta.hot) import.meta.hot.accept(); // 自分自身を受け取り側にする
reconcile(); // 再評価されたら、ここで差分を反映する
