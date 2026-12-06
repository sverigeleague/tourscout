import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEventStore, storeKey, withoutPast } from '../src/eventStore.js';
import { refreshDue, addSeeds } from '../src/refresh.js';
import { discoverTouringArtists } from '../src/discover.js';

test('storeKey prefers the Spotify ID and normalizes names', () => {
  assert.equal(storeKey('Ella Langley', 'abc'), 'sp:abc');
  assert.equal(storeKey('  ELLA Langley! '), 'n:ella langley');
});

test('store: fresh, stale, expired; survives a restart through the file', () => {
  let t = 0;
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ts-')), 'events.json');
  const s = createEventStore({ file, freshMs: 10, maxStaleMs: 100, now: () => t });
  assert.equal(s.state(s.get('k')), 'missing');
  s.put('k', { artist: 'A' }, { events: [] });
  s.hit('k');
  assert.equal(s.state(s.get('k')), 'fresh');
  t = 50; assert.equal(s.state(s.get('k')), 'stale');
  t = 500; assert.equal(s.state(s.get('k')), 'expired');
  s.saveNow();
  const again = createEventStore({ file });
  assert.equal(again.get('k').artist, 'A');
  assert.equal(again.get('k').hits, 1);
});

test('store drops the least-used artists past maxEntries', () => {
  const s = createEventStore({ maxEntries: 2 });
  s.put('a', { artist: 'a' }, {}); s.hit('a'); s.hit('a');
  s.put('b', { artist: 'b' }, {});
  s.put('c', { artist: 'c' }, {}); s.hit('c');
  assert.deepEqual(s.entries().map(([k]) => k).sort(), ['a', 'c']);
});

test('withoutPast removes dates that have passed', () => {
  const body = { events: [{ date: '2020-01-01' }, { date: '2099-01-01' }] };
  assert.deepEqual(withoutPast(body, '2026-12-06').events, [{ date: '2099-01-01' }]);
});

test('refreshDue fetches due artists, most-searched first, and keeps old results when every provider fails', async () => {
  let t = 1000;
  const s = createEventStore({ freshMs: 10, now: () => t });
  addSeeds(s, [{ name: 'Seed One' }, { name: 'Seed Two', spotifyId: 'x' }, { name: '' }]);
  s.put('n:old', { artist: 'Old' }, { events: ['keep'] });
  s.hit('sp:x'); s.hit('sp:x');
  t = 2000;
  const order = [];
  const report = await refreshDue({
    store: s, env: {}, concurrency: 1, pauseMs: 0,
    aggregateImpl: async (artist, _env, { spotifyId }) => {
      order.push([artist, spotifyId]);
      return artist === 'Old' ? { providers: [{ ok: false }] } : { providers: [{ ok: true }], events: [] };
    },
  });
  assert.deepEqual(order[0], ['Seed Two', 'x']);
  assert.deepEqual(report, { due: 3, refreshed: 2, failed: 1 });
  assert.deepEqual(s.get('n:old').body.events, ['keep']);
  assert.equal(s.state(s.get('n:seed one')), 'fresh');
});

test('discoverTouringArtists collects attractions with Spotify IDs and skips tribute acts', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(new URL(url).searchParams.get('countryCode'));
    return { ok: true, json: async () => ({ page: { totalPages: 1 }, _embedded: { events: [
      { _embedded: { attractions: [{ name: 'Ella Langley', externalLinks: { spotify: [{ url: 'https://open.spotify.com/artist/abc123' }] },
        images: [{ ratio: '1_1', width: 100, url: 'https://img/1.jpg' }] }] } },
      { _embedded: { attractions: [{ name: 'Ella Langley' }, { name: 'ABBA Tribute Night' }] } },
    ] } }) };
  };
  const out = await discoverTouringArtists({ TICKETMASTER_API_KEY: 'k' }, { fetchImpl, countries: ['GB', 'DE'], pauseMs: 0 });
  assert.deepEqual(calls, ['GB', 'DE']);
  assert.deepEqual(out, [{ name: 'Ella Langley', spotifyId: 'abc123', image: 'https://img/1.jpg', count: 4 }]);
});

test('discoverAll merges Skiddle festival lineups and SeatGeek performers, skipping placeholders', async () => {
  const { discoverAll } = await import('../src/discover.js');
  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.hostname.includes('skiddle')) {
      const code = u.searchParams.get('eventcode');
      return { ok: true, json: async () => ({ results: code === 'FEST'
        ? [{ artists: [{ name: 'Fontaines D.C.' }, { name: 'Lola Young' }, { name: 'Special Guests' }] }]
        : [{ artists: [{ name: 'Sam Fender' }, { name: 'Oasis Tribute' }] }] }) };
    }
    return { ok: true, json: async () => ({ performers: [
      { name: 'Fontaines D.C.', image: 'https://img/f.jpg', has_upcoming_events: true },
      { name: 'Retired Band', has_upcoming_events: false },
    ] }) };
  };
  const out = await discoverAll({ SKIDDLE_API_KEY: 'k', SEATGEEK_CLIENT_ID: 'c' }, { fetchImpl });
  assert.deepEqual(out.map((a) => a.name), ['Fontaines D.C.', 'Sam Fender', 'Lola Young']);
  assert.equal(out[0].image, 'https://img/f.jpg');
});
