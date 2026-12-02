import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';

const MOUTH_EXPRESSIONS = ['aa', 'ih', 'ou', 'ee', 'oh'] as const;

/**
 * VRMモデルに話しているアニメーション（口パク・手振り・頷き）をブレンド適用する
 * idleアニメーション適用後に呼び出すことで、待機姿勢から滑らかに移行できる
 * @param vrm 対象のVRMインスタンス
 * @param elapsedTime 経過時間（秒）
 * @param weight 話しているアニメーションの適用度（0.0〜1.0）
 */
export function updateTalkAnimation(
  vrm: VRM,
  elapsedTime: number,
  weight: number
): void {
  const clampedWeight = THREE.MathUtils.clamp(weight, 0, 1);
  const humanoid = vrm.humanoid;

  // 口パク（Expressionが対応している場合）
  if (vrm.expressionManager) {
    if (clampedWeight <= 0.001) {
      for (const expr of MOUTH_EXPRESSIONS) {
        vrm.expressionManager.setValue(expr, 0);
      }
    } else {
      // 複数の正弦波を組み合わせて会話らしい不規則な口の開閉を作る
      const speechWave =
        Math.sin(elapsedTime * 11.0) * 0.45 +
        Math.sin(elapsedTime * 17.3) * 0.35 +
        Math.sin(elapsedTime * 6.7) * 0.2;
      const mouthOpen = THREE.MathUtils.clamp((speechWave + 0.4) * 0.65, 0, 1);

      const vowelCycle = (elapsedTime * 2.4) % 3;
      const aaWeight = vowelCycle < 1.2 ? mouthOpen : mouthOpen * 0.2;
      const ohWeight =
        vowelCycle >= 1.2 && vowelCycle < 2.2 ? mouthOpen * 0.8 : 0;
      const ihWeight = vowelCycle >= 2.2 ? mouthOpen * 0.7 : 0;

      vrm.expressionManager.setValue('aa', aaWeight * clampedWeight);
      vrm.expressionManager.setValue('oh', ohWeight * clampedWeight);
      vrm.expressionManager.setValue('ih', ihWeight * clampedWeight);
      vrm.expressionManager.setValue('ee', 0);
      vrm.expressionManager.setValue('ou', 0);
    }
  }

  if (!humanoid || clampedWeight <= 0.001) return;

  // 話すリズム（手振りや頷き用）
  const gestureA = Math.sin(elapsedTime * 3.8);
  const gestureB = Math.sin(elapsedTime * 3.8 + Math.PI * 0.7);
  const nod = Math.sin(elapsedTime * 5.0) * 0.025 + Math.sin(elapsedTime * 2.2) * 0.02;

  // 上半身をわずかに前傾させ、リズムに合わせて動かす（四角い胴体がズレないよう控えめに）
  const spine = humanoid.getNormalizedBoneNode('spine');
  if (spine) {
    spine.rotation.x = THREE.MathUtils.lerp(
      spine.rotation.x,
      0.02 + gestureB * 0.015,
      clampedWeight
    );
    spine.rotation.y = THREE.MathUtils.lerp(
      spine.rotation.y,
      gestureA * 0.02,
      clampedWeight
    );
  }

  // 首と頭の頷き・傾け
  const neck = humanoid.getNormalizedBoneNode('neck');
  if (neck) {
    neck.rotation.x = THREE.MathUtils.lerp(
      neck.rotation.x,
      nod,
      clampedWeight
    );
    neck.rotation.y = THREE.MathUtils.lerp(
      neck.rotation.y,
      Math.sin(elapsedTime * 1.9) * 0.04,
      clampedWeight
    );
  }

  const head = humanoid.getNormalizedBoneNode('head');
  if (head) {
    head.rotation.x = THREE.MathUtils.lerp(
      head.rotation.x,
      nod * 0.8,
      clampedWeight
    );
    head.rotation.z = THREE.MathUtils.lerp(
      head.rotation.z,
      Math.sin(elapsedTime * 2.4) * 0.03,
      clampedWeight
    );
  }

  // 左腕のジェスチャー（脇を広げすぎず、肩を軸に前後に軽く振る）
  const leftUpperArm = humanoid.getNormalizedBoneNode('leftUpperArm');
  if (leftUpperArm) {
    leftUpperArm.rotation.z = THREE.MathUtils.lerp(
      leftUpperArm.rotation.z,
      1.36 - Math.abs(gestureA) * 0.06,
      clampedWeight
    );
    leftUpperArm.rotation.y = THREE.MathUtils.lerp(
      leftUpperArm.rotation.y,
      -0.18 - gestureA * 0.12,
      clampedWeight
    );
  }

  // 肘の曲げはメッシュが潰れない範囲（最大0.30rad程度）に抑える
  const leftLowerArm = humanoid.getNormalizedBoneNode('leftLowerArm');
  if (leftLowerArm) {
    leftLowerArm.rotation.y = THREE.MathUtils.lerp(
      leftLowerArm.rotation.y,
      -0.2 - Math.max(0, gestureA) * 0.08,
      clampedWeight
    );
  }

  // 右腕のジェスチャー（左腕と位相をずらして対称に動かす）
  const rightUpperArm = humanoid.getNormalizedBoneNode('rightUpperArm');
  if (rightUpperArm) {
    rightUpperArm.rotation.z = THREE.MathUtils.lerp(
      rightUpperArm.rotation.z,
      -1.36 + Math.abs(gestureB) * 0.06,
      clampedWeight
    );
    rightUpperArm.rotation.y = THREE.MathUtils.lerp(
      rightUpperArm.rotation.y,
      0.18 + gestureB * 0.12,
      clampedWeight
    );
  }

  const rightLowerArm = humanoid.getNormalizedBoneNode('rightLowerArm');
  if (rightLowerArm) {
    rightLowerArm.rotation.y = THREE.MathUtils.lerp(
      rightLowerArm.rotation.y,
      0.2 + Math.max(0, gestureB) * 0.08,
      clampedWeight
    );
  }
}
