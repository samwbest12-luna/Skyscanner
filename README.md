# Skyscanner

A plane spotting web app for iPhone. Point your phone at a plane and it works out which aircraft it is, registration included, from your GPS position, compass, tilt and live ADS-B data. Then log the sighting with an optional photo.

It runs in Safari. No app store, no computer. Open https://samwbest12-luna.github.io/Skyscanner/ (capital S), tap **Start spotting**, then add it to your Home Screen with Share, then Add to Home Screen.

## How it works

1. GPS gives your position. The device orientation gives where the back camera points (azimuth and elevation).
2. Every 12 s it asks the relay for aircraft within 25 nm. The free community ADS-B feeds block direct browser requests (no CORS), so a small relay fetches them for the phone. The relay asks [adsb.lol](https://adsb.lol), [adsb.fi](https://adsb.fi), [airplanes.live](https://airplanes.live) and adsb.one at once and merges whichever answer. From Vercel, adsb.lol and adsb.fi answer; the other two refuse cloud servers. If you've saved an adsb.lol key, the phone tries adsb.lol directly first. All feeds are personal, non-commercial use only.
3. The phone also asks [OpenSky](https://opensky-network.org) directly every 30 s, since it blocks cloud servers. Planes that drop out of coverage, usually low on approach, are kept for 4 minutes as dashed "estimated" tracks, flown on along their last heading, speed and descent rate. Everything that passed within 20 km stays in a 15-minute "Recently near you" list.
4. Positions are extrapolated for data age, converted to azimuth and elevation in your sky, and ranked by angular miss from where you're pointing. It's shown on a heading-up sky radar. If nothing matches, the nearest aircraft are shown instead.
5. Tap the match. Details come from [adsbdb.com](https://www.adsbdb.com) via the relay. Sightings, with photos, are stored on the phone in IndexedDB, and you can export them as CSV.

## Files

- `geo.js`: all the maths (camera direction, sky positions, ranking, merging feeds, reg normalising, feed and board parsing). Unit tested.
- `feeds.js`: talking to the relay, OpenSky and adsb.lol direct, adsbdb lookups, airport boards.
- `airports.js`, `airports.json`: airport list for finding your nearest airport without API calls.
- `store.js`: IndexedDB log.
- `app.js`, `index.html`, `style.css`: UI.
- `relay/core.js`: the relay logic, shared by both hosts. `api/relay.js` + `vercel.json` run it on Vercel; `relay/worker.js` + `relay/wrangler.toml` run it on Cloudflare.

Run the tests with `npm test` (Node 20+). No build step.

When changing any .js or .css file, bump the `?v=` number everywhere (index.html, app.js, feeds.js, airports.js) so phones fetch the new version instead of a cached one.

## Known guesses (verify outside)

- **iOS compass**: Safari gives orientation relative to an arbitrary start, so the app learns the north offset from `webkitCompassHeading` whenever the phone is held fairly flat. Hold it flat for a second before raising it. Until then it uses the raw compass heading.
- **Storage**: Safari may clear site data after 7 days without a visit unless the app is on the Home Screen. Export now and then.

## The relay

Nothing to set up: the app uses the built-in Vercel relay, `https://sky-delta-gold.vercel.app`, by default. It's the Vercel project "sky" (London region), linked to this repo, so every push to `main` redeploys it. Open [/test](https://sky-delta-gold.vercel.app/test) to see which feeds answer from it right now.

The Cloudflare Worker relay is kept as a fallback. It auto-deploys from GitHub via Cloudflare Workers Builds (`relay/wrangler.toml`). From Cloudflare only adsb.lol works, and only with a key, so to use it:

1. Get a free Anonymous adsb.lol key at https://www.adsb.lol/mmb (no signup, lasts a month, about 1,000 requests a day, which is roughly 3 hours of spotting at one poll every 12 s).
2. In the app under My log, put the `*.workers.dev` address in Flight data relay, paste the key, and tap Save and test.

To switch relays without typing, open the app with `?relay=` on the end, for example `https://samwbest12-luna.github.io/Skyscanner/?relay=https://sky-delta-gold.vercel.app`. Only `*.vercel.app` and `*.workers.dev` addresses are accepted. Clear the box and save to go back to the built-in relay.

The relay only answers the app's own origin (`https://samwbest12-luna.github.io`).

## Airport board (for low planes)

"Check airport arrivals and departures" lists what landed or took off at your airport within 20 minutes of now, with registrations, from [AeroDataBox](https://aerodatabox.com) via RapidAPI (free BASIC plan: 400 units a month, 2 per board). The relay caches each board for 45 minutes and the phone caches it too. It uses the nearest airport (about 3,200 worldwide), or the ICAO code you set under My log.

The RapidAPI key is a secret on the relay called `RAPIDAPI_KEY`, never in the app or this repo. It's set on Vercel (Project, Settings, Environment Variables). For the Cloudflare fallback, add it under Worker, Settings, Variables and Secrets, type Secret.

## Data credits

Flight data from adsb.lol, adsb.fi, airplanes.live, adsb.one and OpenSky. Aircraft details from adsbdb.com. Airport boards from AeroDataBox. airports.json is built from OurAirports (public domain): large/medium airports with scheduled service.
