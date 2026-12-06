// Scheduled social scan. Run daily, e.g. from cron or a GitHub Actions schedule:
//   node --env-file-if-exists=.env scripts/scan.js
// Artists to watch: WATCHLIST_FILE (JSON: [{ "name": "...", "spotifyId": "..." }]).
// Until accounts and follows exist (roadmap item 4), this list is kept by hand.
import fs from 'node:fs';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { createStore } from '../src/announcements.js';
import { createBatcher } from '../src/claudeBatch.js';
import { runScan } from '../src/social/scan.js';

const env = process.env;
const need = (k) => { if (!env[k]) { console.error(`${k} is not set`); process.exit(1); } return env[k]; };
need('ANTHROPIC_API_KEY');
need('MUSICBRAINZ_CONTACT');

const dataDir = env.DATA_DIR || 'data';
const watchFile = env.WATCHLIST_FILE || path.join(dataDir, 'watchlist.json');
const stateFile = path.join(dataDir, 'social_state.json');
const artists = JSON.parse(fs.readFileSync(watchFile, 'utf8'));
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {};

const report = await runScan({
  artists,
  env,
  client: new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 5 }),
  store: createStore(env.ANNOUNCEMENTS_FILE || path.join(dataDir, 'announcements.json')),
  batcher: createBatcher(path.join(dataDir, 'claude_batches.json')),
  state,
});
fs.mkdirSync(path.dirname(stateFile), { recursive: true });
fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
console.log(JSON.stringify(report, null, 2));
