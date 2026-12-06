# Owner to-do

Things only you can do. Sign-up links and what each unlocks are in [API_KEYS.md](API_KEYS.md).

## Apply for access (not applied yet, as of 2026-12-06)
- [ ] **Songkick**: partner request at https://www.songkick.com/developer. Strong European coverage; needs a partnership agreement. Then set `SONGKICK_API_KEY`.
- [ ] **Eventim**: join Awin (https://www.awin.com) as a publisher, apply to Eventim's programme for each country, build a feed in Create-a-Feed. Then set `EVENTIM_FEED_URL`. While you're in Awin, apply to **See Tickets** too (`SEETICKETS_FEED_URL`).
- [ ] **DICE**: email DICE's partnerships team and ask for **events API** access (`events-api.dice.fm`) for a discovery app. Then set `DICE_API_KEY`.
- [ ] **X**: create a project at https://developer.x.com (pay per post read). Then set `X_BEARER_TOKEN`.
- [ ] **Meta (Instagram)**: professional Instagram account linked to a Facebook Page, a Meta app at https://developers.facebook.com/apps, App Review for Business Discovery, business verification. Then set `META_IG_USER_ID` and `META_ACCESS_TOKEN`. Slowest; start early.

## Waiting on
- [ ] Ticketmaster API key (not yet received). Add it as a GitHub secret named `TICKETMASTER_API_KEY`
- [ ] Bandsintown `app_id` (applied). GitHub secret name: `BANDSINTOWN_APP_ID`
- [ ] Any other keys you've applied for

## After keys arrive
- [ ] Add them as environment variables (cloud environment menu → Edit → Environment variables) and start a new session.
- [ ] Ask Claude to verify every adapter against live responses and save fixtures.
- [ ] Merge the branch into `main` so the hourly "Refresh tour dates" workflow starts running on its own.

## Before launch
- [ ] Read each affiliate programme's terms (Awin can restrict price comparison).
- [ ] Moderation and rate limiting for shared posts.
