// Ticketmaster Discovery API v2 (covers Ticketmaster + Live Nation listings).
// Docs: https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/
// Two-step lookup (attraction -> events) avoids matching unrelated events
// that just mention the artist's name.
import { normText, splitLocalDateTime } from '../normalize.js';

const BASE = 'https://app.ticketmaster.com/discovery/v2';
const PAGE_SIZE = 200; // API maximum
const MAX_PAGES = 5; // the API refuses to page past item 1000 (size * page < 1000)

export const name = 'ticketmaster';
export const label = 'Ticketmaster';

export function isEnabled(env) {
  return Boolean(env.TICKETMASTER_API_KEY);
}

export async function fetchEvents(artist, env, { fetchImpl = fetch } = {}) {
  const key = env.TICKETMASTER_API_KEY;
  const attrUrl = `${BASE}/attractions.json?${new URLSearchParams({
    apikey: key, keyword: artist, classificationName: 'music', size: '5', locale: '*',
  })}`;
  const attrs = await getJson(fetchImpl, attrUrl);
  const attraction = (attrs?._embedded?.attractions ?? []).find(
    (a) => normText(a.name) === normText(artist),
  ) ?? attrs?._embedded?.attractions?.[0];
  if (!attraction) return [];

  // locale=* is needed: the default ('en') drops many listings in non-English markets (DE, NL, Nordics...).
  const out = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await getJson(fetchImpl, `${BASE}/events.json?${new URLSearchParams({
      apikey: key, attractionId: attraction.id, size: String(PAGE_SIZE), page: String(page),
      sort: 'date,asc', locale: '*',
    })}`);
    out.push(...(data?._embedded?.events ?? []).map((e) => toRaw(e, attraction.name)));
    if (page + 1 >= (data?.page?.totalPages ?? 0)) break;
  }
  return out;
}

export function toRaw(e, artistName) {
  const v = e._embedded?.venues?.[0] ?? {};
  const { date, time } = e.dates?.start?.localDate
    ? { date: e.dates.start.localDate, time: e.dates.start.localTime?.slice(0, 5) ?? null }
    : splitLocalDateTime(e.dates?.start?.dateTime);
  const price = e.priceRanges?.[0];
  return {
    source: name,
    artist: artistName,
    title: e.name,
    date,
    time,
    venue: v.name ?? null,
    city: v.city?.name ?? null,
    region: v.state?.stateCode ?? null,
    country: v.country?.countryCode ?? null,
    lat: v.location?.latitude ? Number(v.location.latitude) : null,
    lng: v.location?.longitude ? Number(v.location.longitude) : null,
    url: e.url ?? null,
    status: mapStatus(e.dates?.status?.code),
    priceMin: price?.min ?? null,
    priceMax: price?.max ?? null,
    currency: price?.currency ?? null,
    lineup: (e._embedded?.attractions ?? []).map((a) => a.name),
  };
}

function mapStatus(code) {
  switch (code) {
    case 'onsale': return 'onsale';
    case 'offsale': return 'soldout';
    case 'cancelled': return 'cancelled';
    case 'rescheduled': case 'postponed': return 'unknown';
    default: return 'unknown';
  }
}

async function getJson(fetchImpl, url) {
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`ticketmaster ${res.status}`);
  return res.json();
}
