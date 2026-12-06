// Pre-fill and refresh stored results so the site answers instantly.
//   npm run refresh                 refresh what's due (most-searched first)
//   npm run refresh -- --discover   first add artists touring Europe (Ticketmaster)
// Run it from cron, e.g. hourly, and --discover weekly.
import path from 'node:path';
import fs from 'node:fs';
import { createEventStore } from '../src/eventStore.js';
import { refreshDue, addSeeds } from '../src/refresh.js';
import { discoverTouringArtists } from '../src/discover.js';
import { ALL_PROVIDERS } from '../src/aggregate.js';

const env = process.env;
const dataDir = env.DATA_DIR || path.resolve(import.meta.dirname, '../data');
const store = createEventStore({ file: env.EVENTS_FILE || path.join(dataDir, 'events.json') });
const args = process.argv.slice(2);

if (args.includes('--discover')) {
  if (!env.TICKETMASTER_API_KEY) {
    console.error('--discover needs TICKETMASTER_API_KEY');
    process.exit(1);
  }
  const artists = await discoverTouringArtists(env);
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

const report = await refreshDue({
  store, env, limit: Number(env.REFRESH_LIMIT ?? 300), log: console.error,
});
store.saveNow();
console.log(JSON.stringify({ ...report, stored: store.size() }));
