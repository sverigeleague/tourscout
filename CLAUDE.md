# Tourscout: notes for Claude Code

## What this is
A consumer app (web + iOS + Android) that shows every upcoming tour date for an artist across all ticket sellers, merged into one list, with a buy link for each seller. The owner intends to launch it.

## Layout
- `backend/`: Node 20+, ESM, built-in `fetch`, `node:http`, `node:test`. **One runtime dependency:** `@anthropic-ai/sdk`, for reading shared posts. Don't add others without a strong reason.
  - `src/providers/*.js`: one adapter per source. Each exports `name`, `label`, `isEnabled(env)`, `fetchEvents(artist, env, { fetchImpl })`, returning "raw events" (see `toRaw` in any adapter for the shape).
  - `src/dedupe.js`: merges raw events into shows. `src/normalize.js`: string and venue matching.
  - `src/aggregate.js`: runs providers in parallel with a timeout; one provider failing must never fail the request.
  - `src/server.js`: `GET /api/events?artist=&spotifyId=`, `GET /api/featured`, `GET /api/artists?q=`, `POST /api/announcements`, `GET /api/providers`, `GET /health`. Responses carry ETag (304 on repeat), gzip and Cache-Control.
  - `src/eventStore.js`: stored results (memory + `data/events.json`): fresh 6 h, then served while refreshing in the background, up to 7 days. `src/refresh.js` + `scripts/refresh.js` (`npm run refresh`) refresh due artists, most-searched first, capped per run; `--discover` (`src/discover.js`) adds touring artists from Ticketmaster, Skiddle (gigs + festival lineups) and SeatGeek, whichever have keys. `.github/workflows/refresh.yml` runs it hourly (once on main) and keeps `events.json` between runs in the Actions cache, plus a `tour-dates` artifact; push runs commit `docs/stored-dates.md`.
  - `src/spotify.js`: artist search (identity only; Spotify has no concert data). `spotifyId` is passed to every provider as `opts.spotifyId`.
  - `src/announcements.js`: Claude reads dates from a pasted post or screenshot; stored (memory or `ANNOUNCEMENTS_FILE`) and served by `providers/announcement.js`.
  - `src/providers/website.js` + `src/robots.js`: official homepage via MusicBrainz, robots.txt check, schema.org JSON-LD events.
  - `src/feeds.js`: catalogue feeds downloaded in the background with ETag/304 (Awin CSV feeds for `providers/eventim.js` and `providers/seetickets.js` via `awinFeed.js`; city listings for `providers/dice.js`). Providers with a `warm(env)` start downloading at server start.
  - `src/musicbrainz.js`: artist ID, homepage and social handles (shared by the website adapter and the social scan).
  - `src/social/`: the scheduled social scan (`npm run scan`, `scripts/scan.js`): Instagram Business Discovery, X, Bluesky through official APIs. Found dates go into the same store as shared posts, with their platform as the source.
  - `src/claudeBatch.js`: background Claude reads through the Message Batches API (queue, send, collect next run).
- `app/`: Expo, plain JS. `App.js` (search + list), `src/FeaturedArtists.js` (home screen "On tour"), `src/ArtistSearch.js` (autocomplete), `src/AnnouncementPanel.js` (share a post), `src/EventCard.js`, `src/api.js`, `src/theme.js`.

## Commands
- Backend: `cd backend && npm test` / `npm run dev` (use `USE_MOCK=1` with no keys)
- App: `cd app && npm install && npx expo install --fix && npm run web`

## Status
- Owner's pending applications are tracked in `docs/TODO.md`.
- Backend: tested with mocked HTTP responses. **Not yet tested against the keyed provider APIs.** Live check: `.github/workflows/live-check.yml` runs `backend/scripts/live-check.js` with the repo's GitHub secrets on every push to `backend/src`, and commits `docs/live-check.md` plus key-free recordings in `backend/test/fixtures/live/` (replayed by `test/live-replay.test.js`). Verified live on 2026-12-06: Spotify search (no followers/genres in responses any more), SeatGeek (no prices for a client-ID-only key), Skiddle (prices in `ticketpricing`; also lists festival lineups worldwide), Claude reading (Haiku path). Also checked live (no key needed): MusicBrainz (search, url-rels; it often answers 503 "busy", so lookups retry) and Bluesky (`test/fixtures/`, `test/live-fixtures.test.js`). The website reader runs end to end, but the big artists' sites checked show dates as plain HTML or through a Seated widget, not JSON-LD. The Songkick, Skiddle, Eventim, See Tickets and DICE adapters were written without official response docs (field names come from other projects' code), so check them first. The same goes for the Spotify, MusicBrainz, Claude, Instagram, X and Bluesky calls (artist search, website lookup, post reading), which were tested only against fake responses. First job with real keys: check each adapter's field mapping against real responses, and add a recorded response for each to `test/` as a fixture.
- App: installs cleanly, bundles, and runs on **web** against the mock backend (`USE_MOCK=1`): artist autocomplete, search, list, light/dark, buy links, sharing a post (text + screenshot), and the error state when the backend is down. **Not yet run on iOS or Android.**
- Shared posts are user-submitted and go live with no review. **Before launch:** add moderation (review queue or trust rules), rate limiting on `POST /api/announcements`, and a way to remove bad dates.

## Roadmap (rough priority)
1. Verify adapters against live APIs; add fixtures.
2. Add sources: AXS, Resident Advisor where access exists (Songkick, Skiddle, Eventim/See Tickets via Awin feeds and DICE adapters exist; never use a DICE key taken from a venue widget; see the coverage table in README.md). Festival lineups are a big gap.
3. Artist ID across providers: Spotify search is in, and Ticketmaster and the website lookup use the ID. Next: Songkick/Bandsintown/SeatGeek by MusicBrainz ID where they accept it.
4. Accounts + "follow artist" + push alerts for new dates (Expo Notifications). Import artists from Spotify or Apple Music.
5. Background refresh and stored results are in (JSON file). Next: Postgres instead of the file when there's more than one server, and refreshing followed artists first.
6. Artist-website tour pages: JSON-LD reader is in. Next: pages that render dates with JavaScript (widgets), and checking each site's terms, not just robots.txt.
7. "Paste an announcement": in, for pasted text and screenshots. Next: the iOS/Android share sheet (share straight from Instagram to Tourscout) and moderation. **Do not scrape Instagram, Facebook or X.** Use only official APIs: Instagram Business Discovery (Business/Creator accounts only), X API v2, Bluesky's public API. Facebook Pages need Meta's Page Public Content Access approval; Threads search needs `threads_keyword_search` approval.
8. Monetisation: affiliate links (Ticketmaster, SeatGeek, Eventim and others have programmes). Keep the "buy" button neutral, sorted by availability and price, not commission.
9. Location filter ("near me" / "in my country") and calendar export.
10. Deploy: backend to Fly.io, Railway or Render; app via EAS Build to the App Store and Play Store; web via `expo export --platform web`.

## Cost rules for Claude calls (from the tventy registry; keep them)
- Free word/date check before any call; skip posts that can't be announcements.
- Text: Haiku 5.5 first (low effort, thinking off), free checks on the answer (`checkRead`), Opus 5.5 only when a check fails. Images go straight to Opus.
- Background work goes through the Batches API; requests sent there carry no `fallbacks`.
- Never read the same input twice (hash cache; seen-post list in the scan). Ask platforms only for new posts.
- Schedule: each watched artist weekly on a fixed day, daily for 30 days after it last announced.

## Conventions
- A provider adapter must be pure mapping + HTTP; no merging logic inside adapters.
- Every new matching rule in `normalize.js` gets a test case in `test/dedupe.test.js`, including a "should NOT merge" case.
- Never commit `.env`.
