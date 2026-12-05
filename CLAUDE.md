# Tourscout: notes for Claude Code

## What this is
A consumer app (web + iOS + Android) that shows every upcoming tour date for an artist across all ticket sellers, merged into one list, with a buy link for each seller. The owner intends to launch it.

## Layout
- `backend/`: Node 20+, ESM, **zero runtime dependencies** (built-in `fetch`, `node:http`, `node:test`). Keep it that way unless there's a strong reason.
  - `src/providers/*.js`: one adapter per source. Each exports `name`, `label`, `isEnabled(env)`, `fetchEvents(artist, env, { fetchImpl })`, returning "raw events" (see `toRaw` in any adapter for the shape).
  - `src/dedupe.js`: merges raw events into shows. `src/normalize.js`: string and venue matching.
  - `src/aggregate.js`: runs providers in parallel with a timeout; one provider failing must never fail the request.
  - `src/server.js`: `GET /api/events?artist=`, `GET /api/providers`, `GET /health`. In-memory cache.
- `app/`: Expo, plain JS. `App.js` (search + list), `src/EventCard.js`, `src/api.js`, `src/theme.js`.

## Commands
- Backend: `cd backend && npm test` / `npm run dev` (use `USE_MOCK=1` with no keys)
- App: `cd app && npm install && npx expo install --fix && npm run web`

## Status
- Backend: tested with mocked HTTP responses. **Not yet tested against the live provider APIs.** The Songkick and Skiddle adapters were written without official response docs (field names come from other projects' code), so check them first. First job with real keys: check each adapter's field mapping against real responses, and add a recorded response for each to `test/` as a fixture.
- App: installs cleanly, bundles, and runs on **web** against the mock backend (`USE_MOCK=1`): search, list, light/dark, buy links, and the error state when the backend is down. **Not yet run on iOS or Android.**

## Roadmap (rough priority)
1. Verify adapters against live APIs; add fixtures.
2. Add sources: Eventim, See Tickets, DICE, AXS, Resident Advisor where access exists (Songkick and Skiddle adapters exist; see the coverage table in README.md). Festival lineups are a big gap.
3. Artist search with autocomplete + images (Spotify Web API or MusicBrainz) so the app uses one artist ID across providers instead of name matching.
4. Accounts + "follow artist" + push alerts for new dates (Expo Notifications). Import artists from Spotify or Apple Music.
5. Background job that refreshes followed artists and stores events in Postgres instead of fetching live per request.
6. Artist-website scraping for tour pages (respect robots.txt and terms).
7. "Paste an announcement": user pastes or shares an Instagram/X post or a screenshot, and an LLM extracts dates and matches them to listings. **Do not scrape Instagram.** Meta's terms forbid it and the Graph API only reads accounts you manage.
8. Monetisation: affiliate links (Ticketmaster, SeatGeek, Eventim and others have programmes). Keep the "buy" button neutral, sorted by availability and price, not commission.
9. Location filter ("near me" / "in my country") and calendar export.
10. Deploy: backend to Fly.io, Railway or Render; app via EAS Build to the App Store and Play Store; web via `expo export --platform web`.

## Conventions
- A provider adapter must be pure mapping + HTTP; no merging logic inside adapters.
- Every new matching rule in `normalize.js` gets a test case in `test/dedupe.test.js`, including a "should NOT merge" case.
- Never commit `.env`.
