import * as THREE from 'three';

// 規約: モデル内の原点=足元(底面)中心 / Y-up / 正面=+Z / 単位=メートル。
// export するのは spawn と update の2つだけ(この名前で固定。buildXxx や updateXxx にしない)。
// import しただけで副作用を起こさない(scene・renderer・document には触らない)。
// 全パーツに name を付ける(検査レポートと --focus が使う)。
//
// 段階保存: spawn は addXxx(g, m) を順に呼ぶだけにして、段階ごとに関数を足して保存する。
// 保存のたびにユーザーの main アプリが更新される(各段階は単体で型エラー・実行エラー無しにしておく)。
//   段階1 addBody(骨格)→ 段階2 addDetails(細部)→ 段階3 update(動き・仕上げ)

/** ワールド上の初期配置。ここを変えると置き場所と向きが変わる。 */
const START = { x: -1.6, y: 0, z: -1.35, rotY: 0.35 };

/** update で毎フレーム足す動き。0 なら静止。 */
const MOTION = { spin: 0, bobHeight: 0, bobSpeed: 2 };

// 寸法(実寸メートル)。52インチ級の薄型テレビ。
const TV = {
  baseW: 0.62,
  baseD: 0.36,
  baseH: 0.025,
  neckH: 0.4,
  bodyW: 1.16,
  bodyH: 0.68,
  bodyD: 0.055,
  screenW: 1.1,
  screenH: 0.62,
};

// 画面に流す動画(CanvasTexture)。16秒で1ループする夕暮れの風景。
const VIDEO = { width: 512, height: 288, loop: 16 };

interface VideoState {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
}

// spawn の中で呼ぶこと(modelManager が消すときに dispose するので、モジュール共有にしない)
function makeMaterials() {
  const video = createVideo();
  const screen = new THREE.MeshBasicMaterial({ map: video.texture, toneMapped: false });
  screen.userData.video = video; // update から描画状態を取り出すため
  screen.addEventListener('dispose', () => video.texture.dispose()); // 差し替え時にテクスチャも解放
  return {
    frame: new THREE.MeshStandardMaterial({ color: 0x1c1f24, roughness: 0.55, metalness: 0.15 }),
    stand: new THREE.MeshStandardMaterial({ color: 0x2a2d33, roughness: 0.45, metalness: 0.25 }),
    screen,
    accent: new THREE.MeshStandardMaterial({ color: 0x8a939e, roughness: 0.5, metalness: 0.2 }),
  };
}
type Mats = ReturnType<typeof makeMaterials>;

// ===== 画面の動画 =====

function createVideo(): VideoState {
  const canvas = document.createElement('canvas');
  canvas.width = VIDEO.width;
  canvas.height = VIDEO.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('tv: 2D canvas context is unavailable');

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;

  const video: VideoState = { canvas, ctx, texture };
  drawVideoFrame(video, 0);
  return video;
}

function drawVideoFrame(video: VideoState, elapsed: number): void {
  const { ctx, canvas } = video;
  const w = canvas.width;
  const h = canvas.height;
  const t = ((elapsed % VIDEO.loop) + VIDEO.loop) % VIDEO.loop;
  const turn = (t / VIDEO.loop) * Math.PI * 2;

  // 夕暮れの空
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#0a1230');
  sky.addColorStop(0.42, '#38386e');
  sky.addColorStop(0.72, '#b85f4c');
  sky.addColorStop(1, '#efa15c');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // 太陽と光暈
  const sunX = w * 0.68;
  const sunY = h * 0.34 + Math.sin(turn * 3) * 4;
  const glow = ctx.createRadialGradient(sunX, sunY, 6, sunX, sunY, 92);
  glow.addColorStop(0, 'rgba(255, 222, 150, 0.95)');
  glow.addColorStop(0.35, 'rgba(255, 168, 92, 0.42)');
  glow.addColorStop(1, 'rgba(255, 140, 80, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(sunX, sunY, 92, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffe3a8';
  ctx.beginPath();
  ctx.arc(sunX, sunY, 23, 0, Math.PI * 2);
  ctx.fill();

  // 流れていく雲(ループの継ぎ目が出ないよう速度を距離から決める)
  drawCloud(ctx, ((w * 0.12 + (t / VIDEO.loop) * (w + 260)) % (w + 260)) - 130, h * 0.2, 1.0, 0.5);
  drawCloud(ctx, ((w * 0.55 + (t / VIDEO.loop) * (w + 300)) % (w + 300)) - 150, h * 0.14, 0.72, 0.34);
  drawCloud(ctx, ((w * 0.84 + (t / VIDEO.loop) * (w + 240)) % (w + 240)) - 120, h * 0.28, 0.58, 0.28);

  // 気球(ゆっくり左右に漂いながら上下する)
  drawBalloon(ctx, w * 0.24 + Math.sin(turn) * w * 0.14, h * 0.3 + Math.sin(turn * 4) * 5, 0.85);

  // 遠くを横切る鳥
  drawBirds(ctx, t, w, h, turn);

  // 遠近3枚の丘
  drawHills(ctx, w, h, h * 0.66, 16, '#2b3a63', Math.sin(turn) * 1.5);
  drawHills(ctx, w, h, h * 0.76, 22, '#1a2547', Math.sin(turn + 2) * 2);
  drawHills(ctx, w, h, h * 0.88, 16, '#0b1226', Math.sin(turn + 4) * 2.5);

  // 走査線(下へ流れる明るい帯 + 細い横線)
  const scanY = (t / VIDEO.loop) * h;
  const band = ctx.createLinearGradient(0, scanY - 22, 0, scanY + 22);
  band.addColorStop(0, 'rgba(255, 255, 255, 0)');
  band.addColorStop(0.5, 'rgba(255, 255, 255, 0.045)');
  band.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = band;
  ctx.fillRect(0, scanY - 22, w, 44);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.055)';
  for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1);

  // 周辺減光とガラスの映り込み
  const vignette = ctx.createRadialGradient(w / 2, h / 2, h * 0.34, w / 2, h / 2, h * 0.86);
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vignette.addColorStop(1, 'rgba(0, 0, 0, 0.42)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);

  const sheen = ctx.createLinearGradient(0, 0, w, h * 0.75);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.09)');
  sheen.addColorStop(0.35, 'rgba(255, 255, 255, 0)');
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, w, h);

  // 動画の再生バー(下端)
  const barX = 18;
  const barW = w - 36;
  const barY = h - 9;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.fillRect(barX, barY, barW, 3);
  ctx.fillStyle = 'rgba(255, 210, 130, 0.95)';
  ctx.fillRect(barX, barY, barW * (t / VIDEO.loop), 3);
  ctx.fillStyle = 'rgba(255, 236, 200, 0.95)';
  ctx.beginPath();
  ctx.arc(barX + barW * (t / VIDEO.loop), barY + 1.5, 2.6, 0, Math.PI * 2);
  ctx.fill();
}

function drawCloud(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  alpha: number
): void {
  ctx.fillStyle = `rgba(255, 240, 220, ${alpha})`;
  ctx.beginPath();
  ctx.arc(x, y, 22 * scale, 0, Math.PI * 2);
  ctx.arc(x + 26 * scale, y + 5 * scale, 16 * scale, 0, Math.PI * 2);
  ctx.arc(x - 26 * scale, y + 6 * scale, 14 * scale, 0, Math.PI * 2);
  ctx.arc(x + 6 * scale, y - 12 * scale, 16 * scale, 0, Math.PI * 2);
  ctx.fill();
}

function drawBalloon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number
): void {
  // 球皮
  ctx.fillStyle = '#e2583e';
  ctx.beginPath();
  ctx.ellipse(x, y, 17 * scale, 21 * scale, 0, 0, Math.PI * 2);
  ctx.fill();

  // 縦ストライプ
  ctx.strokeStyle = 'rgba(255, 214, 140, 0.85)';
  ctx.lineWidth = 2.5 * scale;
  ctx.beginPath();
  ctx.ellipse(x, y, 8 * scale, 21 * scale, 0, 0, Math.PI * 2);
  ctx.stroke();

  // ハイライト
  ctx.fillStyle = 'rgba(255, 236, 200, 0.32)';
  ctx.beginPath();
  ctx.ellipse(x - 6 * scale, y - 6 * scale, 5 * scale, 8 * scale, -0.4, 0, Math.PI * 2);
  ctx.fill();

  // ロープとゴンドラ
  ctx.strokeStyle = 'rgba(90, 60, 40, 0.8)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(x - 9 * scale, y + 16 * scale);
  ctx.lineTo(x - 5 * scale, y + 25 * scale);
  ctx.moveTo(x + 9 * scale, y + 16 * scale);
  ctx.lineTo(x + 5 * scale, y + 25 * scale);
  ctx.stroke();
  ctx.fillStyle = '#6b3e26';
  ctx.fillRect(x - 6 * scale, y + 25 * scale, 12 * scale, 8 * scale);
}

function drawBirds(
  ctx: CanvasRenderingContext2D,
  t: number,
  w: number,
  h: number,
  turn: number
): void {
  ctx.strokeStyle = 'rgba(18, 22, 40, 0.75)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 3; i++) {
    const x = ((w * 0.1 + i * 46 + (t / VIDEO.loop) * (w + 120)) % (w + 120)) - 60;
    const y = h * 0.2 + i * 13 + Math.sin(turn * 5 + i) * 2;
    const flap = Math.sin(turn * 12 + i * 1.7) * 4;
    ctx.beginPath();
    ctx.moveTo(x - 7, y + flap * 0.2);
    ctx.quadraticCurveTo(x - 3, y - 3 - flap, x, y);
    ctx.quadraticCurveTo(x + 3, y - 3 - flap, x + 7, y + flap * 0.2);
    ctx.stroke();
  }
}

function drawHills(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  baseY: number,
  amp: number,
  color: string,
  phase: number
): void {
  ctx.beginPath();
  ctx.moveTo(0, h);
  for (let x = 0; x <= w; x += 8) {
    const y =
      baseY +
      Math.sin(x * 0.013 + phase) * amp +
      Math.sin(x * 0.034 + phase * 1.6) * amp * 0.35;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

// 段階1: 骨格(大きさ・向き・主要な塊と色)
function addBody(g: THREE.Group, m: Mats): void {
  const bodyY = TV.baseH + TV.neckH + TV.bodyH / 2;

  // 楕円の台座
  const baseGeo = new THREE.CylinderGeometry(TV.baseW / 2, TV.baseW / 2, TV.baseH, 24);
  baseGeo.scale(1, 1, TV.baseD / TV.baseW);
  const base = new THREE.Mesh(baseGeo, m.stand);
  base.name = 'base';
  base.position.y = TV.baseH / 2;
  g.add(base);

  // 首(ネック)
  const neck = new THREE.Mesh(new THREE.BoxGeometry(0.09, TV.neckH + 0.004, 0.035), m.stand);
  neck.name = 'neck';
  neck.position.y = TV.baseH + TV.neckH / 2 - 0.002; // 台座に 0.002 めり込ませる
  g.add(neck);

  // 本体(ベゼルを兼ねる)
  const body = new THREE.Mesh(new THREE.BoxGeometry(TV.bodyW, TV.bodyH, TV.bodyD), m.frame);
  body.name = 'body';
  body.position.y = bodyY;
  g.add(body);

  // 画面(本体前面から 0.001 前に出す)
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(TV.screenW, TV.screenH), m.screen);
  screen.name = 'screen';
  screen.position.set(0, bodyY, TV.bodyD / 2 + 0.001);
  g.add(screen);
}

// 段階2: 細部
function addDetails(g: THREE.Group, m: Mats): void {
  const bodyY = TV.baseH + TV.neckH + TV.bodyH / 2;
  const frontZ = TV.bodyD / 2;
  const backZ = -TV.bodyD / 2;

  // 画面下のアクセントライン
  const trim = new THREE.Mesh(new THREE.BoxGeometry(TV.screenW - 0.06, 0.006, 0.003), m.accent);
  trim.name = 'trim';
  trim.position.set(0, bodyY - TV.screenH / 2 - 0.0065, frontZ + 0.0015);
  g.add(trim);

  // 電源LED(緑)
  const ledMat = new THREE.MeshStandardMaterial({
    color: 0x1a2a1a,
    emissive: 0x37d67a,
    emissiveIntensity: 1.2,
    roughness: 0.4,
  });
  const led = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.006, 0.003), ledMat);
  led.name = 'led';
  led.position.set(TV.bodyW / 2 - 0.07, bodyY - TV.bodyH / 2 + 0.011, frontZ + 0.0015);
  g.add(led);

  // 下ベゼルのスピーカー穴
  const holeGeo = new THREE.CylinderGeometry(0.0025, 0.0025, 0.002, 6);
  const holeMat = new THREE.MeshStandardMaterial({ color: 0x08090b, roughness: 0.9 });
  for (let i = 0; i < 14; i++) {
    const hole = new THREE.Mesh(holeGeo, holeMat);
    hole.name = 'speakerHole';
    hole.rotation.x = Math.PI / 2;
    hole.position.set(-0.36 + i * 0.055, bodyY - TV.bodyH / 2 + 0.011, frontZ + 0.001);
    g.add(hole);
  }

  // 背面の基板ボックス
  const pod = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.36, 0.05), m.stand);
  pod.name = 'backPod';
  pod.position.set(0, bodyY + 0.02, backZ - 0.023);
  g.add(pod);

  // 背面の放熱スリット
  const ventGeo = new THREE.BoxGeometry(0.3, 0.01, 0.003);
  const ventMat = new THREE.MeshStandardMaterial({ color: 0x0d0f12, roughness: 0.8 });
  for (let i = 0; i < 7; i++) {
    const vent = new THREE.Mesh(ventGeo, ventMat);
    vent.name = 'vent';
    vent.position.set(0, bodyY - 0.02 + i * 0.028, -0.076);
    g.add(vent);
  }

  // 背面の端子(HDMI/USB風)
  const portGeo = new THREE.BoxGeometry(0.05, 0.014, 0.004);
  const portMat = new THREE.MeshStandardMaterial({ color: 0x3a3f47, roughness: 0.6, metalness: 0.3 });
  for (let i = 0; i < 3; i++) {
    const port = new THREE.Mesh(portGeo, portMat);
    port.name = 'port';
    port.position.set(-0.16 + i * 0.08, bodyY - 0.12, backZ - 0.047);
    g.add(port);
  }
  // 電源ケーブル(背面から床へ)
  const cableCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.16, bodyY - 0.14, backZ - 0.03),
    new THREE.Vector3(0.21, bodyY - 0.3, backZ - 0.045),
    new THREE.Vector3(0.23, 0.34, -0.1),
    new THREE.Vector3(0.25, 0.12, -0.14),
    new THREE.Vector3(0.28, 0.005, -0.22),
  ]);
  const cable = new THREE.Mesh(new THREE.TubeGeometry(cableCurve, 24, 0.005, 6, false), m.frame);
  cable.name = 'cable';
  g.add(cable);
}

export function spawn(): THREE.Group {
  const g = new THREE.Group();
  g.name = 'tv';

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

  // 画面の動画を進める(CanvasTexture を毎フレーム描き直す)
  const screen = obj.getObjectByName('screen');
  if (screen instanceof THREE.Mesh && screen.material instanceof THREE.MeshBasicMaterial) {
    const video = (screen.material.userData as { video?: VideoState }).video;
    if (video) {
      drawVideoFrame(video, elapsed);
      video.texture.needsUpdate = true;
    }
  }

  // 電源LEDをゆっくり明滅
  const led = obj.getObjectByName('led');
  if (led instanceof THREE.Mesh && led.material instanceof THREE.MeshStandardMaterial) {
    led.material.emissiveIntensity = 0.9 + (Math.sin(elapsed * 2.2) + 1) * 0.25;
  }
}
