# Tourscout

Every tour date for an artist, from every ticket seller, in one list, with a buy link for each seller.

- **backend/**: Node API (one dependency: the Anthropic SDK, for reading shared posts). Queries Ticketmaster, Bandsintown, SeatGeek, Songkick and Skiddle in parallel, merges duplicate listings of the same show, and flags dates only one source knows about.
- **app/**: Expo (React Native) app. One codebase for iPhone, Android and the web.

"Tourscout" is a placeholder name.

## Run it (5 minutes)

You need Node 20+.

```bash
# 1. Backend, with demo data (no keys needed)
cd backend
cp .env.example .env        # set USE_MOCK=1 for demo data
npm start                   # http://localhost:8787/api/events?artist=Ella%20Langley

# 2. App (in a second terminal)
cd app
npm install
npx expo install --fix      # aligns package versions with your Expo SDK
cp .env.example .env
npm run web                 # or: npm run ios / npm run android
```

To try it on your phone, install **Expo Go**, scan the QR code from `npx expo start`, and set `EXPO_PUBLIC_API_URL` to your computer's local network IP.

## Get real data

**Every sign-up link, and what each key costs, is in [docs/API_KEYS.md](docs/API_KEYS.md).** Pending applications: [docs/TODO.md](docs/TODO.md).

### Keeping the site fast

Searches are answered from stored results, not by asking every ticket seller while the user waits:
- `npm run refresh -- --discover` (once, then weekly): adds artists touring Europe, found on Ticketmaster (~40 API calls), and fetches their dates.
- `npm run refresh` (hourly, from cron): refreshes results older than 6 hours, most-searched artists first, at most `REFRESH_LIMIT` per run.
- The server serves stored results instantly. A result older than 6 hours is still served, and refreshed in the background. Only an artist nobody has searched before is fetched live.
- Responses are gzipped and carry ETag and Cache-Control, so a CDN in front of the backend can answer repeat requests.

Add keys to `backend/.env`. Any provider without a key is skipped.

| Provider | Covers | Get access |
|---|---|---|
| Ticketmaster Discovery API | Ticketmaster + Live Nation, global (incl. most of Europe) | developer.ticketmaster.com (free, instant) |
| Bandsintown | Dates artists add themselves, global | Request an `app_id` from Bandsintown |
| SeatGeek | Primary + resale, mostly US | seatgeek.com/account/develop |
| Songkick | Tour dates gathered from many sellers, strong in Europe | songkick.com/developer (partner agreement for new keys) |
| Skiddle | UK gigs, club nights and festivals | skiddle.com/api/join.php (free) |
| Artist websites | Official tour pages that publish schema.org event data | Set `WEBSITE_TOUR_PAGES=1` and `MUSICBRAINZ_CONTACT` (no key) |

Two more keys switch on features rather than sources:

| Feature | Key | What it does |
|---|---|---|
| Artist search | `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` (developer.spotify.com, free) | Autocomplete with photos. Picking an artist sends its Spotify ID, so Ticketmaster and the website lookup match that exact artist, not just the name. Spotify has no concert data. |
| Paste an announcement | `ANTHROPIC_API_KEY` (platform.claude.com, pay per use) | Users paste a post or add a screenshot from Instagram, Facebook, X or anywhere else. Claude reads the dates, and they're added for everyone as "Shared post", marked unverified until a ticket seller lists the same show. Tourscout never fetches those sites itself. |

With `USE_MOCK=1` and no keys, both features run in demo mode: artist search returns made-up artists, and post reading picks up lines like `2027-06-12 Pustervik, Gothenburg` without calling Claude.

Read each provider's terms before launch. Some require attribution, limit caching, or restrict commercial use without a partner agreement.

## European ticket seller coverage

Tourscout can't list every European seller: most have no public API, and scraping their sites breaks their terms. This table tracks the main ones and how to get their listings. Access routes are as best known in December 2026 and haven't been checked against each seller's current site, so confirm before applying.

Status: **live** = adapter written and switched on with a key · **adapter** = written, needs a key and a check against real responses · **indirect** = not connected, but often reached through Songkick or Bandsintown links · **gap** = not covered.

| Seller | Main markets | Access route | Status |
|---|---|---|---|
| Ticketmaster / Live Nation | UK, IE, DE, NL, BE, ES, NO, SE, DK, FI, PL and more | Public API (free key) | adapter |
| Bandsintown | Global | Public API (`app_id`) | adapter |
| Songkick | Global, strong in Europe | Partner API | adapter |
| Skiddle | UK | Public API (free key) | adapter |
| SeatGeek | Mostly US, some UK | Public API (free key) | adapter |
| Eventim (incl. TicketOne, Ticketcorner, oeticket) | DE, AT, CH, IT, NL and more | Awin affiliate product feed (`EVENTIM_FEED_URL`) | adapter (unverified) |
| See Tickets | UK, NL, FR, ES | Awin affiliate product feed (`SEETICKETS_FEED_URL`) | adapter (unverified) |
| DICE | UK, FR, ES, IT, DE | Events API with a key DICE issues to you (`DICE_API_KEY`) | adapter (unverified) |
| AXS | UK, SE, DE | Partner programme | gap |
| Fnac Spectacles / France Billet | FR | Affiliate feed | gap |
| Ticketswap | NL and across Europe (resale) | Partner programme | gap |
| Viagogo / StubHub | Europe-wide (resale) | Affiliate programme | gap |
| Resident Advisor | Europe-wide club and electronic | No public API | gap |
| Eventbrite | Europe-wide, smaller events | Public event search was removed | gap |
| Regional sellers (Tickster, TicketCo, Billetto, Gigantic and others) | Single countries | Contact each for a partner feed | indirect |
| Artist websites | Everywhere | Official tour pages with schema.org event data | adapter |
| Instagram, X, Bluesky posts | Everywhere | Users share posts, and a daily scan reads artists' own public accounts through official APIs (no scraping) | adapter |
| Facebook posts | Everywhere | Users share posts; reading Pages directly needs Meta approval | indirect |
| Venue and festival box offices | Everywhere | Usually none | indirect |

Next to apply for, by European reach: Eventim, See Tickets, DICE.

## Tests

```bash
cd backend && npm test
```

## How merging works

Two listings are treated as one show when they share a **local date** and **city**, and their **venue names** are similar. City words and generic words ("Arena", "The") are ignored, so "The O2" = "The O2 Arena" and "AO Arena Manchester" = "AO Arena", while "O2 Arena" ≠ "O2 Academy Brixton". See `backend/src/dedupe.js` and its tests.

## Roadmap

See `CLAUDE.md`.
