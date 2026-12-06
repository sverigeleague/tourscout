const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8787';

async function request(path, { signal, method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`${API_URL}${path}`, {
      signal,
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new Error(`Couldn't reach the Tourscout server at ${API_URL}. Is the backend running?`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}

// artist: { name, spotifyId? }
export function fetchTourDates(artist, { signal } = {}) {
  const q = new URLSearchParams({ artist: artist.name });
  if (artist.spotifyId) q.set('spotifyId', artist.spotifyId);
  return request(`/api/events?${q}`, { signal });
}

export function searchArtists(query, { signal } = {}) {
  return request(`/api/artists?${new URLSearchParams({ q: query })}`, { signal });
}

// { text?, image?: { mediaType, data }, artist?, spotifyId?, sourceUrl? }
export function shareAnnouncement(payload) {
  return request('/api/announcements', { method: 'POST', body: payload });
}

export const SOURCE_LABELS = {
  ticketmaster: 'Ticketmaster',
  bandsintown: 'Bandsintown',
  seatgeek: 'SeatGeek',
  songkick: 'Songkick',
  skiddle: 'Skiddle',
  eventim: 'Eventim',
  seetickets: 'See Tickets',
  dice: 'DICE',
  axs: 'AXS',
  website: 'Artist website',
  announcement: 'Shared post',
  instagram: 'Instagram',
  x: 'X',
  bluesky: 'Bluesky',
};

// Sources that are posts, not places to buy tickets.
export const POST_SOURCES = new Set(['announcement', 'instagram', 'x', 'bluesky']);

export function sourceLabel(s) {
  return SOURCE_LABELS[s] ?? s.charAt(0).toUpperCase() + s.slice(1);
}

// Artists with upcoming dates already stored on the server (home screen).
export function fetchFeatured({ signal } = {}) {
  return request('/api/featured', { signal });
}
