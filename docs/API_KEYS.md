# API keys and accounts

Everything Tourscout can connect to, where to sign up, and what each key turns on. Put keys in `backend/.env` (copy `backend/.env.example`). Any source without a key is skipped, so you can add them one at a time.

These links weren't checked from the build environment (it can't reach these sites), so if one has moved, search the provider's developer site.

## Ticket and tour-date sources

| Source | Sign up | `.env` setting | Cost | Notes |
|---|---|---|---|---|
| Ticketmaster (also Live Nation) | https://developer.ticketmaster.com/ | `TICKETMASTER_API_KEY` | Free | Instant key. Biggest single European source. |
| Bandsintown | https://help.artists.bandsintown.com/ (search "API") | `BANDSINTOWN_APP_ID` | Free | You request an `app_id`; dates artists post themselves. |
| SeatGeek | https://seatgeek.com/account/develop | `SEATGEEK_CLIENT_ID` | Free | Mostly North America. |
| Songkick | https://www.songkick.com/developer | `SONGKICK_API_KEY` | Partner agreement | Strong in Europe. New keys need a deal with Songkick. |
| Skiddle | https://www.skiddle.com/api/join.php | `SKIDDLE_API_KEY` | Free | UK gigs, clubs and festivals. |
| MusicBrainz | https://musicbrainz.org/doc/MusicBrainz_API | `MUSICBRAINZ_CONTACT` (an email or URL, no key) | Free | Finds each artist's website and social accounts. About 1 request a second. |

Partner or affiliate access only, no self-serve key: **Eventim, See Tickets, DICE, AXS, Fnac Spectacles, Ticketswap**. Eventim and See Tickets run affiliate programmes (See Tickets through Awin, https://www.awin.com). For the others, contact their partnerships teams. See the coverage table in the README.

## Features

| Feature | Sign up | `.env` setting | Cost |
|---|---|---|---|
| Artist search (photos, one exact artist) | https://developer.spotify.com/dashboard (create an app) | `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` | Free |
| Reading posts (shared posts and the social scan) | https://platform.claude.com (API keys) | `ANTHROPIC_API_KEY` | Pay per use; see costs below |

## Social scan: artists' own public accounts

`npm run scan` (in `backend/`) reads new posts from the artists in `data/watchlist.json` (format: `backend/watchlist.example.json`) through each platform's official API, and adds the tour dates it finds. Run it once a day from cron or a scheduled GitHub Action. No site is scraped.

| Platform | Sign up | `.env` setting | Cost | What it can read |
|---|---|---|---|---|
| Bluesky | Nothing to sign up for | None | Free | Any public account. |
| Instagram | https://developers.facebook.com/apps | `META_IG_USER_ID`, `META_ACCESS_TOKEN`, `META_GRAPH_VERSION` | Free | Public posts of **Business and Creator** accounts (most artists), through the Business Discovery API. Not personal accounts. |
| X | https://developer.x.com | `X_BEARER_TOKEN` | Pay per post read | Any public account. Only posts newer than the last one seen are requested. |
| Facebook | Not built | | | Reading Pages you don't manage needs Meta's "Page Public Content Access", which Meta grants only for a few uses after review. Apply if you want it; the artist's Facebook link is already collected. |
| Threads | Not built | | | Keyword search needs the `threads_keyword_search` permission, approved by Meta. |

What Instagram needs, in order:
1. An Instagram account of your own switched to a professional (Business or Creator) account, linked to a Facebook Page you manage.
2. A Meta app at https://developers.facebook.com/apps with the Instagram API product added.
3. The permissions for Business Discovery approved through Meta's App Review, and Business Verification for your company.
4. A long-lived access token, and your Instagram account's ID (`META_IG_USER_ID`).

Meta's exact permission names and review steps change often; follow its current Business Discovery docs.

## What the reading costs, and how it's kept low

These cost rules come from the tventy registry, which tested them on real documents:

1. **A free check first.** A post with no tour words and nothing that looks like a date is never sent to Claude.
2. **A cheap model first.** Text is read by Claude Haiku 5.5 (low effort, no extended thinking). Its answer is checked for free: every date's day number and every place it names must appear in the post. Only a read that fails goes to Claude Opus 5.5. The registry found Haiku alone made too many mistakes, while Haiku plus checks plus an Opus re-read cost about an eighth of Opus for everything.
3. **Half price in the background.** The social scan sends its reads through the Message Batches API (50% off, answers by the next run). Posts users share in the app are read straight away, because they're waiting for the answer.
4. **Never twice.** A post that's been read is remembered and never read again. The scan asks each platform only for new posts.
5. **Not every artist every day.** Each artist is scanned once a week on a fixed day, and daily for 30 days after it last announced something.
6. **Screenshots and flyers go to Opus.** There's no text to check a cheap read against. Flyer images from Instagram are only read when `SOCIAL_READ_IMAGES=1` and the caption mentions a tour.

Rough costs at current list prices (Haiku 5.5: $0.10 / $0.50 per million input / output tokens; Opus 5.5: $4 / $20):
- A text post read by Haiku: about $0.0001 (half that in a batch).
- A post re-read by Opus: about $0.005 to $0.01. A screenshot: about $0.01 to $0.02.
- 1,000 watched artists posting 5 times a week, with about 1 post in 5 passing the free check: well under $1 a week for Claude.

Free APIs have request limits rather than prices. Tourscout stays under them by caching: search results for 10 minutes, the Spotify token until it expires, and MusicBrainz lookups for a day.

To change the models (for example, after testing quality on your own posts): `EXTRACTION_CHEAP_MODEL`, `EXTRACTION_STRONG_MODEL`.
