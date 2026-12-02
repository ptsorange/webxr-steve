import * as THREE from 'three';

// ===== 右手ピンチ移動の調整値 =====
const PINCH_START_DIST = 0.025; // 親指と中指がくっついたと判定する距離(m)
const PINCH_END_DIST = 0.035;   // 離したと判定する距離(m)
const PINCH_CONFIRM_FRAMES = 3; // 連続して条件を満たしたフレーム数で確定
const MIN_HAND_SPAN = 0.05;     // 手首〜中指先がこれ未満なら「潰れている」とみなす(m)
const DEADZONE = 0.03;          // ピンチした位置からこれ以内の動きは無視(m)
const FULL_SPEED_DIST = 0.25;   // ピンチ位置からこれだけ動かすと最高速度(m)
const MAX_SPEED = 2.5;          // 最高速度(m/s)
const MAX_TURN_SPEED = 2.2;     // 最高回転速度(rad/s, 約126°/s)
const MAX_DELTA = 0.1;          // 1フレームで進める時間の上限(s)。フレーム落ちでワープしないように

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _wrist = new THREE.Vector3();
const _point = new THREE.Vector3();
const _offset = new THREE.Vector3();
const _yAxis = new THREE.Vector3(0, 1, 0);
const _headOld = new THREE.Vector3();
const _headNew = new THREE.Vector3();

/** 指の種類 */
export type FingerName = 'thumb' | 'index' | 'middle' | 'ring' | 'pinky';

const FINGER_TIP_JOINTS: Record<FingerName, string> = {
  thumb: 'thumb-tip',
  index: 'index-finger-tip',
  middle: 'middle-finger-tip',
  ring: 'ring-finger-tip',
  pinky: 'pinky-finger-tip',
};

/**
 * 特定の2本の指先同士が当たっている(くっついている)かどうかを判定する。
 * @param joints 手の関節マップ(トラッキングされていないときは null)
 * @param fingerA 1本目の指
 * @param fingerB 2本目の指
 * @param threshold 当たっているとみなす距離のしきい値(m)。省略時は PINCH_START_DIST
 */
export function areFingersTouching(
  joints: Record<string, THREE.Object3D> | null | undefined,
  fingerA: FingerName,
  fingerB: FingerName,
  threshold = PINCH_START_DIST
): boolean {
  if (!joints) return false;
  const tipA = joints[FINGER_TIP_JOINTS[fingerA]];
  const tipB = joints[FINGER_TIP_JOINTS[fingerB]];
  const wrist = joints['wrist'];
  if (!tipA || !tipB || !wrist) return false;
  if (!tipA.visible || !tipB.visible || !wrist.visible) return false;

  _a.copy(tipA.position);
  _b.copy(tipB.position);
  _wrist.copy(wrist.position);

  // 手の形が潰れていないか(関節が全部同じ位置にある状態を弾く)
  if (Math.max(_wrist.distanceTo(_a), _wrist.distanceTo(_b)) < MIN_HAND_SPAN) {
    return false;
  }

  return _a.distanceTo(_b) < threshold;
}

/**
 * 手の親指と中指をくっつけている間、ピンチした位置からの手の動きで rig を動かす(ジョイスティックのように)。
 * 前に出せば前、左に出せば左へ進み、ピンチした位置から離すほど速くなる。
 *
 * 手の位置には joint.position(WebXR のリファレンス空間での位置)を使う。rig を動かしても
 * リファレンス空間での手の位置は変わらないので、自分が進んだぶんが手の動きに混ざらない。
 * 移動方向は rig.rotation.y に合わせてワールド空間へ回転させる。
 */
export class PinchLocomotion {
  private pinching = false;
  private frames = 0;
  private readonly origin = new THREE.Vector3();

  constructor(private readonly rig: THREE.Object3D) {}

  /** ピンチを保持している間 true(基準点からの動きがデッドゾーン内でも true) */
  get isActive(): boolean {
    return this.pinching;
  }

  release(): void {
    this.pinching = false;
    this.frames = 0;
  }

  /** joints: トラッキングできている手の関節。見失っているときは null */
  update(joints: Record<string, THREE.Object3D> | null, delta: number): void {
    const threshold = this.pinching ? PINCH_END_DIST : PINCH_START_DIST;
    if (!areFingersTouching(joints, 'thumb', 'middle', threshold)) {
      this.release();
      return;
    }

    const thumbTip = joints![FINGER_TIP_JOINTS.thumb];
    const middleTip = joints![FINGER_TIP_JOINTS.middle];
    _point.addVectors(thumbTip.position, middleTip.position).multiplyScalar(0.5); // ピンチしている点

    if (!this.pinching) {
      if (++this.frames >= PINCH_CONFIRM_FRAMES) {
        this.pinching = true;
        this.origin.copy(_point); // ここを基準点にする
      }
      return;
    }

    // 基準点からの水平方向のずれ → 進む向きと速さ
    _offset.subVectors(_point, this.origin);
    _offset.y = 0;
    const len = _offset.length();
    if (len <= DEADZONE) return;

    const t = Math.min(1, (len - DEADZONE) / (FULL_SPEED_DIST - DEADZONE));
    const speed = MAX_SPEED * t;
    _offset.applyAxisAngle(_yAxis, this.rig.rotation.y);
    this.rig.position.addScaledVector(_offset, (speed / len) * Math.min(delta, MAX_DELTA));
  }
}

/**
 * 手の親指と薬指をくっつけている間、ピンチした位置から左右に動かした量に応じて rig の向きを回転させる。
 * 回転の中心は現在の頭(カメラ)の水平位置にし、その場で首を振ったように視点だけが回るようにする。
 */
export class PinchTurn {
  private pinching = false;
  private frames = 0;
  private originX = 0;

  constructor(
    private readonly rig: THREE.Object3D,
    private readonly head: THREE.Object3D
  ) {}

  get isActive(): boolean {
    return this.pinching;
  }

  release(): void {
    this.pinching = false;
    this.frames = 0;
  }

  /** joints: トラッキングできている手の関節。見失っているときは null */
  update(joints: Record<string, THREE.Object3D> | null, delta: number): void {
    const threshold = this.pinching ? PINCH_END_DIST : PINCH_START_DIST;
    if (!areFingersTouching(joints, 'thumb', 'ring', threshold)) {
      this.release();
      return;
    }

    const thumbTip = joints![FINGER_TIP_JOINTS.thumb];
    const ringTip = joints![FINGER_TIP_JOINTS.ring];
    const pointX = (thumbTip.position.x + ringTip.position.x) * 0.5;

    if (!this.pinching) {
      if (++this.frames >= PINCH_CONFIRM_FRAMES) {
        this.pinching = true;
        this.originX = pointX;
      }
      return;
    }

    const dx = pointX - this.originX;
    const absDx = Math.abs(dx);
    if (absDx <= DEADZONE) return;

    const t = Math.min(1, (absDx - DEADZONE) / (FULL_SPEED_DIST - DEADZONE));
    // 右(+x)へ動かすと右向き(-y回転)、左(-x)へ動かすと左向き(+y回転)
    const yawDelta = -Math.sign(dx) * MAX_TURN_SPEED * t * Math.min(delta, MAX_DELTA);

    const oldRotY = this.rig.rotation.y;
    const newRotY = oldRotY + yawDelta;

    // 頭の水平位置(rigローカル座標)を中心に回転させるため、回転前後のズレを rig.position で打ち消す
    _headOld.set(this.head.position.x, 0, this.head.position.z).applyAxisAngle(_yAxis, oldRotY);
    _headNew.set(this.head.position.x, 0, this.head.position.z).applyAxisAngle(_yAxis, newRotY);

    this.rig.rotation.y = newRotY;
    this.rig.position.x += _headOld.x - _headNew.x;
    this.rig.position.z += _headOld.z - _headNew.z;
  }
}
