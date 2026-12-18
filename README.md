# Skyscanner

A plane spotting web app for iPhone. Point your phone at a plane and it works out which aircraft it is, registration included, from your GPS position, compass, tilt and live ADS-B data. Then log the sighting with an optional photo.

It runs in Safari. No app store, no computer. Open the GitHub Pages link, tap **Start spotting**, then add it to your Home Screen with Share, then Add to Home Screen.

## How it works

1. GPS gives your position. The device orientation gives where the back camera points (azimuth and elevation).
2. Every 5 s it pulls aircraft within 25 nm from a free community ADS-B feed: [adsb.fi](https://adsb.fi), then [airplanes.live](https://airplanes.live), then [adsb.lol](https://adsb.lol), using whichever works. All are personal, non-commercial use only. The feeds block direct browser requests (no CORS), so the app goes through a small Cloudflare Worker relay (`relay/worker.js`). Its URL is entered once under My log.
3. Feeds are merged: the relay asks adsb.lol, adsb.fi, airplanes.live and adsb.one at once (whichever answer), and the phone also asks OpenSky directly every 30 s (it blocks cloud servers). Planes that drop out of coverage, usually low on approach, are kept for 4 minutes as dashed "estimated" tracks, flown on along their last heading, speed and descent rate. Everything that passed within 20 km stays in a 15-minute "Recently near you" list.
4. Positions are extrapolated for data age, converted to azimuth and elevation in your sky, and ranked by angular miss from where you're pointing. It's shown on a heading-up sky radar.
5. Tap the match. Details come from [adsbdb.com](https://www.adsbdb.com). Sightings, with photos, are stored on the phone in IndexedDB, and you can export them as CSV.

## Files

- `geo.js`: all the maths (camera direction, sky positions, ranking, reg normalising, feed parsing). Unit tested.
- `feeds.js`: live feed fallback chain and the adsbdb lookup.
- `store.js`: IndexedDB log.
- `app.js`, `index.html`, `style.css`: UI.

Run the tests with `npm test` (Node 20+). No build step.

## Known guesses (verify outside)

- **iOS compass**: Safari gives orientation relative to an arbitrary start, so the app learns the north offset from `webkitCompassHeading` whenever the phone is held fairly flat. Hold it flat for a second before raising it. Until then it uses the raw compass heading.
- **Storage**: Safari may clear site data after 7 days without a visit unless the app is on the Home Screen. Export now and then.

## Setting up the relay (free Cloudflare account, works from an iPhone)

1. Sign up at dash.cloudflare.com.
2. Go to Workers & Pages, then Create, then Create Worker (start from Hello World). Name it `skyscanner-relay` and Deploy.
3. Tap Edit code, replace everything with `relay/worker.js`, then Deploy.
4. Copy the worker's `*.workers.dev` address into the app under My log, then Flight data relay.
5. adsb.fi and airplanes.live block Cloudflare (HTTP 403), and adsb.lol rate-limits it without a key. Get a free Anonymous key at https://www.adsb.lol/mmb (no signup, lasts a month), paste it in the adsb.lol key box and tap Save.

When changing any .js or .css file, bump the `?v=` number everywhere (index.html, app.js, feeds.js) so phones fetch the new version instead of a cached one.

## Airport board (optional, for low planes)

"Check airport arrivals and departures" lists what landed or took off at your nearest airport within 20 minutes of now, with registrations, from [AeroDataBox](https://aerodatabox.com) via RapidAPI (free BASIC plan: 400 units a month, 2 per board). The relay caches each board for 45 minutes. To switch it on, add your RapidAPI key to the Cloudflare Worker as a secret called `RAPIDAPI_KEY` (Worker, then Settings, then Variables and Secrets, then Add, then type Secret). The key never goes in the app or this repo.

## Relay hosting

The relay logic is in `relay/core.js` and runs on either host:
- **Cloudflare Workers** (`relay/worker.js`, `relay/wrangler.toml`): auto-deploys from GitHub via Workers Builds.
- **Vercel** (`api/relay.js`, `vercel.json`): import the repo in Vercel and it deploys as is. It also serves the web app itself.

Open `/test` on either relay to see which flight feeds answer from that host.

airports.json is built from OurAirports (public domain): large/medium airports with scheduled service.
