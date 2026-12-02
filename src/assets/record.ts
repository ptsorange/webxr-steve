import { speechToText, useAi } from "../groq/groq";
import { fishAudioTTS } from "../fishAudio/fishAudio";
import { MicVAD, utils } from "@ricky0123/vad-web";

let stream: MediaStream | null = null;
let recorder: MediaRecorder | null = null;
let chunks: Blob[] = [];
let audioBlob: Blob | null = null;
let objectUrl: string | null = null;
let shouldRecord = false;

async function speedUp(blob: Blob, rate = 1.5): Promise<Blob> {
  const ctx = new AudioContext({ sampleRate: 16000 });
  const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
  const offline = new OfflineAudioContext(1, Math.ceil(decoded.length / rate), 16000);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.playbackRate.value = rate;
  src.connect(offline.destination);
  src.start();
  const rendered = await offline.startRendering();
  return new Blob([utils.encodeWAV(rendered.getChannelData(0))], { type: "audio/wav" });
}

export const startRecording = async () => {
  if (shouldRecord) return;
  shouldRecord = true;

  try {
    const acquiredStream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, sampleRate: 16000, noiseSuppression: true },
    });
    if (!shouldRecord) {
      acquiredStream.getTracks().forEach((track) => track.stop());
      return;
    }

    stream = acquiredStream;
    recorder = new MediaRecorder(stream, {
      mimeType: "audio/webm;codecs=opus",
      audioBitsPerSecond: 24000,
    });
    chunks = [];
    // 2. 音声の切れ端を配列へ追加
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    // 3. 停止時に Blob と再生URLを生成
    recorder.onstop = async () => {
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
      const mimeType = recorder?.mimeType || "audio/webm";
      const recordedBlob = new Blob(chunks, { type: mimeType });
      audioBlob = await speedUp(recordedBlob);
      const log = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(".speech-log");

      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = URL.createObjectURL(audioBlob);
      console.log(objectUrl);

      const speechText = await speechToText(audioBlob);
      console.log(speechText);
      const aiRes = await useAi(speechText, "qwen/qwen3.8-27b", "感情などを付けたい場合感情を付ける言葉の間にタグをつけてください。(例:[怒ってる]ふざけるな![息を吸う])", null)
      fishAudioTTS(aiRes.choices[aiRes.choices.length - 1].message.content || "");
      if (log) log.value = speechText;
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