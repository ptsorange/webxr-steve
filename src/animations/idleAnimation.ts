import type { VRM } from '@pixiv/three-vrm';

/**
 * VRMモデルに自然な待機（idle）アニメーションを適用する
 * @param vrm 対象のVRMインスタンス
 * @param elapsedTime 経過時間（秒）
 */
export function updateIdleAnimation(vrm: VRM, elapsedTime: number): void {
  const humanoid = vrm.humanoid;
  if (!humanoid) return;

  // 呼吸のリズム（約3.5秒周期）
  const breath = Math.sin(elapsedTime * 1.8);
  const slowSway = Math.sin(elapsedTime * 0.9);

  // 背骨・胸の微細な呼吸の動き
  const spine = humanoid.getNormalizedBoneNode('spine');
  if (spine) {
    spine.rotation.x = breath * 0.015;
    spine.rotation.y = slowSway * 0.01;
  }

  const chest = humanoid.getNormalizedBoneNode('chest');
  if (chest) {
    chest.rotation.x = breath * 0.02;
  }

  // 頭・首の自然な微動
  const neck = humanoid.getNormalizedBoneNode('neck');
  if (neck) {
    neck.rotation.x = Math.sin(elapsedTime * 1.2) * 0.015;
    neck.rotation.y = Math.sin(elapsedTime * 0.7) * 0.025;
  }

  const head = humanoid.getNormalizedBoneNode('head');
  if (head) {
    head.rotation.x = Math.sin(elapsedTime * 1.1 + 0.5) * 0.015;
    head.rotation.z = Math.sin(elapsedTime * 0.8) * 0.012;
  }

  // 腕を自然に体側へ下ろし、呼吸に合わせてわずかに揺らす
  const leftUpperArm = humanoid.getNormalizedBoneNode('leftUpperArm');
  if (leftUpperArm) {
    leftUpperArm.rotation.z = 1.44 + breath * 0.015;
    leftUpperArm.rotation.y = -0.04 + slowSway * 0.02;
  }

  const rightUpperArm = humanoid.getNormalizedBoneNode('rightUpperArm');
  if (rightUpperArm) {
    rightUpperArm.rotation.z = -1.44 - breath * 0.015;
    rightUpperArm.rotation.y = 0.04 - slowSway * 0.02;
  }

  // 肘はごくわずかに前方向へ曲げて力を抜いた姿勢にする
  const leftLowerArm = humanoid.getNormalizedBoneNode('leftLowerArm');
  if (leftLowerArm) {
    leftLowerArm.rotation.y = -0.1;
  }

  const rightLowerArm = humanoid.getNormalizedBoneNode('rightLowerArm');
  if (rightLowerArm) {
    rightLowerArm.rotation.y = 0.1;
  }

  // まばたき（約4秒ごとに一瞬閉じる）
  if (vrm.expressionManager) {
    const blinkCycle = elapsedTime % 4.0;
    let blinkWeight = 0;
    if (blinkCycle < 0.15) {
      blinkWeight = Math.sin((blinkCycle / 0.15) * Math.PI);
    }
    vrm.expressionManager.setValue('blink', blinkWeight);
  }
}
