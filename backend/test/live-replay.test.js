// Replays real responses recorded by the Live check workflow
// (test/fixtures/live/, keys replaced by "REDACTED"). Using REDACTED as the key
// makes each request URL match the recorded one exactly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as seatgeek from '../src/providers/seatgeek.js';
import * as skiddle from '../src/providers/skiddle.js';
import * as spotify from '../src/spotify.js';

function replay(file) {
  const rec = JSON.parse(fs.readFileSync(new URL(`./fixtures/live/${file}`, import.meta.url), 'utf8'));
  const byUrl = new Map(rec.map((r) => [r.url, r]));
  return async (url) => {
    if (String(url).includes('accounts.spotify.com')) {
      return { ok: true, status: 200, json: async () => ({ access_token: 't', expires_in: 3600 }) };
    }
    const r = byUrl.get(String(url));
    if (!r) throw new Error(`no recording for ${url}`);
    return { ok: r.status < 400, status: r.status, json: async () => r.body };
  };
}

test('SeatGeek (live recording): Fontaines D.C. dates with venue, city, country and coordinates', async () => {
  const events = await seatgeek.fetchEvents('Fontaines D.C.', { SEATGEEK_CLIENT_ID: 'REDACTED' }, { fetchImpl: replay('seatgeek.json') });
  assert.ok(events.length > 0);
  for (const e of events) {
    assert.match(e.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(e.venue && e.city && e.country && e.url.startsWith('https://seatgeek.com/'));
    assert.equal(e.priceMin, null); // SeatGeek sends empty stats to a client-ID-only key
  }
});

test('Skiddle (live recording): festivals keep their lineup; listed-only festivals have no price, not "free"', async () => {
  const events = await skiddle.fetchEvents('Fontaines D.C.', { SKIDDLE_API_KEY: 'REDACTED' }, { fetchImpl: replay('skiddle.json') });
  assert.ok(events.length > 0);
  assert.ok(events.every((e) => e.lineup.some((n) => n.toLowerCase() === 'fontaines d.c.')));
  const festival = events.find((e) => e.title === 'We Love Green');
  if (festival) assert.deepEqual([festival.priceMin, festival.status], [null, 'unknown']);
});

test('Spotify (live recording): search returns ID, name and photo', async () => {
  const [a] = await spotify.searchArtists('Fontaines D.C.', { SPOTIFY_CLIENT_ID: 'x', SPOTIFY_CLIENT_SECRET: 'y' }, { fetchImpl: replay('spotify.json'), limit: 3 });
  assert.equal(a.name, 'Fontaines D.C.');
  assert.equal(a.spotifyId, '3SXwqSqAoBz9WCI9PDQzY6');
  assert.ok(a.image);
});
