import * as THREE from 'three';

// ファンタジーな大剣(石の台座に突き立てた展示模型)。
// 原点=台座の底面中心 / Y-up / 正面=+Z / 単位=メートル。

/** ワールド上の初期配置。ここを変えると置き場所と向きが変わる。 */
const START = { x: -2.2, y: 0, z: 0.35, rotY: 0.32 };

/** update で毎フレーム足す動き。0 なら静止。 */
const MOTION = { spin: 0, bobHeight: 0, bobSpeed: 2, glowSpeed: 2.6, auraSpeed: 1.7 };

/** オーラの粒の動き方。位置は毎フレーム elapsed から計算するので状態は持たない。 */
interface Mote {
  angle: number;
  radius: number;
  riseSpeed: number;
  offset: number;
  size: number;
  swirlSpeed: number;
}

/** update で動かすオーラのパーツ(モデルごとに userData へ入れる)。 */
interface Aura {
  halo: THREE.Sprite;
  bladeGlows: THREE.Sprite[];
  motes: THREE.Sprite[];
  light: THREE.PointLight;
}

// spawn の中で呼ぶこと(modelManager が消すときに dispose するので、モジュール共有にしない)
function makeMaterials() {
  return {
    stone: new THREE.MeshStandardMaterial({ color: 0x5c5b57, roughness: 0.9, flatShading: true }),
    steel: new THREE.MeshStandardMaterial({ color: 0xccd6e4, roughness: 0.34, metalness: 0.3 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xd6a53a, roughness: 0.42, metalness: 0.3 }),
    leather: new THREE.MeshStandardMaterial({ color: 0x4a2e22, roughness: 0.9 }),
    gem: new THREE.MeshStandardMaterial({
      color: 0x8a3cf0,
      roughness: 0.25,
      metalness: 0.1,
      emissive: 0x6a1fd0,
      emissiveIntensity: 1.4,
    }),
    rune: new THREE.MeshStandardMaterial({
      color: 0x6ff0ff,
      roughness: 0.3,
      metalness: 0.1,
      emissive: 0x2fd8ff,
      emissiveIntensity: 1.6,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
    moss: new THREE.MeshStandardMaterial({ color: 0x4c6a3a, roughness: 0.95, flatShading: true }),
  };
}
type Mats = ReturnType<typeof makeMaterials>;

/** 中心が明るく外側へ消えていく光の玉。オーラのスプライト全部で1枚を使い回す。 */
function makeGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grd = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grd.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grd.addColorStop(0.18, 'rgba(198, 238, 255, 0.85)');
  grd.addColorStop(0.45, 'rgba(148, 120, 255, 0.32)');
  grd.addColorStop(0.75, 'rgba(120, 90, 240, 0.08)');
  grd.addColorStop(1, 'rgba(110, 80, 235, 0)');
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 段階1: 骨格(台座・刀身・柄・玉棟)
function addBody(g: THREE.Group, m: Mats): void {
  // 八角形の二段台座(上端 0.165)
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.38, 0.09, 8), m.stone);
  base.name = 'pedestal-base';
  base.position.y = 0.045;
  g.add(base);

  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.08, 8), m.stone);
  top.name = 'pedestal-top';
  top.position.y = 0.125;
  top.rotation.y = Math.PI / 8;
  g.add(top);

  // 刀身(先端を台座に埋める)。ローカルは先端が y=0
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(0, 0);
  bladeShape.quadraticCurveTo(0.05, 0.12, 0.062, 0.3);
  bladeShape.lineTo(0.064, 0.62);
  bladeShape.quadraticCurveTo(0.06, 0.88, 0.048, 0.98);
  bladeShape.lineTo(-0.048, 0.98);
  bladeShape.quadraticCurveTo(-0.06, 0.88, -0.064, 0.62);
  bladeShape.lineTo(-0.062, 0.3);
  bladeShape.quadraticCurveTo(-0.05, 0.12, 0, 0);
  const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
    depth: 0.024,
    bevelEnabled: true,
    bevelThickness: 0.003,
    bevelSize: 0.003,
    bevelSegments: 1,
    curveSegments: 5,
  });
  bladeGeo.translate(0, 0, -0.012);
  const blade = new THREE.Mesh(bladeGeo, m.steel);
  blade.name = 'blade';
  blade.position.y = 0.06;
  g.add(blade);

  // 鍔は中央の宝石を載せた1枚の羽根形(次の細部で作る)

  // グリップ + 上下の金具
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.025, 0.3, 12), m.leather);
  grip.name = 'grip';
  grip.position.y = 1.26;
  g.add(grip);

  for (const [name, y] of [['grip-collar-bottom', 1.115], ['grip-collar-top', 1.405]] as const) {
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.029, 0.029, 0.022, 12), m.gold);
    collar.name = name;
    collar.position.y = y;
    g.add(collar);
  }

  // 玉棟
  const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 12), m.gold);
  pommel.name = 'pommel';
  pommel.position.y = 1.45;
  pommel.scale.y = 1.2;
  g.add(pommel);
}

// 段階2: 細部(羽根状の鍔・宝石・柄巻き・ルーン・苔)
function addDetails(g: THREE.Group, m: Mats): void {
  // 外へ反り上がる羽根状の鍔(左右つながった1枚の板)
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, 0.05);
  wingShape.quadraticCurveTo(0.14, 0.015, 0.25, 0.055);
  wingShape.quadraticCurveTo(0.265, 0.025, 0.24, 0.0);
  wingShape.quadraticCurveTo(0.13, -0.06, 0, -0.03);
  wingShape.quadraticCurveTo(-0.13, -0.06, -0.24, 0.0);
  wingShape.quadraticCurveTo(-0.265, 0.025, -0.25, 0.055);
  wingShape.quadraticCurveTo(-0.14, 0.015, 0, 0.05);
  const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
    depth: 0.05,
    bevelEnabled: true,
    bevelThickness: 0.006,
    bevelSize: 0.005,
    bevelSegments: 1,
    curveSegments: 6,
  });
  wingGeo.translate(0, 0, -0.025);
  const wings = new THREE.Mesh(wingGeo, m.gold);
  wings.name = 'guard-wings';
  wings.position.y = 1.055;
  g.add(wings);

  for (const sx of [-1, 1]) {
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.024, 12, 10), m.gold);
    orb.name = 'guard-orb';
    orb.position.set(sx * 0.25, 1.112, 0);
    g.add(orb);
  }

  // 鍔の中央宝石(前後)
  const gemGeo = new THREE.OctahedronGeometry(0.032, 0);
  for (const sz of [-1, 1]) {
    const gem = new THREE.Mesh(gemGeo, m.gem);
    gem.name = sz > 0 ? 'guard-gem-front' : 'guard-gem-back';
    gem.position.set(0, 1.06, sz * 0.036);
    gem.scale.set(1, 1.3, 0.6);
    g.add(gem);
  }

  // 柄巻きの金線
  const wrapGeo = new THREE.TorusGeometry(0.027, 0.005, 6, 14);
  for (let i = 0; i < 5; i++) {
    const wrap = new THREE.Mesh(wrapGeo, m.gold);
    wrap.name = 'grip-wrap';
    wrap.position.y = 1.16 + i * 0.05;
    wrap.rotation.x = Math.PI / 2;
    g.add(wrap);
  }

  // 玉棟の宝石
  const pommelGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.026, 0), m.gem);
  pommelGem.name = 'pommel-gem';
  pommelGem.position.y = 1.5;
  pommelGem.scale.set(1, 1.4, 0.7);
  g.add(pommelGem);

  // 刀身のルーン(表裏に薄く浮かせる)
  const runeGeo = new THREE.OctahedronGeometry(0.02, 0);
  for (const sz of [-1, 1]) {
    for (const y of [0.42, 0.6, 0.78, 0.93]) {
      const rune = new THREE.Mesh(runeGeo, m.rune);
      rune.name = 'rune';
      rune.position.set(0, y, sz * 0.0135);
      rune.scale.set(0.55, 2.0, 0.16);
      g.add(rune);
    }
  }

  // 台座の苔
  const mossGeo = new THREE.SphereGeometry(0.08, 10, 7);
  const mossSpots: ReadonlyArray<readonly [number, number, number, number]> = [
    [0.3, 0.05, 0.1, 0.8],
    [-0.26, 0.06, -0.16, 0.9],
    [0.16, 0.165, 0.12, 0.6],
    [-0.14, 0.16, -0.13, 0.55],
  ];
  for (const [x, y, z, s] of mossSpots) {
    const moss = new THREE.Mesh(mossGeo, m.moss);
    moss.name = 'moss';
    moss.position.set(x, y, z);
    moss.scale.set(1, 0.35, 0.8);
    moss.scale.multiplyScalar(s);
    g.add(moss);
  }

  // 刀身が台座に入る金具
  const mount = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.025, 0.062), m.gold);
  mount.name = 'blade-mount';
  mount.position.y = 0.17;
  g.add(mount);
}

// 段階3: 剣を包む光のオーラ(淡い光・刀身の光・立ちのぼる光の粒・色光)
function addAura(g: THREE.Group): Aura {
  const glowTex = makeGlowTexture();

  const spriteMat = (color: number, opacity: number) =>
    new THREE.SpriteMaterial({
      map: glowTex,
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

  // 刀身全体を包む大きな光(呼吸するように濃さと大きさが変わる)
  const halo = new THREE.Sprite(spriteMat(0x9f7bff, 0.32));
  halo.name = 'aura-halo';
  halo.position.set(0, 0.82, 0);
  halo.scale.set(0.92, 1.5, 1);
  halo.renderOrder = 1;
  g.add(halo);

  // 刀身に沿って重ねる光。輪郭をぼかして内側から発光して見せる
  const bladeGlows: THREE.Sprite[] = [];
  const bladeGlowSpots: ReadonlyArray<readonly [number, number, number, number]> = [
    // y, 横幅, 高さ, 濃さ
    [0.34, 0.3, 0.6, 0.3],
    [0.62, 0.38, 0.78, 0.24],
    [0.92, 0.26, 0.56, 0.2],
  ];
  for (const [y, w, h, opacity] of bladeGlowSpots) {
    const glow = new THREE.Sprite(spriteMat(0x8fe6ff, opacity));
    glow.name = 'aura-blade-glow';
    glow.position.set(0, y, 0);
    glow.scale.set(w, h, 1);
    glow.renderOrder = 2;
    g.add(glow);
    bladeGlows.push(glow);
  }

  // 剣のまわりを渦を巻きながら立ちのぼる光の粒
  const MOTES = 18;
  const motes: THREE.Sprite[] = [];
  for (let i = 0; i < MOTES; i++) {
    const t = (i + 0.5) / MOTES;
    const mote: Mote = {
      angle: i * 2.399963, // 黄金角で偏りなく散らす
      radius: 0.1 + ((i * 7) % 5) * 0.03,
      riseSpeed: 0.09 + ((i * 3) % 4) * 0.035,
      offset: (t + ((i * 5) % 7) * 0.037) % 1,
      size: 0.03 + ((i * 11) % 3) * 0.012,
      swirlSpeed: (i % 2 === 0 ? 1 : -1) * (0.25 + ((i * 5) % 3) * 0.08),
    };
    const sprite = new THREE.Sprite(spriteMat(0xbff4ff, 0.5));
    sprite.name = 'aura-mote';
    sprite.userData.mote = mote;
    sprite.position.set(
      Math.cos(mote.angle) * mote.radius,
      0.1 + t,
      Math.sin(mote.angle) * mote.radius
    );
    sprite.scale.setScalar(mote.size);
    sprite.renderOrder = 3;
    g.add(sprite);
    motes.push(sprite);
  }

  // オーラの色を台座や周囲に落とす弱い紫の光
  const light = new THREE.PointLight(0x8f7bff, 1.1, 2.6, 2);
  light.name = 'aura-light';
  light.position.set(0, 0.8, 0);
  g.add(light);

  return { halo, bladeGlows, motes, light };
}

export function spawn(): THREE.Group {
  const g = new THREE.Group();
  g.name = 'sword';

  const m = makeMaterials();
  addBody(g, m);
  addDetails(g, m);
  g.userData.aura = addAura(g);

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

  // 宝石とルーンをゆっくり明滅させる(材質は共有なので1つ直せば全部に効く)
  const pulse = 0.5 + 0.5 * Math.sin(elapsed * MOTION.glowSpeed);
  for (const name of ['guard-gem-front', 'rune']) {
    const part = obj.getObjectByName(name);
    if (part instanceof THREE.Mesh && part.material instanceof THREE.MeshStandardMaterial) {
      part.material.emissiveIntensity = 1.0 + pulse * 1.1;
    }
  }

  // オーラを脈打たせ、光の粒を渦を巻きながら立ちのぼらせる
  const aura = obj.userData.aura as Aura | undefined;
  if (aura) {
    const auraPulse = 0.5 + 0.5 * Math.sin(elapsed * MOTION.auraSpeed);
    aura.halo.material.opacity = 0.24 + 0.18 * auraPulse;
    const breath = 1 + 0.07 * auraPulse;
    aura.halo.scale.set(0.92 * breath, 1.5 * breath, 1);
    aura.light.intensity = 0.85 + 0.75 * auraPulse;

    for (let i = 0; i < aura.bladeGlows.length; i++) {
      const glow = aura.bladeGlows[i];
      const wave = 0.5 + 0.5 * Math.sin(elapsed * MOTION.auraSpeed + i * 1.4);
      glow.material.opacity = 0.13 + 0.15 * wave;
    }

    for (const sprite of aura.motes) {
      const mote = sprite.userData.mote as Mote;
      const t = (mote.offset + elapsed * mote.riseSpeed) % 1;
      const fade = Math.sin(Math.PI * t); // 下で現れて上で消える
      const swing = mote.angle + elapsed * mote.swirlSpeed;
      const radius = mote.radius * (1 - 0.25 * t);
      sprite.position.set(Math.cos(swing) * radius, 0.1 + t, Math.sin(swing) * radius);
      sprite.scale.setScalar(mote.size * (0.55 + 0.65 * fade));
      sprite.material.opacity = 0.1 + 0.75 * fade;
    }
  }
}
