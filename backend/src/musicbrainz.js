// MusicBrainz lookups shared by the website adapter and the social scan:
// artist ID (from a Spotify ID, or an exact name match), then the artist's
// links (official homepage, social accounts). Free, no key, about 1 request/s.
// MusicBrainz asks for a User-Agent with contact details: MUSICBRAINZ_CONTACT.
import { normText } from './normalize.js';

const MB = 'https://musicbrainz.org/ws/2';
const TTL = 24 * 3600 * 1000;
const linkCache = new Map(); // key -> { at, links }
let lastCall = 0;

export function userAgent(env) {
  return `Tourscout/0.1 ( ${env.MUSICBRAINZ_CONTACT} )`;
}

/** { homepage, instagram, x, bluesky, facebook } for an artist, or null if not found. Cached a day. */
export async function artistLinks(artist, spotifyId, { fetchImpl = fetch, ua }) {
  const key = spotifyId ? `sp:${spotifyId}` : `n:${normText(artist)}`;
  const hit = linkCache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.links;
  const ctx = { fetchImpl, ua };
  const mbid = spotifyId ? await mbidFromSpotify(spotifyId, ctx) : await mbidFromName(artist, ctx);
  const links = mbid ? parseLinks(await mbJson(`${MB}/artist/${mbid}?${new URLSearchParams({ inc: 'url-rels', fmt: 'json' })}`, ctx)) : null;
  linkCache.set(key, { at: Date.now(), links });
  return links;
}

export function parseLinks(data) {
  const out = { homepage: null, instagram: null, x: null, bluesky: null, facebook: null };
  for (const r of data?.relations ?? []) {
    if (r.ended || !r.url?.resource) continue;
    const url = r.url.resource;
    if (r.type === 'official homepage') { out.homepage ??= url; continue; }
    let u;
    try { u = new URL(url); } catch { continue; }
    const host = u.hostname.replace(/^www\./, '');
    const first = u.pathname.split('/').filter(Boolean);
    if (host === 'instagram.com' && first[0]) out.instagram ??= first[0];
    else if ((host === 'twitter.com' || host === 'x.com') && first[0]) out.x ??= first[0];
    else if (host === 'bsky.app' && first[0] === 'profile' && first[1]) out.bluesky ??= first[1];
    else if (host === 'facebook.com' && first[0]) out.facebook ??= first[0];
  }
  return out;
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

// MusicBrainz answers 503 ("server is currently busy") when over its rate
// limit or overloaded: wait and try again, up to RETRIES times.
const RETRIES = 2;
export let retryDelayMs = 3000;

async function mbJson(url, { fetchImpl, ua }) {
  for (let attempt = 0; ; attempt++) {
    const wait = lastCall + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    const res = await fetchImpl(url, { headers: { 'User-Agent': ua, Accept: 'application/json' } });
    if (res.status === 404) return null;
    if (res.status === 503 && attempt < RETRIES) {
      await new Promise((r) => setTimeout(r, retryDelayMs * (attempt + 1)));
      continue;
    }
    if (!res.ok) throw new Error(`musicbrainz ${res.status}`);
    return res.json();
  }
}

export function resetForTests({ retryMs = 3000 } = {}) {
  linkCache.clear();
  lastCall = 0;
  retryDelayMs = retryMs;
}
