// Background reads through the Message Batches API: half price, results within 24 hours.
// Pattern from the tventy registry (src/extract/claude_batch.py): a run queues reads,
// sends them as one batch at the end, and the next run collects whatever finished.
// Refused, errored or expired requests are dropped, so the next run reads them with a
// direct call (the Batches API has no server-side fallback).
// State lives in a JSON file: { pending: { customId: { batchId, meta, at } } }.
import fs from 'node:fs';
import path from 'node:path';

const MAX_BATCH_BYTES = 200_000_000; // the API's limit is 256 MB per batch

export function createBatcher(file) {
  let state = { pending: {} };
  if (file && fs.existsSync(file)) state = JSON.parse(fs.readFileSync(file, 'utf8'));
  const queued = [];
  const save = () => {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(state, null, 2));
  };

  return {
    /** 1-64 characters of [A-Za-z0-9_-], as the API requires. */
    customId(id) {
      return String(id).replace(/[^A-Za-z0-9_-]/g, '_').slice(-64);
    },
    isPending(id) {
      return Boolean(state.pending[this.customId(id)]);
    },
    queue(id, params, meta = {}) {
      const cid = this.customId(id);
      if (state.pending[cid] || queued.some((q) => q.cid === cid)) return false;
      queued.push({ cid, params, meta });
      return true;
    },
    queuedCount: () => queued.length,

    /** Send everything queued, split under the size limit. */
    async flush(client) {
      if (!queued.length) return [];
      const chunks = [[]];
      let size = 0;
      for (const q of queued) {
        const n = JSON.stringify(q.params).length;
        if (chunks.at(-1).length && size + n > MAX_BATCH_BYTES) { chunks.push([]); size = 0; }
        chunks.at(-1).push(q);
        size += n;
      }
      const ids = [];
      for (const chunk of chunks) {
        const batch = await client.messages.batches.create({
          requests: chunk.map((q) => ({ custom_id: q.cid, params: q.params })),
        });
        for (const q of chunk) state.pending[q.cid] = { batchId: batch.id, meta: q.meta, at: new Date().toISOString() };
        ids.push(batch.id);
      }
      queued.length = 0;
      save();
      return ids;
    },

    /** Store answers from finished batches. Returns [{ id, meta, response }] newly collected. */
    async collect(client) {
      const out = [];
      const byBatch = new Map();
      for (const [cid, p] of Object.entries(state.pending)) {
        if (!byBatch.has(p.batchId)) byBatch.set(p.batchId, []);
        byBatch.get(p.batchId).push(cid);
      }
      for (const [batchId, cids] of byBatch) {
        const batch = await client.messages.batches.retrieve(batchId);
        if (batch.processing_status !== 'ended') continue;
        for await (const r of await client.messages.batches.results(batchId)) {
          const p = state.pending[r.custom_id];
          if (!p) continue;
          delete state.pending[r.custom_id];
          if (r.result?.type === 'succeeded') out.push({ id: r.custom_id, meta: p.meta, response: r.result.message });
          // errored / canceled / expired: forgotten, so the next run reads it directly.
        }
        for (const cid of cids) delete state.pending[cid]; // anything the results didn't list
      }
      save();
      return out;
    },
  };
}
