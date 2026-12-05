// Zero-dependency HTTP API.
//   GET /health
//   GET /api/providers
//   GET /api/events?artist=Ella%20Langley
import http from 'node:http';
import { aggregate, ALL_PROVIDERS } from './aggregate.js';

const env = process.env;
const PORT = Number(env.PORT ?? 8787);
const TTL_MS = Number(env.CACHE_TTL_SECONDS ?? 600) * 1000;
const cache = new Map(); // normalized artist -> { at, body }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return send(res, 204);
  if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' });

  try {
    if (url.pathname === '/health') return send(res, 200, { ok: true });

    if (url.pathname === '/api/providers') {
      return send(res, 200, ALL_PROVIDERS.map((p) => ({ name: p.name, label: p.label, enabled: p.isEnabled(env) })));
    }

    if (url.pathname === '/api/events') {
      const artist = (url.searchParams.get('artist') ?? '').trim();
      if (!artist) return send(res, 400, { error: 'artist is required' });
      if (artist.length > 100) return send(res, 400, { error: 'artist too long' });

      const key = artist.toLowerCase();
      const hit = cache.get(key);
      if (hit && Date.now() - hit.at < TTL_MS) return send(res, 200, { ...hit.body, cached: true });

      const body = await aggregate(artist, env);
      if (body.providers.length === 0) {
        return send(res, 503, { error: 'No providers configured. Add API keys to .env or set USE_MOCK=1.' });
      }
      cache.set(key, { at: Date.now(), body });
      return send(res, 200, body);
    }

    send(res, 404, { error: 'not found' });
  } catch (err) {
    console.error(err);
    send(res, 500, { error: 'internal error' });
  }
});

function send(res, status, body) {
  if (body === undefined) { res.writeHead(status); return res.end(); }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

server.listen(PORT, () => {
  const on = ALL_PROVIDERS.filter((p) => p.isEnabled(env)).map((p) => p.name);
  console.log(`tourscout backend on http://localhost:${PORT}  providers: ${on.join(', ') || 'none'}`);
});
