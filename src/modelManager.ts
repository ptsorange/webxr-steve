import * as THREE from 'three';

export interface ModelModule {
  spawn(): THREE.Object3D;
  update?(obj: THREE.Object3D, elapsed: number, delta: number): void;
}
interface Entry { mod: ModelModule; obj: THREE.Object3D }
interface Label { sprite: THREE.Sprite; target: THREE.Object3D; topOffset: number }

/**
 * models/config.json に保存する、モデルごとの配置。
 * 各モデルの update が位置を毎フレーム上書きするので、update の後に毎フレーム適用する。
 */
export interface Pose { x: number; z: number; rotY: number }
export type ModelConfig = Record<string, Pose>;

const CONFIG_URL = '/api/models/config'; // vite.config.ts の dev サーバーが src/models/config.json を読み書きする
const SAVE_DEBOUNCE_MS = 300;

const mods = import.meta.glob<ModelModule>('./models/*.ts', { eager: true });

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
} = import.meta.hot?.data.state ?? { entries: new Map(), config: {}, labels: new Map(), labelsOpen: false };
state.config ??= {};
state.labels ??= new Map();
state.labelsOpen ??= false;
if (import.meta.hot) import.meta.hot.data.state = state;

/** './models/house.ts' → 'house'(config.json のキー) */
function keyOf(path: string): string {
  return path.replace(/^.*\//, '').replace(/\.ts$/, '');
}

function applyPose(key: string, obj: THREE.Object3D): void {
  const pose = state.config[key];
  if (!pose) return;
  // y(上下の揺れなど)は update に任せ、水平位置と向きだけ上書きする
  obj.position.x = pose.x;
  obj.position.z = pose.z;
  obj.rotation.y = pose.rotY;
}

function sanitizeConfig(data: unknown): ModelConfig {
  const out: ModelConfig = {};
  if (typeof data !== 'object' || data === null) return out;
  for (const [key, v] of Object.entries(data as Record<string, unknown>)) {
    const p = v as Partial<Pose> | null;
    if (p && [p.x, p.z, p.rotY].every((n) => typeof n === 'number' && Number.isFinite(n))) {
      out[key] = { x: p.x!, z: p.z!, rotY: p.rotY! };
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
    for (const [path, e] of state.entries) applyPose(keyOf(path), e.obj);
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

// ===== モデルコンフィグ(各モデルの上にファイル名を出す) =====
const LABEL_WIDTH = 1.2;  // ラベルの幅(m)
const LABEL_HEIGHT = 0.3; // ラベルの高さ(m)
const LABEL_GAP = 0.35;   // モデルの一番上からラベルの中心までの距離(m)

function createLabelSprite(text: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(20, 20, 24, 0.88)';
  ctx.strokeStyle = '#ffd60a';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.roundRect(4, 4, canvas.width - 8, canvas.height - 8, 24);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 60px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 4);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }) // 他のものに隠れないように
  );
  sprite.scale.set(LABEL_WIDTH, LABEL_HEIGHT, 1);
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
    const topOffset = box.isEmpty() ? 1 : box.max.y - entry.obj.position.y;
    const sprite = createLabelSprite(`${keyOf(path)}.ts`);
    scene.add(sprite);
    state.labels.set(path, { sprite, target: entry.obj, topOffset });
  }
}

function updateLabels(): void {
  for (const [path, label] of state.labels) {
    const obj = state.entries.get(path)?.obj;
    if (!obj) continue;
    label.sprite.position.set(obj.position.x, obj.position.y + label.topOffset + LABEL_GAP, obj.position.z);
  }
}

/** 各モデルの上にファイル名(house.ts など)を出す。出したモデルの名前(拡張子なし)を返す。 */
export function showModelLabels(): string[] {
  state.labelsOpen = true;
  syncLabels();
  return listModelKeys();
}

/** ラベルを消す。開いていたなら true。 */
export function hideModelLabels(): boolean {
  const wasOpen = state.labelsOpen;
  state.labelsOpen = false;
  syncLabels();
  return wasOpen;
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
    if (mods[path] !== e.mod) {
      scene.remove(e.obj);
      disposeObject(e.obj);
      state.entries.delete(path);
    }
  }
  // 新しく出た・作り直しのモデルを spawn する
  for (const [path, mod] of Object.entries(mods)) {
    if (state.entries.has(path)) continue;
    try {
      const obj = mod.spawn();
      applyPose(keyOf(path), obj); // 保存済みの配置があればそちらを使う
      scene.add(obj); 2
      state.entries.set(path, { mod, obj });
    } catch (err) {
      console.error(`spawn failed: ${path}`, err);
    }
  }
  syncLabels(); // 開いている間にモデルが増減・作り直されたら、ラベルも合わせる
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
    e.mod.update?.(e.obj, elapsed, delta);
    applyPose(keyOf(path), e.obj);
  }
  updateLabels(); // モデルの動きにラベルを追従させる
}

/** AI が選べるモデルの名前(src/models/*.ts のファイル名。house.ts なら 'house')。 */
export function listModelKeys(): string[] {
  return Object.keys(mods).map(keyOf).filter((k) => k !== 'config').sort();
}

export interface MovedModelInfo {
  name: string;
  from: { x: number; y: number; z: number };
  to: { x: number; y: number; z: number; rotY: number };
}

/**
 * 名前(house など)で指定したモデルの位置(XZ)と向き(Y軸回転)を指定のものにして、
 * config.json に保存する。そんな名前のモデルがなければ null。
 */
export function moveModelTo(key: string, point: THREE.Vector3, rotY: number): MovedModelInfo | null {
  for (const [path, entry] of state.entries) {
    if (keyOf(path) !== key) continue;

    const obj = entry.obj;
    const from = { x: obj.position.x, y: obj.position.y, z: obj.position.z };

    state.config[key] = { x: point.x, z: point.z, rotY };
    applyPose(key, obj); // 次のフレームを待たず、この場で反映
    scheduleSave();

    return {
      name: key,
      from,
      to: { x: point.x, y: obj.position.y, z: point.z, rotY },
    };
  }
  return null;
}

if (import.meta.hot) import.meta.hot.accept(); // 自分自身を受け取り側にする
reconcile(); // 再評価されたら、ここで差分を反映する
