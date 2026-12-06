// The social scan: reads artists' own public posts (Instagram, X, Bluesky) through each
// platform's official API, finds tour announcements, and stores their dates for everyone.
// Run on a schedule (scripts/scan.js), not per request.
//
// Cost rules (tventy registry): each artist is checked on its weekday, and daily only while
// it's announcing; only new posts are read; a free word check skips posts that can't be
// announcements; the rest go through the Batches API (half price) to the cheap model,
// whose answers are checked for free before the strong model is asked again.
import { createHash } from 'node:crypto';
import { artistLinks, userAgent } from '../musicbrainz.js';
import { normText } from '../normalize.js';
import {
  checkRead, extractAnnouncement, looksLikeAnnouncement, parseResponse, requestParams, safeSourceUrl, UserError,
} from '../announcements.js';
import { ALL_SOURCES } from './sources.js';

const ACTIVE_DAYS = 30; // scan daily for this long after an artist last announced something
const SEEN_MAX = 20_000;
const TOUR_WORDS = /\b(tour|tickets?|on sale|presale|live dates|shows|concerts?|festival|konzert\w*|tournee|billets?|entradas|biljett\w*)\b/;

export function isDue(key, record, now = new Date()) {
  if (!record?.lastScan) return true;
  if (record.lastFound && now - new Date(record.lastFound) < ACTIVE_DAYS * 864e5) return true;
  const weekday = parseInt(createHash('sha1').update(key).digest('hex').slice(0, 8), 16) % 7;
  return now.getUTCDay() === weekday;
}

/**
 * artists: [{ name, spotifyId? }]
 * state: plain object persisted by the caller ({ artists: {}, seen: [] })
 * Returns a report: { scanned, posts, skippedFree, queued, readDirect, stored, errors }
 */
export async function runScan({ artists, env, client, fetchImpl = fetch, store, batcher, state, now = new Date(), sources = ALL_SOURCES }) {
  const today = now.toISOString().slice(0, 10);
  const report = { scanned: 0, posts: 0, skippedFree: 0, queued: 0, readDirect: 0, stored: 0, collected: 0, errors: [] };
  state.artists ??= {};
  state.seen ??= [];
  const seen = new Set(state.seen);
  const useBatch = Boolean(batcher) && env.CLAUDE_BATCH !== '0';

  const save = (artist, answer, post, platform) => {
    if (!answer.isAnnouncement) return;
    if (answer.artist && !sameArtist(answer.artist, artist.name)) return; // a post about someone else
    const added = store.add(artist.name, answer.events, { sourceUrl: safeSourceUrl(post.url), origin: platform });
    if (added) {
      report.stored += added;
      state.artists[normText(artist.name)].lastFound = now.toISOString();
    }
  };

  // 1. Answers from last run's batch. A cheap read that fails the free checks is read again directly.
  if (useBatch) {
    for (const { meta, response } of await batcher.collect(client)) {
      report.collected++;
      const artist = { name: meta.artist };
      state.artists[normText(meta.artist)] ??= {};
      try {
        let answer = parseResponse(response, today);
        if (checkRead(answer, meta.text)) answer = await readDirect(meta, env, client, today, report);
        save(artist, answer, meta, meta.platform);
        if (!answer.isAnnouncement && meta.imageUrl && env.SOCIAL_READ_IMAGES === '1') {
          save(artist, await readDirect(meta, env, client, today, report, { image: true }), meta, meta.platform);
        }
      } catch (e) {
        if (!(e instanceof UserError)) report.errors.push(`${meta.platform} ${meta.postId}: ${e.message}`);
      }
    }
  }

  // 2. New posts from artists due today.
  for (const artist of artists) {
    const key = normText(artist.name);
    const record = (state.artists[key] ??= {});
    if (!isDue(key, record, now)) continue;
    report.scanned++;
    record.lastScan = now.toISOString();

    let links;
    try {
      links = await artistLinks(artist.name, artist.spotifyId, { fetchImpl, ua: userAgent(env) });
    } catch (e) {
      report.errors.push(`${artist.name} links: ${e.message}`);
      continue;
    }
    if (!links) continue;

    for (const src of sources) {
      const handle = links[src.name];
      if (!handle || !src.isEnabled(env)) continue;
      record[src.name] ??= {};
      let posts;
      try {
        posts = await src.fetchPosts(handle, { env, fetchImpl, state: record[src.name] });
      } catch (e) {
        report.errors.push(`${artist.name} ${src.name}: ${e.message}`);
        continue;
      }
      for (const post of posts) {
        const seenKey = `${src.name}:${post.id}`;
        if (seen.has(seenKey)) continue;
        seen.add(seenKey);
        report.posts++;
        const textHit = looksLikeAnnouncement(post.text);
        const imageHit = post.imageUrl && env.SOCIAL_READ_IMAGES === '1' && TOUR_WORDS.test(normText(post.text));
        if (!textHit && !imageHit) { report.skippedFree++; continue; }

        const meta = { platform: src.name, postId: post.id, artist: artist.name, text: post.text, url: post.url,
          imageUrl: post.imageUrl ?? null };
        if (!textHit) {
          // Caption mentions a tour but has no dates: the flyer image may hold them.
          try { save(artist, await readDirect(meta, env, client, today, report, { image: true }), post, src.name); } catch (e) {
            if (!(e instanceof UserError)) report.errors.push(`${src.name} ${post.id}: ${e.message}`);
          }
        } else if (useBatch) {
          const params = requestParams({ text: post.text, artist: artist.name }, { cheap: true, forBatch: true, today, env });
          if (batcher.queue(seenKey, params, meta)) report.queued++;
        } else {
          try {
            save(artist, await extractAnnouncement({ text: post.text, artist: artist.name }, env, { client, today }), post, src.name);
          } catch (e) {
            if (!(e instanceof UserError)) report.errors.push(`${src.name} ${post.id}: ${e.message}`);
          }
        }
      }
    }
  }

  // 3. Send this run's batch; keep the seen list bounded.
  if (useBatch) await batcher.flush(client);
  state.seen = [...seen].slice(-SEEN_MAX);
  return report;
}

// A direct read by the strong model (text, or the post's image when there is one).
async function readDirect(meta, env, client, today, report, { image = false } = {}) {
  report.readDirect++;
  const input = image && meta.imageUrl
    ? { text: meta.text, imageUrl: meta.imageUrl, artist: meta.artist }
    : { text: meta.text, artist: meta.artist };
  const response = await client.beta.messages.create(requestParams(input, { cheap: false, today, env }));
  return parseResponse(response, today);
}

function sameArtist(a, b) {
  const x = normText(a);
  const y = normText(b);
  return x === y || x.includes(y) || y.includes(x);
}
