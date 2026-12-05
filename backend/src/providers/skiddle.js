// Skiddle events API v1 (UK-focused gigs, club nights and festivals).
// Docs (request side only): https://github.com/Skiddle/web-api/wiki/Events-API
// Free key: https://www.skiddle.com/api/join.php
// Field names below are from other projects' recorded responses, not official
// docs: check them against a live response and add a fixture (see CLAUDE.md).
import { normText, splitLocalDateTime } from '../normalize.js';

const BASE = 'https://www.skiddle.com/api/v1';
const PAGE_SIZE = 100; // API maximum
const MAX_PAGES = 3;

export const name = 'skiddle';
export const label = 'Skiddle';

export function isEnabled(env) {
  return Boolean(env.SKIDDLE_API_KEY);
}

export async function fetchEvents(artist, env, { fetchImpl = fetch } = {}) {
  const want = normText(artist);
  const out = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = `${BASE}/events/search/?${new URLSearchParams({
      api_key: env.SKIDDLE_API_KEY, keyword: artist, description: '1', // description=1 adds artists[]
      limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE),
    })}`;
    const res = await fetchImpl(url);
    if (!res.ok) throw new Error(`skiddle ${res.status}`);
    const data = await res.json();
    if (Number(data?.error ?? 0) !== 0) throw new Error(`skiddle error ${data.error}: ${data.errormessage ?? ''}`.trim());
    const results = data?.results ?? [];
    // Keyword search matches any text, so keep only events where the artist is billed.
    out.push(...results.filter((e) => isBilled(e, want)).map((e) => toRaw(e, artist)));
    if (results.length < PAGE_SIZE || (page + 1) * PAGE_SIZE >= Number(data.totalcount ?? 0)) break;
  }
  return out;
}

function isBilled(e, want) {
  const artists = e.artists ?? [];
  if (artists.length) return artists.some((a) => normText(a.name) === want);
  return normText(e.eventname) === want;
}

export function toRaw(e, artist) {
  const v = e.venue ?? {};
  const fromStart = e.startdate ? splitLocalDateTime(e.startdate) : {};
  const doors = e.openingtimes?.doorsopen?.slice(0, 5) || null;
  const lineup = (e.artists ?? []).map((a) => a.name).filter(Boolean);
  return {
    source: name,
    artist,
    title: e.eventname || null,
    date: e.date || fromStart.date || null,
    time: fromStart.time || doors,
    venue: v.name || null,
    city: v.town || null,
    region: null,
    country: v.country || null,
    lat: v.latitude ? Number(v.latitude) : null,
    lng: v.longitude ? Number(v.longitude) : null,
    url: e.link || null,
    status: String(e.cancelled ?? '0') === '1' ? 'cancelled' : e.tickets === true ? 'onsale' : 'unknown',
    ...price(e.entryprice),
    lineup: lineup.length ? lineup : [artist],
  };
}

// entryprice is free text, e.g. "£25.00", "From £15.00", "Free", "".
function price(text) {
  const t = String(text ?? '');
  const n = t.match(/\d+(?:\.\d+)?/);
  if (/free/i.test(t) && !n) return { priceMin: 0, priceMax: null, currency: null };
  if (!n) return { priceMin: null, priceMax: null, currency: null };
  const currency = t.includes('£') ? 'GBP' : t.includes('€') ? 'EUR' : null;
  return { priceMin: Number(n[0]), priceMax: null, currency };
}
