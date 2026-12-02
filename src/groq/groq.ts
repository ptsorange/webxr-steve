import Groq from "groq-sdk";
import { getToolDefinitions, runTool } from "../tools/tools";
const groq = new Groq({
  apiKey: import.meta.env.VITE_GROQ_API_KEY,
  dangerouslyAllowBrowser: true,
});

export async function speechToText(audioBlob: Blob) {
  // 1. Blob を File オブジェクトに変換（第2引数に拡張子付きのファイル名を指定）
  const audioFile = new File([audioBlob], "audio.webm", {
    type: audioBlob.type || "audio/webm",
  });

  // 2. fs.createReadStream の代わりにそのまま渡す
  const transcription = await groq.audio.transcriptions.create({
    file: audioFile,
    model: "whisper-large-v3-turbo",
    temperature: 0,
    response_format: "verbose_json",
  });

  return (transcription.text);
}

function blobToBase64(blob: Blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result); // "data:image/png;base64,..." が返る
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/** AI が覚えておく、直近のやりとりの数(1回 = ユーザーの発話 → ツール呼び出し → 返答) */
const HISTORY_EXCHANGES = 2;

/**
 * 直近のやりとりのメッセージ。ツール呼び出しとその結果も含める
 * (返答の文章だけだと、「やりました」と口で言うだけでツールを呼ばない癖がつきやすいため)。
 * 画像は重いので入れない。
 */
const history: any[][] = [];

export async function useAi(message: string, aiModel: string, systemPrompt: string, imageBlob: any,) {
  let content: any;
  if (imageBlob) {
    const base64Image = await blobToBase64(imageBlob);
    content = [
      {
        "type": "text",
        "text": message
      },
      {
        "type": "image_url",
        "image_url": {
          "url": base64Image
        }
      }
    ];
  }
  else {
    content = [
      {
        "type": "text",
        "text": message
      }
    ]
  }

  // このやりとりで増えたメッセージ(終わったら履歴に入れる)
  const turn: any[] = [{ "role": "user", "content": message }];

  const messages: any[] = [
    {
      "role": "system",
      "content": systemPrompt
    },
    ...history.flat(),
    {
      "role": "user",
      "content": content
    },
  ];

  // 今あるモデルの名前で作ったツール定義(モデルが 0 個なら tools は渡さない)
  const tools = getToolDefinitions();
  const toolOptions = tools.length > 0 ? { "tools": tools, "tool_choice": "auto" as const } : {};

  // ツール呼び出しが続く場合に備えて、上限つきで繰り返す
  const MAX_TOOL_ROUNDS = 5;
  let chatCompletion = await groq.chat.completions.create({
    "messages": messages,
    "model": aiModel,
    ...toolOptions,
  });

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const message = chatCompletion.choices[0]?.message;
    const toolCalls = message?.tool_calls;
    if (!message || !toolCalls || toolCalls.length === 0) break;

    // アシスタントのツール呼び出しを履歴に積む
    const assistantMessage = {
      "role": "assistant",
      "content": message.content ?? "",
      "tool_calls": toolCalls,
    };
    messages.push(assistantMessage);
    turn.push(assistantMessage);

    // 各ツールを実行して、結果を tool メッセージとして返す
    for (const call of toolCalls) {
      const result = await runTool(call.function.name, call.function.arguments);
      const toolMessage = {
        "role": "tool",
        "tool_call_id": call.id,
        "content": result,
      };
      messages.push(toolMessage);
      turn.push(toolMessage);
    }

    chatCompletion = await groq.chat.completions.create({
      "messages": messages,
      "model": aiModel,
      ...toolOptions,
    });
  }

  // 最終的な返答までを、1回ぶんのやりとりとして覚える(古いものから捨てる)
  turn.push({
    "role": "assistant",
    "content": chatCompletion.choices[0]?.message?.content?.trim() || "(応答なし)",
  });
  history.push(turn);
  while (history.length > HISTORY_EXCHANGES) history.shift();

  return(chatCompletion)
}
