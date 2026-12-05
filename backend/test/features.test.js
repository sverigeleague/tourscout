import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as spotify from '../src/spotify.js';
import { pickAttraction } from '../src/providers/ticketmaster.js';
import { extractAnnouncement, createStore, UserError, safeTicketUrl, safeSourceUrl } from '../src/announcements.js';
import * as announcement from '../src/providers/announcement.js';
import { isAllowed } from '../src/robots.js';
import * as website from '../src/providers/website.js';
import { mergeEvents } from '../src/dedupe.js';

const json = (body, { status = 200, headers = {} } = {}) => ({
  ok: status < 400, status, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
});

// ---------- Spotify ----------

test('spotify: gets a token once, then maps artists with a small thumbnail', async () => {
  spotify.resetTokenForTests();
  const calls = [];
  const f = async (url, opts = {}) => {
    calls.push({ url, opts });
    if (url.includes('accounts.spotify.com')) return json({ access_token: 'T', expires_in: 3600 });
    return json({ artists: { items: [{
      id: 'abc', name: 'Ella Langley', genres: ['country'], followers: { total: 5 },
      images: [{ url: 'big', width: 640 }, { url: 'mid', width: 320 }, { url: 'small', width: 160 }, { url: 'tiny', width: 32 }],
      external_urls: { spotify: 'https://open.spotify.com/artist/abc' },
    }] } });
  };
  const env = { SPOTIFY_CLIENT_ID: 'id', SPOTIFY_CLIENT_SECRET: 'secret' };
  const a = await spotify.searchArtists('ella', env, { fetchImpl: f });
  await spotify.searchArtists('ella l', env, { fetchImpl: f });
  assert.equal(calls.filter((c) => c.url.includes('accounts.spotify.com')).length, 1);
  assert.equal(calls[0].opts.headers.Authorization, `Basic ${Buffer.from('id:secret').toString('base64')}`);
  assert.equal(calls[1].opts.headers.Authorization, 'Bearer T');
  assert.deepEqual(a[0], { spotifyId: 'abc', name: 'Ella Langley', image: 'small', genres: ['country'], followers: 5,
    spotifyUrl: 'https://open.spotify.com/artist/abc' });
});

test('ticketmaster: with a Spotify ID, picks the attraction linked to it', () => {
  const attrs = [
    { id: 'A', name: 'Ella Langley' },
    { id: 'B', name: 'Ella Langley', externalLinks: { spotify: [{ url: 'https://open.spotify.com/artist/xyz' }] } },
  ];
  assert.equal(pickAttraction(attrs, 'Ella Langley', 'xyz').id, 'B');
  assert.equal(pickAttraction(attrs, 'Ella Langley', null).id, 'A');
});

test('ticketmaster: with a Spotify ID, never falls back to a different name', () => {
  const attrs = [{ id: 'T', name: 'Ella Langley Tribute' }];
  assert.equal(pickAttraction(attrs, 'Ella Langley', 'xyz'), null);
  assert.equal(pickAttraction(attrs, 'Ella Langley', null).id, 'T', 'old behaviour without an ID');
});

// ---------- Announcements ----------

function fakeClient(reply, { stop = 'end_turn' } = {}) {
  const calls = [];
  return {
    calls,
    beta: { messages: { create: async (req) => {
      calls.push(req);
      return { stop_reason: stop, content: [{ type: 'text', text: JSON.stringify(reply) }] };
    } } },
  };
}

test('announcement: sends the post to Claude with a JSON schema and cleans the answer', async () => {
  const client = fakeClient({ is_announcement: true, artist: 'Ella Langley', events: [
    { date: '2027-06-12', time: '20:00', venue: 'Pustervik', city: 'Gothenburg', country: 'SE', ticket_url: 'https://www.ticketmaster.se/event/1', title: null },
    { date: '2026-01-01', time: null, venue: 'Old', city: 'Oslo', country: 'NO', ticket_url: null, title: null },
    { date: '2027-06-14', time: '8pm', venue: null, city: 'Oslo', country: null, ticket_url: 'link in bio', title: null },
  ] });
  const out = await extractAnnouncement(
    { text: 'EUROPE! 12/6 Gothenburg, 14/6 Oslo', image: { mediaType: 'image/png', data: 'AAAA' } },
    {}, { client, today: '2026-12-05' },
  );
  const req = client.calls[0];
  assert.equal(req.model, 'claude-opus-5-5');
  assert.equal(req.output_config.format.type, 'json_schema');
  assert.deepEqual(req.fallbacks, 'default');
  assert.equal(req.messages[0].content[0].type, 'image');
  assert.match(req.messages[0].content[1].text, /Today's date: 2026-12-05/);
  assert.match(req.messages[0].content[1].text, /<post>\nEUROPE!/);
  assert.equal(out.events.length, 2, 'past date dropped');
  assert.equal(out.events[1].time, null, 'bad time dropped');
  assert.equal(out.events[1].ticketUrl, null, 'non-URL dropped');
  assert.equal(out.events[0].ticketUrl, 'https://www.ticketmaster.se/event/1');
  assert.equal(out.isAnnouncement, true);
});

test('announcement: a refusal or an empty post is a user error', async () => {
  await assert.rejects(extractAnnouncement({ text: 'x' }, {}, { client: fakeClient({}, { stop: 'refusal' }) }), UserError);
  await assert.rejects(extractAnnouncement({}, {}, { client: fakeClient({}) }), UserError);
  await assert.rejects(extractAnnouncement({ image: { mediaType: 'image/tiff', data: 'A' } }, {}, { client: fakeClient({}) }), UserError);
});

test('announcement: not an announcement when no dates come back', async () => {
  const out = await extractAnnouncement({ text: 'new single out now' }, {},
    { client: fakeClient({ is_announcement: true, artist: 'X', events: [] }), today: '2026-12-05' });
  assert.equal(out.isAnnouncement, false);
});

test('announcement store: skips duplicates and serves dates as raw events that merge', async () => {
  const store = createStore(null);
  const e = { date: '2027-03-14', time: null, venue: 'The O2', city: 'London', country: 'GB', ticketUrl: null, title: null };
  assert.equal(store.add('Ella Langley', [e], { sourceUrl: 'https://instagram.com/p/1' }), 1);
  assert.equal(store.add('ella langley', [e]), 0);
  announcement.useStore(store);
  const raw = await announcement.fetchEvents('Ella Langley');
  assert.equal(raw[0].url, 'https://instagram.com/p/1');
  const merged = mergeEvents([
    ...raw.map((r) => ({ ...r })),
    { ...raw[0], source: 'ticketmaster', venue: 'The O2 Arena', url: 'tm' },
  ]);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].sources.sort(), ['announcement', 'ticketmaster']);
});

test('announcement links: only known ticket sellers and social sites survive', () => {
  assert.equal(safeTicketUrl('https://www.ticketmaster.de/event/x'), 'https://www.ticketmaster.de/event/x');
  assert.equal(safeTicketUrl('https://dice.fm/event/abc'), 'https://dice.fm/event/abc');
  assert.equal(safeTicketUrl('https://ticketmaster-tickets-cheap.example/x'), null);
  assert.equal(safeTicketUrl('https://evil.example/?ticketmaster.com'), null);
  assert.equal(safeTicketUrl('https://notdice.fm/x'), null);
  assert.equal(safeTicketUrl('https://ticketmaster.evil.example/x'), null);
  assert.equal(safeTicketUrl('https://www.eventim.co.uk/event/1'), 'https://www.eventim.co.uk/event/1');
  assert.equal(safeTicketUrl('https://www.seetickets.com/event/1'), 'https://www.seetickets.com/event/1');
  assert.equal(safeTicketUrl('javascript:alert(1)'), null);
  assert.equal(safeSourceUrl('https://www.instagram.com/p/abc/'), 'https://www.instagram.com/p/abc/');
  assert.equal(safeSourceUrl('https://instagram.com.evil.example/p/abc'), null);
});

// ---------- robots.txt ----------

test('robots: longest match wins, Allow wins ties, our own group beats *', () => {
  const txt = `
User-agent: *
Disallow: /private
Allow: /private/tour
Disallow: /*.pdf$

User-agent: BadBot
Disallow: /
`;
  assert.equal(isAllowed(txt, '/tour'), true);
  assert.equal(isAllowed(txt, '/private/x'), false);
  assert.equal(isAllowed(txt, '/private/tour'), true);
  assert.equal(isAllowed(txt, '/flyer.pdf'), false);
  assert.equal(isAllowed(txt, '/flyer.pdf?x'), true);
  assert.equal(isAllowed('User-agent: tourscout\nDisallow: /\n\nUser-agent: *\nAllow: /', '/'), false);
  assert.equal(isAllowed('User-agent: *\nDisallow:', '/anything'), true);
  assert.equal(isAllowed('', '/anything'), true);
});

// ---------- website tour pages ----------

const ldPage = (items) => `<html><head><script type="application/ld+json">${JSON.stringify(items)}</script></head></html>`;
const ldEvent = (extra = {}) => ({
  '@context': 'https://schema.org', '@type': 'MusicEvent', name: 'Ella Langley', startDate: '2027-06-12T20:00:00+02:00',
  location: { '@type': 'Place', name: 'Pustervik', address: { '@type': 'PostalAddress', addressLocality: 'Göteborg', addressCountry: 'SE' } },
  offers: { '@type': 'Offer', url: 'https://tix.example/1', availability: 'https://schema.org/InStock', price: '350', priceCurrency: 'SEK' },
  performer: [{ '@type': 'MusicGroup', name: 'Ella Langley' }],
  ...extra,
});

test('website: reads schema.org events from JSON-LD, including @graph and statuses', () => {
  const html = ldPage({ '@graph': [
    { '@type': 'WebSite', name: 'x' },
    ldEvent(),
    ldEvent({ startDate: '2027-06-14', eventStatus: 'https://schema.org/EventCancelled', location: { name: 'Rockefeller', address: 'Oslo' } }),
    ldEvent({ startDate: '2027-06-16', offers: [{ availability: 'SoldOut' }], name: 'Roskilde Festival' }),
    { '@type': 'MusicEvent', name: 'no date' },
  ] }) + '<script type="application/ld+json">{not json</script>';
  const out = website.eventsFromHtml(html, 'https://ella.example/tour', 'Ella Langley');
  assert.equal(out.length, 3);
  assert.deepEqual(
    { date: out[0].date, time: out[0].time, venue: out[0].venue, city: out[0].city, country: out[0].country,
      url: out[0].url, status: out[0].status, priceMin: out[0].priceMin, currency: out[0].currency, title: out[0].title },
    { date: '2027-06-12', time: '20:00', venue: 'Pustervik', city: 'Göteborg', country: 'SE',
      url: 'https://tix.example/1', status: 'onsale', priceMin: 350, currency: 'SEK', title: null },
  );
  assert.equal(out[1].status, 'cancelled');
  assert.equal(out[1].city, 'Oslo');
  assert.equal(out[2].status, 'soldout');
  assert.equal(out[2].title, 'Roskilde Festival');
});

test('website: finds same-site tour links in several languages', () => {
  const html = `<a href="/about">About</a><a href="/live">Live</a><a href="https://shop.other.com/tour">Tour</a>
    <a href="konzerte/">Konzerte</a><a href="/news"><span>Tour dates</span></a>`;
  assert.deepEqual(website.tourLinks(html, 'https://www.ella.example/'), [
    'https://www.ella.example/live', 'https://www.ella.example/konzerte/', 'https://www.ella.example/news',
  ]);
});

beforeEach(() => website.resetForTests());

test('website: Spotify ID -> MusicBrainz -> homepage -> tour page, skipping paths robots.txt disallows', async () => {
  const fetched = [];
  const f = async (url) => {
    fetched.push(url);
    const u = new URL(url);
    if (u.pathname === '/ws/2/url') {
      assert.equal(u.searchParams.get('resource'), 'https://open.spotify.com/artist/sp1');
      return json({ relations: [{ type: 'free streaming', artist: { id: 'mb-1', name: 'Ella Langley' } }] });
    }
    if (u.pathname === '/ws/2/artist/mb-1') {
      return json({ relations: [
        { type: 'official homepage', ended: true, url: { resource: 'https://old.example/' } },
        { type: 'official homepage', url: { resource: 'https://ella.example/' } },
      ] });
    }
    if (url === 'https://ella.example/robots.txt') return json('User-agent: *\nDisallow: /private', { headers: { 'content-type': 'text/plain' } });
    if (url === 'https://ella.example/') return json('<a href="/private/tour">Tour</a><a href="/live">Live</a>', { headers: { 'content-type': 'text/html' } });
    if (url === 'https://ella.example/live') return json(ldPage([ldEvent()]), { headers: { 'content-type': 'text/html' } });
    return json('', { status: 404 });
  };
  const env = { WEBSITE_TOUR_PAGES: '1', MUSICBRAINZ_CONTACT: 'ops@tourscout.example' };
  const out = await website.fetchEvents('Ella Langley', env, { fetchImpl: f, spotifyId: 'sp1' });
  assert.equal(out.length, 1);
  assert.equal(out[0].source, 'website');
  assert.ok(!fetched.includes('https://ella.example/private/tour'), 'disallowed page not fetched');
});

test('website: without a Spotify ID, only an exact, top-scoring MusicBrainz name match is used', async () => {
  const f = async (url) => {
    const u = new URL(url);
    if (u.pathname === '/ws/2/artist') return json({ artists: [{ id: 'x', name: 'Ella Langley Band', score: 100 }, { id: 'y', name: 'Ella Langley', score: 60 }] });
    throw new Error(`unexpected ${url}`);
  };
  const out = await website.fetchEvents('Ella Langley', { WEBSITE_TOUR_PAGES: '1', MUSICBRAINZ_CONTACT: 'c' }, { fetchImpl: f });
  assert.deepEqual(out, []);
});
