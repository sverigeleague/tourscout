// Spotify Web API: artist search, so the app can pick one exact artist (ID, photo,
// genres) instead of typing a name. Spotify has no concerts endpoint; this is
// identity only. Uses the client-credentials flow (no user login).
// Docs: https://developer.spotify.com/documentation/web-api
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API = 'https://api.spotify.com/v1';

let token = null; // { value, expiresAt }

export function isEnabled(env) {
  return Boolean(env.SPOTIFY_CLIENT_ID && env.SPOTIFY_CLIENT_SECRET);
}

async function getToken(env, fetchImpl) {
  if (token && Date.now() < token.expiresAt) return token.value;
  const basic = Buffer.from(`${env.SPOTIFY_CLIENT_ID}:${env.SPOTIFY_CLIENT_SECRET}`).toString('base64');
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) throw new Error(`spotify token ${res.status}`);
  const data = await res.json();
  // Refresh a minute early.
  token = { value: data.access_token, expiresAt: Date.now() + (Number(data.expires_in ?? 3600) - 60) * 1000 };
  return token.value;
}

export function resetTokenForTests() {
  token = null;
}

export async function searchArtists(query, env, { fetchImpl = fetch, limit = 8 } = {}) {
  const access = await getToken(env, fetchImpl);
  const url = `${API}/search?${new URLSearchParams({ q: query, type: 'artist', limit: String(limit) })}`;
  const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${access}` } });
  if (res.status === 401) resetTokenForTests();
  if (!res.ok) throw new Error(`spotify search ${res.status}`);
  const data = await res.json();
  return (data?.artists?.items ?? []).map(toArtist);
}

export function toArtist(a) {
  // Images come largest first; the app shows a small thumbnail, so take the smallest that's >= 64px.
  const images = [...(a.images ?? [])].sort((x, y) => (x.width ?? 0) - (y.width ?? 0));
  const thumb = images.find((i) => (i.width ?? 0) >= 64) ?? images.at(-1);
  return {
    spotifyId: a.id,
    name: a.name,
    image: thumb?.url ?? null,
    genres: a.genres ?? [],
    followers: a.followers?.total ?? null,
    spotifyUrl: a.external_urls?.spotify ?? `https://open.spotify.com/artist/${a.id}`,
  };
}

export function spotifyArtistUrl(id) {
  return `https://open.spotify.com/artist/${id}`;
}
