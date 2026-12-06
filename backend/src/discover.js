// Find artists touring Europe, to pre-fill the site: music events listed on
// Ticketmaster per country, most relevant first. About 2 calls per country
// (a full run is ~40 calls), so it fits easily in the free quota.
import { normText } from './normalize.js';

const BASE = 'https://app.ticketmaster.com/discovery/v2';
export const EUROPE = ['GB', 'IE', 'FR', 'DE', 'NL', 'BE', 'LU', 'ES', 'PT', 'IT', 'CH', 'AT',
  'DK', 'SE', 'NO', 'FI', 'IS', 'PL', 'CZ', 'HU', 'GR', 'TR'];

export async function discoverTouringArtists(env, {
  fetchImpl = fetch, countries = EUROPE, pagesPerCountry = 2, pauseMs = 250,
} = {}) {
  const found = new Map(); // normalized name -> { name, spotifyId, image, count }
  for (const countryCode of countries) {
    for (let page = 0; page < pagesPerCountry; page++) {
      const url = `${BASE}/events.json?${new URLSearchParams({
        apikey: env.TICKETMASTER_API_KEY, classificationName: 'music', countryCode,
        size: '200', page: String(page), sort: 'relevance,desc', locale: '*',
      })}`;
      const res = await fetchImpl(url);
      if (!res.ok) throw new Error(`ticketmaster ${res.status} (${countryCode})`);
      const data = await res.json();
      for (const ev of data?._embedded?.events ?? []) {
        for (const a of ev._embedded?.attractions ?? []) addAttraction(found, a);
      }
      if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
      if (page + 1 >= (data?.page?.totalPages ?? 0)) break;
    }
  }
  return [...found.values()].sort((a, b) => b.count - a.count);
}

function addAttraction(found, a) {
  const name = String(a?.name ?? '').trim();
  const key = normText(name);
  // Skip tribute acts and packages that aren't one artist.
  if (!key || /\btribute\b|\bthe music of\b|\bexperience\b.*\b(of|the)\b/i.test(name)) return;
  const spotifyUrl = (a.externalLinks?.spotify ?? []).map((l) => String(l.url ?? '')).find((u) => u.includes('/artist/'));
  const spotifyId = spotifyUrl?.match(/\/artist\/([A-Za-z0-9]+)/)?.[1] ?? null;
  const image = (a.images ?? []).filter((i) => i.ratio === '1_1' || i.ratio === '4_3')
    .sort((x, y) => (x.width ?? 0) - (y.width ?? 0)).find((i) => (i.width ?? 0) >= 100)?.url ?? null;
  const prev = found.get(key);
  if (prev) { prev.count++; prev.spotifyId ??= spotifyId; prev.image ??= image; } else found.set(key, { name, spotifyId, image, count: 1 });
}

// ---------- Without Ticketmaster: SeatGeek and Skiddle ----------

// SeatGeek's most popular concert performers with upcoming shows (mostly North
// America, but the big names tour Europe too). One call per 100 performers.
export async function discoverFromSeatGeek(env, { fetchImpl = fetch, pages = 3, pauseMs = 250 } = {}) {
  const found = new Map();
  for (let page = 1; page <= pages; page++) {
    const res = await fetchImpl(`https://api.seatgeek.com/2/performers?${new URLSearchParams({
      client_id: env.SEATGEEK_CLIENT_ID, 'taxonomies.name': 'concert', sort: 'score.desc', per_page: '100', page: String(page),
    })}`);
    if (!res.ok) throw new Error(`seatgeek ${res.status}`);
    const data = await res.json();
    for (const p of data?.performers ?? []) {
      if (p.has_upcoming_events === false) continue;
      add(found, { name: p.name, image: p.image ?? null, weight: 1 });
    }
    if ((data?.performers ?? []).length < 100) break;
    if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
  }
  return [...found.values()];
}

// Skiddle's gigs and festivals people are going to (UK first, festivals across Europe).
// Festival listings carry whole lineups, so a few calls find many artists.
export async function discoverFromSkiddle(env, { fetchImpl = fetch, pages = 3, pauseMs = 250 } = {}) {
  const found = new Map();
  for (const eventcode of ['LIVE', 'FEST']) {
    for (let page = 0; page < pages; page++) {
      const res = await fetchImpl(`https://www.skiddle.com/api/v1/events/search/?${new URLSearchParams({
        api_key: env.SKIDDLE_API_KEY, eventcode, order: 'goingto', description: '1', limit: '100', offset: String(page * 100),
      })}`);
      if (!res.ok) throw new Error(`skiddle ${res.status}`);
      const data = await res.json();
      for (const e of data?.results ?? []) {
        for (const a of e.artists ?? []) add(found, { name: a.name, image: a.image ?? null, weight: 1 });
      }
      if ((data?.results ?? []).length < 100) break;
      if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
    }
  }
  return [...found.values()];
}

function add(found, { name, image, weight }) {
  const clean = String(name ?? '').trim();
  const key = normText(clean);
  if (!key || key.length < 2 || /\btribute\b|\bthe music of\b|\btickets?\b|\bdj set\b|^tba$|^tbc$|^guests?$|^special guests?$/i.test(clean)) return;
  const prev = found.get(key);
  if (prev) { prev.count += weight; prev.image ??= image; } else found.set(key, { name: clean, spotifyId: null, image, count: weight });
}

// Every discovery source that has a key, merged; artists found by several sources first.
export async function discoverAll(env, { fetchImpl = fetch, log = () => {} } = {}) {
  const runs = [];
  if (env.TICKETMASTER_API_KEY) runs.push(['ticketmaster', () => discoverTouringArtists(env, { fetchImpl })]);
  if (env.SKIDDLE_API_KEY) runs.push(['skiddle', () => discoverFromSkiddle(env, { fetchImpl })]);
  if (env.SEATGEEK_CLIENT_ID) runs.push(['seatgeek', () => discoverFromSeatGeek(env, { fetchImpl })]);
  const merged = new Map();
  for (const [name, run] of runs) {
    try {
      const list = await run();
      log(`discover ${name}: ${list.length} artists`);
      for (const a of list) {
        const key = normText(a.name);
        const prev = merged.get(key);
        if (prev) { prev.count += a.count + 5; prev.spotifyId ??= a.spotifyId; prev.image ??= a.image; } else merged.set(key, { ...a });
      }
    } catch (e) { log(`discover ${name} failed: ${e.message}`); }
  }
  return [...merged.values()].sort((a, b) => b.count - a.count);
}
