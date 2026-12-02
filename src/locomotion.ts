import * as THREE from 'three';

// ===== 右手ピンチ移動の調整値 =====
const PINCH_START_DIST = 0.025; // 親指と中指がくっついたと判定する距離(m)
const PINCH_END_DIST = 0.035;   // 離したと判定する距離(m)
const PINCH_CONFIRM_FRAMES = 3; // 連続して条件を満たしたフレーム数で確定
const MIN_HAND_SPAN = 0.05;     // 手首〜中指先がこれ未満なら「潰れている」とみなす(m)
const DEADZONE = 0.03;          // ピンチした位置からこれ以内の動きは無視(m)
const FULL_SPEED_DIST = 0.25;   // ピンチ位置からこれだけ動かすと最高速度(m)
const MAX_SPEED = 2.5;          // 最高速度(m/s)
const MAX_DELTA = 0.1;          // 1フレームで進める時間の上限(s)。フレーム落ちでワープしないように

const _thumb = new THREE.Vector3();
const _middle = new THREE.Vector3();
const _wrist = new THREE.Vector3();
const _point = new THREE.Vector3();
const _offset = new THREE.Vector3();

/**
 * 手の親指と中指をくっつけている間、ピンチした位置からの手の動きで rig を動かす(ジョイスティックのように)。
 * 前に出せば前、左に出せば左へ進み、ピンチした位置から離すほど速くなる。
 *
 * 手の位置には joint.position(WebXR のリファレンス空間での位置)を使う。rig を動かしても
 * リファレンス空間での手の位置は変わらないので、自分が進んだぶんが手の動きに混ざらない。
 * rig は回転させないので、リファレンス空間の軸とワールドの軸は一致している。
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
    const thumbTip = joints?.['thumb-tip'];
    const middleTip = joints?.['middle-finger-tip'];
    const wrist = joints?.['wrist'];
    if (!thumbTip || !middleTip || !wrist) {
      this.release(); // 画面外に出たら離した扱い
      return;
    }

    _thumb.copy(thumbTip.position);
    _middle.copy(middleTip.position);
    _wrist.copy(wrist.position);

    // 手の形が潰れていないか(関節が全部同じ位置にある状態を弾く)
    if (_wrist.distanceTo(_middle) < MIN_HAND_SPAN) {
      this.release();
      return;
    }

    const dist = _thumb.distanceTo(_middle);
    _point.addVectors(_thumb, _middle).multiplyScalar(0.5); // ピンチしている点

    if (!this.pinching) {
      if (dist < PINCH_START_DIST) {
        if (++this.frames >= PINCH_CONFIRM_FRAMES) {
          this.pinching = true;
          this.origin.copy(_point); // ここを基準点にする
        }
      } else {
        this.frames = 0;
      }
      return;
    }

    if (dist > PINCH_END_DIST) {
      this.release();
      return;
    }

    // 基準点からの水平方向のずれ → 進む向きと速さ
    _offset.subVectors(_point, this.origin);
    _offset.y = 0;
    const len = _offset.length();
    if (len <= DEADZONE) return;

    const t = Math.min(1, (len - DEADZONE) / (FULL_SPEED_DIST - DEADZONE));
    const speed = MAX_SPEED * t;
    this.rig.position.addScaledVector(_offset, (speed / len) * Math.min(delta, MAX_DELTA));
  }
}
