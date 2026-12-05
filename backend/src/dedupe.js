import { cityKey, countryCode, venueSimilarity } from './normalize.js';

const VENUE_MATCH_THRESHOLD = 0.5;

/**
 * Merge events from several providers that describe the same show.
 * Two events are the same show if they share a local date and city,
 * and their venue names are similar enough.
 *
 * Input events: provider-shaped "raw" events (see providers/*.js).
 * Output: merged events, each with an `offers` array (one per source).
 */
export function mergeEvents(rawEvents) {
  const buckets = new Map(); // `${date}|${city}` -> merged[]

  for (const ev of rawEvents) {
    if (!ev.date) continue;
    const key = `${ev.date}|${cityKey(ev.city)}`;
    const list = buckets.get(key) ?? [];
    let target = null;
    for (const m of list) {
      if (venueSimilarity(m.venue, ev.venue, cityKey(ev.city)) >= VENUE_MATCH_THRESHOLD) {
        target = m;
        break;
      }
    }
    // Same date + city but one side has no venue name: still treat as one show.
    if (!target && list.length === 1 && (!ev.venue || !list[0].venue)) target = list[0];

    if (target) {
      absorb(target, ev);
    } else {
      list.push(fromRaw(ev));
      buckets.set(key, list);
    }
  }

  const merged = [...buckets.values()].flat();
  for (const m of merged) {
    m.sources = [...new Set(m.offers.map((o) => o.source))];
    m.confidence = m.sources.length > 1 ? 'confirmed' : 'single-source';
    m.offers.sort(offerOrder);
  }
  merged.sort((a, b) => (a.date + (a.time ?? '')).localeCompare(b.date + (b.time ?? '')));
  return merged;
}

function fromRaw(ev) {
  return {
    id: `${ev.date}-${slug(ev.city)}-${slug(ev.venue)}`,
    artist: ev.artist,
    title: ev.title ?? null,
    date: ev.date,
    time: ev.time ?? null,
    venue: ev.venue ?? null,
    city: ev.city ?? null,
    region: ev.region ?? null,
    country: countryCode(ev.country),
    lat: ev.lat ?? null,
    lng: ev.lng ?? null,
    lineup: ev.lineup ?? [],
    offers: [toOffer(ev)],
  };
}

function absorb(m, ev) {
  // Prefer the longer / more specific value for display fields.
  if (!m.time && ev.time) m.time = ev.time;
  if ((ev.venue?.length ?? 0) > (m.venue?.length ?? 0)) m.venue = ev.venue;
  m.region ??= ev.region ?? null;
  // Prefer an ISO code over a name we couldn't map.
  const country = countryCode(ev.country);
  if (isCountryCode(country) && !isCountryCode(m.country)) m.country = country;
  else m.country ??= country;
  m.lat ??= ev.lat ?? null;
  m.lng ??= ev.lng ?? null;
  m.title ??= ev.title ?? null;
  if (ev.lineup?.length > m.lineup.length) m.lineup = ev.lineup;
  if (!m.offers.some((o) => o.source === ev.source && o.url === ev.url)) m.offers.push(toOffer(ev));
}

function toOffer(ev) {
  return {
    source: ev.source,
    url: ev.url ?? null,
    status: ev.status ?? 'unknown', // onsale | soldout | presale | cancelled | unknown
    priceMin: ev.priceMin ?? null,
    priceMax: ev.priceMax ?? null,
    currency: ev.currency ?? null,
  };
}

const STATUS_RANK = { onsale: 0, presale: 1, unknown: 2, soldout: 3, cancelled: 4 };
function offerOrder(a, b) {
  const s = (STATUS_RANK[a.status] ?? 2) - (STATUS_RANK[b.status] ?? 2);
  if (s !== 0) return s;
  return (a.priceMin ?? Infinity) - (b.priceMin ?? Infinity);
}

function isCountryCode(c) {
  return typeof c === 'string' && /^[A-Z]{2}$/.test(c);
}

function slug(s) {
  return String(s ?? 'tba').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'tba';
}
