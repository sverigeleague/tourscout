// See Tickets (UK, plus See Tickets Europe in NL, FR, ES, ...). No open API;
// events come from its Awin affiliate product feed. See awinFeed.js and docs/API_KEYS.md.
import { createAwinProvider } from './awinFeed.js';

const p = createAwinProvider({ name: 'seetickets', label: 'See Tickets', prefix: 'SEETICKETS' });
export const { name, label, isEnabled, warm, fetchEvents, resetForTests } = p;
