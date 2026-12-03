import { defineConfig, loadEnv, type Plugin } from 'vite';
import mkcert from 'vite-plugin-mkcert';
import { FishAudioClient } from 'fish-audio';
import { promises as fs } from 'node:fs';
import path from 'node:path';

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

/** src/models/config.json(モデルの配置)を読み書きする dev 用 API。 */
function modelsConfigApiPlugin(): Plugin {
  return {
    name: 'models-config-api',
    configureServer(server) {
      const file = path.resolve(server.config.root, 'src/models/config.json');
      const sendJson = (res: import('node:http').ServerResponse, status: number, body: unknown) => {
        res.statusCode = status;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(body));
      };

      server.middlewares.use('/api/models/config', async (req, res) => {
        try {
          if (req.method === 'GET') {
            const raw = await fs.readFile(file, 'utf8').catch(() => '{}');
            sendJson(res, 200, raw.trim() ? JSON.parse(raw) : {});
            return;
          }
          if (req.method === 'POST') {
            const body = await readJsonBody(req);
            if (typeof body !== 'object' || body === null || Array.isArray(body)) {
              sendJson(res, 400, { error: 'config must be an object' });
              return;
            }
            const clean: Record<string, { x: number; z: number; rotY: number; y?: number; scale?: number }> = {};
            const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
            for (const [key, v] of Object.entries(body as Record<string, unknown>)) {
              const p = v as { x?: unknown; z?: unknown; rotY?: unknown; y?: unknown; scale?: unknown } | null;
              if (p && finite(p.x) && finite(p.z) && finite(p.rotY)) {
                const entry: { x: number; z: number; rotY: number; y?: number; scale?: number } = {
                  x: p.x,
                  z: p.z,
                  rotY: p.rotY,
                };
                if (finite(p.y)) entry.y = p.y;
                if (finite(p.scale) && p.scale > 0) entry.scale = p.scale;
                clean[key] = entry;
              }
            }
            await fs.writeFile(file, JSON.stringify(clean, null, 2) + '\n', 'utf8');
            sendJson(res, 200, clean);
            return;
          }
          sendJson(res, 405, { error: 'Method Not Allowed' });
        } catch (err) {
          console.error('[api/models/config] error:', err);
          sendJson(res, 500, { error: 'models config request failed' });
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
    plugins: [mkcert(), fishAudioApiPlugin(fishApiKey, defaultVoiceId), modelsConfigApiPlugin(), fixGlobReaddHmrPlugin()],
server: {
  host: true,
  // 配置の保存で config.json が書き換わっても、リロードさせない
  watch: { ignored: ['**/src/models/config.json'] },
}
  };
});