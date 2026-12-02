import { speechToText, useAi } from "../groq/groq";
import { fishAudioTTS } from "../fishAudio/fishAudio";

let stream: MediaStream | null = null;
let recorder: MediaRecorder | null = null;
let chunks: Blob[] = [];
let audioBlob: Blob | null = null;
let objectUrl: string | null = null;
let shouldRecord = false;

export const startRecording = async () => {
  if (shouldRecord) return;
  shouldRecord = true;

  try {
    const acquiredStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (!shouldRecord) {
      acquiredStream.getTracks().forEach((track) => track.stop());
      return;
    }

    stream = acquiredStream;
    recorder = new MediaRecorder(stream);
    chunks = [];
    // 2. 音声の切れ端を配列へ追加
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    // 3. 停止時に Blob と再生URLを生成
    recorder.onstop = async () => {
      const mimeType = recorder?.mimeType || "audio/webm";
      audioBlob = new Blob(chunks, { type: mimeType });
      const log = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(".speech-log");
      
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = URL.createObjectURL(audioBlob);
      console.log(objectUrl);
      
      const speechText = await speechToText(audioBlob);
      console.log(speechText);
      const aiRes=await useAi(speechText,"qwen/qwen3.8-27b","",null)
      fishAudioTTS(aiRes.choices[aiRes.choices.length-1].message.content || "");
      if (log) log.value = speechText;
      // マイクを完全に解放
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
    };
    recorder.start();
  } catch (err) {
    shouldRecord = false;
    console.error(err);
  }
};

export const stopRecording = async () => {
  shouldRecord = false;
  if (recorder && recorder.state !== "inactive") {
    recorder.stop();
  }
};