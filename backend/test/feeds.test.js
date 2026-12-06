// Catalogue-feed sources: Eventim and See Tickets (Awin product feeds) and DICE.
// Feed rows and DICE responses are hand-written guesses; replace with recorded
// ones once you have access (see CLAUDE.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { createFeed, parseCsv, fetchCsv } from '../src/feeds.js';
import * as eventim from '../src/providers/eventim.js';
import * as seetickets from '../src/providers/seetickets.js';
import * as dice from '../src/providers/dice.js';
import { columns, parseDate } from '../src/providers/awinFeed.js';

function csvResponse(text, { status = 200, etag = '"v1"', gzip = false } = {}) {
  const body = gzip ? gzipSync(text) : Buffer.from(text);
  return {
    ok: status >= 200 && status < 300, status,
    headers: new Map([['etag', etag]]),
    arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length),
  };
}

test('parseCsv handles quotes, embedded commas, newlines, semicolons and BOM', () => {
  const rows = parseCsv('﻿a,b,c\n1,"x, y","he said ""hi"""\n2,"multi\nline",z\n');
  assert.deepEqual(rows, [{ a: '1', b: 'x, y', c: 'he said "hi"' }, { a: '2', b: 'multi\nline', c: 'z' }]);
  assert.deepEqual(parseCsv('Name;City\r\nA;Köln\r\n'), [{ name: 'A', city: 'Köln' }]);
});

test('fetchCsv gunzips, sends If-None-Match, and handles 304', async () => {
  let seenHeaders;
  const first = await fetchCsv('https://x/feed', { fetchImpl: async () => csvResponse('a\n1\n', { gzip: true }) });
  assert.deepEqual(first.rows, [{ a: '1' }]);
  assert.equal(first.etag, '"v1"');
  const again = await fetchCsv('https://x/feed', {
    etag: '"v1"',
    fetchImpl: async (_u, opts) => { seenHeaders = opts.headers; return csvResponse('', { status: 304 }); },
  });
  assert.equal(seenHeaders['If-None-Match'], '"v1"');
  assert.deepEqual(again, { notModified: true });
});

test('createFeed downloads once, serves cached rows, refreshes when stale and keeps rows on 304', async () => {
  let t = 0, calls = 0;
  const feed = createFeed(async ({ etag }) => {
    calls++;
    return etag ? { notModified: true } : { rows: [1, 2], etag: 'e' };
  }, { ttlMs: 100, now: () => t });
  assert.deepEqual(await feed.get(), [1, 2]);
  assert.deepEqual(await feed.get(), [1, 2]);
  assert.equal(calls, 1);
  t = 500;
  assert.deepEqual(await feed.get(), [1, 2]); // stale: served, refresh in background
  await new Promise((r) => setImmediate(r));
  assert.equal(calls, 2);
  assert.deepEqual(await feed.get(), [1, 2]);
});

const FEED = [
  'aw_deep_link,product_name,merchant_deep_link,search_price,currency,event_date,venue_name,venue_city,country,in_stock',
  'https://www.awin1.com/pclick.php?p=1,Ella Langley - Live 2027,https://www.eventim.de/event/1,49.90,EUR,2099-03-14 20:00:00,Columbiahalle,Berlin,DE,1',
  'https://www.awin1.com/pclick.php?p=2,ELLA LANGLEY: Tour,https://www.eventim.de/event/2,55,EUR,15.03.2099 19:30,Palladium,Köln,Germany,0',
  'https://www.awin1.com/pclick.php?p=3,Ella Langleyson Band,https://www.eventim.de/event/3,20,EUR,2099-03-16,Club,Hamburg,DE,1',
  'https://www.awin1.com/pclick.php?p=4,Ella Langley - no date,https://www.eventim.de/event/4,20,EUR,,Club,Hamburg,DE,1',
].join('\n');

test('Eventim maps an Awin feed: affiliate link, whole-name match, EU dates, sold-out', async () => {
  eventim.resetForTests();
  const env = { EVENTIM_FEED_URL: 'https://productdata.awin.com/datafeed/download/x' };
  assert.equal(eventim.isEnabled(env), true);
  assert.equal(eventim.isEnabled({}), false);
  const events = await eventim.fetchEvents('Ella Langley', env, { fetchImpl: async () => csvResponse(FEED) });
  assert.equal(events.length, 2); // not "Ella Langleyson", not the row with no date
  assert.deepEqual(
    events.map((e) => [e.date, e.time, e.venue, e.city, e.country, e.status, e.priceMin, e.url.slice(-1)]),
    [['2099-03-14', '20:00', 'Columbiahalle', 'Berlin', 'DE', 'onsale', 49.9, '1'],
      ['2099-03-15', '19:30', 'Palladium', 'Köln', 'DE', 'soldout', 55, '2']],
  );
  assert.equal(events[0].source, 'eventim');
});

test('See Tickets uses its own feed and a column override', async () => {
  seetickets.resetForTests();
  const csv = 'aw_deep_link,product_name,custom_1,custom_2,custom_3\nhttps://www.awin1.com/a,Ella Langley,2099-05-01T19:00,O2 Academy,Leeds\n';
  const env = { SEETICKETS_FEED_URL: 'https://feed', SEETICKETS_FEED_COLUMNS: '{"date":"custom_1","venue":"custom_2","city":"custom_3"}' };
  const [e] = await seetickets.fetchEvents('Ella Langley', env, { fetchImpl: async () => csvResponse(csv) });
  assert.deepEqual([e.source, e.date, e.time, e.venue, e.city], ['seetickets', '2099-05-01', '19:00', 'O2 Academy', 'Leeds']);
});

test('awin helpers: column guesses and date formats', () => {
  assert.equal(columns({ product_name: '', valid_from: '' }).date, 'valid_from');
  assert.equal(columns({ event_date: '' }, 'not json').date, 'event_date');
  assert.deepEqual(parseDate('01/02/2099'), { date: '2099-02-01', time: null });
  assert.deepEqual(parseDate('rubbish'), { date: null, time: null });
});

test('DICE pages through each city with the partner key and maps local time', async () => {
  dice.resetForTests();
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, key: opts.headers['x-api-key'] });
    const u = new URL(url);
    const city = u.searchParams.get('filter[cities][]');
    const body = city === 'London' && !u.searchParams.get('page[number]')
      ? { data: [{ id: 'a', name: 'Ella Langley', date: '2099-07-01T19:30:00Z', venue: 'Village Underground',
        venues: [{ name: 'Village Underground', city: { name: 'London' }, country: 'GB' }],
        lineup: [{ details: 'Ella Langley' }, { details: 'Support Act' }],
        ticket_types: [{ price: { total: 2250 } }, { price: { total: 3000 } }], currency: 'GBP', url: 'https://dice.fm/event/a' }],
        links: { next: 'https://events-api.dice.fm/v1/events?filter[cities][]=London&page[number]=2' } }
      : city === 'London'
        ? { data: [{ id: 'b', name: 'Someone Else', date: '2099-07-02T19:00:00Z' }], links: {} }
        : { data: [{ id: 'c', name: 'Ella Langley + guests', date: '2099-07-03T22:30:00Z', timezone: 'Europe/Berlin',
          venues: [{ name: 'SO36', city: 'Berlin', country: 'Germany' }], url: 'https://dice.fm/event/c' }], links: {} };
    return { ok: true, status: 200, json: async () => body };
  };
  const env = { DICE_API_KEY: 'k', DICE_CITIES: 'London, Berlin' };
  const events = await dice.fetchEvents('Ella Langley', env, { fetchImpl });
  assert.equal(calls.length, 3);
  assert.ok(calls.every((c) => c.key === 'k'));
  assert.deepEqual(events.map((e) => [e.date, e.time, e.venue, e.city, e.country]), [
    ['2099-07-01', '20:30', 'Village Underground', 'London', 'GB'], // BST
    ['2099-07-04', '00:30', 'SO36', 'Berlin', 'DE'], // past midnight in Berlin
  ]);
  assert.deepEqual([events[0].priceMin, events[0].priceMax, events[0].currency], [22.5, 30, 'GBP']);
  assert.deepEqual(events[0].lineup, ['Ella Langley', 'Support Act']);
  // Second search is served from memory: no new requests.
  await dice.fetchEvents('Someone Else', env, { fetchImpl });
  assert.equal(calls.length, 3);
});
