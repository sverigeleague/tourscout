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
  const page = async (n) => {
    const url = `${BASE}/events/search/?${new URLSearchParams({
      api_key: env.SKIDDLE_API_KEY, keyword: artist, description: '1', // description=1 adds artists[]
      limit: String(PAGE_SIZE), offset: String(n * PAGE_SIZE),
    })}`;
    const res = await fetchImpl(url);
    if (!res.ok) throw new Error(`skiddle ${res.status}`);
    const data = await res.json();
    if (Number(data?.error ?? 0) !== 0) throw new Error(`skiddle error ${data.error}: ${data.errormessage ?? ''}`.trim());
    return data;
  };
  // Keyword search matches any text, so a well-known name returns hundreds of
  // results (442 for Fontaines D.C. on 2026-12-06). The first page gives the
  // total; the rest are fetched in parallel (~3 s each, one after another was too slow).
  const first = await page(0);
  const pages = Math.min(MAX_PAGES, Math.ceil(Number(first.totalcount ?? 0) / PAGE_SIZE));
  const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => page(i + 1)));
  // Keep only events where the artist is billed (drops tribute acts and coach trips).
  return [first, ...rest].flatMap((d) => d?.results ?? []).filter((e) => isBilled(e, want)).map((e) => toRaw(e, artist));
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
    ...price(e),
    lineup: lineup.length ? lineup : [artist],
  };
}

// Live responses (2026-12-06): ticketpricing { minPrice, maxPrice } plus currency
// when Skiddle sells tickets; festivals it only lists have entryprice "0",
// tickets false and no ticketpricing, which means "unknown", not free.
// entryprice is free text otherwise, e.g. "£25.00", "From £15.00", "Free".
function price(e) {
  const tp = e.ticketpricing;
  const currency = e.currency || null;
  if (tp && Number.isFinite(Number(tp.minPrice))) {
    const max = Number(tp.maxPrice);
    return { priceMin: Number(tp.minPrice), priceMax: Number.isFinite(max) && max !== Number(tp.minPrice) ? max : null, currency };
  }
  const t = String(e.entryprice ?? '');
  if (e.tickets !== true && /^0(\.0+)?$/.test(t.trim())) return { priceMin: null, priceMax: null, currency: null };
  const n = t.match(/\d+(?:\.\d+)?/);
  if (/free/i.test(t) && !n) return { priceMin: 0, priceMax: null, currency };
  if (!n) return { priceMin: null, priceMax: null, currency: null };
  return { priceMin: Number(n[0]), priceMax: null, currency: t.includes('£') ? 'GBP' : t.includes('€') ? 'EUR' : currency };
}
