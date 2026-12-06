// DICE (London, Paris, Berlin, Amsterdam, Barcelona, Milan, ... small and mid-size gigs).
// DICE has no open API. This adapter calls DICE's events API
// (events-api.dice.fm/v1/events) and works ONLY with a key DICE issues to you
// as a partner (DICE_API_KEY). Do not lift the key embedded in a venue's DICE
// widget: it was given to that venue, not to us.
// The API lists events by city or venue, not by artist, so the listing for
// each city in DICE_CITIES is downloaded every few hours and searched in memory.
// Field names come from other projects' code, not docs: check against a live
// response and add a fixture (see CLAUDE.md).
import { createFeed } from '../feeds.js';
import { normText, countryCode } from '../normalize.js';

const BASE = 'https://events-api.dice.fm/v1/events';
const PAGE_SIZE = 100;
const MAX_PAGES_PER_CITY = 20;
const DEFAULT_CITIES = 'London,Manchester,Glasgow,Bristol,Dublin,Paris,Berlin,Amsterdam,Barcelona,Madrid,Milan,Lisbon';

export const name = 'dice';
export const label = 'DICE';

export function isEnabled(env) {
  return Boolean(env.DICE_API_KEY);
}

let feed = null;
function getFeed(env) {
  if (!feed) feed = createFeed((opts) => loadAll(env, opts));
  return feed;
}

export function warm(env, opts) { getFeed(env).warm(opts); }
export function resetForTests() { feed = null; }

async function loadAll(env, { fetchImpl = fetch } = {}) {
  const cities = String(env.DICE_CITIES || DEFAULT_CITIES).split(',').map((c) => c.trim()).filter(Boolean);
  const seen = new Set();
  const rows = [];
  for (const city of cities) {
    let url = `${BASE}?${new URLSearchParams({ 'page[size]': String(PAGE_SIZE), 'filter[cities][]': city })}`;
    for (let page = 0; url && page < MAX_PAGES_PER_CITY; page++) {
      const res = await fetchImpl(url, { headers: { 'x-api-key': env.DICE_API_KEY, Accept: 'application/json' } });
      if (!res.ok) throw new Error(`dice ${res.status}`);
      const data = await res.json();
      for (const e of data?.data ?? []) {
        const key = e.id ?? e.url ?? `${e.name}|${e.date}`;
        if (!seen.has(key)) { seen.add(key); rows.push({ ...e, _city: city }); }
      }
      url = data?.links?.next || null;
    }
  }
  return { rows };
}

export async function fetchEvents(artist, env, { fetchImpl = fetch } = {}) {
  const want = normText(artist);
  const rows = await getFeed(env).get({ fetchImpl });
  return rows.filter((e) => isBilled(e, want)).map((e) => toRaw(e, artist));
}

function lineupNames(e) {
  const list = e.lineup ?? e.artists ?? [];
  return list.map((a) => (typeof a === 'string' ? a : a?.details ?? a?.name)).filter(Boolean);
}

function isBilled(e, want) {
  if (!want) return false;
  if (lineupNames(e).some((n) => normText(n) === want)) return true;
  return (` ${normText(e.name)} `).includes(` ${want} `);
}

// DICE dates are UTC instants ("2027-03-14T19:30:00Z"). Show the local date and
// time using the event's timezone when given, else the venue's country default.
export function localDateTime(iso, tz) {
  if (!iso) return { date: null, time: null };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: null, time: null };
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
      timeZone: tz || 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(d).map((p) => [p.type, p.value]));
    const time = `${parts.hour}:${parts.minute}`;
    return { date: `${parts.year}-${parts.month}-${parts.day}`, time: time === '00:00' ? null : time };
  } catch {
    return { date: iso.slice(0, 10), time: null };
  }
}

const TZ_BY_CITY = {
  london: 'Europe/London', manchester: 'Europe/London', glasgow: 'Europe/London', bristol: 'Europe/London',
  dublin: 'Europe/Dublin', paris: 'Europe/Paris', berlin: 'Europe/Berlin', amsterdam: 'Europe/Amsterdam',
  barcelona: 'Europe/Madrid', madrid: 'Europe/Madrid', milan: 'Europe/Rome', lisbon: 'Europe/Lisbon',
};

export function toRaw(e, artist) {
  const v = e.venues?.[0] ?? {};
  const city = v.city?.name ?? v.city ?? e.location?.city ?? e._city ?? null;
  const tz = e.timezone ?? TZ_BY_CITY[normText(city)] ?? null;
  const when = localDateTime(e.date, tz);
  const prices = (e.ticket_types ?? []).map((t) => Number(t?.price?.total ?? t?.price?.face_value)).filter((n) => n > 0);
  const lineup = lineupNames(e);
  return {
    source: name,
    artist,
    title: e.name || null,
    date: when.date,
    time: when.time,
    venue: e.venue || v.name || null,
    city: typeof city === 'string' ? city : null,
    region: null,
    country: countryCode(v.country ?? e.location?.country ?? null) || null,
    lat: e.location?.lat ?? v.location?.lat ?? null,
    lng: e.location?.lng ?? v.location?.lng ?? null,
    url: e.url || null,
    status: e.status === 'cancelled' ? 'cancelled' : e.sold_out ? 'soldout' : 'onsale',
    // DICE prices are in minor units (pence/cents) in the code we've seen.
    priceMin: prices.length ? Math.min(...prices) / 100 : null,
    priceMax: prices.length > 1 ? Math.max(...prices) / 100 : null,
    currency: e.currency ?? null,
    lineup: lineup.length ? lineup : [artist],
  };
}
