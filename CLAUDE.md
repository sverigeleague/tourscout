# Tourscout: notes for Claude Code

## What this is
A consumer app (web + iOS + Android) that shows every upcoming tour date for an artist across all ticket sellers, merged into one list, with a buy link for each seller. The owner intends to launch it.

## Layout
- `backend/`: Node 20+, ESM, built-in `fetch`, `node:http`, `node:test`. **One runtime dependency:** `@anthropic-ai/sdk`, for reading shared posts. Don't add others without a strong reason.
  - `src/providers/*.js`: one adapter per source. Each exports `name`, `label`, `isEnabled(env)`, `fetchEvents(artist, env, { fetchImpl })`, returning "raw events" (see `toRaw` in any adapter for the shape).
  - `src/dedupe.js`: merges raw events into shows. `src/normalize.js`: string and venue matching.
  - `src/aggregate.js`: runs providers in parallel with a timeout; one provider failing must never fail the request.
  - `src/server.js`: `GET /api/events?artist=&spotifyId=`, `GET /api/artists?q=`, `POST /api/announcements`, `GET /api/providers`, `GET /health`. In-memory cache.
  - `src/spotify.js`: artist search (identity only; Spotify has no concert data). `spotifyId` is passed to every provider as `opts.spotifyId`.
  - `src/announcements.js`: Claude reads dates from a pasted post or screenshot; stored (memory or `ANNOUNCEMENTS_FILE`) and served by `providers/announcement.js`.
  - `src/providers/website.js` + `src/robots.js`: official homepage via MusicBrainz, robots.txt check, schema.org JSON-LD events.
- `app/`: Expo, plain JS. `App.js` (search + list), `src/ArtistSearch.js` (autocomplete), `src/AnnouncementPanel.js` (share a post), `src/EventCard.js`, `src/api.js`, `src/theme.js`.

## Commands
- Backend: `cd backend && npm test` / `npm run dev` (use `USE_MOCK=1` with no keys)
- App: `cd app && npm install && npx expo install --fix && npm run web`

## Status
- Backend: tested with mocked HTTP responses. **Not yet tested against the live provider APIs.** The Songkick and Skiddle adapters were written without official response docs (field names come from other projects' code), so check them first. The same goes for the Spotify, MusicBrainz and Claude calls (artist search, website lookup, post reading), which were tested only against fake responses. First job with real keys: check each adapter's field mapping against real responses, and add a recorded response for each to `test/` as a fixture.
- App: installs cleanly, bundles, and runs on **web** against the mock backend (`USE_MOCK=1`): artist autocomplete, search, list, light/dark, buy links, sharing a post (text + screenshot), and the error state when the backend is down. **Not yet run on iOS or Android.**
- Shared posts are user-submitted and go live with no review. **Before launch:** add moderation (review queue or trust rules), rate limiting on `POST /api/announcements`, and a way to remove bad dates.

## Roadmap (rough priority)
1. Verify adapters against live APIs; add fixtures.
2. Add sources: Eventim, See Tickets, DICE, AXS, Resident Advisor where access exists (Songkick and Skiddle adapters exist; see the coverage table in README.md). Festival lineups are a big gap.
3. Artist ID across providers: Spotify search is in, and Ticketmaster and the website lookup use the ID. Next: Songkick/Bandsintown/SeatGeek by MusicBrainz ID where they accept it.
4. Accounts + "follow artist" + push alerts for new dates (Expo Notifications). Import artists from Spotify or Apple Music.
5. Background job that refreshes followed artists and stores events in Postgres instead of fetching live per request.
6. Artist-website tour pages: JSON-LD reader is in. Next: pages that render dates with JavaScript (widgets), and checking each site's terms, not just robots.txt.
7. "Paste an announcement": in, for pasted text and screenshots. Next: the iOS/Android share sheet (share straight from Instagram to Tourscout) and moderation. **Do not scrape Instagram or Facebook.** Meta's terms forbid it and the Graph API only reads accounts you manage.
8. Monetisation: affiliate links (Ticketmaster, SeatGeek, Eventim and others have programmes). Keep the "buy" button neutral, sorted by availability and price, not commission.
9. Location filter ("near me" / "in my country") and calendar export.
10. Deploy: backend to Fly.io, Railway or Render; app via EAS Build to the App Store and Play Store; web via `expo export --platform web`.

## Conventions
- A provider adapter must be pure mapping + HTTP; no merging logic inside adapters.
- Every new matching rule in `normalize.js` gets a test case in `test/dedupe.test.js`, including a "should NOT merge" case.
- Never commit `.env`.
