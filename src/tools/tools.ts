import * as THREE from 'three';
import type { ChatCompletionTool } from 'groq-sdk/resources/chat/completions';
import { hideModelLabels, listModelKeys, moveModelTo, showModelLabels } from '../modelManager';

/** AI から呼べるツール。execute が実処理。 */
interface AiTool {
  name: string;
  /** Groq に渡す JSON Schema。モデルが増減するので呼ぶたびに作る。出せないときは null(ツールを渡さない) */
  createDefinition(): ChatCompletionTool | null;
  execute(args: Record<string, unknown>): unknown | Promise<unknown>;
}

// ===== カメラ(ユーザーの頭)の取得 =====
// main.ts が camera / renderer を持っているので、取得方法だけ注入してもらう。
let cameraProvider: (() => THREE.Camera) | null = null;
export function setCameraProvider(fn: () => THREE.Camera): void {
  cameraProvider = fn;
}

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();

/** 角度を -π〜π に収める */
function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

// ===== モデル生成サーバー(Flask + opencode) =====
const MODEL_SERVER_URL = 'http://192.168.11.49:5000';

/**
 * Flask の /makeModel, /modifyModel を呼ぶ。
 * opencode の実行は数十秒〜数分かかるので、完了を待たずに「依頼した」時点で返す。
 * (待つと Groq 側のツール呼び出しが長時間ブロックされるため)
 */
function requestModelServer(path: '/makeModel' | '/modifyModel', params: { name: string; prompt: string }): void {
  const url = `${MODEL_SERVER_URL}${path}?${new URLSearchParams(params)}`;
  fetch(url)
    .then((res) => {
      if (res.ok) console.log(`[model-server] ${path} done:`, params.name);
      else console.error(`[model-server] ${path} failed: HTTP ${res.status}`);
    })
    .catch((err) => console.error(`[model-server] ${path} error:`, err));
}

/** ファイル名・パスに使うので、英小文字と数字だけ許可 */
const MODEL_NAME_PATTERN = /^[a-z0-9]+$/;

/** 既に同じモデル名があれば name2, name3... のように連番を振って重複しない名前を返す */
function resolveUniqueModelName(baseName: string): string {
  const existing = new Set(listModelKeys());
  if (!existing.has(baseName)) return baseName;
  let suffix = 2;
  while (existing.has(`${baseName}${suffix}`)) {
    suffix++;
  }
  return `${baseName}${suffix}`;
}

// ===== ツール定義 =====
const moveModelToCamera: AiTool = {
  name: 'move_model_to_camera',
  createDefinition() {
    const models = listModelKeys();
    if (models.length === 0) return null;
    return {
      type: 'function',
      function: {
        name: 'move_model_to_camera',
        description:
          '指定した3Dモデルを、ユーザーのカメラ(頭)の現在の位置に移動し、ユーザーが今向いている方向を向かせる。' +
          '移動後の位置と向きは保存され、次に起動したときも残る。' +
          '「家をこっちに持ってきて」「ここにテレビを置いて」のように、モデルを自分のいる場所に置いてほしいときに使う。' +
          'モデルコンフィグを開いて出ているファイル名(house.ts など)で呼ばれたときは、.ts を除いた名前(house)で選ぶ。' +
          '「こっちに」「ここに」「持ってきて」だけでどのモデルか分からないときは、ツールを呼ばずに聞き返す。',
        parameters: {
          type: 'object',
          properties: {
            model: {
              type: 'string',
              enum: models,
              description: '移動するモデルの名前(.ts は付けない)。house なら家、tv ならテレビのように、ファイル名で選ぶ。',
            },
          },
          required: ['model'],
          additionalProperties: false,
        },
      },
    };
  },
  execute(args) {
    const model = args.model;
    const available = listModelKeys();
    if (typeof model !== 'string' || !available.includes(model)) {
      return { ok: false, error: `unknown model: ${String(model)}`, available };
    }
    if (!cameraProvider) return { ok: false, error: 'camera is not available' };

    const camera = cameraProvider();
    // VR 中の XR カメラ(ArrayCamera)は position/quaternion が空で matrixWorld だけが頭の姿勢なので、
    // getWorldPosition 等(行列を再計算する)は使わず matrixWorld を直接分解する
    camera.matrixWorld.decompose(_pos, _quat, _scale);
    // 見上げ・見下げ・傾きでモデルが倒れないよう、水平方向の向き(yaw)だけ使う
    const yaw = _euler.setFromQuaternion(_quat, 'YXZ').y;
    // モデルの正面は +Z(src/models の規約)。カメラは -Z を向くので、π 回してユーザーの視線方向を正面にする
    const rotY = wrapAngle(yaw + Math.PI);

    const moved = moveModelTo(model, _pos, rotY);
    if (!moved) return { ok: false, error: `model not spawned: ${model}`, available };
    return { ok: true, moved };
  },
};

const openModelConfig: AiTool = {
  name: 'open_model_config',
  createDefinition() {
    if (listModelKeys().length === 0) return null;
    return {
      type: 'function',
      function: {
        name: 'open_model_config',
        description:
          'モデルコンフィグを開く。シーンにある各3Dモデルの上に、そのファイル名(house.ts、tv.ts など)のラベルを表示する。' +
          'ユーザーが「モデルコンフィグを開いて」「どんなモデルがあるか見せて」のように、置かれているモデルを確認したいときに使う。' +
          'ラベルは、コンフィグを閉じるか、ほかのツールが実行されると消える。',
        parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
      },
    };
  },
  execute() {
    const models = showModelLabels();
    return { ok: true, models: models.map((m) => `${m}.ts`) };
  },
};

const closeModelConfig: AiTool = {
  name: 'close_model_config',
  createDefinition() {
    return {
      type: 'function',
      function: {
        name: 'close_model_config',
        description:
          'モデルコンフィグを閉じる(各モデルの上のファイル名ラベルを消す)。' +
          'ユーザーが「コンフィグを閉じて」「ラベルを消して」と言ったときに使う。',
        parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
      },
    };
  },
  execute() {
    return { ok: true, wasOpen: hideModelLabels() };
  },
};

const makeModels: AiTool = {
  name: 'make_models',
  createDefinition() {
    return {
      type: 'function',
      function: {
        name: 'make_models',
        description:
          '新しい3Dモデルを作成する。' +
          '「新しい家具を作って」「テレビほしい」のように、新しいモデルを作りたいときに使う。' +
          'モデル名は英語（小文字・英数字のみ、例: sofa, tv, desk）にし、.ts は付けない。' +
          '「何か作って」など対象がまったく指定されていないときはツールを呼ばずに聞き返す。',
        parameters: {
          type: 'object',
          properties: {
            model: {
              type: 'string',
              description: '作成するモデルの英語名(.ts は付けない)。例: house, tv, chair',
            },
            prompt: {
              type: 'string',
              description: '3Dモデル生成AIに渡すシンプルな説明文。例: "house", "desk with a laptop on top"',
            },
          },
          required: ['model', 'prompt'],
          additionalProperties: false,
        },
      },
    };
  },
  execute(args) {
    const { model, prompt } = args;
    if (typeof model !== 'string' || !MODEL_NAME_PATTERN.test(model)) {
      return { ok: false, error: 'model must be lowercase alphanumeric (no .ts)' };
    }
    if (typeof prompt !== 'string' || !prompt.trim()) {
      return { ok: false, error: 'prompt is required' };
    }
    const modelName = resolveUniqueModelName(model);
    requestModelServer('/makeModel', { name: modelName, prompt });
    return {
      ok: true,
      started: true,
      model: modelName,
      message: 'モデルの生成を依頼した。完了まで数分かかる。',
    };
  },
};

const modifyModel: AiTool = {
  name: 'modify_model',
  createDefinition() {
    const models = listModelKeys();
    if (models.length === 0) return null;
    return {
      type: 'function',
      function: {
        name: 'modify_model',
        description:
          '既にある3Dモデルの見た目や形を修正する。' +
          '「家の屋根を赤くして」「テレビをもっと大きくして」のように、既存モデルを変更したいときに使う。' +
          '位置を動かしたいだけのときは使わず、move_model_to_camera を使う。' +
          'モデルコンフィグで出ているファイル名(house.ts など)で呼ばれたときは、.ts を除いた名前(house)で選ぶ。' +
          'どのモデルか、何を直すのかが分からないときは、ツールを呼ばずに聞き返す。',
        parameters: {
          type: 'object',
          properties: {
            model: {
              type: 'string',
              enum: models,
              description: '修正するモデルの名前(.ts は付けない)。',
            },
            prompt: {
              type: 'string',
              description: '修正内容の具体的な説明。例: "屋根を赤くする", "make the legs longer"',
            },
          },
          required: ['model', 'prompt'],
          additionalProperties: false,
        },
      },
    };
  },
  execute(args) {
    const { model, prompt } = args;
    const available = listModelKeys();
    if (typeof model !== 'string' || !available.includes(model)) {
      return { ok: false, error: `unknown model: ${String(model)}`, available };
    }
    if (typeof prompt !== 'string' || !prompt.trim()) {
      return { ok: false, error: 'prompt is required' };
    }
    requestModelServer('/modifyModel', { name: model, prompt });
    return {
      ok: true,
      started: true,
      model,
      message: 'モデルの修正を依頼した。完了まで数分かかる。',
    };
  },
};

const tools: AiTool[] = [moveModelToCamera, openModelConfig, closeModelConfig, makeModels, modifyModel];

/** Groq に渡す tools。呼ぶたびに今あるモデルから作る */
export function getToolDefinitions(): ChatCompletionTool[] {
  return tools.flatMap((t) => t.createDefinition() ?? []);
}

export async function runTool(name: string, rawArgs: string): Promise<string> {
  const tool = tools.find((t) => t.name === name);
  if (!tool) return JSON.stringify({ ok: false, error: `unknown tool: ${name}` });
  try {
    const args = rawArgs?.trim() ? JSON.parse(rawArgs) : {};
    return JSON.stringify(await tool.execute(args));
  } catch (err) {
    console.error(`[tool:${name}]`, err);
    return JSON.stringify({ ok: false, error: String(err) });
  } finally {
    // モデルコンフィグは、開くツール以外が実行されたら閉じる(成否は問わない)
    if (name !== openModelConfig.name) hideModelLabels();
  }
}
