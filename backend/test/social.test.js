import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkRead, clearReadCacheForTests, createStore, extractAnnouncement, looksLikeAnnouncement, requestParams,
} from '../src/announcements.js';
import { createBatcher } from '../src/claudeBatch.js';
import { parseLinks, resetForTests as resetMb } from '../src/musicbrainz.js';
import { bluesky, instagram, x } from '../src/social/sources.js';
import { isDue, runScan } from '../src/social/scan.js';
import * as announcement from '../src/providers/announcement.js';

const TODAY = '2026-12-06';
const res = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const answer = (events, extra = {}) => ({
  stop_reason: 'end_turn',
  content: [{ type: 'text', text: JSON.stringify({ is_announcement: events.length > 0, artist: 'Ella Langley', events, ...extra }) }],
});
const ev = (date, city, venue = null) => ({ date, time: null, venue, city, country: null, ticket_url: null, title: null });

function fakeClient({ cheap, strong } = {}) {
  const calls = { cheap: [], strong: [] };
  return {
    calls,
    messages: { create: async (req) => { calls.cheap.push(req); return cheap(req); } },
    beta: { messages: { create: async (req) => { calls.strong.push(req); return strong(req); } } },
  };
}

beforeEach(() => { clearReadCacheForTests(); resetMb(); });

// ---------- free checks ----------

test('free pre-check: only posts with tour words and something date-like', () => {
  assert.ok(looksLikeAnnouncement('EUROPE TOUR 2027! 12/6 Göteborg, 14/6 Oslo. Tickets Friday'));
  assert.ok(looksLikeAnnouncement('Live in Berlin, March 3rd. Tickets on sale now'));
  assert.ok(looksLikeAnnouncement('Konzerte im Mai: Hamburg, Köln'));
  assert.ok(!looksLikeAnnouncement('New single out now on all platforms'));
  assert.ok(!looksLikeAnnouncement('Thank you London, what a night 🖤'));
});

test('checks on a cheap read: day numbers and places must be in the post', () => {
  const post = 'EUROPE TOUR! 12/6 Pustervik, Göteborg + 14/6 Rockefeller, Oslo. Tickets Friday';
  assert.equal(checkRead({ events: [{ ...ev('2027-06-12', 'Göteborg', 'Pustervik') }, { ...ev('2027-06-14', 'Oslo') }] }, post), null);
  assert.match(checkRead({ events: [ev('2027-06-13', 'Oslo')] }, post), /day 13/);
  assert.match(checkRead({ events: [ev('2027-06-12', 'Malmö')] }, post), /city/);
  assert.match(checkRead({ events: [] }, post), /no dates/);
  assert.equal(checkRead({ events: [] }, 'new single out now'), null);
});

// ---------- the cascade ----------

test('cascade: a cheap read that passes the checks is used, with no strong call', async () => {
  const client = fakeClient({ cheap: () => answer([ev('2027-06-12', 'Göteborg', 'Pustervik')]) });
  const out = await extractAnnouncement({ text: 'Tour! 12/6 Pustervik, Göteborg' }, {}, { client, today: TODAY });
  assert.equal(out.model, 'cheap');
  assert.equal(client.calls.strong.length, 0);
  const req = client.calls.cheap[0];
  assert.equal(req.model, 'claude-haiku-5-5');
  assert.deepEqual(req.thinking, { type: 'disabled' });
  assert.equal(req.output_config.effort, 'low');
  assert.equal(req.fallbacks, undefined, 'Haiku has no server-side fallback');
});

test('cascade: a cheap read that fails a check goes to the strong model', async () => {
  const client = fakeClient({
    cheap: () => answer([ev('2027-06-13', 'Göteborg')]), // wrong day
    strong: () => answer([ev('2027-06-12', 'Göteborg')]),
  });
  const out = await extractAnnouncement({ text: 'Tour! 12/6 Göteborg' }, {}, { client, today: TODAY });
  assert.equal(out.model, 'strong');
  assert.equal(out.events[0].date, '2027-06-12');
  assert.equal(client.calls.strong[0].model, 'claude-opus-5-5');
  assert.equal(client.calls.strong[0].fallbacks, 'default');
});

test('cascade: screenshots skip the cheap model; the same post is never read twice', async () => {
  const client = fakeClient({ strong: () => answer([ev('2027-06-12', 'Oslo')]) });
  const input = { image: { mediaType: 'image/png', data: 'AAAA' } };
  await extractAnnouncement(input, {}, { client, today: TODAY });
  await extractAnnouncement(input, {}, { client, today: TODAY });
  assert.equal(client.calls.cheap.length, 0);
  assert.equal(client.calls.strong.length, 1);
});

test('batch params leave out server-side fallback', () => {
  const p = requestParams({ text: 'x' }, { cheap: false, forBatch: true, today: TODAY });
  assert.equal(p.fallbacks, undefined);
  assert.equal(p.betas, undefined);
});

// ---------- batch helper ----------

test('batcher: queues once, sends one batch, collects successes and forgets failures', async () => {
  const b = createBatcher(null);
  assert.ok(b.queue('instagram:1', { a: 1 }, { n: 1 }));
  assert.ok(!b.queue('instagram:1', { a: 1 }), 'no duplicate in the queue');
  b.queue('instagram:2', { a: 2 }, { n: 2 });
  const created = [];
  const client = { messages: { batches: {
    create: async (req) => { created.push(req); return { id: 'batch_1' }; },
    retrieve: async () => ({ processing_status: 'ended' }),
    results: async () => [
      { custom_id: 'instagram_1', result: { type: 'succeeded', message: { ok: 1 } } },
      { custom_id: 'instagram_2', result: { type: 'errored' } },
    ],
  } } };
  assert.deepEqual(await b.flush(client), ['batch_1']);
  assert.equal(created[0].requests.length, 2);
  assert.ok(b.isPending('instagram:1'));
  const got = await b.collect(client);
  assert.deepEqual(got, [{ id: 'instagram_1', meta: { n: 1 }, response: { ok: 1 } }]);
  assert.ok(!b.isPending('instagram:2'), 'failed request forgotten, so it is read directly next time');
});

// ---------- MusicBrainz links ----------

test('musicbrainz: picks homepage and social handles, skipping ended links', () => {
  const links = parseLinks({ relations: [
    { type: 'official homepage', url: { resource: 'https://ella.example/' } },
    { type: 'social network', url: { resource: 'https://www.instagram.com/ellalangley/' } },
    { type: 'social network', ended: true, url: { resource: 'https://twitter.com/oldhandle' } },
    { type: 'social network', url: { resource: 'https://x.com/ellalangley' } },
    { type: 'social network', url: { resource: 'https://bsky.app/profile/ella.bsky.social' } },
    { type: 'social network', url: { resource: 'https://www.facebook.com/ellalangleymusic' } },
  ] });
  assert.deepEqual(links, { homepage: 'https://ella.example/', instagram: 'ellalangley', x: 'ellalangley',
    bluesky: 'ella.bsky.social', facebook: 'ellalangleymusic' });
});

// ---------- platform readers ----------

test('bluesky: maps posts and drops reposts', async () => {
  const f = async (url) => {
    assert.match(url, /actor=ella\.bsky\.social/);
    return res({ feed: [
      { post: { uri: 'at://did:plc:1/app.bsky.feed.post/3abc', author: { handle: 'ella.bsky.social' }, record: { text: 'Tour!', createdAt: '2026-12-01T10:00:00Z' } } },
      { reason: { $type: 'repost' }, post: { uri: 'at://x/app.bsky.feed.post/9', author: { handle: 'other' }, record: { text: 'x' } } },
    ] });
  };
  const posts = await bluesky.fetchPosts('ella.bsky.social', { fetchImpl: f });
  assert.deepEqual(posts, [{ id: 'at://did:plc:1/app.bsky.feed.post/3abc', text: 'Tour!',
    url: 'https://bsky.app/profile/ella.bsky.social/post/3abc', at: '2026-12-01T10:00:00Z' }]);
});

test('instagram: business discovery request, image posts offer their image, personal accounts give nothing', async () => {
  const env = { META_IG_USER_ID: '1789', META_ACCESS_TOKEN: 'T', META_GRAPH_VERSION: 'v24.0' };
  const f = async (url) => {
    const u = new URL(url);
    assert.equal(u.pathname, '/v24.0/1789');
    assert.match(u.searchParams.get('fields'), /^business_discovery\.username\(ellalangley\)\{media\.limit\(25\)/);
    return res({ business_discovery: { media: { data: [
      { id: 'm1', caption: 'EUROPE TOUR', timestamp: '2026-12-01T10:00:00+0000', permalink: 'https://www.instagram.com/p/m1/', media_type: 'IMAGE', media_url: 'https://cdn.example/m1.jpg' },
      { id: 'm2', caption: 'clip', permalink: 'https://www.instagram.com/p/m2/', media_type: 'VIDEO', media_url: 'https://cdn.example/m2.mp4' },
    ] } } });
  };
  const posts = await instagram.fetchPosts('ellalangley', { env, fetchImpl: f });
  assert.equal(posts[0].imageUrl, 'https://cdn.example/m1.jpg');
  assert.equal(posts[1].imageUrl, null);
  const personal = async () => res({ error: { message: 'Cannot query users who are not business or creator accounts' } }, 400);
  assert.deepEqual(await instagram.fetchPosts('someone', { env, fetchImpl: personal }), []);
});

test('x: looks up the user once, then asks only for posts newer than the last seen', async () => {
  const urls = [];
  const f = async (url) => {
    urls.push(url);
    if (url.includes('/users/by/username/')) return res({ data: { id: '42' } });
    return res({ data: [{ id: '200', text: 'Tour!', created_at: '2026-12-01T10:00:00Z' }], meta: { newest_id: '200' } });
  };
  const state = {};
  const env = { X_BEARER_TOKEN: 'B' };
  const posts = await x.fetchPosts('ellalangley', { env, fetchImpl: f, state });
  assert.equal(posts[0].url, 'https://x.com/ellalangley/status/200');
  await x.fetchPosts('ellalangley', { env, fetchImpl: f, state });
  assert.equal(urls.filter((u) => u.includes('/users/by/')).length, 1);
  assert.equal(new URL(urls.at(-1)).searchParams.get('since_id'), '200');
});

// ---------- schedule + scan ----------

test('schedule: new artists and recently active ones daily, the rest once a week', () => {
  const now = new Date('2026-12-06T06:00:00Z');
  assert.equal(isDue('a', null, now), true);
  assert.equal(isDue('a', { lastScan: '2026-12-05', lastFound: '2026-11-20' }, now), true);
  const days = new Set();
  for (let d = 0; d < 7; d++) {
    const day = new Date(now.getTime() + d * 864e5);
    if (isDue('some artist', { lastScan: '2026-12-01' }, day)) days.add(d);
  }
  assert.equal(days.size, 1, 'exactly one day a week');
});

function scanFetch() {
  return async (url) => {
    const u = new URL(url);
    if (u.hostname === 'musicbrainz.org' && u.pathname === '/ws/2/url') return res({ relations: [{ artist: { id: 'mb1' } }] });
    if (u.hostname === 'musicbrainz.org') return res({ relations: [
      { type: 'social network', url: { resource: 'https://www.instagram.com/ellalangley/' } },
    ] });
    if (u.hostname === 'graph.facebook.com') return res({ business_discovery: { media: { data: [
      { id: 'p1', caption: 'EUROPE TOUR 2027! 12/6 Pustervik, Göteborg. Tickets Friday', permalink: 'https://www.instagram.com/p/p1/', media_type: 'IMAGE', media_url: 'https://cdn.example/p1.jpg' },
      { id: 'p2', caption: 'New single out now', permalink: 'https://www.instagram.com/p/p2/', media_type: 'IMAGE' },
    ] } } });
    throw new Error(`unexpected ${url}`);
  };
}

test('scan (batch): skips non-announcements for free, queues the rest, stores dates when the batch returns', async () => {
  const env = { MUSICBRAINZ_CONTACT: 'ops@example', META_IG_USER_ID: '1', META_ACCESS_TOKEN: 'T' };
  const store = createStore(null);
  const batcher = createBatcher(null);
  const sent = [];
  const client = {
    messages: { batches: {
      create: async (req) => { sent.push(...req.requests); return { id: 'b1' }; },
      retrieve: async () => ({ processing_status: 'ended' }),
      results: async () => sent.map((r) => ({ custom_id: r.custom_id, result: { type: 'succeeded',
        message: answer([ev('2027-06-12', 'Göteborg', 'Pustervik')]) } })),
    } },
    beta: { messages: { create: async () => { throw new Error('strong model should not be needed'); } } },
  };
  const state = {};
  const artists = [{ name: 'Ella Langley', spotifyId: 'sp1' }];
  const now = new Date('2026-12-06T06:00:00Z');

  const r1 = await runScan({ artists, env, client, fetchImpl: scanFetch(), store, batcher, state, now });
  assert.deepEqual({ posts: r1.posts, skippedFree: r1.skippedFree, queued: r1.queued, stored: r1.stored },
    { posts: 2, skippedFree: 1, queued: 1, stored: 0 });
  assert.equal(sent[0].params.model, 'claude-haiku-5-5');

  const r2 = await runScan({ artists, env, client, fetchImpl: scanFetch(), store, batcher, state, now });
  assert.equal(r2.collected, 1);
  assert.equal(r2.stored, 1);
  assert.equal(r2.posts, 0, 'already-seen posts are not read again');
  announcement.useStore(store);
  const raw = await announcement.fetchEvents('Ella Langley');
  assert.equal(raw[0].source, 'instagram');
  assert.equal(raw[0].url, 'https://www.instagram.com/p/p1/');
});

test('scan (direct, no batch): reads straight away through the cascade', async () => {
  const env = { MUSICBRAINZ_CONTACT: 'ops@example', META_IG_USER_ID: '1', META_ACCESS_TOKEN: 'T' };
  const store = createStore(null);
  const client = fakeClient({ cheap: () => answer([ev('2027-06-12', 'Göteborg', 'Pustervik')]) });
  const r = await runScan({ artists: [{ name: 'Ella Langley' }], env: { ...env }, client, fetchImpl: async (url) => {
    const u = new URL(url);
    if (u.pathname === '/ws/2/artist' && !u.pathname.includes('mb1')) return res({ artists: [{ id: 'mb1', name: 'Ella Langley', score: 100 }] });
    return scanFetch()(url);
  }, store, batcher: null, state: {}, now: new Date('2026-12-06T06:00:00Z') });
  assert.equal(r.stored, 1);
  assert.equal(client.calls.cheap.length, 1);
  assert.equal(client.calls.strong.length, 0);
});
