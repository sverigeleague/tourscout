// Songkick API v3. Tracks tour dates from many ticket sellers worldwide and
// is strong in Europe. Each event links to its Songkick page, which lists sellers.
// Docs: https://www.songkick.com/developer (new keys need a partner agreement).
// Field names below are from other projects' code, as the docs were unreachable
// when this was written: check them against a live response and add a fixture.
import { normText } from '../normalize.js';

const BASE = 'https://api.songkick.com/api/3.0';
const PAGE_SIZE = 50; // API maximum
const MAX_PAGES = 4;

export const name = 'songkick';
export const label = 'Songkick';

export function isEnabled(env) {
  return Boolean(env.SONGKICK_API_KEY);
}

export async function fetchEvents(artist, env, { fetchImpl = fetch } = {}) {
  const apikey = env.SONGKICK_API_KEY;
  const search = await getJson(fetchImpl, `${BASE}/search/artists.json?${new URLSearchParams({ apikey, query: artist })}`);
  const candidates = search?.resultsPage?.results?.artist ?? [];
  const match = candidates.find((a) => normText(a.displayName) === normText(artist)) ?? candidates[0];
  if (!match) return [];

  const out = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await getJson(fetchImpl, `${BASE}/artists/${match.id}/calendar.json?${new URLSearchParams({
      apikey, per_page: String(PAGE_SIZE), page: String(page),
    })}`);
    const rp = data?.resultsPage ?? {};
    const events = rp.results?.event ?? [];
    out.push(...events.map((e) => toRaw(e, match.displayName)));
    if (events.length < PAGE_SIZE || page * PAGE_SIZE >= Number(rp.totalEntries ?? 0)) break;
  }
  return out;
}

export function toRaw(e, artistName) {
  const v = e.venue ?? {};
  const metro = v.metroArea ?? {};
  // location.city looks like "London, UK"; metroArea.displayName is just "London".
  const city = metro.displayName || e.location?.city?.split(',')[0]?.trim() || null;
  const lat = v.lat ?? e.location?.lat;
  const lng = v.lng ?? e.location?.lng;
  return {
    source: name,
    artist: artistName,
    // Concert displayNames are auto-generated ("X at Y (date)"); only festival names are worth showing.
    title: e.type === 'Festival' ? e.displayName ?? null : null,
    date: e.start?.date ?? null,
    time: e.start?.time?.slice(0, 5) ?? null,
    venue: v.displayName && v.displayName !== 'Unknown venue' ? v.displayName : null,
    city,
    region: metro.state?.displayName ?? null,
    country: metro.country?.displayName ?? null,
    lat: lat != null ? Number(lat) : null,
    lng: lng != null ? Number(lng) : null,
    url: e.uri ?? null,
    status: e.status === 'cancelled' ? 'cancelled' : 'unknown',
    priceMin: null,
    priceMax: null,
    currency: null,
    lineup: (e.performance ?? []).map((p) => p.artist?.displayName ?? p.displayName).filter(Boolean),
  };
}

async function getJson(fetchImpl, url) {
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`songkick ${res.status}`);
  return res.json();
}
