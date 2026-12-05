import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeEvents } from '../src/dedupe.js';
import { venueSimilarity, cityKey, countryCode } from '../src/normalize.js';

const base = { artist: 'X', time: null, region: null, country: null, lat: null, lng: null, lineup: [], status: 'onsale' };

test('venue similarity handles common naming differences', () => {
  assert.ok(venueSimilarity('The O2 Arena', 'The O2') >= 0.5);
  assert.ok(venueSimilarity('AO Arena', 'AO Arena Manchester', 'manchester') >= 0.5);
  assert.ok(venueSimilarity('Annexet', 'Annexet Stockholm', 'stockholm') >= 0.5);
  assert.ok(venueSimilarity('Café de la Danse', 'Cafe de la Danse') === 1);
  assert.ok(venueSimilarity('Madison Square Garden', 'Madison Square Garden NYC') >= 0.5);
  assert.ok(venueSimilarity('The O2 Arena', 'O2 Academy Brixton', 'london') < 0.5);
});

test('city key strips country suffix and "Greater"', () => {
  assert.equal(cityKey('London, United Kingdom'), 'london');
  assert.equal(cityKey('Greater London'), 'london');
});

test('merges the same show from two sources and keeps both buy links', () => {
  const out = mergeEvents([
    { ...base, source: 'ticketmaster', date: '2027-03-14', venue: 'The O2 Arena', city: 'London', url: 'tm', priceMin: 45 },
    { ...base, source: 'bandsintown', date: '2027-03-14', venue: 'The O2', city: 'London, UK', url: 'bit', time: '19:30' },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].time, '19:30');
  assert.equal(out[0].venue, 'The O2 Arena');
  assert.deepEqual(out[0].sources.sort(), ['bandsintown', 'ticketmaster']);
  assert.equal(out[0].confidence, 'confirmed');
});

test('prefers an ISO country code over a country name when merging', () => {
  const out = mergeEvents([
    { ...base, source: 'bandsintown', date: '2027-04-02', venue: 'Annexet', city: 'Stockholm', country: 'Sweden', url: '1' },
    { ...base, source: 'eventim', date: '2027-04-02', venue: 'Annexet Stockholm', city: 'Stockholm', country: 'SE', url: '2' },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].country, 'SE');
});

test('local and English city names match', () => {
  assert.equal(cityKey('München'), cityKey('Munich'));
  assert.equal(cityKey('Wien'), cityKey('Vienna'));
  assert.equal(cityKey('Den Haag'), cityKey('The Hague'));
  assert.equal(cityKey("'s-Gravenhage"), cityKey('The Hague'));
  assert.equal(cityKey('Göteborg, Sweden'), cityKey('Gothenburg'));
  assert.equal(cityKey('Frankfurt am Main'), cityKey('Frankfurt'));
});

test('merges the same show listed under local and English city names', () => {
  const out = mergeEvents([
    { ...base, source: 'ticketmaster', date: '2027-05-10', venue: 'Olympiahalle München', city: 'München', country: 'DE', url: '1' },
    { ...base, source: 'bandsintown', date: '2027-05-10', venue: 'Olympiahalle', city: 'Munich', country: 'Germany', url: '2' },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].country, 'DE');
});

test('should NOT merge different cities with similar names', () => {
  assert.notEqual(cityKey('Münster'), cityKey('Munich'));
  assert.notEqual(cityKey('Wien'), cityKey('Venice'));
  assert.notEqual(cityKey('Frankfurt (Oder)'), cityKey('Frankfurt'));
  const out = mergeEvents([
    { ...base, source: 'a', date: '2027-05-10', venue: 'Halle', city: 'Münster', url: '1' },
    { ...base, source: 'b', date: '2027-05-10', venue: 'Halle', city: 'München', url: '2' },
  ]);
  assert.equal(out.length, 2);
});

test('country names become ISO codes', () => {
  assert.equal(countryCode('United Kingdom'), 'GB');
  assert.equal(countryCode('UK'), 'GB');
  assert.equal(countryCode('Sweden'), 'SE');
  assert.equal(countryCode('Deutschland'), 'DE');
  assert.equal(countryCode('se'), 'SE');
  assert.equal(countryCode('Narnia'), 'Narnia');
  assert.equal(countryCode(null), null);
});

test('keeps different venues in the same city on the same day separate', () => {
  const out = mergeEvents([
    { ...base, source: 'a', date: '2027-03-14', venue: 'The O2 Arena', city: 'London', url: '1' },
    { ...base, source: 'b', date: '2027-03-14', venue: 'O2 Academy Brixton', city: 'London', url: '2' },
  ]);
  assert.equal(out.length, 2);
  assert.ok(out.every((e) => e.confidence === 'single-source'));
});

test('sorts by date and puts on-sale, cheapest offers first', () => {
  const out = mergeEvents([
    { ...base, source: 'a', date: '2027-05-01', venue: 'V', city: 'C', url: '1' },
    { ...base, source: 'b', date: '2027-04-01', venue: 'W', city: 'C', url: '2', status: 'soldout' },
    { ...base, source: 'c', date: '2027-04-01', venue: 'W', city: 'C', url: '3', priceMin: 20 },
  ]);
  assert.deepEqual(out.map((e) => e.date), ['2027-04-01', '2027-05-01']);
  assert.deepEqual(out[0].offers.map((o) => o.source), ['c', 'b']);
});
