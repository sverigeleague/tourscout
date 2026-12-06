// Pre-fill and refresh stored results so the site answers instantly.
//   npm run refresh                 refresh what's due (most-searched first)
//   npm run refresh -- --discover   first add artists touring Europe (Ticketmaster)
// Run it from cron, e.g. hourly, and --discover weekly.
import path from 'node:path';
import fs from 'node:fs';
import { createEventStore } from '../src/eventStore.js';
import { refreshDue, addSeeds } from '../src/refresh.js';
import { discoverAll } from '../src/discover.js';
import * as spotify from '../src/spotify.js';
import { ALL_PROVIDERS } from '../src/aggregate.js';
import { normText } from '../src/normalize.js';

const env = process.env;
const dataDir = env.DATA_DIR || path.resolve(import.meta.dirname, '../data');
const store = createEventStore({ file: env.EVENTS_FILE || path.join(dataDir, 'events.json') });
const args = process.argv.slice(2);

if (args.includes('--discover')) {
  // Ticketmaster, Skiddle and SeatGeek, whichever have keys.
  const artists = await discoverAll(env, { log: console.log });
  const max = Number(env.DISCOVER_MAX ?? 3000);
  console.log(`discovered ${artists.length} touring artists; added ${addSeeds(store, artists.slice(0, max))} new`);
}

for (const file of [env.SEED_ARTISTS_FILE, env.WATCHLIST_FILE || path.join(dataDir, 'watchlist.json')]) {
  if (file && fs.existsSync(file)) console.log(`seeds from ${file}: ${addSeeds(store, JSON.parse(fs.readFileSync(file, 'utf8')))} new`);
}

const on = ALL_PROVIDERS.filter((p) => p.isEnabled(env));
if (!on.length) {
  console.error('No providers configured. Add API keys to .env or set USE_MOCK=1.');
  process.exit(1);
}
// Catalogue feeds load once up front, then every artist is matched against them.
await Promise.all(on.filter((p) => p.warm).map((p) => p.fetchEvents('', env).catch(() => [])));

// Photos for the home screen: one Spotify search per artist without one (exact name only).
if (spotify.isEnabled(env)) {
  let n = 0;
  for (const [, e] of store.entries()) {
    if (e.image || e.photoChecked || n >= Number(env.PHOTO_LOOKUPS ?? 200)) continue;
    n++;
    e.photoChecked = true;
    try {
      const hit = (await spotify.searchArtists(e.artist, env, { limit: 3 })).find((a) => normText(a.name) === normText(e.artist));
      if (hit) { e.image = hit.image; e.spotifyId ??= hit.spotifyId; }
    } catch { /* try again next run */ e.photoChecked = false; }
  }
  if (n) console.log(`photo lookups: ${n}`);
}

const report = await refreshDue({
  store, env, limit: Number(env.REFRESH_LIMIT ?? 300), log: console.error,
});
store.saveNow();
const withDates = store.entries().filter(([, e]) => (e.body?.events ?? []).length).length;
console.log(JSON.stringify({ ...report, stored: store.size(), withDates }));
if (env.REFRESH_REPORT) {
  const top = store.entries().map(([, e]) => e).filter((e) => (e.body?.events ?? []).length)
    .sort((a, b) => b.body.events.length - a.body.events.length).slice(0, 25);
  fs.writeFileSync(env.REFRESH_REPORT, [
    '# Stored dates', '', `Run: ${new Date().toISOString()}`, '',
    `- Artists stored: ${store.size()} · with upcoming dates: ${withDates} · refreshed this run: ${report.refreshed} · failed: ${report.failed} · still due: ${report.due - report.refreshed - report.failed}`,
    `- Sources: ${on.map((p) => p.label).join(', ')}`, '',
    '| Artist | Dates | Next | Sources | Photo |', '|---|---|---|---|---|',
    ...top.map((e) => {
      const ev = e.body.events;
      const src = [...new Set(ev.flatMap((x) => x.sources ?? []))].join(', ');
      return `| ${e.artist} | ${ev.length} | ${ev[0].date} ${ev[0].city ?? ''} | ${src} | ${e.image ? 'yes' : 'no'} |`;
    }), '',
  ].join('\n'));
}
