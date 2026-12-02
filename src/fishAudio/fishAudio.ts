import { setIsTalking } from "../talkingState";

const audioCtx = new AudioContext();

function playAudioBuffer(audioBuffer: AudioBuffer) {
  if (audioCtx.state === 'suspended') {
    audioCtx.resume();
  }

  const source = audioCtx.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(audioCtx.destination);
  source.onended=()=>{
    setIsTalking(false);
  }
  setIsTalking(true);
  source.start();
}

export async function fishAudioTTS(text: string) {
  const response = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`TTS request failed (${response.status}): ${errorText}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
  playAudioBuffer(audioBuffer);
}