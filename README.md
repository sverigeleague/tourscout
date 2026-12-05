# Tourscout

Every tour date for an artist, from every ticket seller, in one list, with a buy link for each seller.

- **backend/**: Node API (no dependencies). Queries Ticketmaster, Bandsintown and SeatGeek in parallel, merges duplicate listings of the same show, and flags dates only one source knows about.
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

Add keys to `backend/.env`. Any provider without a key is skipped.

| Provider | Covers | Get access |
|---|---|---|
| Ticketmaster Discovery API | Ticketmaster + Live Nation, global | developer.ticketmaster.com (free, instant) |
| Bandsintown | Dates artists add themselves, global | Request an `app_id` from Bandsintown |
| SeatGeek | Primary + resale, mostly US | seatgeek.com/account/develop |

Read each provider's terms before launch. Some require attribution, limit caching, or restrict commercial use without a partner agreement.

## Tests

```bash
cd backend && npm test
```

## How merging works

Two listings are treated as one show when they share a **local date** and **city**, and their **venue names** are similar. City words and generic words ("Arena", "The") are ignored, so "The O2" = "The O2 Arena" and "AO Arena Manchester" = "AO Arena", while "O2 Arena" ≠ "O2 Academy Brixton". See `backend/src/dedupe.js` and its tests.

## Roadmap

See `CLAUDE.md`.
