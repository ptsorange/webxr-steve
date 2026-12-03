import {
  getModelPose,
  hideModelLabels,
  isModelLabelsOpen,
  listModelKeys,
  onModelConfigChange,
  setModelPose,
  showModelLabels,
  type ModelPose,
} from './modelManager';

const FIELDS: { key: keyof ModelPose; label: string; step: string; unit: string }[] = [
  { key: 'x', label: 'x', step: '0.1', unit: 'm' },
  { key: 'y', label: 'y', step: '0.1', unit: 'm' },
  { key: 'z', label: 'z', step: '0.1', unit: 'm' },
  { key: 'size', label: 'size', step: '0.05', unit: '倍' },
  { key: 'rotate', label: 'rotate', step: '5', unit: '°' },
];

/**
 * Web(デスクトップ)の画面に、モデルコンフィグの開閉ボタンと、
 * モデルごとの x, y, z, size, rotate を書き換えられるパネルを出す。
 * 開くと VR と同じく、モデルの上にもラベルが出る。AI が値を変えたときもここに反映される。
 */
export function initModelConfigPanel(): void {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'talk-toggle-btn config-toggle-btn';
  button.style.setProperty('--top', '28');
  button.addEventListener('click', () => {
    if (isModelLabelsOpen()) hideModelLabels();
    else showModelLabels();
  });
  document.body.appendChild(button);

  const panel = document.createElement('div');
  panel.className = 'model-config-panel';
  panel.hidden = true;
  document.body.appendChild(panel);

  const inputs = new Map<string, HTMLInputElement>(); // `${モデル名}.${項目}` → 入力欄
  let builtKeys = '';

  function build(keys: string[]): void {
    inputs.clear();
    const title = document.createElement('h2');
    title.textContent = 'モデルコンフィグ';
    const sections = keys.map((key) => {
      const section = document.createElement('section');
      const heading = document.createElement('h3');
      heading.textContent = `${key}.ts`;
      section.appendChild(heading);

      for (const f of FIELDS) {
        const row = document.createElement('label');
        const name = document.createElement('span');
        name.textContent = f.label;
        const input = document.createElement('input');
        input.type = 'number';
        input.step = f.step;
        input.addEventListener('input', () => {
          const v = input.valueAsNumber;
          if (!Number.isFinite(v)) return; // 入力途中(空欄など)は無視
          if (f.key === 'size' && v <= 0) return;
          setModelPose(key, { [f.key]: v });
        });
        const unit = document.createElement('small');
        unit.textContent = f.unit;
        row.append(name, input, unit);
        section.appendChild(row);
        inputs.set(`${key}.${f.key}`, input);
      }
      return section;
    });
    panel.replaceChildren(title, ...sections);
  }

  function render(): void {
    const open = isModelLabelsOpen();
    button.textContent = open ? 'モデルコンフィグ: ON' : 'モデルコンフィグ: OFF';
    button.classList.toggle('is-talking', open);
    panel.hidden = !open;
    if (!open) return;

    const keys = listModelKeys();
    if (keys.join(',') !== builtKeys) {
      builtKeys = keys.join(',');
      build(keys);
    }
    for (const key of keys) {
      const pose = getModelPose(key);
      if (!pose) continue;
      for (const f of FIELDS) {
        const input = inputs.get(`${key}.${f.key}`);
        // 入力中の欄は、打っている途中の文字を消さないよう上書きしない
        if (input && document.activeElement !== input) input.value = String(pose[f.key]);
      }
    }
  }

  onModelConfigChange(render);
  render();
}
