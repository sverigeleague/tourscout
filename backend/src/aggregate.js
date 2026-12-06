import * as ticketmaster from './providers/ticketmaster.js';
import * as bandsintown from './providers/bandsintown.js';
import * as seatgeek from './providers/seatgeek.js';
import * as songkick from './providers/songkick.js';
import * as skiddle from './providers/skiddle.js';
import * as eventim from './providers/eventim.js';
import * as seetickets from './providers/seetickets.js';
import * as dice from './providers/dice.js';
import * as website from './providers/website.js';
import * as announcement from './providers/announcement.js';
import * as mock from './providers/mock.js';
import { mergeEvents } from './dedupe.js';

// Add new providers here. Each exports: name, label, isEnabled(env), fetchEvents(artist, env, opts).
// opts: { fetchImpl, spotifyId } - spotifyId is set when the user picked an exact artist.
export const ALL_PROVIDERS = [ticketmaster, bandsintown, seatgeek, songkick, skiddle, eventim, seetickets, dice, website, announcement, mock];

const PROVIDER_TIMEOUT_MS = 8000;

/**
 * Query every enabled provider in parallel, tolerate individual failures,
 * and return merged events plus a per-provider status report.
 */
export async function aggregate(artist, env, { providers = ALL_PROVIDERS, fetchImpl, spotifyId } = {}) {
  const enabled = providers.filter((p) => p.isEnabled(env));
  const results = await Promise.all(
    enabled.map(async (p) => {
      const started = Date.now();
      try {
        const events = await withTimeout(p.fetchEvents(artist, env, { fetchImpl, spotifyId }), PROVIDER_TIMEOUT_MS);
        return { provider: p.name, label: p.label, ok: true, count: events.length, ms: Date.now() - started, events };
      } catch (err) {
        return { provider: p.name, label: p.label, ok: false, error: String(err.message ?? err), ms: Date.now() - started, events: [] };
      }
    }),
  );

  const today = new Date().toISOString().slice(0, 10);
  const raw = results.flatMap((r) => r.events).filter((e) => e.date && e.date >= today);
  return {
    artist,
    generatedAt: new Date().toISOString(),
    providers: results.map(({ events, ...rest }) => rest),
    events: mergeEvents(raw),
  };
}

function withTimeout(promise, ms) {
  let t;
  return Promise.race([
    promise,
    new Promise((_, reject) => { t = setTimeout(() => reject(new Error('timeout')), ms); }),
  ]).finally(() => clearTimeout(t));
}
