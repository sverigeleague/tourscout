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
