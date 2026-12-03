import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";
import type { VRM } from "@pixiv/three-vrm";
import { GLTFLoader, OrbitControls } from 'three/examples/jsm/Addons.js';
import { updateIdleAnimation } from './animations/idleAnimation';
import { updateTalkAnimation } from './animations/talkAnimation';
import { startRecording, stopRecording, setInvalidRecordingHandler } from './assets/record';
import { XRHandModelFactory } from 'three/addons/webxr/XRHandModelFactory.js';
import { initModels, updateModels } from './modelManager';
import { initModelConfigPanel } from './modelConfigPanel';
import { isTalking, setIsTalking } from './talkingState';
import { setCameraProvider } from './tools/tools';
import { PinchLocomotion, PinchTurn } from './locomotion';
export { isTalking } from './talkingState';

let listening = false

// シーン・カメラ・レンダラーの作成
const scene = new THREE.Scene();
initModels(scene);

scene.background = new THREE.Color(0x20232a);

const camera = new THREE.PerspectiveCamera(
  70,
  window.innerWidth / window.innerHeight,
  0.1,
  100
);
camera.position.set(0, 1.6, 2.5);

// VRで移動・視点回転するための親。camera と手をこの中に入れて、rig ごと動かす。
const rig = new THREE.Group();
rig.add(camera);
scene.add(rig);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
document.body.appendChild(renderer.domElement);

// AIツール(カメラ位置への移動など)から使うカメラ。
// VR中の頭の姿勢は XR カメラにあり、通常の camera は OrbitControls の姿勢になるので切り替える。
setCameraProvider(() => {
  if (renderer.xr.isPresenting) return renderer.xr.getCamera();
  camera.updateMatrixWorld();
  return camera;
});

// カメラ操作
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.0, 0);
controls.update()

// VR開始ボタンを画面に追加
document.body.appendChild(
  VRButton.createButton(renderer, {
    optionalFeatures: ['local-floor', 'hand-tracking'],
  })
);

// 話すアニメーションのオンオフボタンを画面に追加
let talkWeight = 0;

// ===== 手の骨(棒だけ表示。関節の球や点は出さない) =====
const FINGERS = [
  ['wrist', 'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'],
  ['wrist', 'index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate', 'index-finger-phalanx-distal', 'index-finger-tip'],
  ['wrist', 'middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip'],
  ['wrist', 'ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal', 'ring-finger-tip'],
  ['wrist', 'pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 'pinky-finger-tip'],
];

// 全ての「骨」(隣り合う関節のペア)を作る
const BONES: [string, string][] = [];
FINGERS.forEach((chain) => {
  for (let i = 0; i < chain.length - 1; i++) BONES.push([chain[i], chain[i + 1]]);
});
const JOINT_NAMES = [...new Set(FINGERS.flat())];

const BONE_RADIUS = 0.000; // 棒の太さ(m)
const TIP_TRIM = 0.012;    // 指先の棒を短くして、手の外にはみ出ないようにする(m)
const boneGeo = new THREE.CylinderGeometry(1, 1, 1, 8); // 半径1・長さ1を後でスケールする
const BONE_RECORDING_COLOR = new THREE.Color(0x16a34a);
const GHOST_RECORDING_COLOR = new THREE.Color(0x0f5132);
const OUTLINE_RECORDING_COLOR = new THREE.Color(0x22c55e);
const GHOST_IDLE_COLOR = new THREE.Color(0x000000);
const BONE_IDLE_COLOR = new THREE.Color(0x5a0000);
const OUTLINE_IDLE_COLOR = new THREE.Color(0x545454);
// 移動中(右手ピンチ)の黄色。録音中の緑より優先して、その手だけ光らせる
const GHOST_MOVING_COLOR = new THREE.Color(0xffd60a);
const BONE_MOVING_COLOR = new THREE.Color(0xfff176);
const OUTLINE_MOVING_COLOR = new THREE.Color(0xffee58);
const GHOST_IDLE_OPACITY = 0.5;   // 手の半透明メッシュの透明度。大きいほど濃くなる
const GHOST_MOVING_OPACITY = 0.85; // 移動中は濃くして光って見せる
let recordingColorWeight = 0;

// 手の形の半透明メッシュ
const handModelFactory = new XRHandModelFactory();

// アウトライン(裏面を法線方向に少し膨らませて描く)
const OUTLINE_WIDTH = 0.0025; // アウトラインの太さ(m)

/** 手ごとの色を別々に変えられるよう、マテリアルは手ごとに作る */
function createHandMaterials() {
  const boneMat = new THREE.MeshBasicMaterial({ color: BONE_IDLE_COLOR }); // 黒っぽい赤
  const ghostMat = new THREE.MeshBasicMaterial({
    color: GHOST_IDLE_COLOR, // 黒
    transparent: true,
    opacity: GHOST_IDLE_OPACITY,
    depthWrite: false, // 中の骨が透けて見えるように
  });
  const outlineMat = new THREE.MeshBasicMaterial({
    color: OUTLINE_IDLE_COLOR, // 黒っぽい赤
    side: THREE.BackSide,
  });
  outlineMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <skinning_vertex>',
      `#include <skinning_vertex>
       transformed += normalize(objectNormal) * ${OUTLINE_WIDTH.toFixed(5)};`
    );
  };
  return { boneMat, ghostMat, outlineMat };
}

const locomotion = new PinchLocomotion(rig);
const turn = new PinchTurn(rig, camera);

const MIDDLE_PINCH_START_DIST = 0.025; // 親指と中指がくっついたと判定する距離(m)
const MIDDLE_PINCH_END_DIST = 0.035;   // 離したと判定する距離(m)
let isLeftMiddlePinching = false;

const skeletons = [0, 1].map((i) => {
  const hand = renderer.xr.getHand(i);
  hand.add(handModelFactory.createHandModel(hand, 'mesh'));
  rig.add(hand);

  const mats = createHandMaterials();
  const mesh = new THREE.InstancedMesh(boneGeo, mats.boneMat, BONES.length);
  mesh.frustumCulled = false;
  mesh.visible = false;
  scene.add(mesh);

  const entry = { hand, mesh, mats, movingWeight: 0, invalidWeight: 0, handedness: 'none' as XRHandedness };
  hand.addEventListener('connected', (event) => {
    entry.handedness = event.data.handedness;
  });
  hand.addEventListener('disconnected', () => {
    // 画面外などでトラッキングが切れてもピンチ中なら直前の判定を維持する
    entry.handedness = 'none';
  });

  return entry;
});

// 録音が短すぎる/無音で無効になったとき、左手(誤検出した手)を一瞬だけ赤く光らせる
const INVALID_FLASH_SEC = 0.4;
const INVALID_COLOR = new THREE.Color(0xff1a1a);
setInvalidRecordingHandler(() => {
  const left = skeletons.filter((s) => s.handedness === 'left');
  // 手のトラッキングが切れていて左手が特定できないときは両手を光らせる
  for (const sk of left.length ? left : skeletons) sk.invalidWeight = 1;
});

// VR中の頭(ワールド座標)の最後の姿勢。VR を抜けたとき、Web のカメラをここに合わせる。
const lastVrHeadPos = new THREE.Vector3();
const lastVrHeadQuat = new THREE.Quaternion();
const _vrScale = new THREE.Vector3();
const _vrForward = new THREE.Vector3();
let hasLastVrHead = false;
// OrbitControls は「target を中心に回る」ので、target をカメラのすぐ前に置いて、その場で見回す操作感にする
const ORBIT_DISTANCE_AFTER_VR = 0.01;

/** rig を元に戻したあとで呼ぶ(rig が原点にあるので、camera の位置=ワールド位置になる) */
function restoreWebCameraFromVr() {
  if (!hasLastVrHead) return;
  hasLastVrHead = false;
  _vrForward.set(0, 0, -1).applyQuaternion(lastVrHeadQuat);
  camera.position.copy(lastVrHeadPos);
  controls.target.copy(lastVrHeadPos).addScaledVector(_vrForward, ORBIT_DISTANCE_AFTER_VR);
  controls.update();
}

renderer.xr.addEventListener('sessionend', () => {
  rig.position.set(0, 0, 0); // デスクトップ表示に影響しないよう、VRで動いたぶんを戻す
  rig.rotation.set(0, 0, 0);
  locomotion.release();
  turn.release();
  releaseLeftPinch();
  restoreWebCameraFromVr();
});

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);

function updateHandSkeletons() {
  for (const { hand, mesh } of skeletons) {
    const joints = (hand as any).joints as Record<string, THREE.Object3D>;
    const tracked =
      joints && JOINT_NAMES.every((n) => joints[n] && joints[n].visible);
    mesh.visible = !!tracked;
    if (!tracked) continue;

    BONES.forEach(([a, b], i) => {
      joints[a].getWorldPosition(_a);
      joints[b].getWorldPosition(_b);

      _dir.subVectors(_b, _a);
      const len = _dir.length();
      if (len < 1e-6) return;
      _dir.divideScalar(len);

      // 指先の棒は短くして、はみ出さないようにする
      const drawLen = b.endsWith('-tip') ? Math.max(len - TIP_TRIM, 0.002) : len;
      _mid.copy(_a).addScaledVector(_dir, drawLen / 2);
      _q.setFromUnitVectors(_up, _dir);
      _s.set(BONE_RADIUS, drawLen, BONE_RADIUS);

      _m.compose(_mid, _q, _s);
      mesh.setMatrixAt(i, _m);
    });
    mesh.instanceMatrix.needsUpdate = true;
  }
}
const MIN_HAND_SPAN = 0.05;      // 手首〜中指先がこれ未満なら「潰れている」とみなす(m)
const PINCH_CONFIRM_FRAMES = 3;  // 連続して条件を満たしたフレーム数で確定
let pinchFrameCount = 0;

function releaseLeftPinch() {
  pinchFrameCount = 0;
  if (isLeftMiddlePinching) {
    isLeftMiddlePinching = false;
    setListening(false);
  }
}

function updateLeftHandMiddlePinch() {
  const left = skeletons.find((s) => s.handedness === 'left');
  const joints = left && ((left.hand as any).joints as Record<string, THREE.Object3D>);

  // 全関節が有効にトラッキングされているか
  const tracked =
    !!left &&
    left.hand.visible &&
    !!joints &&
    JOINT_NAMES.every((n) => joints[n] && joints[n].visible);
  if (!tracked) {
    // 画面外などでトラッキングできない間は直前の判定を維持し、復帰時に離していたら離す
    if (!isLeftMiddlePinching) pinchFrameCount = 0;
    return;
  }

  const thumbTip = joints['thumb-tip'];
  const middleTip = joints['middle-finger-tip'];
  const wrist = joints['wrist'];

  thumbTip.getWorldPosition(_a);
  middleTip.getWorldPosition(_b);
  const dist = _a.distanceTo(_b);

  // 手の形が潰れていないか(関節が全部同じ位置にある状態を弾く)
  wrist.getWorldPosition(_mid);
  const span = _mid.distanceTo(_b);
  if (span < MIN_HAND_SPAN) {
    if (!isLeftMiddlePinching) pinchFrameCount = 0;
    return;
  }

  if (!isLeftMiddlePinching) {
    if (dist < MIDDLE_PINCH_START_DIST) {
      pinchFrameCount++;
      if (pinchFrameCount >= PINCH_CONFIRM_FRAMES) {
        isLeftMiddlePinching = true;
        setListening(true);
      }
    } else {
      pinchFrameCount = 0;
    }
  } else if (dist > MIDDLE_PINCH_END_DIST) {
    releaseLeftPinch();
  }
}

// 右手の親指と中指で移動、親指と薬指で視点回転(誤動作防止のため同時には発動しない)
function updateRightHandMove(delta: number) {
  const right = skeletons.find((s) => s.handedness === 'right');
  const joints = right && ((right.hand as any).joints as Record<string, THREE.Object3D>);
  const tracked =
    !!right &&
    right.hand.visible &&
    !!joints &&
    JOINT_NAMES.every((n) => joints[n] && joints[n].visible);
  if (!tracked || !joints) {
    locomotion.release();
    turn.release();
    return;
  }
  if (!turn.isActive) locomotion.update(joints, delta);
  if (!locomotion.isActive) turn.update(joints, delta);
}

// 手のメッシュは非同期で読み込まれるので、読み込み後に1回だけ半透明マテリアルへ差し替える
function applyGhostMaterial() {
  for (const { hand, mats } of skeletons) {
    const targets: THREE.SkinnedMesh[] = [];
    hand.traverse((obj) => {
      const m = obj as THREE.SkinnedMesh;
      if (m.isSkinnedMesh && !m.userData.ghost && !m.userData.outline) targets.push(m);
    });

    for (const m of targets) {
      m.material = mats.ghostMat;
      m.userData.ghost = true;
      m.renderOrder = 2; // 骨より後に描く
      m.frustumCulled = false;

      // 同じスケルトンを共有するアウトライン用メッシュ
      const outline = new THREE.SkinnedMesh(m.geometry, mats.outlineMat);
      outline.bind(m.skeleton, m.bindMatrix);
      outline.userData.outline = true;
      outline.renderOrder = 1;
      outline.frustumCulled = false;
      m.parent?.add(outline);
    }
  }
}

// ===== ここまで =====

const talkButton = document.createElement('button');
talkButton.type = 'button';
talkButton.className = 'talk-toggle-btn';
talkButton.textContent = '話す: OFF';
talkButton.addEventListener('click', () => {
  setIsTalking(!isTalking);
  talkButton.textContent = isTalking ? '話す: ON' : '話す: OFF';
  talkButton.classList.toggle('is-talking', isTalking);
});
document.body.appendChild(talkButton);

const textarea = document.createElement('textarea');
textarea.className = "speech-log";
document.body.appendChild(textarea)

const micButton = document.createElement('button');
micButton.style.setProperty('--top', '20');
micButton.type = 'button';
micButton.className = 'talk-toggle-btn mic-toggle-btn';
micButton.textContent = '音声認識: OFF';
function setListening(next: boolean) {
  if (listening === next) return;
  listening = next;
  micButton.textContent = listening ? '音声認識: ON' : '音声認識: OFF';
  if (listening) {
    startRecording();
  } else {
    stopRecording();
  }
}

micButton.addEventListener('click', () => {
  setListening(!listening);
});
document.body.appendChild(micButton);

// モデルコンフィグ(Web で x, y, z, size, rotate を書き換えるパネル)
initModelConfigPanel();

// 簡単なライトと立方体を追加
const light = new THREE.DirectionalLight(0xffffff, 1.5);
light.position.set(2, 4, 3);
scene.add(light);
scene.add(new THREE.AmbientLight(0xffffff, 0.5));

const cube = new THREE.Mesh(
  new THREE.BoxGeometry(0.6, 0.6, 0.6),
  new THREE.MeshStandardMaterial({ color: 0x4ea8de })
);
cube.position.set(0, 2.5, -2);
scene.add(cube);

let currentVrm: VRM | null = null;
const loader = new GLTFLoader();
loader.register((parser) => new VRMLoaderPlugin(parser));

loader.load(
  "/vrm/steve.vrm",
  (gltf) => {
    const vrm = gltf.userData.vrm as VRM;

    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    VRMUtils.combineSkeletons(gltf.scene);

    vrm.scene.position.set(0, 0, -1.75)
    vrm.scene.rotation.set(0, Math.PI, 0)
    vrm.scene.scale.set(1.1, 1.1, 1.1);

    vrm.scene.traverse((obj) => {
      obj.frustumCulled = false;
    })

    currentVrm = vrm;
    scene.add(vrm.scene);
  },
  undefined,
  (error) => console.error("VRMを読み込めませんでした:", error)
)

// アニメーション用タイマー
const timer = new THREE.Timer();

// ウィンドウサイズ変更への対応
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ===== Web(デスクトップ)の WASD 移動 =====
const WEB_MOVE_SPEED = 3; // m/s
const MOVE_KEY_CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']);
const pressedMoveKeys = new Set<string>();
const _webForward = new THREE.Vector3();
const _webRight = new THREE.Vector3();
const _webMove = new THREE.Vector3();
const _worldUp = new THREE.Vector3(0, 1, 0);

/** 入力欄・テキストエリアに打ち込んでいる間は、WASD で動かさない */
function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
}

window.addEventListener('keydown', (e) => {
  if (!MOVE_KEY_CODES.has(e.code)) return;
  if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return; // Ctrl+W など
  pressedMoveKeys.add(e.code);
});
window.addEventListener('keyup', (e) => pressedMoveKeys.delete(e.code));
window.addEventListener('blur', () => pressedMoveKeys.clear()); // 別のウィンドウに移ったとき進み続けないように

/** カメラの向いている水平方向に前後左右へ動かす。カメラと target を一緒に動かすので、向きは変わらない。 */
function updateWebMove(delta: number) {
  if (pressedMoveKeys.size === 0) return;
  const forward = (pressedMoveKeys.has('KeyW') ? 1 : 0) - (pressedMoveKeys.has('KeyS') ? 1 : 0);
  const right = (pressedMoveKeys.has('KeyD') ? 1 : 0) - (pressedMoveKeys.has('KeyA') ? 1 : 0);
  if (forward === 0 && right === 0) return;

  // 真上・真下を向いていても進む向きが決まるよう、視線ではなく OrbitControls の水平角を使う
  const az = controls.getAzimuthalAngle();
  _webForward.set(-Math.sin(az), 0, -Math.cos(az));
  _webRight.crossVectors(_webForward, _worldUp);

  _webMove
    .set(0, 0, 0)
    .addScaledVector(_webForward, forward)
    .addScaledVector(_webRight, right)
    .normalize() // 斜めでも速さが変わらないように
    .multiplyScalar(WEB_MOVE_SPEED * Math.min(delta, 0.1));
  camera.position.add(_webMove);
  controls.target.add(_webMove);
}

// WebXR対応のアニメーションループ
renderer.setAnimationLoop(() => {
  timer.update();
  const delta = timer.getDelta();
  const elapsed = timer.getElapsed();

  // VR 中の頭の姿勢を毎フレーム覚えておく(VR を抜けたあと Web のカメラを同じ場所・向きにするため)
  if (renderer.xr.isPresenting) {
    renderer.xr.getCamera().matrixWorld.decompose(lastVrHeadPos, lastVrHeadQuat, _vrScale);
    hasLastVrHead = true;
  }

  // rig を動かすのは描画の前に済ませる(手のメッシュと骨の位置をずらさないため)
  updateRightHandMove(delta);

  const targetTalkWeight = isTalking ? 1 : 0;
  talkWeight = THREE.MathUtils.lerp(talkWeight, targetTalkWeight, Math.min(1, delta * 8));

  const targetRecordingWeight = listening ? 1 : 0;
  recordingColorWeight = THREE.MathUtils.lerp(
    recordingColorWeight,
    targetRecordingWeight,
    Math.min(1, delta * 8)
  );
  for (const sk of skeletons) {
    // 右手で移動中・視点回転中(ピンチ中)のとき、その手だけ黄色に光らせる
    const movingTarget = sk.handedness === 'right' && (locomotion.isActive || turn.isActive) ? 1 : 0;
    sk.movingWeight = THREE.MathUtils.lerp(sk.movingWeight, movingTarget, Math.min(1, delta * 12));
    const w = sk.movingWeight;
    sk.mats.ghostMat.color
      .lerpColors(GHOST_IDLE_COLOR, GHOST_RECORDING_COLOR, recordingColorWeight)
      .lerp(GHOST_MOVING_COLOR, w);
    sk.mats.outlineMat.color
      .lerpColors(OUTLINE_IDLE_COLOR, OUTLINE_RECORDING_COLOR, recordingColorWeight)
      .lerp(OUTLINE_MOVING_COLOR, w);
    sk.mats.boneMat.color
      .lerpColors(BONE_IDLE_COLOR, BONE_RECORDING_COLOR, recordingColorWeight)
      .lerp(BONE_MOVING_COLOR, w);
    sk.mats.ghostMat.opacity = THREE.MathUtils.lerp(GHOST_IDLE_OPACITY, GHOST_MOVING_OPACITY, w);

    // 無効な録音の赤フラッシュ(他の色より優先。すぐ減衰して元に戻る)
    sk.invalidWeight = Math.max(0, sk.invalidWeight - delta / INVALID_FLASH_SEC);
    const f = sk.invalidWeight;
    if (f > 0) {
      sk.mats.ghostMat.color.lerp(INVALID_COLOR, f);
      sk.mats.outlineMat.color.lerp(INVALID_COLOR, f);
      sk.mats.boneMat.color.lerp(INVALID_COLOR, f);
      sk.mats.ghostMat.opacity = THREE.MathUtils.lerp(sk.mats.ghostMat.opacity, GHOST_MOVING_OPACITY, f);
    }
  }

  if (currentVrm) {
    updateIdleAnimation(currentVrm, elapsed);
    updateTalkAnimation(currentVrm, elapsed, talkWeight);
    currentVrm.update(delta);
  }

  updateModels(elapsed, delta);
  renderer.render(scene, camera);

  cube.rotation.x += 0.008;
  cube.rotation.y += 0.012;

  updateHandSkeletons();
  updateLeftHandMiddlePinch();
  applyGhostMaterial();
  // VRでは頭の動きがカメラになるので、OrbitControls で camera を上書きしない
  controls.enabled = !renderer.xr.isPresenting;
  if (controls.enabled) {
    updateWebMove(delta);
    controls.update();
  }
  renderer.render(scene, camera);
});