import { defineConfig, loadEnv, type Plugin } from 'vite';
import mkcert from 'vite-plugin-mkcert';
import { FishAudioClient } from 'fish-audio';

const DEFAULT_VOICE_ID = 'd738c70d206149e69f8e3b6fc8af9d96';

function readJsonBody(req: NodeJS.ReadableStream): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    req.on('data', (chunk: Uint8Array) => chunks.push(chunk));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function fishAudioApiPlugin(
  apiKey: string | undefined,
  defaultVoiceId: string,
): Plugin {
  return {
    name: 'fish-audio-api',
    configureServer(server) {
      const fishAudio = apiKey ? new FishAudioClient({ apiKey }) : null;

      server.middlewares.use('/api/tts', async (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Method Not Allowed' }));
          return;
        }

        if (!fishAudio) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'FISH_API_KEY is not configured' }));
          return;
        }

        try {
          const body = (await readJsonBody(req)) as {
            text?: unknown;
            voiceId?: unknown;
          };
          if (typeof body.text !== 'string' || !body.text.trim()) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Invalid "text" parameter' }));
            return;
          }

          const referenceId =
            typeof body.voiceId === 'string' && body.voiceId.trim()
              ? body.voiceId.trim()
              : defaultVoiceId;

          const audio = await fishAudio.textToSpeech.convert(
            {
              text: body.text,
              reference_id: referenceId,
            },
            's2.1-pro-free',
          );
          const arrayBuffer = await new Response(audio).arrayBuffer();

          res.statusCode = 200;
          res.setHeader('Content-Type', 'audio/mpeg');
          res.end(Buffer.from(arrayBuffer));
        } catch (err) {
          console.error('[api/tts] Fish Audio TTS error:', err);
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'TTS generation failed' }));
        }
      });
    },
  };
}

function fixGlobReaddHmrPlugin(): Plugin {
  return {
    name: 'fix-glob-readd-hmr',
    enforce: 'post',
    hotUpdate({ type, file, modules }) {
      if (type !== 'create') return;
      const filtered = modules.filter(
        (mod) =>
          !(mod.file === file && mod.importers.size === 0 && !mod.isSelfAccepting),
      );
      if (filtered.length !== modules.length) return filtered;
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const fishApiKey = env.FISH_API_KEY || process.env.FISH_API_KEY;
  const defaultVoiceId =
    env.FISH_VOICE_ID || process.env.FISH_VOICE_ID || DEFAULT_VOICE_ID;

  return {
    plugins: [mkcert(), fishAudioApiPlugin(fishApiKey, defaultVoiceId),fixGlobReaddHmrPlugin()],
server: {
  host: true,
}
  };
});