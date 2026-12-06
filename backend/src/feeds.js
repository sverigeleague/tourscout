// Catalogue feeds: sources that give a whole listing (an affiliate product feed,
// a city-wide event list) rather than a search by artist. The listing is
// downloaded in the background, kept in memory, and refreshed at most every
// `ttlMs`. Re-downloads send If-None-Match / If-Modified-Since, so an unchanged
// feed costs one empty 304 response (tventy registry rule: only download on change).
import { gunzipSync } from 'node:zlib';

const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * load({ fetchImpl, etag, lastModified }) -> { rows, etag?, lastModified? } or { notModified: true }
 * Returns get(opts) -> rows (waits for the first download; afterwards serves the
 * cached rows and refreshes in the background when stale).
 */
export function createFeed(load, { ttlMs = DEFAULT_TTL_MS, now = () => Date.now() } = {}) {
  let state = null; // { rows, etag, lastModified, at }
  let inflight = null;

  async function refresh(opts) {
    try {
      const out = await load({ ...opts, etag: state?.etag, lastModified: state?.lastModified });
      if (out.notModified && state) state = { ...state, at: now() };
      else state = { rows: out.rows ?? [], etag: out.etag ?? null, lastModified: out.lastModified ?? null, at: now() };
      return state.rows;
    } finally {
      inflight = null;
    }
  }

  return {
    async get(opts = {}) {
      const stale = !state || now() - state.at > ttlMs;
      if (stale && !inflight) inflight = refresh(opts);
      if (!state) return inflight; // first download: wait (the aggregator's timeout still applies)
      if (inflight) inflight.catch(() => {}); // keep serving old rows if a refresh fails
      return state.rows;
    },
    warm(opts = {}) {
      if (!state && !inflight) inflight = refresh(opts);
      inflight?.catch(() => {});
    },
    reset() { state = null; inflight = null; },
  };
}

// Download a CSV (optionally gzipped) with conditional-request headers.
export async function fetchCsv(url, { fetchImpl = fetch, etag, lastModified } = {}) {
  const headers = {};
  if (etag) headers['If-None-Match'] = etag;
  if (lastModified) headers['If-Modified-Since'] = lastModified;
  const res = await fetchImpl(url, { headers });
  if (res.status === 304) return { notModified: true };
  if (!res.ok) throw new Error(`feed ${res.status}`);
  let buf = Buffer.from(await res.arrayBuffer());
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf);
  return {
    rows: parseCsv(buf.toString('utf8')),
    etag: res.headers?.get?.('etag') ?? null,
    lastModified: res.headers?.get?.('last-modified') ?? null,
  };
}

// RFC 4180 CSV -> array of objects keyed by the header row. Delimiter is
// detected from the header (comma, semicolon, tab or pipe).
export function parseCsv(text) {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.slice(0, src.search(/\r?\n|$/));
  const delim = [',', ';', '\t', '|'].reduce((best, d) =>
    firstLine.split(d).length > firstLine.split(best).length ? d : best, ',');
  const records = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') records.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); records.push(row); }
  const [head, ...body] = records;
  if (!head) return [];
  const keys = head.map((h) => h.trim().toLowerCase());
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i] ?? ''])));
}
