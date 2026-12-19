# Skyscanner

A plane spotting web app for iPhone. Point your phone at a plane and it works out which aircraft it is, registration included, from your GPS position, compass, tilt and live ADS-B data. Then log the sighting with an optional photo. Or pick a photo you took earlier and it works out the plane from the photo's time, place and heading, with Google Gemini checking the livery and type.

It runs in Safari. No app store, no computer. Open https://sky-delta-gold.vercel.app, tap **Start spotting**, then add it to your Home Screen with Share, then Add to Home Screen.

## How it works

1. GPS gives your position. The device orientation gives where the back camera points (azimuth and elevation).
2. Every 12 s it asks the relay for aircraft within 25 nm. The free community ADS-B feeds block direct browser requests (no CORS), so a small relay fetches them for the phone. The relay asks [adsb.lol](https://adsb.lol), [adsb.fi](https://adsb.fi) and Flightradar24's map feed at once and merges whichever answer. The FR24 feed is unofficial (the endpoint the FlightRadarAPI libraries use): against FR24's terms, personal use only, and it can break or be blocked at any time. airplanes.live (now paid-only), adsb.one (blocks everything behind Cloudflare) and OpenSky (blocks cloud servers and browsers) were dropped in December 2026. All feeds are personal, non-commercial use only.
3. The phone also asks [AvioADSB](https://avioadsb.org) directly every 90 s (keyless limit: 100 requests a day). Planes that drop out of coverage, usually low on approach, are kept for 4 minutes as dashed "estimated" tracks, flown on along their last heading, speed and descent rate. Everything that passed within 20 km stays in a 15-minute "Recently near you" list.
4. Positions are extrapolated for data age, converted to azimuth and elevation in your sky, and ranked by angular miss from where you're pointing. It's shown on a heading-up sky radar. If nothing matches, the nearest aircraft are shown instead.
5. Tap the match. Details come from [adsbdb.com](https://www.adsbdb.com) via the relay. Sightings, with photos, are stored on the phone in IndexedDB, and you can export them as CSV. Sign in under My log and they're also kept in a cloud log (Neon Postgres), shared between your iPhone and iPad.

## Files

- `geo.js`: all the maths (camera direction, sky positions, ranking, merging feeds, reg normalising, feed and board parsing). Unit tested.
- `feeds.js`: talking to the relay, AvioADSB and adsb.lol direct, adsbdb lookups, airport boards.
- `exif.js`: reads a photo's time, place and camera heading (JPEG and HEIC). Unit tested.
- `relay/history.js`: reads adsb.fi's half-hourly history files for photo matching. Unit tested.
- `airports.js`, `airports.json`: airport list for finding your nearest airport without API calls.
- `store.js`: IndexedDB log (the phone's working copy).
- `sync.js`: sign-in and two-way sync with the cloud log.
- `app.js`, `index.html`, `style.css`: UI.
- `vision.js`: finds the plane in a photo (auto-crop against sky) and reorders candidates by the photo check's answer. Unit tested.
- `relay/core.js`: the relay logic. `api/relay.js` + `vercel.json` run it on Vercel.
- `relay/vision.js`: the relay's side of the photo check (calls Gemini). Unit tested.
- `relay/sync-core.js`: accounts and cloud log. `api/sync.js` runs it on Vercel.

Run the tests with `npm test` (Node 20+). No build step. The cloud log test needs `npm i --no-save @electric-sql/pglite` (an in-memory Postgres) and is skipped without it.

When changing any .js or .css file, bump the `?v=` number everywhere (index.html, app.js, feeds.js, airports.js, sync.js) so phones fetch the new version instead of a cached one.

## Known guesses (verify outside)

- **iOS compass**: Safari gives orientation relative to an arbitrary start, so the app learns the north offset from `webkitCompassHeading` whenever the phone is held fairly flat. Hold it flat for a second before raising it. Until then it uses the raw compass heading.
- **Storage**: Safari may clear site data after 7 days without a visit unless the app is on the Home Screen. Export now and then.

## The relay

Nothing to set up. The app uses the relay at `https://sky-delta-gold.vercel.app`. That's the Vercel project "sky" (London region), linked to this repo, so every push to `main` redeploys it. Open [/test](https://sky-delta-gold.vercel.app/test) to see which feeds answer from it right now, and whether the RapidAPI and Gemini keys are set. The relay only answers the app's own address and this project's `sky-*.vercel.app` preview deploys. The same Vercel project serves the app itself, so the app and relay share one address. The old GitHub Pages address (samwbest12-luna.github.io/Skyscanner) just redirects there; Pages can be switched off in the repo settings.

To point your phone at a different Vercel deploy, such as a branch preview, open the app with `?relay=` on the end, for example `https://sky-delta-gold.vercel.app/?relay=https://sky-git-mybranch.vercel.app` (sign-in won't carry across to a different address). Only `*.vercel.app` addresses are accepted.

The adsb.lol key box under My log is optional. If you paste a free key from https://www.adsb.lol/mmb, the phone tries adsb.lol directly first and passes the key to the relay too.

## Airport board (for low planes)

"Check airport arrivals and departures" lists what landed or took off at your airport within 30 minutes of now, with registrations, from [AeroDataBox](https://aerodatabox.com) via RapidAPI (free BASIC plan: 400 units a month, 2 per board). The relay caches each board for 45 minutes and the phone caches it too. It uses the nearest airport (about 3,200 worldwide), or the ICAO code you set under My log.

**How the board is ordered** (`boardRank` in `geo.js`, same rules on the Photo tab with the photo's time):
- Board times are gate times. A departure's wheels-up is taken as pushback + ~14 min, an arrival's touchdown as on-block − ~6 min. A real runway time beats both; a bare timetable time is treated as very rough (±15 min).
- A departure is only in the sky after wheels-up, and only near you for a few minutes after (it climbs away at ~5 km a minute). One that took off later was still on the ground; one that took off 20+ min before is long gone.
- An arrival is only in the sky before touchdown. One that had landed is on the ground; one landing much later is still far out (~4.5 km a minute on approach).
- The further you are from the airport, the further from wheels time it would pass you.
- Status when the board was fetched is a hard limit: still "Boarding" then means not airborne before then; "Arrived" means on the ground.
- If the live feed (or the photo history) saw the flight: on the ground = very unlikely, within 15 km of you = very likely, 40+ km away = unlikely.
Each row gets likely / possible / unlikely and a one-line reason; unlikely rows are dimmed but never hidden.

Tapping a plane shows a **Geek corner** (`facts.js`): type facts (first flight, size, seats, engines, a bit of trivia) for ~40 common types, the country from the registration prefix, the transponder address, what it was doing when seen, and the flight/runway from the board. All static: no API calls.

The RapidAPI key is a secret on the relay called `RAPIDAPI_KEY`, never in the app or this repo. It's set on Vercel (Project, Settings, Environment Variables).

## Cloud log (accounts)

Sign in under My log to keep the log online and in step across devices. The phone's IndexedDB stays the working copy, so logging works with no signal; `sync.js` uploads new sightings, deletes and photos, then downloads what other devices changed. It syncs after each change, when the app comes back to the front, when the signal returns and every 5 minutes. Sightings logged before you first sign in are uploaded on that first sync.

- **Database**: Neon Postgres (free plan: 1 GB per project), added to the Vercel project "sky" from the Vercel Marketplace, which sets `DATABASE_URL`. Tables `catches` (one row per sighting, the sighting itself as JSON) and `catch_photos` are created on first use. Photos go up at 1024 px (~100-150 KB) to keep well inside 1 GB.
- **Login**: Neon Auth (managed Better Auth, free up to 60,000 users a month), email and password. Its URL goes in `NEON_AUTH_BASE_URL` on Vercel. The relay signs in with Neon Auth for the app and keeps the session in an HttpOnly cookie on the app's own address, so page scripts never see it. In Neon Auth, email verification must be off and `https://sky-delta-gold.vercel.app` must be a trusted domain.
- **Check it**: https://sky-delta-gold.vercel.app/account/health says whether the database and Neon Auth are reachable.
- Anyone can create an account, but each account only ever sees its own sightings.

## Identify from a photo afterwards

The Photo tab works out which plane is in a photo you took earlier. It reads the photo's EXIF data (time, GPS position and the compass heading the camera faced, which iPhones save), then the relay's `/history` route checks [adsb.fi](https://adsb.fi)'s free history for every aircraft within 40 km of you at that moment. With a camera heading, the planes in that direction come first. Each candidate shows a reference photo of that exact airframe from [planespotters.net](https://www.planespotters.net) (relay `/photo` route), so you can compare the livery.

- **History source**: `https://globe.adsb.fi/globe_history/YYYY/MM/DD/heatmap/NN.bin.ttf`, one file per half hour (UTC), a snapshot about every 30 s, going back over a year. No key. A half hour is published shortly after it ends, so the last 30 minutes aren't there yet. The relay downloads about 8 MB per lookup and caches the answer for a day.
- **iPhone**: Safari strips the photo's location unless you tap Options, then Location, in the photo picker. Without it the app uses where you are now, or you can type the position.
- **Patchy coverage**: planes with no fix within 2 min of the photo are still listed from the nearest fix up to 10 min away, marked "estimated". At Tenerife South, for example, adsb.fi only picks departures up at about 10,000 ft, around 30 km out, so a runway shot can't be matched from history. When nothing is close in time and space and the photo was taken within 15 km of an airport, the app checks the airport board automatically and marks the flights it also found in the history.
- **Gaps**: it's the same receivers as the live feed, so a plane the free feeds missed live isn't in the history either. For those, "Check the airport board at that time" asks AeroDataBox for movements 1 hour either side of the photo (2 units, cached). Within the last day that's relative to now; older photos need the airport's UTC offset, taken from the photo's own time zone.
- Catches made this way are saved with `method: 'photo'`, `seenAt` = the photo's time, `matchSource` and `matchConfidence`.

## Photo check (Gemini)

After the Photo tab has its candidates, it sends the photo to the relay's `/vision` route with the list of flights it's choosing between (airline, type, reg, flight and roughly where it was, for each). If the plane is small against open sky (darker or brighter than it), the app also sends a crop zoomed in on it, drawn as a green box on the photo; tap the plane to move the crop or to make one when the finder gave up (e.g. a plane on the ground). Google's Gemini says which airline and type it can see, any registration it can read, and how well each candidate fits. The app only reorders its lists with that answer, never drops anything, and leaves them alone when Gemini isn't sure. Candidates it rates as a good fit get a "photo match" tag, and a catch confirmed that way gets a higher `matchConfidence`.

- **Key**: `GEMINI_API_KEY` on Vercel, from Google AI Studio's free tier. Never in the app or this repo.
- **Models**: the quick one first, `gemini-3.5-flash-lite` (thinking `minimal`, a few seconds). If it isn't sure of the type and read no reg, `gemini-3.8-flash` (thinking `low`, measured 15+ s on the free tier) has a go in the background and replaces the answer if it's surer. So a clear photo costs one request, an unsure one two. Each request is one model at a time, falling back to the other only if it's busy or fails. No temperature/topP/topK (deprecated on these models). `GEMINI_MODEL` on Vercel = `best,quick` overrides. The relay's `/test` page lists whether Google still offers each model (listing is free, no quota used).
- **Quota**: the airport board fetched after a check doesn't trigger a second request: its flights are scored from the first answer in the app. Only "Check the photo again with this crop" (after tapping the plane) asks Gemini again.
- A registration read off the photo that matches a candidate puts it straight at the top. If the check is sure of what it sees but nothing listed fits, it says so instead of "not sure".
- If the free quota is used up, the Photo tab says "Photo check unavailable" and works as before without it.

## Settings on Vercel (project "sky")

| Variable | What for |
| :--- | :--- |
| `RAPIDAPI_KEY` | Airport boards (AeroDataBox) |
| `GEMINI_API_KEY` | Photo check |
| `GEMINI_MODEL` | Optional: override the Gemini model list |
| `DATABASE_URL` | Cloud log (Neon Postgres, set by the Neon integration) |
| `NEON_AUTH_BASE_URL` | Login (Neon Auth) |

## Data credits

Flight data from adsb.lol, adsb.fi, AvioADSB (CC BY-NC 4.0) and Flightradar24 (unofficial feed, personal use). Aircraft details from adsbdb.com. Airport boards from AeroDataBox. Photo history from adsb.fi. Reference photos from planespotters.net (each one credited and linked). Photo check by Google Gemini. airports.json is built from OurAirports (public domain): large/medium airports with scheduled service.

## The game (catch, rank up, league)

- **Catch screen** (default): live back camera with AR markers placed from each aircraft's bearing and elevation. Hold one in the crosshair to lock on, hit the button, and the lock-in screen combines live radar (how far off your aim), the airport board (when radar has nothing close) and the Gemini photo check (livery, type, legible reg, special livery) into one confidence score. Claim it and you get a reward card.
- **Scoring** lives in `game.js` (pure, no DOM). The phone and the league server (`relay/sync-core.js`) run the same code over the log, so points are always recomputable from catches. 17 RAF ranks (Cadet to Marshal of the RAF), 42 missions with tiers, 3 daily sorties (same for everyone, UTC day), streak multiplier up to ×1.5, rarity from aircraft kind.
- **League**: `GET /league` (signed in) scores every player's synced log; `GET/POST /account/profile` sets a unique callsign. Emails are never shown. Table `profiles` is created automatically.
