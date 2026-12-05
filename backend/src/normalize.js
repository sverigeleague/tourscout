// Helpers to turn messy provider strings into comparable keys.

const VENUE_STOPWORDS = new Set([
  'the', 'at', 'of', 'and', '&', 'arena', 'stadium', 'theatre', 'theater',
  'hall', 'centre', 'center', 'club', 'live', 'venue', 'amphitheatre',
  'amphitheater', 'park', 'presented', 'by',
]);

export function stripAccents(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

export function normText(s) {
  return stripAccents(String(s ?? ''))
    .toLowerCase()
    .replace(/[^a-z0-9& ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function venueTokens(name, city) {
  // Drop the city's words in every spelling we know ("Olympiahalle München", city "Munich").
  const cityTokens = new Set(
    [city, ...cityNames(cityKey(city))].flatMap((c) => normText(c).split(' ')).filter(Boolean),
  );
  return new Set(
    normText(name).split(' ').filter((t) => t && !VENUE_STOPWORDS.has(t) && !cityTokens.has(t)),
  );
}

// Jaccard similarity on meaningful tokens. City words are ignored
// ("AO Arena Manchester" == "AO Arena"), and generic words like "Arena"
// are dropped ("The O2" == "The O2 Arena"). One name containing all of the
// other's words counts as a match only if the shorter name has 2+ words,
// so "O2" does not match "O2 Academy Brixton".
export function venueSimilarity(a, b, city = '') {
  const na = normText(a);
  const nb = normText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ta = venueTokens(a, city);
  const tb = venueTokens(b, city);
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  const jaccard = inter / (ta.size + tb.size - inter);
  const smaller = Math.min(ta.size, tb.size);
  const subset = inter === smaller && smaller >= 2;
  return subset ? Math.max(jaccard, 0.8) : jaccard;
}

// European cities that sources spell differently (local name vs English name).
// Key: the name every spelling maps to. Values: the other spellings, already normText'd.
const CITY_ALIASES = {
  munich: ['munchen'], cologne: ['koln'], nuremberg: ['nurnberg'], hanover: ['hannover'],
  frankfurt: ['frankfurt am main'], vienna: ['wien'], zurich: ['zuerich'], geneva: ['geneve', 'genf'],
  prague: ['praha'], copenhagen: ['kobenhavn'], gothenburg: ['goteborg'], warsaw: ['warszawa'],
  krakow: ['cracow'], wroclaw: ['breslau'], lisbon: ['lisboa'], seville: ['sevilla'],
  rome: ['roma'], milan: ['milano'], naples: ['napoli'], turin: ['torino'], florence: ['firenze'],
  venice: ['venezia'], genoa: ['genova'], brussels: ['bruxelles', 'brussel'], antwerp: ['antwerpen', 'anvers'],
  ghent: ['gent'], 'the hague': ['den haag', 's gravenhage'], athens: ['athina'], bucharest: ['bucuresti'],
  belgrade: ['beograd'], kyiv: ['kiev', 'kyyiv'], luxembourg: ['luxemburg'],
};
const CITY_KEY = new Map();
for (const [key, names] of Object.entries(CITY_ALIASES)) for (const n of names) CITY_KEY.set(n, key);

// Cities come back as "London", "London, UK", "Greater London", "München"...
export function cityKey(city) {
  const k = normText(String(city ?? '').split(',')[0]).replace(/^greater /, '');
  return CITY_KEY.get(k) ?? k;
}

function cityNames(key) {
  return [key, ...(CITY_ALIASES[key] ?? [])];
}

// Country names in the forms sources use -> ISO 3166-1 alpha-2. Unknown names pass through.
const COUNTRY_CODES = {
  GB: ['united kingdom', 'uk', 'great britain', 'england', 'scotland', 'wales', 'northern ireland'],
  IE: ['ireland', 'republic of ireland'], DE: ['germany', 'deutschland'], FR: ['france'],
  ES: ['spain', 'espana'], IT: ['italy', 'italia'], NL: ['netherlands', 'the netherlands', 'holland', 'nederland'],
  BE: ['belgium', 'belgique', 'belgie'], LU: ['luxembourg'], SE: ['sweden', 'sverige'], NO: ['norway', 'norge'],
  DK: ['denmark', 'danmark'], FI: ['finland', 'suomi'], IS: ['iceland'], PL: ['poland', 'polska'],
  CZ: ['czech republic', 'czechia'], SK: ['slovakia'], AT: ['austria', 'osterreich'],
  CH: ['switzerland', 'schweiz', 'suisse'], PT: ['portugal'], GR: ['greece'], HU: ['hungary'],
  RO: ['romania'], BG: ['bulgaria'], HR: ['croatia'], RS: ['serbia'], SI: ['slovenia'],
  EE: ['estonia'], LV: ['latvia'], LT: ['lithuania'], TR: ['turkey', 'turkiye'], UA: ['ukraine'],
  US: ['united states', 'united states of america', 'usa', 'us'], CA: ['canada'], MX: ['mexico'],
  BR: ['brazil'], AR: ['argentina'], AU: ['australia'], NZ: ['new zealand'], JP: ['japan'],
};
const COUNTRY_BY_NAME = new Map();
for (const [code, names] of Object.entries(COUNTRY_CODES)) for (const n of names) COUNTRY_BY_NAME.set(n, code);

export function countryCode(country) {
  if (country == null || country === '') return null;
  const s = String(country).trim();
  if (/^[A-Za-z]{2}$/.test(s)) return s.toUpperCase() === 'UK' ? 'GB' : s.toUpperCase();
  return COUNTRY_BY_NAME.get(normText(s)) ?? s;
}

// "2027-03-14T19:30:00" -> { date: "2027-03-14", time: "19:30" }
export function splitLocalDateTime(dt) {
  if (!dt) return { date: null, time: null };
  const m = String(dt).match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/);
  if (!m) return { date: null, time: null };
  const time = m[2] && m[2] !== '00:00' ? m[2] : null;
  return { date: m[1], time };
}
