import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// 規約: モデル内の原点=足元(底面)中心 / Y-up / 正面=+Z / 単位=メートル。
// export するのは spawn と update の2つだけ(この名前で固定。buildXxx や updateXxx にしない)。
// import しただけで副作用を起こさない(scene・renderer・document には触らない)。
// 全パーツに name を付ける(検査レポートと --focus が使う)。

/** ワールド上の初期配置。ここを変えると置き場所と向きが変わる。 */
const START = { x: 1.12, y: 0, z: -0.55, rotY: -0.3 };

/** update で毎フレーム足す動き。0 なら静止。 */
const MOTION = { spin: 0, bobHeight: 0, bobSpeed: 2 };

/** 机の実寸(m)。天板の上面が h、机の高さは 0.75m。 */
const DESK = { w: 1.4, d: 0.65, h: 0.75, topT: 0.04, legW: 0.05 };

// spawn の中で呼ぶこと(modelManager が消すときに dispose するので、モジュール共有にしない)
function makeMaterials() {
  return {
    wood: new THREE.MeshStandardMaterial({ color: 0xbf8b58, roughness: 0.62 }),
    woodDark: new THREE.MeshStandardMaterial({ color: 0x8a5f3a, roughness: 0.7 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x3b4048, roughness: 0.5, metalness: 0.25 }),
    black: new THREE.MeshStandardMaterial({ color: 0x1a1d22, roughness: 0.55, metalness: 0.15 }),
    bezel: new THREE.MeshStandardMaterial({ color: 0x0e1014, roughness: 0.45 }),
    screen: new THREE.MeshStandardMaterial({
      color: 0x0a1424,
      emissive: 0x2c5cff,
      emissiveIntensity: 0.6,
      roughness: 0.28,
    }),
    key: new THREE.MeshStandardMaterial({ color: 0x2a2e35, roughness: 0.7 }),
    ceramic: new THREE.MeshStandardMaterial({ color: 0xe8e2d6, roughness: 0.45 }),
    coffee: new THREE.MeshStandardMaterial({ color: 0x3a2114, roughness: 0.35 }),
    leaf: new THREE.MeshStandardMaterial({ color: 0x4f8f3f, roughness: 0.75, flatShading: true }),
    pot: new THREE.MeshStandardMaterial({ color: 0xc2663f, roughness: 0.75 }),
    led: new THREE.MeshStandardMaterial({ color: 0x0d2c2c, emissive: 0x35e0d0, emissiveIntensity: 0.8 }),
  };
}
type Mats = ReturnType<typeof makeMaterials>;

// 段階1: 骨格(天板・脚・引き出し・モニター・PC本体)
function addBody(g: THREE.Group, m: Mats): void {
  // 天板(上面 = h)
  const top = new THREE.Mesh(new THREE.BoxGeometry(DESK.w, DESK.topT, DESK.d), m.wood);
  top.name = 'deskTop';
  top.position.y = DESK.h - DESK.topT / 2;
  g.add(top);

  // 左側の脚2本(右側は引き出し棚が支える)
  const legH = DESK.h - DESK.topT + 0.002;
  const legGeo = new THREE.BoxGeometry(DESK.legW, legH, DESK.legW);
  for (const sz of [-1, 1]) {
    const leg = new THREE.Mesh(legGeo, m.metal);
    leg.name = 'leg';
    leg.position.set(-(DESK.w / 2 - 0.06 - DESK.legW / 2), legH / 2, sz * 0.24);
    g.add(leg);
  }

  // 奥の横桟(脚の補強)
  const stretcher = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.03, 0.04), m.metal);
  stretcher.name = 'stretcher';
  stretcher.position.set(-0.19, 0.18, -0.24);
  g.add(stretcher);

  // 右側の引き出し棚(床から天板下まで)
  const pedH = DESK.h - DESK.topT + 0.002;
  const pedestal = new THREE.Mesh(new THREE.BoxGeometry(0.44, pedH, 0.55), m.woodDark);
  pedestal.name = 'pedestal';
  pedestal.position.set(0.46, pedH / 2, 0);
  g.add(pedestal);

  // 机の下のPCタワー(左側)
  const tower = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.422, 0.42), m.black);
  tower.name = 'tower';
  tower.position.set(-0.42, 0.211, 0.02);
  g.add(tower);

  // モニターの台座
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.014, 20), m.metal);
  base.name = 'monitorBase';
  base.position.set(0, DESK.h + 0.007, -0.11);
  g.add(base);

  // モニターの支柱(画面の前面より奥に置いて、画面にはみ出さないようにする)
  const pole = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.27, 0.04), m.metal);
  pole.name = 'monitorPole';
  pole.position.set(0, DESK.h + 0.014 + 0.135, -0.115);
  g.add(pole);

  // モニター本体(画面は別パーツで貼る)
  const panel = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.38, 0.03), m.bezel);
  panel.name = 'monitor';
  panel.position.set(0, 1.1, -0.1);
  g.add(panel);
}

// 段階2: 細部(画面・キーボード・小物・引き出し・配線)
function addDetails(g: THREE.Group, m: Mats): void {
  // --- モニター画面(ベゼルより 0.002 手前) ---
  const display = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.34), m.screen);
  display.name = 'display';
  display.position.set(0, 1.1, -0.083);
  g.add(display);

  // 画面上のウィンドウとタスクバー
  const uiMat = new THREE.MeshStandardMaterial({
    color: 0x1b2b4a,
    emissive: 0x4a7dff,
    emissiveIntensity: 0.45,
    roughness: 0.4,
  });
  const uiBright = new THREE.MeshStandardMaterial({
    color: 0x2a3f66,
    emissive: 0x9dbbff,
    emissiveIntensity: 0.4,
    roughness: 0.4,
  });
  const windowGeo = new THREE.PlaneGeometry(0.3, 0.17);
  const winA = new THREE.Mesh(windowGeo, uiMat);
  winA.name = 'uiWindow';
  winA.position.set(-0.12, 1.16, -0.081);
  g.add(winA);

  const winB = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.12), uiMat);
  winB.name = 'uiWindow';
  winB.position.set(0.16, 1.11, -0.081);
  g.add(winB);

  const taskbar = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.028), uiBright);
  taskbar.name = 'taskbar';
  taskbar.position.set(0, 0.948, -0.081);
  g.add(taskbar);

  // 画面上で動く棒グラフ(update で高さを変える)
  const barGeo = new THREE.PlaneGeometry(1, 1);
  for (let i = 0; i < 5; i++) {
    const bar = new THREE.Mesh(barGeo, uiBright);
    bar.name = `bar${i}`;
    bar.position.set(0.088 + i * 0.036, 1.09, -0.079);
    bar.scale.set(0.024, 0.06, 1);
    g.add(bar);
  }

  // 画面をゆっくり往復する走査線
  const scanMat = new THREE.MeshBasicMaterial({
    color: 0x9fd8ff,
    transparent: true,
    opacity: 0.16,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const scanline = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.004), scanMat);
  scanline.name = 'scanline';
  scanline.position.set(0, 1.1, -0.0775);
  g.add(scanline);

  // 点滅するカーソル
  const cursor = new THREE.Mesh(new THREE.PlaneGeometry(0.008, 0.018), uiBright);
  cursor.name = 'cursor';
  cursor.position.set(-0.25, 1.1, -0.079);
  g.add(cursor);

  const screenLed = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.004, 0.002), m.led);
  screenLed.name = 'screenLed';
  screenLed.position.set(0.295, 0.92, -0.0835);
  g.add(screenLed);

  // --- キーボード ---
  const kbBody = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.018, 0.14), m.black);
  kbBody.name = 'keyboard';
  kbBody.position.set(0, DESK.h + 0.009, 0.17);
  g.add(kbBody);

  const keyGeo = new THREE.BoxGeometry(0.024, 0.008, 0.016);
  const keyGeos: THREE.BufferGeometry[] = [];
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 13; col++) {
      const key = keyGeo.clone();
      key.translate(-0.18 + col * 0.03, DESK.h + 0.021, 0.125 + row * 0.0225);
      keyGeos.push(key);
    }
  }
  const mergedKeys = mergeGeometries(keyGeos);
  keyGeos.forEach((geo) => geo.dispose());
  keyGeo.dispose();
  if (mergedKeys) {
    const keys = new THREE.Mesh(mergedKeys, m.key);
    keys.name = 'keys';
    g.add(keys);
  }

  // --- マウス ---
  const mouse = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), m.key);
  mouse.name = 'mouse';
  mouse.scale.set(0.032, 0.021, 0.05);
  mouse.position.set(0.32, DESK.h + 0.021, 0.17);
  g.add(mouse);

  // --- マグカップ ---
  const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.034, 0.09, 16), m.ceramic);
  mug.name = 'mug';
  mug.position.set(-0.52, DESK.h + 0.045, 0.08);
  g.add(mug);

  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.006, 8, 14), m.ceramic);
  handle.name = 'mugHandle';
  handle.position.set(-0.482, DESK.h + 0.045, 0.08);
  g.add(handle);

  const coffee = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.004, 16), m.coffee);
  coffee.name = 'coffee';
  coffee.position.set(-0.52, DESK.h + 0.086, 0.08);
  g.add(coffee);

  // --- 小さな鉢植え(モニター左) ---
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.045, 0.09, 14), m.pot);
  pot.name = 'pot';
  pot.position.set(-0.54, DESK.h + 0.045, -0.2);
  g.add(pot);

  const leafGeo = new THREE.SphereGeometry(1, 8, 6);
  const leafGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const geo = leafGeo.clone();
    const pos = new THREE.Vector3(
      -0.54 + Math.cos(a) * 0.03,
      DESK.h + 0.13 + (i % 2) * 0.014,
      -0.2 + Math.sin(a) * 0.03,
    );
    const quat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(Math.sin(a) * 0.55, -a, Math.cos(a) * 0.55),
    );
    geo.applyMatrix4(new THREE.Matrix4().compose(pos, quat, new THREE.Vector3(0.028, 0.075, 0.012)));
    leafGeos.push(geo);
  }
  const mergedLeaves = mergeGeometries(leafGeos);
  leafGeos.forEach((geo) => geo.dispose());
  leafGeo.dispose();
  if (mergedLeaves) {
    const leaves = new THREE.Mesh(mergedLeaves, m.leaf);
    leaves.name = 'leaves';
    g.add(leaves);
  }

  // --- 引き出し前板と取っ手 ---
  const frontGeo = new THREE.BoxGeometry(0.4, 0.198, 0.014);
  const handleGeo = new THREE.BoxGeometry(0.14, 0.016, 0.02);
  for (const y of [0.12, 0.355, 0.59]) {
    const front = new THREE.Mesh(frontGeo, m.wood);
    front.name = 'drawerFront';
    front.position.set(0.46, y, 0.281);
    g.add(front);

    const pull = new THREE.Mesh(handleGeo, m.metal);
    pull.name = 'drawerHandle';
    pull.position.set(0.46, y + 0.06, 0.296);
    g.add(pull);
  }

  // --- PCタワー前面(パネル・電源ボタン・LED) ---
  const towerFront = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.36, 0.006), m.bezel);
  towerFront.name = 'towerFront';
  towerFront.position.set(-0.42, 0.211, 0.2325);
  g.add(towerFront);

  const led = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.14, 0.004), m.led);
  led.name = 'towerLed';
  led.position.set(-0.47, 0.211, 0.238);
  g.add(led);

  const power = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.006, 14), m.metal);
  power.name = 'powerButton';
  power.rotation.x = Math.PI / 2;
  power.position.set(-0.42, 0.395, 0.238);
  g.add(power);

  // --- キーボードの配線 ---
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.06, DESK.h + 0.009, 0.1),
    new THREE.Vector3(0.12, DESK.h + 0.005, 0.0),
    new THREE.Vector3(0.18, DESK.h + 0.003, -0.29),
  ]);
  const cable = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.004, 4, false), m.black);
  cable.name = 'cable';
  g.add(cable);
}

export function spawn(): THREE.Group {
  const g = new THREE.Group();
  g.name = 'pcWithDesk';

  const m = makeMaterials();
  addBody(g, m);
  addDetails(g, m);

  g.position.set(START.x, START.y, START.z);
  g.rotation.y = START.rotY;
  return g;
}

/**
 * 毎フレーム呼ばれる。obj の位置(position)と回転(rotation)をここで自由に変えられる。
 * elapsed = 起動からの秒数 / delta = 前フレームからの秒数。状態は持たず elapsed から毎回計算する。
 */
export function update(obj: THREE.Object3D, elapsed: number, _delta: number): void {
  obj.position.set(START.x, START.y + Math.sin(elapsed * MOTION.bobSpeed) * MOTION.bobHeight, START.z);
  obj.rotation.y = START.rotY + elapsed * MOTION.spin;

  // 画面の明滅をゆっくり脈打たせる(状態は持たず elapsed から計算)
  const display = obj.getObjectByName('display');
  if (display instanceof THREE.Mesh && display.material instanceof THREE.MeshStandardMaterial) {
    display.material.emissiveIntensity = 0.55 + Math.sin(elapsed * 1.3) * 0.06;
  }

  // 棒グラフを伸縮させる(下端 1.06 を固定)
  for (let i = 0; i < 5; i++) {
    const bar = obj.getObjectByName(`bar${i}`);
    if (bar) {
      const h = 0.035 + (Math.sin(elapsed * 2.2 + i * 1.1) * 0.5 + 0.5) * 0.06;
      bar.scale.y = h;
      bar.position.y = 1.06 + h / 2;
    }
  }

  // 走査線を画面内で上下に往復させる
  const scanline = obj.getObjectByName('scanline');
  if (scanline) {
    scanline.position.y = 1.1 + Math.sin(elapsed * 0.8) * 0.14;
  }

  // カーソルを点滅させる
  const cursor = obj.getObjectByName('cursor');
  if (cursor) {
    cursor.scale.x = Math.sin(elapsed * 3.2) > 0 ? 1 : 0.001;
  }
}
