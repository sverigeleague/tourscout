// HTTP API (node:http).
//   GET  /health
//   GET  /api/providers
//   GET  /api/artists?q=ella            artist search (Spotify), for autocomplete
//   GET  /api/events?artist=Ella%20Langley[&spotifyId=...]
//   POST /api/announcements             { text?, image?: { mediaType, data }, artist?, spotifyId?, sourceUrl? }
import http from 'node:http';
import { aggregate, ALL_PROVIDERS } from './aggregate.js';
import * as spotify from './spotify.js';
import * as announcement from './providers/announcement.js';
import { mockArtists, mockExtract } from './providers/mock.js';
import { createStore, extractAnnouncement, safeSourceUrl, UserError, isEnabled as extractionEnabled } from './announcements.js';
import { cityKey, normText } from './normalize.js';

const env = process.env;
const PORT = Number(env.PORT ?? 8787);
const TTL_MS = Number(env.CACHE_TTL_SECONDS ?? 600) * 1000;
const MAX_BODY = 10 * 1024 * 1024; // screenshots arrive base64-encoded
const cache = new Map(); // `${artist}|${spotifyId}` -> { at, body }
const artistCache = new Map(); // query -> { at, artists }

const store = createStore(env.ANNOUNCEMENTS_FILE || null);
announcement.useStore(store);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return send(res, 204);

  try {
    if (req.method === 'POST' && url.pathname === '/api/announcements') return await postAnnouncement(req, res);
    if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' });

    if (url.pathname === '/health') return send(res, 200, { ok: true });

    if (url.pathname === '/api/providers') {
      return send(res, 200, ALL_PROVIDERS.map((p) => ({ name: p.name, label: p.label, enabled: p.isEnabled(env) })));
    }

    if (url.pathname === '/api/artists') {
      const q = (url.searchParams.get('q') ?? '').trim();
      if (q.length < 2 || q.length > 100) return send(res, 200, { enabled: true, artists: [] });
      if (!spotify.isEnabled(env)) {
        return send(res, 200, env.USE_MOCK === '1'
          ? { enabled: true, demo: true, artists: mockArtists(q) }
          : { enabled: false, artists: [] });
      }
      const key = q.toLowerCase();
      const hit = artistCache.get(key);
      if (hit && Date.now() - hit.at < TTL_MS) return send(res, 200, { enabled: true, artists: hit.artists });
      const artists = await spotify.searchArtists(q, env);
      artistCache.set(key, { at: Date.now(), artists });
      return send(res, 200, { enabled: true, artists });
    }

    if (url.pathname === '/api/events') {
      const artist = (url.searchParams.get('artist') ?? '').trim();
      const spotifyId = cleanId(url.searchParams.get('spotifyId'));
      if (!artist) return send(res, 400, { error: 'artist is required' });
      if (artist.length > 100) return send(res, 400, { error: 'artist too long' });

      const key = cacheKey(artist, spotifyId);
      const hit = cache.get(key);
      if (hit && Date.now() - hit.at < TTL_MS) return send(res, 200, { ...hit.body, cached: true });

      const body = await aggregate(artist, env, { spotifyId });
      if (body.providers.length === 0) {
        return send(res, 503, { error: 'No providers configured. Add API keys to .env or set USE_MOCK=1.' });
      }
      cache.set(key, { at: Date.now(), body });
      return send(res, 200, body);
    }

    send(res, 404, { error: 'not found' });
  } catch (err) {
    if (err instanceof UserError) return send(res, 422, { error: err.message });
    console.error(err);
    send(res, 500, { error: 'internal error' });
  }
});

async function postAnnouncement(req, res) {
  let input;
  try {
    input = JSON.parse(await readBody(req));
  } catch (e) {
    return send(res, e.status ?? 400, { error: e.status ? e.message : 'body must be JSON' });
  }
  const hintedArtist = typeof input.artist === 'string' ? input.artist.trim().slice(0, 100) : '';
  const spotifyId = cleanId(input.spotifyId);
  const image = input.image && typeof input.image.data === 'string'
    ? { mediaType: String(input.image.mediaType ?? ''), data: input.image.data } : null;

  let extracted;
  if (extractionEnabled(env)) {
    extracted = await extractAnnouncement({ text: input.text, image, artist: hintedArtist || null }, env);
  } else if (env.USE_MOCK === '1') {
    extracted = mockExtract({ text: input.text, artist: hintedArtist || null });
  } else {
    return send(res, 503, { error: 'Reading posts needs ANTHROPIC_API_KEY on the server.' });
  }

  const artist = hintedArtist || extracted.artist;
  if (!extracted.isAnnouncement || !artist) {
    return send(res, 422, { error: "Couldn't find any upcoming dates in that post." });
  }
  if (hintedArtist && extracted.artist && !sameArtist(hintedArtist, extracted.artist)) {
    return send(res, 422, { error: `That post looks like it's about ${extracted.artist}, not ${hintedArtist}.` });
  }

  const sourceUrl = typeof input.sourceUrl === 'string' ? safeSourceUrl(input.sourceUrl.trim().slice(0, 500)) : null;
  const added = store.add(artist, extracted.events, { sourceUrl });

  // Refresh this artist's listings so the answer says which dates are new.
  for (const k of cache.keys()) if (k.startsWith(`${artist.toLowerCase()}|`)) cache.delete(k);
  const results = await aggregate(artist, env, { spotifyId });
  cache.set(cacheKey(artist, spotifyId), { at: Date.now(), body: results });

  const events = extracted.events.map((e) => {
    const show = results.events.find((m) => m.date === e.date && cityKey(m.city) === cityKey(e.city)
      && m.sources.includes(announcement.name));
    return { ...e, alsoListedOn: show ? show.sources.filter((s) => s !== announcement.name) : [] };
  });
  return send(res, 200, { artist, added, events, results });
}

function sameArtist(a, b) {
  const x = normText(a);
  const y = normText(b);
  return x === y || x.includes(y) || y.includes(x);
}

function cacheKey(artist, spotifyId) {
  return `${artist.toLowerCase()}|${spotifyId ?? ''}`;
}

function cleanId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(id) ? id : null;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('That upload is too large (10 MB max).'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res, status, body) {
  if (res.headersSent) return;
  if (body === undefined) { res.writeHead(status); return res.end(); }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

server.listen(PORT, () => {
  // Catalogue feeds (Eventim, See Tickets, DICE) start downloading now, so the first search doesn't wait.
  for (const p of ALL_PROVIDERS) if (p.warm && p.isEnabled(env)) p.warm(env);
  const on = ALL_PROVIDERS.filter((p) => p.isEnabled(env)).map((p) => p.name);
  console.log(`tourscout backend on http://localhost:${PORT}  providers: ${on.join(', ') || 'none'}`
    + `  artist search: ${spotify.isEnabled(env) ? 'spotify' : env.USE_MOCK === '1' ? 'demo' : 'off'}`
    + `  post reading: ${extractionEnabled(env) ? 'claude' : env.USE_MOCK === '1' ? 'demo' : 'off'}`);
});
