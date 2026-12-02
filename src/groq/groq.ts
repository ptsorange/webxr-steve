import Groq from "groq-sdk";
import fs from "fs";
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
  const chatCompletion = await groq.chat.completions.create({
    "messages": [
      {
        "role": "system",
        "content": systemPrompt
      },
      {
        "role": "user",
        "content": content
      },
    ],
    "model": aiModel,
  });
  return(chatCompletion)
}