// Adapter mapping tests. The responses here are hand-written in the shape other
// projects' code reads; replace them with recorded live responses (see CLAUDE.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as songkick from '../src/providers/songkick.js';
import * as skiddle from '../src/providers/skiddle.js';
import * as ticketmaster from '../src/providers/ticketmaster.js';
import * as seatgeek from '../src/providers/seatgeek.js';
import * as bandsintown from '../src/providers/bandsintown.js';

function fakeFetch(handler) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const body = handler(new URL(url));
    if (body === undefined) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => body };
  };
  fn.calls = calls;
  return fn;
}

// ---------- Songkick ----------

const skEvent = (id, date, extra = {}) => ({
  id, type: 'Concert', displayName: `Ella Langley at Annexet (${date})`, status: 'ok',
  uri: `https://www.songkick.com/concerts/${id}`,
  start: { date, time: '20:00:00', datetime: `${date}T20:00:00+0100` },
  performance: [{ displayName: 'Ella Langley', billing: 'headline', artist: { id: 9, displayName: 'Ella Langley' } }],
  location: { city: 'Stockholm, Sweden', lat: 59.29, lng: 18.08 },
  venue: { id: 1, displayName: 'Annexet', lat: 59.29, lng: 18.08,
    metroArea: { id: 2, displayName: 'Stockholm', country: { displayName: 'Sweden' } } },
  ...extra,
});

test('songkick: picks the exact-name artist and maps calendar events', async () => {
  const f = fakeFetch((u) => {
    if (u.pathname.endsWith('/search/artists.json')) {
      return { resultsPage: { status: 'ok', results: { artist: [
        { id: 1, displayName: 'Ella Langley Tribute' }, { id: 9, displayName: 'Ella Langley' },
      ] } } };
    }
    if (u.pathname === '/api/3.0/artists/9/calendar.json') {
      return { resultsPage: { status: 'ok', totalEntries: 2, perPage: 50, page: 1, results: { event: [
        skEvent(100, '2027-04-02'),
        skEvent(101, '2027-06-20', { type: 'Festival', displayName: 'Roskilde Festival 2027', status: 'cancelled',
          start: { date: '2027-06-20', time: null },
          venue: { displayName: 'Unknown venue', metroArea: { displayName: 'Roskilde', country: { displayName: 'Denmark' } } },
          location: { city: 'Roskilde, Denmark', lat: null, lng: null } }),
      ] } } };
    }
  });
  const out = await songkick.fetchEvents('ella langley', { SONGKICK_API_KEY: 'k' }, { fetchImpl: f });
  assert.equal(out.length, 2);
  assert.deepEqual(
    { ...out[0] },
    { source: 'songkick', artist: 'Ella Langley', title: null, date: '2027-04-02', time: '20:00',
      venue: 'Annexet', city: 'Stockholm', region: null, country: 'Sweden', lat: 59.29, lng: 18.08,
      url: 'https://www.songkick.com/concerts/100', status: 'unknown',
      priceMin: null, priceMax: null, currency: null, lineup: ['Ella Langley'] },
  );
  assert.equal(out[1].title, 'Roskilde Festival 2027');
  assert.equal(out[1].venue, null);
  assert.equal(out[1].time, null);
  assert.equal(out[1].status, 'cancelled');
  assert.equal(out[1].lat, null);
});

test('songkick: follows pages until totalEntries is reached', async () => {
  const page = (n, count) => Array.from({ length: count }, (_, i) => skEvent(n * 1000 + i, '2027-05-01'));
  const f = fakeFetch((u) => {
    if (u.pathname.endsWith('/search/artists.json')) return { resultsPage: { results: { artist: [{ id: 9, displayName: 'X' }] } } };
    const p = Number(u.searchParams.get('page'));
    return { resultsPage: { totalEntries: 70, results: { event: p === 1 ? page(1, 50) : page(2, 20) } } };
  });
  const out = await songkick.fetchEvents('X', { SONGKICK_API_KEY: 'k' }, { fetchImpl: f });
  assert.equal(out.length, 70);
  assert.equal(f.calls.length, 3);
});

test('songkick: no matching artist returns no events', async () => {
  const f = fakeFetch(() => ({ resultsPage: { status: 'ok', results: {} } }));
  assert.deepEqual(await songkick.fetchEvents('Nobody', { SONGKICK_API_KEY: 'k' }, { fetchImpl: f }), []);
});

// ---------- Skiddle ----------

const skidEvent = (id, extra = {}) => ({
  id: String(id), EventCode: 'LIVE', eventname: 'Ella Langley', cancelled: '0',
  date: '2027-03-16', startdate: '2027-03-16T19:30:00+00:00',
  openingtimes: { doorsopen: '19:00', doorsclose: '23:00' },
  entryprice: 'From £38.00', tickets: true, link: `https://www.skiddle.com/whats-on/e/${id}`,
  venue: { id: 5, name: 'O2 Academy Brixton', address: '211 Stockwell Rd', town: 'London', postcode: 'SW9 9SL',
    latitude: '51.465', longitude: '-0.115' },
  artists: [{ artistid: '77', name: 'Ella Langley' }],
  ...extra,
});

test('skiddle: maps events and keeps only ones the artist is billed on', async () => {
  const f = fakeFetch(() => ({ error: 0, totalcount: '4', pagecount: '4', results: [
    skidEvent(1),
    skidEvent(2, { eventname: 'Ella Langley tribute night', artists: [{ artistid: '1', name: 'The Langley Tribute Band' }] }),
    skidEvent(3, { eventname: 'Big Weekender', cancelled: '1', startdate: undefined, entryprice: 'Free', tickets: false,
      artists: [{ name: 'Someone' }, { name: 'ELLA LANGLEY' }] }),
    skidEvent(4, { eventname: 'Ella Langley', artists: [], entryprice: '' }),
  ] }));
  const out = await skiddle.fetchEvents('Ella Langley', { SKIDDLE_API_KEY: 'k' }, { fetchImpl: f });
  assert.equal(out.length, 3, 'tribute night is dropped');
  assert.deepEqual(
    { ...out[0] },
    { source: 'skiddle', artist: 'Ella Langley', title: 'Ella Langley', date: '2027-03-16', time: '19:30',
      venue: 'O2 Academy Brixton', city: 'London', region: null, country: null, lat: 51.465, lng: -0.115,
      url: 'https://www.skiddle.com/whats-on/e/1', status: 'onsale',
      priceMin: 38, priceMax: null, currency: 'GBP', lineup: ['Ella Langley'] },
  );
  assert.equal(out[1].status, 'cancelled');
  assert.equal(out[1].time, '19:00', 'falls back to doors time');
  assert.equal(out[1].priceMin, 0);
  assert.deepEqual(out[1].lineup, ['Someone', 'ELLA LANGLEY']);
  assert.equal(out[2].priceMin, null);
  assert.deepEqual(out[2].lineup, ['Ella Langley']);
  assert.equal(new URL(f.calls[0]).searchParams.get('description'), '1');
});

test('skiddle: an error code in a 200 response is a failure', async () => {
  const f = fakeFetch(() => ({ error: 1, errormessage: 'Invalid API key' }));
  await assert.rejects(skiddle.fetchEvents('X', { SKIDDLE_API_KEY: 'bad' }, { fetchImpl: f }), /Invalid API key/);
});

test('skiddle: pages with offset until totalcount is reached', async () => {
  const f = fakeFetch((u) => {
    const offset = Number(u.searchParams.get('offset'));
    const n = offset === 0 ? 100 : 30;
    return { error: 0, totalcount: '130', results: Array.from({ length: n }, (_, i) => skidEvent(offset + i)) };
  });
  const out = await skiddle.fetchEvents('Ella Langley', { SKIDDLE_API_KEY: 'k' }, { fetchImpl: f });
  assert.equal(out.length, 130);
  assert.equal(f.calls.length, 2);
});

// ---------- Ticketmaster, SeatGeek, Bandsintown ----------

const tmEvent = (i) => ({
  name: 'Ella Langley', url: `https://tm.example/${i}`,
  dates: { start: { localDate: '2027-05-10' }, status: { code: 'onsale' } },
  _embedded: { venues: [{ name: `Venue ${i}`, city: { name: 'München' }, country: { countryCode: 'DE' } }] },
});

test('ticketmaster: asks for all locales and follows pages', async () => {
  const f = fakeFetch((u) => {
    if (u.pathname.endsWith('/attractions.json')) return { _embedded: { attractions: [{ id: 'K1', name: 'Ella Langley' }] } };
    const page = Number(u.searchParams.get('page'));
    return { _embedded: { events: Array.from({ length: page === 0 ? 200 : 50 }, (_, i) => tmEvent(page * 200 + i)) },
      page: { size: 200, number: page, totalPages: 2, totalElements: 250 } };
  });
  const out = await ticketmaster.fetchEvents('Ella Langley', { TICKETMASTER_API_KEY: 'k' }, { fetchImpl: f });
  assert.equal(out.length, 250);
  assert.equal(f.calls.length, 3);
  assert.ok(f.calls.every((c) => new URL(c).searchParams.get('locale') === '*'));
});

test('ticketmaster: never pages past the API limit of 1000 results', async () => {
  const f = fakeFetch((u) => {
    if (u.pathname.endsWith('/attractions.json')) return { _embedded: { attractions: [{ id: 'K1', name: 'X' }] } };
    return { _embedded: { events: Array.from({ length: 200 }, (_, i) => tmEvent(i)) }, page: { totalPages: 50 } };
  });
  const out = await ticketmaster.fetchEvents('X', { TICKETMASTER_API_KEY: 'k' }, { fetchImpl: f });
  assert.equal(out.length, 1000);
  assert.ok(f.calls.slice(1).every((c) => Number(new URL(c).searchParams.get('page')) <= 4));
});

test('seatgeek: follows pages until meta.total is reached', async () => {
  const sgEvent = (i) => ({ id: i, datetime_local: '2027-05-10T20:00:00', url: `https://sg.example/${i}`,
    venue: { name: 'V', city: 'C' }, stats: {} });
  const f = fakeFetch((u) => {
    if (u.pathname.endsWith('/performers')) return { performers: [{ id: 1, name: 'X' }] };
    const page = Number(u.searchParams.get('page'));
    return { events: Array.from({ length: page === 1 ? 100 : 20 }, (_, i) => sgEvent(i)), meta: { total: 120, page, per_page: 100 } };
  });
  const out = await seatgeek.fetchEvents('X', { SEATGEEK_CLIENT_ID: 'k' }, { fetchImpl: f });
  assert.equal(out.length, 120);
  assert.equal(f.calls.length, 3);
});

test('bandsintown: double-encodes the characters its spec requires', async () => {
  assert.equal(bandsintown.encodeArtist('AC/DC'), 'AC%252FDC');
  assert.equal(bandsintown.encodeArtist('Sigur Rós'), 'Sigur%20R%C3%B3s');
  const f = fakeFetch(() => []);
  await bandsintown.fetchEvents('AC/DC', { BANDSINTOWN_APP_ID: 'a' }, { fetchImpl: f });
  assert.ok(f.calls[0].includes('/artists/AC%252FDC/events'));
});
