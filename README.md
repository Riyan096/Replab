# RepLab

A research-based workout tracker for training at home with only dumbbells (no bench, no pull-up bar), with a one-tap switch to full-gym exercises later.

It's an installable web app: no App Store, no Mac, no account. All data stays on your phone.

## Install on iPhone
1. Open the site in **Safari**.
2. Tap **Share** (square with an up-arrow), then **Add to Home Screen**, then **Add**.
3. Launch RepLab from the home-screen icon. It runs full-screen and works offline.

## What's inside
- 3 beginner programs: 2-day full body, 3-day full body (recommended), 4-day upper/lower
- 22 home exercises + 18 gym equivalents, each with target muscles, setup, cues, common mistakes, the research behind it and how to progress
- Workout logger with rest timer, automatic double-progression suggestions (aware of your heaviest dumbbell), exercise swaps
- Weekly sets per muscle, personal bests, history, JSON backup/restore
- "The science" tab summarising the studies the plan is built on

## Updating
Change files and push. The service worker (`sw.js`) caches the app. Bump `CACHE` in `sw.js` when you release changes so phones pick them up.
