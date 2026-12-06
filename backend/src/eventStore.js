// Stored search results, so the site answers from memory instead of asking
// every ticket seller while the user waits.
//   fresh  (younger than freshMs):    served as is
//   stale  (younger than maxStaleMs): served at once, refreshed in the background
//   older or missing:                 fetched live, then stored
// Kept in memory and written to a JSON file (atomic rename) a moment after changes,
// so a restart doesn't start cold. Postgres can replace the file later (roadmap #5).
import fs from 'node:fs';
import path from 'node:path';
import { normText } from './normalize.js';

const HOUR = 60 * 60 * 1000;

export function storeKey(artist, spotifyId) {
  return spotifyId ? `sp:${spotifyId}` : `n:${normText(artist)}`;
}

export function createEventStore({
  file = null, freshMs = 6 * HOUR, maxStaleMs = 7 * 24 * HOUR, maxEntries = 20000, now = () => Date.now(),
} = {}) {
  const map = new Map(); // key -> { artist, spotifyId, image, body, at, hits, lastHit }
  if (file && fs.existsSync(file)) {
    try {
      for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')))) map.set(k, v);
    } catch (e) {
      console.error(`events store: could not read ${file}: ${e.message}`);
    }
  }

  let timer = null;
  function scheduleSave() {
    if (!file || timer) return;
    timer = setTimeout(() => { timer = null; saveNow(); }, 2000);
    timer.unref?.();
  }
  function saveNow() {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(map)));
    fs.renameSync(tmp, file);
  }

  function prune() {
    if (map.size <= maxEntries) return;
    // Drop the least used, least recently asked-for artists.
    const order = [...map.entries()].sort((a, b) => (a[1].hits - b[1].hits) || ((a[1].lastHit ?? 0) - (b[1].lastHit ?? 0)));
    for (const [k] of order.slice(0, map.size - maxEntries)) map.delete(k);
  }

  return {
    freshMs,
    maxStaleMs,
    get: (key) => map.get(key),
    state(entry) {
      if (!entry?.body) return 'missing';
      const age = now() - entry.at;
      return age < freshMs ? 'fresh' : age < maxStaleMs ? 'stale' : 'expired';
    },
    put(key, { artist, spotifyId = null, image } = {}, body) {
      const old = map.get(key);
      map.set(key, {
        artist: artist ?? old?.artist, spotifyId: spotifyId ?? old?.spotifyId ?? null,
        image: image ?? old?.image ?? null, body, at: now(), hits: old?.hits ?? 0, lastHit: old?.lastHit ?? null,
      });
      prune();
      scheduleSave();
    },
    // Remember an artist (e.g. a seed) without results yet.
    remember(key, { artist, spotifyId = null, image = null }) {
      if (map.has(key)) return;
      map.set(key, { artist, spotifyId, image, body: null, at: 0, hits: 0, lastHit: null });
      scheduleSave();
    },
    hit(key) {
      const e = map.get(key);
      if (!e) return;
      e.hits += 1;
      e.lastHit = now();
      scheduleSave();
    },
    entries: () => [...map.entries()],
    size: () => map.size,
    saveNow,
  };
}

// Drop dates that have passed since the result was stored.
export function withoutPast(body, today = new Date().toISOString().slice(0, 10)) {
  if (!body?.events) return body;
  const events = body.events.filter((e) => e.date >= today);
  return events.length === body.events.length ? body : { ...body, events };
}
