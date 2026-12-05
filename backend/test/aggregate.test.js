import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aggregate } from '../src/aggregate.js';
import * as ticketmaster from '../src/providers/ticketmaster.js';
import * as bandsintown from '../src/providers/bandsintown.js';

// Fake fetch that serves canned provider responses by URL.
function fakeFetch(routes) {
  return async (url) => {
    const hit = Object.entries(routes).find(([frag]) => url.includes(frag));
    if (!hit) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => hit[1] };
  };
}

const routes = {
  '/attractions.json': { _embedded: { attractions: [{ id: 'K1', name: 'Ella Langley' }] } },
  '/events.json': {
    _embedded: {
      events: [{
        name: 'Ella Langley', url: 'https://tm.example/1',
        dates: { start: { localDate: '2099-03-14', localTime: '19:30:00' }, status: { code: 'onsale' } },
        priceRanges: [{ min: 40, max: 90, currency: 'GBP' }],
        _embedded: { venues: [{ name: 'The O2 Arena', city: { name: 'London' }, country: { countryCode: 'GB' } }] },
      }],
    },
  },
  'rest.bandsintown.com': [
    {
      datetime: '2099-03-14T19:30:00', url: 'https://bit.example/e',
      venue: { name: 'The O2', city: 'London', country: 'United Kingdom' },
      offers: [{ type: 'Tickets', url: 'https://bit.example/t', status: 'available' }],
      lineup: ['Ella Langley'],
    },
    {
      datetime: '2099-04-02T20:00:00',
      venue: { name: 'Annexet', city: 'Stockholm', country: 'Sweden' },
      offers: [], lineup: ['Ella Langley'],
    },
  ],
};

test('aggregates two providers, merges the shared show', async () => {
  const env = { TICKETMASTER_API_KEY: 'k', BANDSINTOWN_APP_ID: 'a' };
  const out = await aggregate('Ella Langley', env, {
    providers: [ticketmaster, bandsintown], fetchImpl: fakeFetch(routes),
  });
  assert.equal(out.providers.length, 2);
  assert.ok(out.providers.every((p) => p.ok));
  assert.equal(out.providers.find((p) => p.provider === 'ticketmaster').label, ticketmaster.label);
  assert.equal(out.events.length, 2);
  const london = out.events[0];
  assert.equal(london.city, 'London');
  assert.equal(london.offers.length, 2);
  assert.equal(london.offers[0].priceMin, 40);
});

test('a failing provider does not break the result', async () => {
  const env = { TICKETMASTER_API_KEY: 'k', BANDSINTOWN_APP_ID: 'a' };
  const broken = async (url) => (url.includes('ticketmaster')
    ? { ok: false, status: 500, json: async () => ({}) }
    : fakeFetch(routes)(url));
  const out = await aggregate('Ella Langley', env, { providers: [ticketmaster, bandsintown], fetchImpl: broken });
  const tm = out.providers.find((p) => p.provider === 'ticketmaster');
  assert.equal(tm.ok, false);
  assert.equal(out.events.length, 2);
});
