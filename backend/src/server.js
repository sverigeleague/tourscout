// HTTP API (node:http).
//   GET  /health
//   GET  /api/providers
//   GET  /api/artists?q=ella            artist search (Spotify), for autocomplete
//   GET  /api/events?artist=Ella%20Langley[&spotifyId=...]   served from stored results when possible
//   GET  /api/featured                  artists with upcoming dates, for the home screen
//   POST /api/announcements             { text?, image?: { mediaType, data }, artist?, spotifyId?, sourceUrl? }
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { aggregate, ALL_PROVIDERS } from './aggregate.js';
import * as spotify from './spotify.js';
import * as announcement from './providers/announcement.js';
import { mockArtists, mockExtract } from './providers/mock.js';
import { createStore, extractAnnouncement, safeSourceUrl, UserError, isEnabled as extractionEnabled } from './announcements.js';
import { cityKey, normText } from './normalize.js';
import { createEventStore, storeKey, withoutPast } from './eventStore.js';
import { refreshDue } from './refresh.js';

const env = process.env;
const PORT = Number(env.PORT ?? 8787);
const TTL_MS = Number(env.CACHE_TTL_SECONDS ?? 600) * 1000;
const MAX_BODY = 10 * 1024 * 1024; // screenshots arrive base64-encoded
const HOUR = 60 * 60 * 1000;
const dataDir = env.DATA_DIR || path.resolve(import.meta.dirname, '../data');
// Stored results: fresh for EVENTS_FRESH_HOURS (default 6), then served while a
// background refresh runs, for up to EVENTS_MAX_STALE_HOURS (default 7 days).
const events = createEventStore({
  file: env.EVENTS_FILE === 'memory' ? null : env.EVENTS_FILE || path.join(dataDir, 'events.json'),
  freshMs: Number(env.EVENTS_FRESH_HOURS ?? 6) * HOUR,
  maxStaleMs: Number(env.EVENTS_MAX_STALE_HOURS ?? 168) * HOUR,
});
const inflight = new Map(); // store key -> Promise<body>, so one artist is never fetched twice at once
const artistCache = new Map(); // query -> { at, artists }

const store = createStore(env.ANNOUNCEMENTS_FILE || null);
announcement.useStore(store);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, If-None-Match');
  res.setHeader('Access-Control-Expose-Headers', 'ETag');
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

      let key = storeKey(artist, spotifyId);
      // Artists pre-filled by name (discovery) are stored under their name: use that entry.
      if (spotifyId && !events.get(key)?.body && events.get(storeKey(artist))?.body) key = storeKey(artist);
      const entry = events.get(key);
      const state = events.state(entry);
      events.hit(key);
      if (state === 'fresh' || state === 'stale') {
        if (state === 'stale') fetchAndStore(key, artist, spotifyId).catch(() => {});
        return sendJson(req, res, { ...withoutPast(entry.body), cached: true }, 'public, max-age=60, stale-while-revalidate=600');
      }
      const body = await fetchAndStore(key, artist, spotifyId);
      if (body.providers.length === 0) {
        return send(res, 503, { error: 'No providers configured. Add API keys to .env or set USE_MOCK=1.' });
      }
      return sendJson(req, res, body, 'public, max-age=60, stale-while-revalidate=600');
    }

    if (url.pathname === '/api/featured') {
      return sendJson(req, res, { artists: featured() }, 'public, max-age=300, stale-while-revalidate=3600');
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
  const results = await fetchAndStore(storeKey(artist, spotifyId), artist, spotifyId, { force: true });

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

// Fetch from every provider once per artist at a time, and store the result
// unless every provider failed (then the old result stays).
function fetchAndStore(key, artist, spotifyId, { force = false } = {}) {
  if (!force && inflight.has(key)) return inflight.get(key);
  const p = aggregate(artist, env, { spotifyId }).then((body) => {
    if (body.providers.some((x) => x.ok)) events.put(key, { artist: body.artist ?? artist, spotifyId, image: knownImage(spotifyId) }, body);
    return body;
  }).finally(() => { if (inflight.get(key) === p) inflight.delete(key); });
  inflight.set(key, p);
  return p;
}

// The artist's photo from a recent Spotify search, for the home screen.
function knownImage(spotifyId) {
  if (!spotifyId) return undefined;
  for (const { artists } of artistCache.values()) {
    const a = artists.find((x) => x.spotifyId === spotifyId);
    if (a?.image) return a.image;
  }
  return undefined;
}

// Home screen: most-searched artists that have upcoming dates. Rebuilt at most once a minute.
let featuredMemo = { at: 0, list: [] };
function featured(limit = 24) {
  if (Date.now() - featuredMemo.at < 60_000) return featuredMemo.list;
  const today = new Date().toISOString().slice(0, 10);
  const list = [];
  for (const [, e] of events.entries()) {
    const upcoming = (e.body?.events ?? []).filter((x) => x.date >= today);
    if (!upcoming.length) continue;
    list.push({
      name: e.artist, spotifyId: e.spotifyId ?? null, image: e.image ?? null, count: upcoming.length,
      next: { date: upcoming[0].date, city: upcoming[0].city ?? null }, score: e.hits * 10 + Math.min(upcoming.length, 50),
    });
  }
  list.sort((a, b) => b.score - a.score);
  featuredMemo = { at: Date.now(), list: list.slice(0, limit).map(({ score, ...a }) => a) };
  return featuredMemo.list;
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

// JSON with ETag (repeat requests get an empty 304), gzip when the client
// accepts it, and Cache-Control so a CDN in front can answer too.
function sendJson(req, res, body, cacheControl) {
  if (res.headersSent) return;
  const json = JSON.stringify(body);
  const etag = `W/"${crypto.createHash('sha1').update(json).digest('base64url').slice(0, 20)}"`;
  const headers = { 'Content-Type': 'application/json; charset=utf-8', ETag: etag, Vary: 'Accept-Encoding' };
  if (cacheControl) headers['Cache-Control'] = cacheControl;
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
  if (json.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
    res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip' });
    return res.end(zlib.gzipSync(json, { level: 6 }));
  }
  res.writeHead(200, headers);
  res.end(json);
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
  // Optional in-process refresh (otherwise run `npm run refresh` from cron).
  const every = Number(env.REFRESH_EVERY_MINUTES ?? 0);
  if (every > 0) {
    let running = false;
    setInterval(async () => {
      if (running) return;
      running = true;
      try {
        const r = await refreshDue({ store: events, env, limit: Number(env.REFRESH_LIMIT ?? 100) });
        if (r.due) console.log(`refresh: ${JSON.stringify(r)}`);
      } catch (e) { console.error(`refresh failed: ${e.message}`); } finally { running = false; }
    }, every * 60_000).unref();
  }
  const on = ALL_PROVIDERS.filter((p) => p.isEnabled(env)).map((p) => p.name);
  console.log(`tourscout backend on http://localhost:${PORT}  providers: ${on.join(', ') || 'none'}`
    + `  artist search: ${spotify.isEnabled(env) ? 'spotify' : env.USE_MOCK === '1' ? 'demo' : 'off'}`
    + `  post reading: ${extractionEnabled(env) ? 'claude' : env.USE_MOCK === '1' ? 'demo' : 'off'}`
    + `  stored artists: ${events.size()}`);
});
