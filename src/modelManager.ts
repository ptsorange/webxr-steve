import * as THREE from 'three';

export interface ModelModule {
  spawn(): THREE.Object3D;
  update?(obj: THREE.Object3D, elapsed: number, delta: number): void;
}
interface Entry { mod: ModelModule; obj: THREE.Object3D }

const mods = import.meta.glob<ModelModule>('./models/*.ts', { eager: true });

// HMR で再評価されても保持する状態
const state: { scene?: THREE.Scene; entries: Map<string, Entry> } =
  import.meta.hot?.data.state ?? { entries: new Map() };
if (import.meta.hot) import.meta.hot.data.state = state;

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
      scene.add(obj); 2
      state.entries.set(path, { mod, obj });
    } catch (err) {
      console.error(`spawn failed: ${path}`, err);
    }
  }
}

export function initModels(scene: THREE.Scene): void {
  state.scene = scene;
  reconcile();
}

export function updateModels(elapsed: number, delta: number): void {
  for (const e of state.entries.values()) e.mod.update?.(e.obj, elapsed, delta);
}

if (import.meta.hot) import.meta.hot.accept(); // 自分自身を受け取り側にする
reconcile(); // 再評価されたら、ここで差分を反映する