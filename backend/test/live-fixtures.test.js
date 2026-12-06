// Real responses recorded on 2026-12-06 (trimmed). If an API changes shape,
// these tests show which field moved. Note: fontainesdc.bsky.social is a fan
// account, which is why the scan only follows accounts MusicBrainz lists as official.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { artistLinks, resetForTests } from '../src/musicbrainz.js';
import { bluesky } from '../src/social/sources.js';

const load = (f) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8'));

test('MusicBrainz (recorded): name search then url-rels gives homepage and social handles', async () => {
  resetForTests({ retryMs: 0 });
  const rec = load('musicbrainz-fontaines.json');
  const fetchImpl = async (url) => ({ ok: true, status: 200, json: async () => rec[url] });
  const links = await artistLinks('Fontaines D.C.', null, { fetchImpl, ua: 'test' });
  assert.deepEqual(links, { homepage: 'https://fontainesdc.com/', instagram: 'fontainesband', x: 'fontainesdublin', bluesky: null, facebook: 'fontainesband' });
});

test('MusicBrainz retries a 503 "server busy" before giving up', async () => {
  resetForTests({ retryMs: 0 });
  const rec = load('musicbrainz-fontaines.json');
  let busy = 2;
  const fetchImpl = async (url) => (busy-- > 0
    ? { ok: false, status: 503, json: async () => ({}) }
    : { ok: true, status: 200, json: async () => rec[url] });
  assert.equal((await artistLinks('Fontaines D.C.', null, { fetchImpl, ua: 'test' })).homepage, 'https://fontainesdc.com/');
  resetForTests({ retryMs: 0 });
  const always = async () => ({ ok: false, status: 503, json: async () => ({}) });
  await assert.rejects(artistLinks('Fontaines D.C.', null, { fetchImpl: always, ua: 'test' }), /musicbrainz 503/);
});

test('Bluesky (recorded): drops reposts, keeps image-only posts with their image', async () => {
  const body = load('bluesky-feed.json');
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => body });
  const posts = await bluesky.fetchPosts('fontainesdc.bsky.social', { fetchImpl });
  assert.equal(posts.length, 2); // the repost is gone
  const img = posts.find((p) => p.imageUrl);
  assert.match(img.imageUrl, /^https:\/\/cdn\.bsky\.app\/img\/feed_fullsize\//);
  assert.ok(posts.some((p) => p.text === '#London see you soon.'));
  assert.ok(posts.every((p) => p.url.startsWith('https://bsky.app/profile/fontainesdc.bsky.social/post/')));
});
