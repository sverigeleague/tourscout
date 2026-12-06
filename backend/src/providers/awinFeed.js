// Shared mapping for ticket sellers that publish their events as an Awin
// affiliate product feed (Eventim, See Tickets). Neither has an open API.
// How it works: you join the seller's programme on Awin, build a feed in
// Awin's "Create-a-Feed" tool, and paste its download URL into .env. The feed
// is downloaded every few hours (only when it changed) and searched in memory.
//
// Feed columns vary by seller and by the columns you pick in Awin. The
// candidates below cover Awin's standard columns plus common event fields; they
// are guesses, not checked against a real feed. If dates or venues come out
// empty, set <PREFIX>_FEED_COLUMNS to a JSON map, e.g.
//   {"date":"custom_1","venue":"custom_2","city":"custom_3"}
// Buy links use aw_deep_link (the affiliate link) when present.
import { createFeed, fetchCsv } from '../feeds.js';
import { normText, splitLocalDateTime, countryCode } from '../normalize.js';

const CANDIDATES = {
  title: ['product_name', 'event_name', 'name', 'title'],
  artist: ['artist', 'artist_name', 'performer', 'brand_name'],
  date: ['event_date', 'eventdate', 'event_start', 'start_date', 'date', 'valid_from'],
  venue: ['venue_name', 'venue', 'location_name', 'location'],
  city: ['venue_city', 'city', 'town', 'location_city'],
  country: ['venue_country', 'country', 'country_code'],
  url: ['aw_deep_link', 'merchant_deep_link', 'deep_link', 'url'],
  price: ['search_price', 'display_price', 'price', 'store_price'],
  currency: ['currency'],
  status: ['in_stock', 'stock_status', 'availability'],
};

export function createAwinProvider({ name, label, prefix }) {
  const urlVar = `${prefix}_FEED_URL`;
  let feed = null;
  let feedUrl = null;

  function getFeed(env) {
    if (!feed || feedUrl !== env[urlVar]) {
      feedUrl = env[urlVar];
      feed = createFeed((opts) => fetchCsv(feedUrl, opts));
    }
    return feed;
  }

  return {
    name,
    label,
    isEnabled: (env) => Boolean(env[urlVar]),
    warm: (env, opts) => getFeed(env).warm(opts),
    async fetchEvents(artist, env, { fetchImpl = fetch } = {}) {
      const rows = await getFeed(env).get({ fetchImpl });
      const cols = columns(rows[0] ?? {}, env[`${prefix}_FEED_COLUMNS`]);
      const want = normText(artist);
      return rows
        .filter((r) => billed(r, cols, want))
        .map((r) => toRaw(r, cols, artist, name))
        .filter((e) => e.date);
    },
    resetForTests() { feed = null; feedUrl = null; },
  };
}

// Pick the first candidate column present in the feed; an override map wins.
export function columns(sample, override) {
  const keys = new Set(Object.keys(sample));
  const out = {};
  for (const [field, list] of Object.entries(CANDIDATES)) out[field] = list.find((k) => keys.has(k)) ?? null;
  if (override) {
    try {
      for (const [field, col] of Object.entries(JSON.parse(override))) out[field] = String(col).toLowerCase();
    } catch { /* bad JSON: keep the guesses */ }
  }
  return out;
}

// The artist must be the artist column, or appear as whole words in the title
// ("Ella Langley - Live 2027", "Ella Langley: Tour"), not inside another name.
function billed(r, cols, want) {
  if (!want) return false;
  if (cols.artist && normText(r[cols.artist]) === want) return true;
  const title = normText(cols.title ? r[cols.title] : '');
  return (` ${title} `).includes(` ${want} `);
}

export function toRaw(r, cols, artist, source) {
  const get = (f) => (cols[f] ? String(r[cols[f]] ?? '').trim() : '');
  const when = parseDate(get('date'));
  const price = Number.parseFloat(get('price').replace(',', '.'));
  const stock = get('status').toLowerCase();
  return {
    source,
    artist,
    title: get('title') || null,
    date: when.date,
    time: when.time,
    venue: get('venue') || null,
    city: get('city') || null,
    region: null,
    country: countryCode(get('country')) || null,
    lat: null,
    lng: null,
    url: get('url') || null,
    status: ['0', 'no', 'false', 'out of stock', 'soldout', 'sold out'].includes(stock) ? 'soldout'
      : stock ? 'onsale' : 'unknown',
    priceMin: Number.isFinite(price) && price > 0 ? price : null,
    priceMax: null,
    currency: get('currency') || null,
    lineup: [artist],
  };
}

// ISO ("2027-03-14 20:00:00", "2027-03-14T20:00") or European ("14.03.2027 20:00", "14/03/2027").
export function parseDate(s) {
  if (!s) return { date: null, time: null };
  const iso = splitLocalDateTime(s);
  if (iso.date) return iso;
  const m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})(?:[ T,]+(\d{1,2}):(\d{2}))?/);
  if (!m) return { date: null, time: null };
  const date = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const time = m[4] && !(m[4] === '00' && m[5] === '00') ? `${m[4].padStart(2, '0')}:${m[5]}` : null;
  return { date, time };
}
