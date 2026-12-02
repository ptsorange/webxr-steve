import * as THREE from 'three';

// 規約: モデル内の原点=足元(底面)中心 / Y-up / 正面=+Z / 単位=メートル。
// export するのは spawn と update の2つだけ。

/** ワールド上の初期配置。ここを変えると置き場所と向きが変わる。 */
const START = { x: 3.0, y: 0, z: -4.0, rotY: -0.45 };

/** update で毎フレーム足す動き。0 なら静止。 */
const MOTION = { spin: 0, bobHeight: 0, bobSpeed: 2 };

// 実寸(メートル)
const W = 2.8; // 壁の幅
const D = 2.4; // 壁の奥行き
const WALL_T = 0.1; // 壁の厚み
const WALL_H = 2.1; // 壁の高さ
const BASE_H = 0.18; // 基礎の高さ
const WALL_TOP = BASE_H + WALL_H; // 2.28
const RISE = 0.9; // 軒から棟までの高さ
const OVERHANG = 0.3; // 屋根の軒の出
const ROOF_T = 0.1; // 屋根板の厚み
const EAVE_HALF = W / 2 + OVERHANG; // 1.7
const ROOF_ANGLE = Math.atan2(RISE, EAVE_HALF);
const DOOR_W = 0.8;
const DOOR_H = 1.9;
const DOOR_X = -0.6;

export function spawn(): THREE.Group {
  const g = new THREE.Group();
  g.name = 'house';

  // 材質は使い回す
  const plaster = new THREE.MeshStandardMaterial({ color: 0xf2e8d5, roughness: 0.85 });
  const timber = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 0.75 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x7d3b32, roughness: 0.8, flatShading: true });
  const stone = new THREE.MeshStandardMaterial({ color: 0x9a978f, roughness: 0.9 });
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x2f6b4a, roughness: 0.65 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x2b3d4d,
    emissive: 0xffc26b,
    emissiveIntensity: 0.55,
    roughness: 0.35,
    metalness: 0.1,
  });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x3f7a3a, roughness: 0.9, flatShading: true });
  const brick = new THREE.MeshStandardMaterial({ color: 0x9c5a44, roughness: 0.9 });
  const iron = new THREE.MeshStandardMaterial({ color: 0x33383d, roughness: 0.55, metalness: 0.25 });

  // 基礎
  const base = new THREE.Mesh(new THREE.BoxGeometry(W + 0.16, BASE_H, D + 0.16), stone);
  base.name = 'foundation';
  base.position.y = BASE_H / 2;
  g.add(base);

  const wallY = BASE_H + WALL_H / 2;

  // 前後の壁
  const frontWall = new THREE.Mesh(new THREE.BoxGeometry(W, WALL_H, WALL_T), plaster);
  frontWall.name = 'wallFront';
  frontWall.position.set(0, wallY, D / 2 - WALL_T / 2);
  g.add(frontWall);

  const backWall = new THREE.Mesh(new THREE.BoxGeometry(W, WALL_H, WALL_T), plaster);
  backWall.name = 'wallBack';
  backWall.position.set(0, wallY, -D / 2 + WALL_T / 2);
  g.add(backWall);

  // 左右の壁(前後と突き合わせる)
  const sideWallGeo = new THREE.BoxGeometry(WALL_T, WALL_H, D - WALL_T * 2 + 0.004);
  for (const sx of [-1, 1]) {
    const wall = new THREE.Mesh(sideWallGeo, plaster);
    wall.name = sx < 0 ? 'wallLeft' : 'wallRight';
    wall.position.set(sx * (W / 2 - WALL_T / 2), wallY, 0);
    g.add(wall);
  }

  // 木の骨組み(四隅の柱と上部の帯)
  const postGeo = new THREE.BoxGeometry(0.1, WALL_H + 0.02, 0.1);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const post = new THREE.Mesh(postGeo, timber);
      post.name = 'cornerPost';
      post.position.set(sx * (W / 2 - 0.05), wallY, sz * (D / 2 - 0.05));
      g.add(post);
    }
  }
  const bandY = WALL_TOP - 0.05;
  const bandFront = new THREE.Mesh(new THREE.BoxGeometry(W + 0.02, 0.1, 0.06), timber);
  bandFront.name = 'beamBand';
  bandFront.position.set(0, bandY, D / 2 + 0.01);
  g.add(bandFront);
  const bandBack = bandFront.clone();
  bandBack.name = 'beamBand';
  bandBack.position.z = -D / 2 - 0.01;
  g.add(bandBack);
  const bandGeo = new THREE.BoxGeometry(0.06, 0.1, D + 0.02);
  for (const sx of [-1, 1]) {
    const band = new THREE.Mesh(bandGeo, timber);
    band.name = 'beamBand';
    band.position.set(sx * (W / 2 + 0.01), bandY, 0);
    g.add(band);
  }

  // 腰の帯
  const waist = new THREE.Mesh(new THREE.BoxGeometry(W + 0.01, 0.07, 0.05), timber);
  waist.name = 'waistBeam';
  waist.position.set(0, BASE_H + 0.55, D / 2 + 0.015);
  g.add(waist);

  // 屋根(左右2枚)
  const slabLen = Math.hypot(EAVE_HALF, RISE) + 0.04;
  const slabGeo = new THREE.BoxGeometry(slabLen, ROOF_T, D + 0.7);
  for (const sx of [-1, 1]) {
    const slab = new THREE.Mesh(slabGeo, roofMat);
    slab.name = sx < 0 ? 'roofLeft' : 'roofRight';
    slab.position.set(sx * (EAVE_HALF / 2), WALL_TOP + RISE / 2 + 0.03, 0);
    slab.rotation.z = -sx * ROOF_ANGLE;
    slab.castShadow = true;
    g.add(slab);
  }

  // 妻壁(三角形)
  const gableShape = new THREE.Shape();
  gableShape.moveTo(-W / 2 - 0.005, 0);
  gableShape.lineTo(W / 2 + 0.005, 0);
  gableShape.lineTo(0, RISE);
  gableShape.closePath();
  const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: WALL_T, bevelEnabled: false });
  for (const sz of [-1, 1]) {
    const gable = new THREE.Mesh(gableGeo, plaster);
    gable.name = 'gable';
    gable.position.set(0, WALL_TOP, sz * (D / 2 - WALL_T));
    g.add(gable);
  }

  // 煙突
  const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.35, 0.4), brick);
  chimney.name = 'chimney';
  chimney.position.set(0.65, 3.225, -0.6);
  g.add(chimney);
  const chimneyCap = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.1, 0.5), stone);
  chimneyCap.name = 'chimneyCap';
  chimneyCap.position.set(0.65, 3.95, -0.6);
  g.add(chimneyCap);

  // 風見鶏(update で回す)
  const vane = new THREE.Group();
  vane.name = 'vane';
  vane.position.set(0.65, 4.02, -0.6);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.34, 6), iron);
  pole.name = 'vanePole';
  pole.position.y = 0.17;
  vane.add(pole);
  const arrow = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.045, 0.02), iron);
  arrow.name = 'vaneArrow';
  arrow.position.y = 0.34;
  vane.add(arrow);
  const arrowTip = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.14, 4), iron);
  arrowTip.name = 'vaneTip';
  arrowTip.position.set(0.31, 0.34, 0);
  arrowTip.rotation.z = -Math.PI / 2;
  vane.add(arrowTip);
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.02), iron);
  tail.name = 'vaneTail';
  tail.position.set(-0.24, 0.34, 0);
  vane.add(tail);
  g.add(vane);

  // ドア枠
  const jambGeo = new THREE.BoxGeometry(0.07, DOOR_H + 0.1, 0.08);
  for (const sx of [-1, 1]) {
    const jamb = new THREE.Mesh(jambGeo, timber);
    jamb.name = 'doorJamb';
    jamb.position.set(DOOR_X + sx * (DOOR_W / 2 + 0.035), BASE_H + (DOOR_H + 0.1) / 2, D / 2 + 0.02);
    g.add(jamb);
  }
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(DOOR_W + 0.18, 0.09, 0.08), timber);
  lintel.name = 'doorLintel';
  lintel.position.set(DOOR_X, BASE_H + DOOR_H + 0.13, D / 2 + 0.02);
  g.add(lintel);

  // ドア(蝶番を支点に開閉)
  const doorPivot = new THREE.Group();
  doorPivot.name = 'doorPivot';
  doorPivot.position.set(DOOR_X - DOOR_W / 2, BASE_H, D / 2 + 0.03);
  const panel = new THREE.Mesh(new THREE.BoxGeometry(DOOR_W, DOOR_H, 0.06), doorMat);
  panel.name = 'doorPanel';
  panel.position.set(DOOR_W / 2, DOOR_H / 2, 0);
  doorPivot.add(panel);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), iron);
  knob.name = 'doorKnob';
  knob.position.set(DOOR_W - 0.12, DOOR_H * 0.5, 0.05);
  doorPivot.add(knob);
  g.add(doorPivot);

  // ドア前の石段
  for (let i = 0; i < 2; i++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(1.1 - i * 0.16, 0.09, 0.34), stone);
    step.name = 'step';
    step.position.set(DOOR_X, 0.045 + (1 - i) * 0.075, D / 2 + 0.2 + i * 0.26);
    g.add(step);
  }

  // 玄関の庇と柱
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.08, 0.78), roofMat);
  canopy.name = 'canopy';
  canopy.position.set(DOOR_X, WALL_TOP - 0.12, D / 2 + 0.33);
  canopy.rotation.x = 0.1;
  g.add(canopy);
  const porchPostGeo = new THREE.BoxGeometry(0.08, WALL_TOP - 0.2, 0.08);
  for (const sx of [-1, 1]) {
    const post = new THREE.Mesh(porchPostGeo, timber);
    post.name = 'porchPost';
    post.position.set(DOOR_X + sx * 0.63, BASE_H + (WALL_TOP - 0.2) / 2, D / 2 + 0.62);
    g.add(post);
  }

  // 窓を作る(この関数は spawn の中でだけ使う)
  const makeWindow = (w: number, h: number): THREE.Group => {
    const win = new THREE.Group();
    win.name = 'window';
    const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.14, h + 0.14, 0.06), timber);
    frame.name = 'windowFrame';
    win.add(frame);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.04), glassMat);
    glass.name = 'windowGlass';
    glass.position.z = 0.012;
    win.add(glass);
    const barV = new THREE.Mesh(new THREE.BoxGeometry(0.035, h, 0.03), timber);
    barV.name = 'windowBar';
    barV.position.z = 0.04;
    win.add(barV);
    const barH = new THREE.Mesh(new THREE.BoxGeometry(w, 0.035, 0.03), timber);
    barH.name = 'windowBar';
    barH.position.z = 0.04;
    win.add(barH);
    return win;
  };

  // 正面の窓 + 花壇
  const frontWin = makeWindow(0.75, 0.8);
  frontWin.position.set(0.65, 1.5, D / 2 + 0.02);
  g.add(frontWin);

  const flowerBox = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.18, 0.24), timber);
  flowerBox.name = 'flowerBox';
  flowerBox.position.set(0.65, 0.96, D / 2 + 0.14);
  g.add(flowerBox);

  // シャッター(左右)
  const shutterGeo = new THREE.BoxGeometry(0.22, 0.82, 0.04);
  for (const sx of [-1, 1]) {
    const shutter = new THREE.Mesh(shutterGeo, doorMat);
    shutter.name = 'shutter';
    shutter.position.set(0.65 + sx * (0.75 / 2 + 0.21), 1.5, D / 2 + 0.02);
    g.add(shutter);
  }

  // 花(小さな球)
  const flowerGeo = new THREE.SphereGeometry(0.055, 6, 4);
  const petalMats = [
    new THREE.MeshStandardMaterial({ color: 0xd9534f, roughness: 0.8 }),
    new THREE.MeshStandardMaterial({ color: 0xf0c05a, roughness: 0.8 }),
    new THREE.MeshStandardMaterial({ color: 0xe58fb0, roughness: 0.8 }),
  ];
  for (let i = 0; i < 9; i++) {
    const flower = new THREE.Mesh(flowerGeo, petalMats[i % petalMats.length]);
    flower.name = 'flower';
    flower.position.set(0.28 + i * 0.09, 1.07 + ((i * 37) % 5) * 0.012, D / 2 + 0.14 + ((i * 53) % 3) * 0.05 - 0.05);
    g.add(flower);
  }

  // 側面の窓
  for (const sx of [-1, 1]) {
    const win = makeWindow(0.7, 0.75);
    win.name = 'window';
    win.position.set(sx * (W / 2 + 0.02), 1.5, -0.1);
    win.rotation.y = sx * (Math.PI / 2);
    g.add(win);
  }

  // 裏の窓
  const backWin = makeWindow(0.7, 0.7);
  backWin.position.set(-0.6, 1.55, -D / 2 - 0.02);
  backWin.rotation.y = Math.PI;
  g.add(backWin);

  // 屋根裏の丸窓(正面の妻壁)
  const attic = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.05, 12), glassMat);
  attic.name = 'atticWindow';
  attic.position.set(0, WALL_TOP + 0.42, D / 2 - 0.015);
  attic.rotation.x = Math.PI / 2;
  g.add(attic);
  const atticRing = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.03, 6, 14), timber);
  atticRing.name = 'atticRing';
  atticRing.position.set(0, WALL_TOP + 0.42, D / 2 + 0.005);
  g.add(atticRing);

  // 足元の植え込み
  const bushGeo = new THREE.SphereGeometry(0.36, 8, 6);
  const bushDefs = [
    { x: -1.65, z: 1.35, r: 0.9 },
    { x: 1.7, z: 1.45, r: 0.75 },
    { x: -1.75, z: -0.9, r: 0.7 },
  ];
  for (const b of bushDefs) {
    const bush = new THREE.Mesh(bushGeo, leafMat);
    bush.name = 'bush';
    bush.scale.set(1, b.r, 1);
    bush.position.set(b.x, 0.36 * b.r, b.z);
    g.add(bush);
  }

  // 玄関への飛び石
  for (let i = 0; i < 4; i++) {
    const stonePath = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.05, 0.42), stone);
    stonePath.name = 'pathStone';
    stonePath.position.set(DOOR_X + Math.sin(i * 1.3) * 0.08, 0.025, D / 2 + 1.05 + i * 0.5);
    stonePath.rotation.y = (i % 2 === 0 ? 1 : -1) * 0.12;
    g.add(stonePath);
  }

  g.position.set(START.x, START.y, START.z);
  g.rotation.y = START.rotY;
  return g;
}

/**
 * 毎フレーム呼ばれる。位置と回転は START と elapsed から毎回計算し直す。
 */
export function update(obj: THREE.Object3D, elapsed: number, _delta: number): void {
  obj.position.set(START.x, START.y + Math.sin(elapsed * MOTION.bobSpeed) * MOTION.bobHeight, START.z);
  obj.rotation.y = START.rotY + elapsed * MOTION.spin;

  const door = obj.getObjectByName('doorPivot');
  if (door) {
    // 蝶番を中心にゆっくり開閉(閉じ -0.12rad 〜 開き -0.52rad)
    door.rotation.y = -0.12 - 0.4 * (0.5 - 0.5 * Math.cos(elapsed * 0.7));
  }

  const vane = obj.getObjectByName('vane');
  if (vane) {
    vane.rotation.y = elapsed * 1.2;
  }
}
