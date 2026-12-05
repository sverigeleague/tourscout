// The artist's own website. Small acts often list dates there before any ticket
// seller does. We find the official homepage through MusicBrainz, check
// robots.txt before every page, look for a tour/live page, and read the
// schema.org Event data (JSON-LD) that many sites and tour widgets embed.
// Pages that only render dates with JavaScript have no such data and yield nothing.
// MusicBrainz asks for a User-Agent with contact details: set MUSICBRAINZ_CONTACT.
import { normText, splitLocalDateTime } from '../normalize.js';
import { isAllowed } from '../robots.js';

const MB = 'https://musicbrainz.org/ws/2';
const MAX_HTML = 2_000_000;
const MAX_TOUR_PAGES = 3;
const TOUR_WORDS = /\b(tour|tours|live|dates|shows|concerts?|events|gigs|konzerte|termine|tournee|giras?|turn[eé]|keikat|spelningar|konserter|optredens)\b/i;
const EVENT_TYPES = new Set(['Event', 'MusicEvent', 'Festival']);

export const name = 'website';
export const label = 'Artist website';

export function isEnabled(env) {
  return env.WEBSITE_TOUR_PAGES === '1' && Boolean(env.MUSICBRAINZ_CONTACT);
}

const homepageCache = new Map(); // key -> { at, url }
const HOMEPAGE_TTL = 24 * 3600 * 1000;

export async function fetchEvents(artist, env, { fetchImpl = fetch, spotifyId } = {}) {
  const ua = `Tourscout/0.1 ( ${env.MUSICBRAINZ_CONTACT} )`;
  const homepage = await findHomepage(artist, spotifyId, { fetchImpl, ua });
  if (!homepage) return [];

  const robots = await fetchRobots(homepage, { fetchImpl, ua });
  const seen = new Set();
  const out = [];
  const visit = async (url) => {
    const u = new URL(url);
    if (seen.has(u.href) || !isAllowed(robots, u.pathname + u.search)) return null;
    seen.add(u.href);
    const html = await fetchHtml(u.href, { fetchImpl, ua });
    if (html) out.push(...eventsFromHtml(html, u.href, artist));
    return html;
  };

  const home = await visit(homepage);
  if (out.length || !home) return out;
  for (const link of tourLinks(home, homepage).slice(0, MAX_TOUR_PAGES)) {
    await visit(link);
    if (out.length) break;
  }
  return out;
}

// ---------- homepage lookup ----------

async function findHomepage(artist, spotifyId, ctx) {
  const key = spotifyId ? `sp:${spotifyId}` : `n:${normText(artist)}`;
  const hit = homepageCache.get(key);
  if (hit && Date.now() - hit.at < HOMEPAGE_TTL) return hit.url;
  const mbid = spotifyId ? await mbidFromSpotify(spotifyId, ctx) : await mbidFromName(artist, ctx);
  const url = mbid ? await officialHomepage(mbid, ctx) : null;
  homepageCache.set(key, { at: Date.now(), url });
  return url;
}

async function mbidFromSpotify(spotifyId, ctx) {
  const resource = `https://open.spotify.com/artist/${spotifyId}`;
  const data = await mbJson(`${MB}/url?${new URLSearchParams({ resource, inc: 'artist-rels', fmt: 'json' })}`, ctx);
  return data?.relations?.find((r) => r.artist?.id)?.artist.id ?? null;
}

async function mbidFromName(artist, ctx) {
  const query = `artist:"${artist.replace(/"/g, '')}"`;
  const data = await mbJson(`${MB}/artist?${new URLSearchParams({ query, limit: '5', fmt: 'json' })}`, ctx);
  // Name-only matching is risky for common names: require an exact name and a top score.
  const hit = (data?.artists ?? []).find((a) => normText(a.name) === normText(artist) && Number(a.score) >= 95);
  return hit?.id ?? null;
}

async function officialHomepage(mbid, ctx) {
  const data = await mbJson(`${MB}/artist/${mbid}?${new URLSearchParams({ inc: 'url-rels', fmt: 'json' })}`, ctx);
  const rel = (data?.relations ?? []).find((r) => r.type === 'official homepage' && !r.ended && r.url?.resource);
  return rel ? rel.url.resource : null;
}

// MusicBrainz allows about one request per second per client.
let lastMb = 0;
async function mbJson(url, { fetchImpl, ua }) {
  const wait = lastMb + 1100 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastMb = Date.now();
  const res = await fetchImpl(url, { headers: { 'User-Agent': ua, Accept: 'application/json' } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`musicbrainz ${res.status}`);
  return res.json();
}

export function resetForTests() {
  homepageCache.clear();
  lastMb = 0;
}

// ---------- pages ----------

async function fetchRobots(homepage, { fetchImpl, ua }) {
  const res = await fetchImpl(new URL('/robots.txt', homepage).href, { headers: { 'User-Agent': ua } });
  if (res.status >= 500) throw new Error(`robots.txt ${res.status}`); // server trouble: don't crawl
  return res.ok ? res.text() : ''; // 4xx (none published) = everything allowed
}

async function fetchHtml(url, { fetchImpl, ua }) {
  const res = await fetchImpl(url, { headers: { 'User-Agent': ua, Accept: 'text/html' } });
  if (!res.ok) return null;
  if (!String(res.headers?.get?.('content-type') ?? 'text/html').includes('html')) return null;
  const text = await res.text();
  return text.slice(0, MAX_HTML);
}

// Same-site links whose text or path looks like a tour page.
export function tourLinks(html, baseUrl) {
  const base = new URL(baseUrl);
  const out = [];
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let u;
    try { u = new URL(m[1], base); } catch { continue; }
    if (u.hostname.replace(/^www\./, '') !== base.hostname.replace(/^www\./, '')) continue;
    const label = m[2].replace(/<[^>]+>/g, ' ');
    if (TOUR_WORDS.test(label) || TOUR_WORDS.test(u.pathname.replace(/[-_/]/g, ' '))) {
      if (!out.includes(u.href)) out.push(u.href);
    }
  }
  return out;
}

// ---------- JSON-LD ----------

export function eventsFromHtml(html, pageUrl, artist) {
  const out = [];
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try { data = JSON.parse(m[1].trim()); } catch { continue; }
    for (const item of flatten(data)) {
      if (!types(item).some((t) => EVENT_TYPES.has(t))) continue;
      const raw = toRaw(item, pageUrl, artist);
      if (raw.date) out.push(raw);
    }
  }
  return out;
}

function flatten(node) {
  if (Array.isArray(node)) return node.flatMap(flatten);
  if (!node || typeof node !== 'object') return [];
  const graph = node['@graph'] ? flatten(node['@graph']) : [];
  const sub = node.subEvent ? flatten(node.subEvent) : [];
  return [node, ...graph, ...sub];
}

function types(item) {
  return [].concat(item['@type'] ?? []).map((t) => String(t).replace(/^.*[/#]/, ''));
}

const first = (v) => (Array.isArray(v) ? v[0] : v);
const textOf = (v) => (v == null ? null : typeof v === 'string' ? v : v.name ?? null);

export function toRaw(e, pageUrl, artist) {
  const place = first(e.location) ?? {};
  const addr = typeof place.address === 'string' ? { addressLocality: place.address } : place.address ?? {};
  const offer = first(e.offers) ?? {};
  const { date, time } = splitLocalDateTime(e.startDate);
  const status = String(e.eventStatus ?? '');
  const avail = String(offer.availability ?? '');
  const performers = [].concat(e.performer ?? []).map(textOf).filter(Boolean);
  return {
    source: name,
    artist,
    title: e.name && normText(e.name) !== normText(artist) ? e.name : null,
    date,
    time,
    venue: place.name ?? null,
    city: addr.addressLocality ?? null,
    region: addr.addressRegion ?? null,
    country: textOf(addr.addressCountry),
    lat: place.geo?.latitude != null ? Number(place.geo.latitude) : null,
    lng: place.geo?.longitude != null ? Number(place.geo.longitude) : null,
    url: offer.url ?? e.url ?? pageUrl,
    status: /Cancelled/i.test(status) ? 'cancelled'
      : /SoldOut/i.test(avail) ? 'soldout'
        : /PreSale|PreOrder/i.test(avail) ? 'presale'
          : /InStock|LimitedAvailability|OnlineOnly/i.test(avail) ? 'onsale' : 'unknown',
    priceMin: offer.price != null && !Number.isNaN(Number(offer.price)) ? Number(offer.price) : offer.lowPrice != null ? Number(offer.lowPrice) : null,
    priceMax: offer.highPrice != null ? Number(offer.highPrice) : null,
    currency: offer.priceCurrency ?? null,
    lineup: performers.length ? performers : [artist],
  };
}
