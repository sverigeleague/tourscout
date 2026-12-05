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
  const cityTokens = new Set(normText(city).split(' ').filter(Boolean));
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

// Cities come back as "London", "London, UK", "Greater London"...
export function cityKey(city) {
  return normText(String(city ?? '').split(',')[0]).replace(/^greater /, '');
}

// "2027-03-14T19:30:00" -> { date: "2027-03-14", time: "19:30" }
export function splitLocalDateTime(dt) {
  if (!dt) return { date: null, time: null };
  const m = String(dt).match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/);
  if (!m) return { date: null, time: null };
  const time = m[2] && m[2] !== '00:00' ? m[2] : null;
  return { date: m[1], time };
}
