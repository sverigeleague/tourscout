const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8787';

export async function fetchTourDates(artist, { signal } = {}) {
  let res;
  try {
    res = await fetch(`${API_URL}/api/events?artist=${encodeURIComponent(artist)}`, { signal });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new Error(`Couldn't reach the Tourscout server at ${API_URL}. Is the backend running?`);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body;
}

export const SOURCE_LABELS = {
  ticketmaster: 'Ticketmaster',
  bandsintown: 'Bandsintown',
  seatgeek: 'SeatGeek',
  songkick: 'Songkick',
  eventim: 'Eventim',
  seetickets: 'See Tickets',
  dice: 'DICE',
  axs: 'AXS',
  skiddle: 'Skiddle',
};

export function sourceLabel(s) {
  return SOURCE_LABELS[s] ?? s.charAt(0).toUpperCase() + s.slice(1);
}
