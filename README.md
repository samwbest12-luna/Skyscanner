# Skyscanner

A plane spotting web app for iPhone. Point your phone at a plane and it works out which aircraft it is, registration included, from your GPS position, compass, tilt and live ADS-B data. Then log the sighting with an optional photo.

It runs in Safari. No app store, no computer. Open the GitHub Pages link, tap **Start spotting**, then add it to your Home Screen with Share, then Add to Home Screen.

## How it works

1. GPS gives your position. The device orientation gives where the back camera points (azimuth and elevation).
2. Every 5 s it pulls aircraft within 25 nm from a free community ADS-B feed: [adsb.fi](https://adsb.fi), then [airplanes.live](https://airplanes.live), then [adsb.lol](https://adsb.lol), using whichever works. All are personal, non-commercial use only.
3. Positions are extrapolated for data age, converted to azimuth and elevation in your sky, and ranked by angular miss from where you're pointing. It's shown on a heading-up sky radar.
4. Tap the match. Details come from [adsbdb.com](https://www.adsbdb.com). Sightings, with photos, are stored on the phone in IndexedDB, and you can export them as CSV.

## Files

- `geo.js`: all the maths (camera direction, sky positions, ranking, reg normalising, feed parsing). Unit tested.
- `feeds.js`: live feed fallback chain and the adsbdb lookup.
- `store.js`: IndexedDB log.
- `app.js`, `index.html`, `style.css`: UI.

Run the tests with `npm test` (Node 20+). No build step.

## Known guesses (verify outside)

- **iOS compass**: Safari gives orientation relative to an arbitrary start, so the app learns the north offset from `webkitCompassHeading` whenever the phone is held fairly flat. Hold it flat for a second before raising it. Until then it uses the raw compass heading.
- **Feeds from a browser**: whether each feed allows browser requests (CORS) is untested. The status line says which feed is working, or why none is.
- **Storage**: Safari may clear site data after 7 days without a visit unless the app is on the Home Screen. Export now and then.
