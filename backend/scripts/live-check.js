// Live check of every source that has a key, run by .github/workflows/live-check.yml
// (GitHub secrets never leave GitHub, so the check runs there). It writes:
//   docs/live-check.md                       what each source returned, field fill rates, errors
//   backend/test/fixtures/live/<source>.json real responses, trimmed, with every key removed
// Nothing written here may contain a key: URLs lose their key parameters, and every
// secret value is replaced wherever it appears, before anything touches the disk.
import fs from 'node:fs';
import path from 'node:path';
import { ALL_PROVIDERS } from '../src/aggregate.js';
import * as spotify from '../src/spotify.js';
import { extractAnnouncement, isEnabled as claudeEnabled } from '../src/announcements.js';
import { discoverTouringArtists } from '../src/discover.js';

const env = { ...process.env, WEBSITE_TOUR_PAGES: '1', MUSICBRAINZ_CONTACT: process.env.MUSICBRAINZ_CONTACT || 'tourscout-live-check' };
const root = path.resolve(import.meta.dirname, '../..');
const fixturesDir = path.join(root, 'backend/test/fixtures/live');
fs.mkdirSync(fixturesDir, { recursive: true });

const KEY_NAMES = ['TICKETMASTER_API_KEY', 'BANDSINTOWN_APP_ID', 'SEATGEEK_CLIENT_ID', 'SEATGEEK_CLIENT_SECRET',
  'SONGKICK_API_KEY', 'SKIDDLE_API_KEY', 'SPOTIFY_CLIENT_ID', 'SPOTIFY_CLIENT_SECRET', 'ANTHROPIC_API_KEY',
  'EVENTIM_FEED_URL', 'SEETICKETS_FEED_URL', 'DICE_API_KEY', 'X_BEARER_TOKEN', 'META_ACCESS_TOKEN', 'META_IG_USER_ID'];
const SECRET_VALUES = KEY_NAMES.map((k) => process.env[k]).filter((v) => v && v.length >= 6)
  .sort((a, b) => b.length - a.length);
const KEY_PARAMS = /([?&](?:apikey|api_key|app_id|client_id|client_secret|access_token|key|token)=)[^&#]*/gi;

export function redact(text) {
  let s = String(text).replace(KEY_PARAMS, '$1REDACTED');
  for (const v of SECRET_VALUES) s = s.split(v).join('REDACTED');
  return s;
}

// Keep fixtures small: at most 5 items per array.
function trim(x) {
  if (Array.isArray(x)) return x.slice(0, 5).map(trim);
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, trim(v)]));
  return x;
}

function recorder(store) {
  return async (url, opts) => {
    const res = await fetch(url, opts);
    const buf = Buffer.from(await res.arrayBuffer());
    const u = String(url);
    if (!u.includes('accounts.spotify.com')) { // token responses are never stored
      let body;
      const text = buf[0] === 0x1f ? '(gzip)' : buf.toString('utf8');
      try { body = trim(JSON.parse(text)); } catch { body = text.split('\n').slice(0, 6).join('\n').slice(0, 20000); }
      store.push({ url: redact(u), status: res.status, body });
    }
    return new Response(buf, { status: res.status, headers: res.headers });
  };
}

const ARTISTS = (process.env.LIVE_CHECK_ARTISTS || 'Fontaines D.C.,Arctic Monkeys,Sam Fender,Dua Lipa,Fred again..,Ella Langley,Coldplay')
  .split(',').map((s) => s.trim()).filter(Boolean);
const FIELDS = ['date', 'time', 'venue', 'city', 'country', 'lat', 'url', 'priceMin', 'status'];
const lines = [`# Live check`, '', `Run: ${new Date().toISOString()}`, ''];
const say = (s = '') => { lines.push(s); console.log(s); };

say('## Keys found');
say(KEY_NAMES.map((k) => `- ${k}: ${process.env[k] ? 'yes' : 'no'}`).join('\n'));
say();

// Spotify first: it supplies the exact artist ID the other sources use.
const ids = {};
if (spotify.isEnabled(env)) {
  const rec = [];
  say('## Spotify artist search');
  for (const a of ARTISTS) {
    try {
      const [hit] = await spotify.searchArtists(a, env, { fetchImpl: recorder(rec), limit: 3 });
      ids[a] = hit?.spotifyId ?? null;
      say(`- ${a} → ${hit ? `${hit.name} (${hit.spotifyId}), image: ${hit.image ? 'yes' : 'no'}, followers: ${hit.followers ?? '?'}` : 'not found'}`);
    } catch (e) { say(`- ${a}: ERROR ${redact(e.message)}`); }
  }
  fs.writeFileSync(path.join(fixturesDir, 'spotify.json'), JSON.stringify(rec, null, 1));
  say();
}

say('## Ticket sources');
for (const p of ALL_PROVIDERS.filter((x) => x.isEnabled(env) && !['mock', 'announcement'].includes(x.name))) {
  const rec = [];
  const all = [];
  say(`### ${p.label}`);
  for (const a of ARTISTS) {
    const t0 = Date.now();
    try {
      const events = await Promise.race([
        p.fetchEvents(a, env, { fetchImpl: recorder(rec), spotifyId: ids[a] ?? undefined }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout 60s')), 60000)),
      ]);
      all.push(...events);
      const countries = [...new Set(events.map((e) => e.country).filter(Boolean))].join(' ');
      say(`- ${a}: ${events.length} dates (${Date.now() - t0} ms)${countries ? ` · ${countries}` : ''}`);
    } catch (e) { say(`- ${a}: ERROR ${redact(e.message)}`); }
  }
  if (all.length) {
    say(`- Fields filled: ${FIELDS.map((f) => `${f} ${Math.round((100 * all.filter((e) => e[f] != null && e[f] !== '').length) / all.length)}%`).join(', ')}`);
    say('- Example:');
    say('```json');
    say(redact(JSON.stringify(all[0], null, 1)));
    say('```');
  }
  fs.writeFileSync(path.join(fixturesDir, `${p.name}.json`), redact(JSON.stringify(rec, null, 1)));
  say();
}

if (claudeEnabled(env)) {
  say('## Claude (reading a post)');
  const text = 'TOUR ANNOUNCEMENT 🎉 Fontaines D.C. live in 2099: 14 March Berlin Columbiahalle, 16 March Amsterdam Paradiso, 18 March Paris Olympia. Tickets Friday 10am.';
  try {
    const r = await extractAnnouncement({ text, artist: 'Fontaines D.C.' }, env, { today: '2026-12-06' });
    say(`- Read by: ${r.model ?? '?'} · artist: ${r.artist} · ${r.events.length} dates: ${r.events.map((e) => `${e.date} ${e.city}`).join(', ')}`);
  } catch (e) { say(`- ERROR ${redact(e.message)}`); }
  say();
}

if (env.TICKETMASTER_API_KEY) {
  say('## Discover (artists touring Europe, sample of 3 countries)');
  try {
    const found = await discoverTouringArtists(env, { countries: ['GB', 'DE', 'NL'], pagesPerCountry: 1 });
    say(`- ${found.length} artists; with Spotify ID: ${found.filter((f) => f.spotifyId).length}; with photo: ${found.filter((f) => f.image).length}`);
    say(`- Top 15: ${found.slice(0, 15).map((f) => f.name).join(', ')}`);
  } catch (e) { say(`- ERROR ${redact(e.message)}`); }
  say();
}

fs.writeFileSync(path.join(root, 'docs/live-check.md'), redact(lines.join('\n')) + '\n');
