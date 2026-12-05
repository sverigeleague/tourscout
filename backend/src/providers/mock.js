// Demo data so the app works before you have any API keys (USE_MOCK=1).
// Deliberately overlapping across "sources" to exercise the merge logic.

export const name = 'mock';
export const label = 'Demo data';

export function isEnabled(env) {
  return env.USE_MOCK === '1';
}

export async function fetchEvents(artist) {
  const a = artist;
  const ev = (source, date, time, venue, city, country, extra = {}) => ({
    source, artist: a, title: null, date, time, venue, city, region: null, country,
    lat: null, lng: null, url: `https://example.com/${source}/${date}`, status: 'onsale',
    priceMin: null, priceMax: null, currency: null, lineup: [a], ...extra,
  });
  return [
    ev('ticketmaster', '2027-03-14', '19:30', 'The O2 Arena', 'London', 'GB', { priceMin: 45, priceMax: 120, currency: 'GBP' }),
    ev('bandsintown', '2027-03-14', '19:30', 'The O2', 'London, United Kingdom', 'United Kingdom'),
    ev('seetickets', '2027-03-16', '20:00', 'O2 Academy Brixton', 'London', 'GB', { priceMin: 38, currency: 'GBP' }),
    ev('ticketmaster', '2027-03-18', null, 'AO Arena', 'Manchester', 'GB', { status: 'soldout' }),
    ev('bandsintown', '2027-03-18', '19:00', 'AO Arena Manchester', 'Manchester', 'United Kingdom'),
    ev('bandsintown', '2027-04-02', '20:00', 'Annexet', 'Stockholm', 'Sweden'),
    ev('eventim', '2027-04-02', '20:00', 'Annexet Stockholm', 'Stockholm', 'SE', { priceMin: 495, currency: 'SEK' }),
    ev('seatgeek', '2027-05-22', '18:00', 'Hangout Festival', 'Gulf Shores', 'US', { priceMin: 189, currency: 'USD', title: 'Hangout Music Festival 2027' }),
  ];
}

// Demo stand-ins for the Spotify artist search and the announcement extractor.
export function mockArtists(query) {
  const name = query.trim().replace(/\b\w/g, (c) => c.toUpperCase());
  return [
    { spotifyId: 'demo-1', name, image: null, genres: ['demo'], followers: 120000, spotifyUrl: null },
    { spotifyId: 'demo-2', name: `${name} Tribute Band`, image: null, genres: ['demo'], followers: 900, spotifyUrl: null },
  ];
}

// Reads lines like "2027-06-12 Pustervik, Gothenburg" (no LLM involved).
export function mockExtract({ text, artist }) {
  const events = [];
  for (const m of String(text ?? '').matchAll(/(\d{4}-\d{2}-\d{2})\s+([^,\n]+),\s*([^\n]+)/g)) {
    events.push({ date: m[1], time: null, venue: m[2].trim(), city: m[3].trim(), country: null, ticketUrl: null, title: null });
  }
  return { isAnnouncement: events.length > 0, artist: artist ?? null, events };
}
