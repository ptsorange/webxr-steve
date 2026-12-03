import { speechToText, useAi } from "../groq/groq";
import { fishAudioTTS } from "../fishAudio/fishAudio";
import { MicVAD, utils } from "@ricky0123/vad-web";

let stream: MediaStream | null = null;
let recorder: MediaRecorder | null = null;
let chunks: Blob[] = [];
let audioBlob: Blob | null = null;
let objectUrl: string | null = null;
let shouldRecord = false;

/** 録音がこれ以下(秒)なら誤検出とみなして無効にする */
const MIN_DURATION_SEC = 0.2;
/** 20msごとの音量(RMS)がこれを超えたら「音あり」の区間とみなす */
const SILENCE_RMS = 0.01;
const WINDOW_SEC = 0.02;
/** 「音あり」の区間がこれ未満ならずっと無音とみなす(単発のノイズを弾く) */
const MIN_VOICED_WINDOWS = 3;

let onInvalidRecording: (() => void) | null = null;
/** 録音が短すぎる/無音だったときに呼ばれる関数を登録する(手を赤く光らせる用) */
export const setInvalidRecordingHandler = (fn: (() => void) | null) => {
  onInvalidRecording = fn;
};

async function decodeBlob(blob: Blob): Promise<AudioBuffer> {
  const ctx = new AudioContext({ sampleRate: 16000 });
  try {
    return await ctx.decodeAudioData(await blob.arrayBuffer());
  } finally {
    ctx.close(); // 毎回作りっぱなしだとブラウザの AudioContext 上限に達するので閉じる
  }
}

function hasVoice(buffer: AudioBuffer): boolean {
  const data = buffer.getChannelData(0);
  const win = Math.max(1, Math.floor(buffer.sampleRate * WINDOW_SEC));
  let voiced = 0;
  for (let i = 0; i + win <= data.length; i += win) {
    let sum = 0;
    for (let j = i; j < i + win; j++) sum += data[j] * data[j];
    if (Math.sqrt(sum / win) > SILENCE_RMS && ++voiced >= MIN_VOICED_WINDOWS) return true;
  }
  return false;
}

async function speedUp(decoded: AudioBuffer, rate = 1.5): Promise<Blob> {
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

      // 短すぎる・無音の録音は誤検出として捨てる(デコード失敗=中身が空の場合も同様)
      let decoded: AudioBuffer;
      try {
        decoded = await decodeBlob(recordedBlob);
      } catch (err) {
        console.warn("録音をデコードできなかったので無効にします:", err);
        onInvalidRecording?.();
        return;
      }
      if (decoded.duration <= MIN_DURATION_SEC || !hasVoice(decoded)) {
        console.log(`録音を無効にしました(長さ: ${decoded.duration.toFixed(2)}秒)`);
        onInvalidRecording?.();
        return;
      }

      audioBlob = await speedUp(decoded);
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