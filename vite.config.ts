import { defineConfig, loadEnv, type Plugin } from 'vite';
import mkcert from 'vite-plugin-mkcert';
import { FishAudioClient } from 'fish-audio';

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

function fishAudioApiPlugin(apiKey: string | undefined): Plugin {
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
          const body = (await readJsonBody(req)) as { text?: unknown };
          if (typeof body.text !== 'string' || !body.text.trim()) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Invalid "text" parameter' }));
            return;
          }

          const audio = await fishAudio.textToSpeech.convert(
            { text: body.text },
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

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const fishApiKey = env.FISH_API_KEY || process.env.FISH_API_KEY;

  return {
    plugins: [mkcert(), fishAudioApiPlugin(fishApiKey)],
    server: {
      host: true,
    },
  };
});