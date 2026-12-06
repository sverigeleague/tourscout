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

### Eventim, See Tickets, DICE (no open API; adapters are built and waiting)

| Source | How to get access | `.env` setting | Cost |
|---|---|---|---|
| Eventim | Join Awin as a publisher (https://www.awin.com), apply to the Eventim programme for each country you want (eventim.de, .at, .ch, .nl, .it, .co.uk ...), then build a product feed in Awin's **Create-a-Feed** tool and copy its download URL. | `EVENTIM_FEED_URL`, optional `EVENTIM_FEED_COLUMNS` | Free; you earn commission on sales |
| See Tickets | Same route: apply to See Tickets (UK and Europe) on Awin, build a feed, copy the URL. | `SEETICKETS_FEED_URL`, optional `SEETICKETS_FEED_COLUMNS` | Free; commission |
| DICE | Email DICE's partnerships team (via https://dice.fm/partners) and ask for events API access for a discovery app. DICE's Partner API covers only your own events, so ask specifically for the **events API** (`events-api.dice.fm`). | `DICE_API_KEY`, optional `DICE_CITIES` | Unknown |

Things to know:
- **Awin's terms can restrict price comparison.** Read each programme's terms before launch. Tourscout lists every seller side by side and keeps the buy button neutral, which you may need to explain in your application.
- **Feed columns weren't checked against a real feed.** The adapter guesses the date, venue and city columns. If those come out empty, open the feed, find the right columns, and set e.g. `EVENTIM_FEED_COLUMNS={"date":"custom_1","venue":"custom_2","city":"custom_3"}`.
- **Never use a DICE key copied from a venue's ticket widget.** Some projects do; that key was issued to the venue, and using it is unauthorised.
- Feeds are downloaded when the server starts and every 6 hours, and only when they changed (an unchanged feed costs one empty response).

Partner access only, not built: **AXS, Fnac Spectacles, Ticketswap, Resident Advisor**. See the coverage table in the README.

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

## How to hand the keys over

Never paste a key into the chat.

**Running Tourscout on your own computer or server:** copy `backend/.env.example` to `backend/.env` and fill in the values. `.env` is ignored by git, so it won't be committed.

**Letting Claude use them in a cloud session (to check the adapters against live data):**
1. Open the cloud environment menu in the session's title bar and choose **Edit**.
2. Under **Environment variables**, add each key with exactly the name from the tables above, one per line, e.g. `TICKETMASTER_API_KEY=...`. The Anthropic key must go here; Anthropic keys can't be saved as network secrets.
3. Start a new session; it picks the variables up. Then ask Claude to verify the adapters.

The cloud sandbox currently blocks these providers' hosts. Once your keys are in, Claude will ask (with an approval prompt) to allow just those hosts. Environment variables are stored in plain text and readable by anyone who uses that environment, so use keys you can revoke, and keep production keys on your server.

For the hosting provider at launch (Fly.io, Railway, Render), put the same names in its secrets settings.
