import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";
import type { VRM } from "@pixiv/three-vrm";
import { GLTFLoader, OrbitControls } from 'three/examples/jsm/Addons.js';
import { updateIdleAnimation } from './animations/idleAnimation';
import { updateTalkAnimation } from './animations/talkAnimation';
import { startRecording, stopRecording } from './assets/record';
import { XRHandModelFactory } from 'three/addons/webxr/XRHandModelFactory.js';
import { initModels, updateModels } from './modelManager';
import { isTalking, setIsTalking } from './talkingState';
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

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
document.body.appendChild(renderer.domElement);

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
let recordingColorWeight = 0;

const boneMat = new THREE.MeshBasicMaterial({ color: BONE_IDLE_COLOR }); // 黒っぽい赤

// 手の形の半透明メッシュ
const handModelFactory = new XRHandModelFactory();
const ghostMat = new THREE.MeshBasicMaterial({
  color: GHOST_IDLE_COLOR, // 黒
  transparent: true,
  opacity: 0.5,      // 透明度。大きいほど濃くなる
  depthWrite: false, // 中の骨が透けて見えるように
});

// アウトライン(裏面を法線方向に少し膨らませて描く)
const OUTLINE_WIDTH = 0.0025; // アウトラインの太さ(m)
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

const MIDDLE_PINCH_START_DIST = 0.025; // 親指と中指がくっついたと判定する距離(m)
const MIDDLE_PINCH_END_DIST = 0.035;   // 離したと判定する距離(m)
let isLeftMiddlePinching = false;

const skeletons = [0, 1].map((i) => {
  const hand = renderer.xr.getHand(i);
  hand.add(handModelFactory.createHandModel(hand, 'mesh'));
  scene.add(hand);

  const mesh = new THREE.InstancedMesh(boneGeo, boneMat, BONES.length);
  mesh.frustumCulled = false;
  mesh.visible = false;
  scene.add(mesh);

  const entry = { hand, mesh, handedness: 'none' as XRHandedness };
  hand.addEventListener('connected', (event) => {
    entry.handedness = event.data.handedness;
  });
  hand.addEventListener('disconnected', () => {
    if (entry.handedness === 'left' && isLeftMiddlePinching) {
      isLeftMiddlePinching = false;
      setListening(false);
    }
    entry.handedness = 'none';
  });

  return entry;
});

renderer.xr.addEventListener('sessionend', () => {
  if (isLeftMiddlePinching) {
    isLeftMiddlePinching = false;
    setListening(false);
  }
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
  if (!left) {
    releaseLeftPinch();
    return;
  }

  const joints = (left.hand as any).joints as Record<string, THREE.Object3D>;

  // 全関節が有効にトラッキングされているか
  const tracked =
    left.hand.visible &&
    joints &&
    JOINT_NAMES.every((n) => joints[n] && joints[n].visible);
  if (!tracked) {
    releaseLeftPinch(); // 画面外に出たら離した扱い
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
    releaseLeftPinch();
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

// 手のメッシュは非同期で読み込まれるので、読み込み後に1回だけ半透明マテリアルへ差し替える
function applyGhostMaterial() {
  for (const { hand } of skeletons) {
    const targets: THREE.SkinnedMesh[] = [];
    hand.traverse((obj) => {
      const m = obj as THREE.SkinnedMesh;
      if (m.isSkinnedMesh && !m.userData.ghost && !m.userData.outline) targets.push(m);
    });

    for (const m of targets) {
      m.material = ghostMat;
      m.userData.ghost = true;
      m.renderOrder = 2; // 骨より後に描く
      m.frustumCulled = false;

      // 同じスケルトンを共有するアウトライン用メッシュ
      const outline = new THREE.SkinnedMesh(m.geometry, outlineMat);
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

// WebXR対応のアニメーションループ
renderer.setAnimationLoop(() => {
  timer.update();
  const delta = timer.getDelta();
  const elapsed = timer.getElapsed();

  const targetTalkWeight = isTalking ? 1 : 0;
  talkWeight = THREE.MathUtils.lerp(talkWeight, targetTalkWeight, Math.min(1, delta * 8));

  const targetRecordingWeight = listening ? 1 : 0;
  recordingColorWeight = THREE.MathUtils.lerp(
    recordingColorWeight,
    targetRecordingWeight,
    Math.min(1, delta * 8)
  );
  ghostMat.color.lerpColors(GHOST_IDLE_COLOR, GHOST_RECORDING_COLOR, recordingColorWeight);
  outlineMat.color.lerpColors(OUTLINE_IDLE_COLOR, OUTLINE_RECORDING_COLOR, recordingColorWeight);
  boneMat.color.lerpColors(BONE_IDLE_COLOR, BONE_RECORDING_COLOR, recordingColorWeight);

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
  controls.update();
  renderer.render(scene, camera);
});