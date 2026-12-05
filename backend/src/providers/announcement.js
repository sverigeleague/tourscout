// Dates users shared from social posts (see src/announcements.js). Unverified:
// they show as single-source until a ticket seller lists the same show.
export const name = 'announcement';
export const label = 'Shared post';

let store = null;
export function useStore(s) {
  store = s;
}

export function isEnabled(env) {
  return Boolean(store) && (Boolean(env.ANTHROPIC_API_KEY) || store.size() > 0);
}

export async function fetchEvents(artist) {
  return (store?.forArtist(artist) ?? []).map(toRaw);
}

export function toRaw(r) {
  return {
    source: name,
    artist: r.artist,
    title: r.title ?? null,
    date: r.date,
    time: r.time ?? null,
    venue: r.venue ?? null,
    city: r.city ?? null,
    region: null,
    country: r.country ?? null,
    lat: null,
    lng: null,
    url: r.ticketUrl ?? r.sourceUrl ?? null,
    status: 'unknown',
    priceMin: null,
    priceMax: null,
    currency: null,
    lineup: [r.artist],
  };
}
