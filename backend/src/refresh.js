// Background refresh: keeps stored results fresh so searches are answered
// from memory. Runs from `npm run refresh` (cron) or inside the server when
// REFRESH_EVERY_MINUTES is set. Most-searched artists go first, and each run
// is capped so free API quotas (Ticketmaster: 5,000 calls a day) are safe.
import { aggregate } from './aggregate.js';
import { storeKey } from './eventStore.js';

export async function refreshDue({
  store, env, aggregateImpl = aggregate, limit = 200, concurrency = 2, pauseMs = 300, log = () => {},
} = {}) {
  const allDue = store.entries()
    .filter(([, e]) => store.state(e) !== 'fresh')
    .sort(([, a], [, b]) => (b.hits - a.hits) || ((b.lastHit ?? 0) - (a.lastHit ?? 0)) || (a.at - b.at));
  const due = allDue.slice(0, limit);
  const report = { due: allDue.length, refreshed: 0, failed: 0 };
  let i = 0;
  async function worker() {
    while (i < due.length) {
      const [key, e] = due[i++];
      try {
        const body = await aggregateImpl(e.artist, env, { spotifyId: e.spotifyId ?? undefined });
        if (body.providers.some((p) => p.ok)) {
          store.put(key, e, body);
          report.refreshed++;
        } else report.failed++;
      } catch (err) {
        report.failed++;
        log(`refresh ${e.artist}: ${err.message}`);
      }
      if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, due.length) }, worker));
  return report;
}

// Add artists to the store (no results yet) so the next refresh fetches them.
export function addSeeds(store, seeds) {
  let added = 0;
  for (const s of seeds) {
    if (!s?.name) continue;
    const key = storeKey(s.name, s.spotifyId);
    if (!store.get(key)) { store.remember(key, { artist: s.name, spotifyId: s.spotifyId ?? null, image: s.image ?? null }); added++; }
  }
  return added;
}
