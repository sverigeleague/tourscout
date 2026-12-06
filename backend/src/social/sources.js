// Readers for artists' own public social accounts, through each platform's official API.
// No scraping: every call here is a documented API that the platform offers for this.
// Each returns posts as { id, text, url, at, imageUrl? }, newest first.
//
// Field names come from other projects' working code, not official docs (unreachable when
// this was written): check each against a live response and add a fixture.

// ---------- Bluesky: public AppView API, free, no key ----------
export const bluesky = {
  name: 'bluesky',
  isEnabled: () => true,
  async fetchPosts(handle, { fetchImpl = fetch } = {}) {
    const url = `https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?${new URLSearchParams({
      actor: handle, limit: '30', filter: 'posts_no_replies', includePins: 'true',
    })}`;
    const res = await fetchImpl(url, { headers: { Accept: 'application/json' } });
    if (res.status === 400 || res.status === 404) return []; // unknown handle
    if (!res.ok) throw new Error(`bluesky ${res.status}`);
    const data = await res.json();
    return (data.feed ?? [])
      // No reposts; pinned posts stay (often the tour announcement).
      .filter((f) => !String(f.reason?.$type ?? '').includes('reasonRepost')
        && f.post?.author?.handle?.toLowerCase() === handle.toLowerCase())
      .map((f) => {
        const rkey = String(f.post.uri ?? '').split('/').pop();
        const embed = f.post.embed ?? {};
        const images = embed.images ?? embed.media?.images ?? [];
        const link = embed.external ?? embed.media?.external ?? null;
        // A post can be just a flyer or a link card: add alt text and the link's title so the free check sees it.
        const text = [f.post.record?.text, ...images.map((i) => i.alt), link?.title, link?.description]
          .filter(Boolean).join('\n');
        return {
          id: f.post.uri,
          text,
          url: `https://bsky.app/profile/${f.post.author.handle}/post/${rkey}`,
          at: f.post.record?.createdAt ?? f.post.indexedAt ?? null,
          ...(images[0]?.fullsize ? { imageUrl: images[0].fullsize } : {}),
        };
      });
  },
};

// ---------- Instagram: Graph API "Business Discovery" ----------
// Reads public posts of Instagram Business and Creator accounts (not personal accounts).
// Needs your own Instagram professional account linked to a Facebook Page, a Meta app
// with the right permissions (approved through App Review), and a long-lived token:
// META_IG_USER_ID, META_ACCESS_TOKEN. META_GRAPH_VERSION pins the API version (e.g. v24.0).
export const instagram = {
  name: 'instagram',
  isEnabled: (env) => Boolean(env.META_IG_USER_ID && env.META_ACCESS_TOKEN),
  async fetchPosts(username, { env, fetchImpl = fetch } = {}) {
    const version = env.META_GRAPH_VERSION ? `${env.META_GRAPH_VERSION}/` : '';
    const fields = `business_discovery.username(${username}){media.limit(25){id,caption,timestamp,permalink,media_type,media_url}}`;
    const url = `https://graph.facebook.com/${version}${env.META_IG_USER_ID}?${new URLSearchParams({
      fields, access_token: env.META_ACCESS_TOKEN,
    })}`;
    const res = await fetchImpl(url);
    if (res.status === 400) {
      // Personal accounts and unknown usernames come back as a 400 error.
      const body = await res.json().catch(() => ({}));
      if (/business|not found|cannot be found|does not exist/i.test(body?.error?.message ?? '')) return [];
      throw new Error(`instagram 400: ${body?.error?.message ?? ''}`.trim());
    }
    if (!res.ok) throw new Error(`instagram ${res.status}`);
    const data = await res.json();
    return (data.business_discovery?.media?.data ?? []).map((m) => ({
      id: m.id,
      text: m.caption ?? '',
      url: m.permalink ?? null,
      at: m.timestamp ?? null,
      // Flyers often hold the dates; only plain images are offered for an image read.
      imageUrl: m.media_type === 'IMAGE' || m.media_type === 'CAROUSEL_ALBUM' ? m.media_url ?? null : null,
    }));
  },
};

// ---------- X: API v2, pay-per-use ----------
// X bills per post read, so we ask only for posts newer than the last one we saw (since_id),
// and cache each account's user ID. X_BEARER_TOKEN is the app's bearer token.
export const x = {
  name: 'x',
  isEnabled: (env) => Boolean(env.X_BEARER_TOKEN),
  async fetchPosts(username, { env, fetchImpl = fetch, state = {} } = {}) {
    const headers = { Authorization: `Bearer ${env.X_BEARER_TOKEN}` };
    if (!state.userId) {
      const res = await fetchImpl(`https://api.x.com/2/users/by/username/${encodeURIComponent(username)}`, { headers });
      if (res.status === 404) return [];
      if (!res.ok) throw new Error(`x ${res.status}`);
      state.userId = (await res.json()).data?.id;
      if (!state.userId) return [];
    }
    const params = new URLSearchParams({ max_results: '20', exclude: 'retweets,replies', 'tweet.fields': 'created_at' });
    if (state.sinceId) params.set('since_id', state.sinceId);
    const res = await fetchImpl(`https://api.x.com/2/users/${state.userId}/tweets?${params}`, { headers });
    if (!res.ok) throw new Error(`x ${res.status}`);
    const data = await res.json();
    if (data.meta?.newest_id) state.sinceId = data.meta.newest_id;
    return (data.data ?? []).map((t) => ({
      id: t.id,
      text: t.text ?? '',
      url: `https://x.com/${username}/status/${t.id}`,
      at: t.created_at ?? null,
    }));
  },
};

export const ALL_SOURCES = [instagram, x, bluesky];
