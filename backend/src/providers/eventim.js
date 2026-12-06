// Eventim (CTS Eventim: DE, AT, CH, NL, IT, UK, ...). No open API; events come
// from Eventim's Awin affiliate product feed. See awinFeed.js and docs/API_KEYS.md.
import { createAwinProvider } from './awinFeed.js';

const p = createAwinProvider({ name: 'eventim', label: 'Eventim', prefix: 'EVENTIM' });
export const { name, label, isEnabled, warm, fetchEvents, resetForTests } = p;
