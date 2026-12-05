// Bandsintown public API v3. Many artists/managers enter their own dates here,
// so it often catches shows the big ticketers miss.
// Docs: https://app.swaggerhub.com/apis-docs/Bandsintown/PublicAPI/3.0.1
import { splitLocalDateTime } from '../normalize.js';

const BASE = 'https://rest.bandsintown.com';

export const name = 'bandsintown';
export const label = 'Bandsintown';

export function isEnabled(env) {
  return Boolean(env.BANDSINTOWN_APP_ID);
}

export async function fetchEvents(artist, env, { fetchImpl = fetch } = {}) {
  const url = `${BASE}/artists/${encodeArtist(artist)}/events?${new URLSearchParams({
    app_id: env.BANDSINTOWN_APP_ID, date: 'upcoming',
  })}`;
  const res = await fetchImpl(url);
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`bandsintown ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data)) return []; // API returns an object on "artist not found"
  return data.map((e) => toRaw(e, artist));
}

// The API spec requires these characters double-encoded in the path, so "AC/DC" -> "AC%252FDC".
const DOUBLE_ENCODE = { '/': '%252F', '?': '%253F', '*': '%252A', '"': '%27C' };
export function encodeArtist(artist) {
  return [...artist].map((c) => DOUBLE_ENCODE[c] ?? encodeURIComponent(c)).join('');
}

export function toRaw(e, artist) {
  const v = e.venue ?? {};
  const { date, time } = splitLocalDateTime(e.datetime);
  const ticket = (e.offers ?? []).find((o) => o.type === 'Tickets') ?? e.offers?.[0];
  return {
    source: name,
    artist: e.lineup?.[0] ?? artist,
    title: e.title || null,
    date,
    time,
    venue: v.name || null,
    city: v.city || null,
    region: v.region || null,
    country: v.country || null,
    lat: v.latitude ? Number(v.latitude) : null,
    lng: v.longitude ? Number(v.longitude) : null,
    url: ticket?.url ?? e.url ?? null,
    status: ticket?.status === 'available' ? 'onsale' : ticket?.status === 'sold out' ? 'soldout' : 'unknown',
    priceMin: null,
    priceMax: null,
    currency: null,
    lineup: e.lineup ?? [],
  };
}
