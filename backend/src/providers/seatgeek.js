// SeatGeek Platform API v2 (primary + resale listings, mostly North America).
// Docs: https://platform.seatgeek.com
import { normText, splitLocalDateTime } from '../normalize.js';

const BASE = 'https://api.seatgeek.com/2';
const PAGE_SIZE = 100;
const MAX_PAGES = 5;

export const name = 'seatgeek';
export const label = 'SeatGeek';

export function isEnabled(env) {
  return Boolean(env.SEATGEEK_CLIENT_ID);
}

export async function fetchEvents(artist, env, { fetchImpl = fetch } = {}) {
  const auth = { client_id: env.SEATGEEK_CLIENT_ID };
  const perf = await getJson(fetchImpl, `${BASE}/performers?${new URLSearchParams({ ...auth, q: artist, per_page: '5' })}`);
  const performer = (perf?.performers ?? []).find((p) => normText(p.name) === normText(artist))
    ?? perf?.performers?.[0];
  if (!performer) return [];

  const out = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await getJson(fetchImpl, `${BASE}/events?${new URLSearchParams({
      ...auth, 'performers.id': String(performer.id), per_page: String(PAGE_SIZE), page: String(page),
      sort: 'datetime_local.asc',
    })}`);
    const events = data?.events ?? [];
    out.push(...events.map((e) => toRaw(e, performer.name)));
    if (events.length < PAGE_SIZE || page * PAGE_SIZE >= (data?.meta?.total ?? 0)) break;
  }
  return out;
}

export function toRaw(e, artistName) {
  const v = e.venue ?? {};
  const { date, time } = splitLocalDateTime(e.datetime_local);
  const s = e.stats ?? {};
  return {
    source: name,
    artist: artistName,
    title: e.title ?? null,
    date,
    time: e.time_tbd ? null : time,
    venue: v.name ?? null,
    city: v.city ?? null,
    region: v.state ?? null,
    country: v.country ?? null,
    lat: v.location?.lat ?? null,
    lng: v.location?.lon ?? null,
    url: e.url ?? null,
    status: s.listing_count === 0 ? 'soldout' : 'onsale',
    priceMin: s.lowest_price ?? null,
    priceMax: s.highest_price ?? null,
    currency: 'USD',
    lineup: (e.performers ?? []).map((p) => p.name),
  };
}

async function getJson(fetchImpl, url) {
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`seatgeek ${res.status}`);
  return res.json();
}
