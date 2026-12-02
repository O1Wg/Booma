# بُومَة · Booma

**See beyond the route.** · للطرق أسرار.

Booma is a pedestrian navigation prototype for **Al Malaz, Riyadh**. It compares walking routes, explains what differs
between them and what each costs, and lets the person choose. It recommends only when you have said what matters, and it
labels every number as a street fact, an estimate, or something nobody knows.

> **This is a hackathon prototype.** Crowd, noise and greenery levels are **simulated estimates** from road type, not
> measurements. The "walk" is a **simulation**, not GPS. Nothing here has been tested with users or checked on the ground,
> and Booma cannot say any route is safe. Do not rely on it to walk anywhere.

![The Booma app: the demo journey from Al Malaz Metro Station to Malaz Zoo. Two preferences are switched on, three routes are compared, a route other than the recommended one is chosen, a map layer is shown, the simulated walk runs at 4x, and the journey ends with the optional feedback.](docs/demo.gif)

*A real run of the real app, not a mock-up. The marker in the walk is a simulation, not GPS; crowd, noise and greenery are simulated estimates.*

Two parts, one repository, no backend, no accounts, no network at run time:

| | |
|---|---|
| **Identity site** (`index.html`) | The brand: story, owl mark, palette with exact hex values and computed contrast, typography, voice, do and don't rules. |
| **The app** (`app/index.html`) | Welcome, Plan, Preferences, Compare, a simulated Walk and an Arrival summary, on an offline schematic map. |

## Run it

You need nothing for the identity site and the app themselves: **double-click `index.html`** or `app/index.html`
(they work from `file://`). To use the small local server, tests and data tools you need Node 20 or newer; there are no
dependencies to install.

```powershell
npm start          # http://localhost:5757/  (identity site)   http://localhost:5757/app/  (the app)
npm test           # 363 tests, Node's built-in runner
npm run build:data # rebuild app/data/graph.js from the saved OpenStreetMap extract (offline, deterministic)
node scripts/report-trips.mjs   # print the real numbers of every supported trip
npm run demo:gif   # re-record docs/demo.gif and docs/identity.gif from the real pages (needs Chrome or Edge)
```

`npm run demo:gif` drives a headless Chrome through the actual app and encodes the screenshots with a small encoder of
its own (`scripts/lib/gif.mjs`, tested against an independent decoder). It uses a fresh browser profile, so none of your own
data is involved. Committing a new recording adds about 2 MB to the repository history, so re-record sparingly.

Another port: `$env:PORT=8080; npm start`. Tested in Chromium only (Chrome and the Claude desktop browser pane); Firefox
and Safari have not been tried.

![The identity site: the hero map draws itself once (the dashed and dotted alternatives, then the amber route, then the owl pin), followed by the logo, colour, type and voice sections.](docs/identity.gif)

**Motion** is deliberately small. The identity site's hero map draws itself once, and app screens fade in briefly. Nothing
loops, and all of it is switched off for anyone whose system asks for reduced motion (a test enforces this for the site
and app stylesheets). The map's only continuous motion is the simulated walk, which the person starts and can pause.

## The demo journey

Al Malaz Metro Station to Malaz Zoo. Computed from the street data by the engine (reproduce with `report-trips.mjs`):

| Route | Walking time (estimate) | Share of route on main roads (street fact) |
|---|---:|---:|
| Fastest | 38 min | 83% |
| Balanced | 40 min | 60% |
| Quietest | 42 min | 37% |

Fastest and Quietest reproduce the original demo's figures. The brief's Balanced numbers (40 min, 58%) were **placeholders**;
Booma computes its own Balanced route, and shows only computed values. +4 minutes for 46 points less main-road share is a
change in where the route runs, **not** a measured reduction in noise, crowds or discomfort.

All four supported destinations (Malaz Zoo, King Abdullah Park, Kuwait Roundabout Garden, Alam El Teb Hospital) have three
distinct routes from the metro station. A route that does not exist is never invented: if the map held only two, the
screen would say so.

## How it decides

- **Routes.** An exact two-criteria search (distance against estimated stimulation, `noise + crowd`) finds genuinely
  different routes that a weighted shortest-path search misses. Roles are relative to the routes shown, not guarantees:
  *Fastest* is the shortest; *Quietest* weighs extra distance and extra quiet equally (no tuning parameter); *Balanced* is
  the distinct route nearest the middle of that trade-off. Routes must differ in streets and in main-road share or time.
- **Preferences.** Three independent switches: avoid crowds, avoid noise, prefer greenery. **With none on, nothing is
  recommended and nothing is pre-selected.** With some on, the recommended route is pre-selected and carries a badge, but any
  route can be chosen and a manual choice is never overridden. Where the routes barely differ, or the evidence is missing,
  Booma says so instead of guessing. An unknown value never improves a route's score.
- **Evidence.** Every number carries one of five labels, drawn with a shape and a border style as well as words:
  **Street fact** (from OpenStreetMap), **Estimate** (Booma's prototype rules), **Observed** (a field observation: none
  exist), **Unknown** (never treated as zero or safe) and **Unavailable** (shade: no defensible data). Crowds, noise and
  greenery are shown as a word and a five-step meter, never as a score or a unit of sound.

The full rules are in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), the data and estimate formulas in
[`docs/DATA.md`](docs/DATA.md), the screens in [`docs/UI-SPEC.md`](docs/UI-SPEC.md), the demo script in
[`docs/PITCH.md`](docs/PITCH.md) and the brief itself in [`docs/BOOMA_MASTER_BRIEF.md`](docs/BOOMA_MASTER_BRIEF.md).

## What is real, estimated and unknown

- **Real (street facts):** the street network, lengths, road classes, street names, mapped parks. An OpenStreetMap snapshot
  from **2026-11-29** (2,475 junctions, 3,564 segments, 274.7 km), read from a saved copy. Not checked on the ground by
  anyone on this project, and not updated.
- **Estimated:** walking time (fixed 4.5 km/h, plus about 60 m of straight-line link between each pin and the nearest
  mapped street), and the crowd, noise and greenery levels (the earlier prototype's rule set, kept unchanged so the original
  demo reproduces).
- **Unknown:** sidewalks, crossings, lighting (tagged on about 7% of the network), shade, time of day, real crowds and real
  noise, safety, step-free access. **No field observations have been collected.**

## Layout

```
index.html, assets/        identity site, shared tokens, owl mark
app/index.html             the app;  app/css/   app/js/core/ (engine, pure)   app/js/ui/ (map, screens)   app/data/graph.js (generated)
data/source/               the saved OpenStreetMap extract (ODbL)
scripts/                   serve.mjs, build-graph.mjs, report-trips.mjs
tests/                     node:test files for the data, engine, map geometry, walk model, UI state and copy rules
docs/                      brief, architecture, data, UI spec, pitch, validation protocol
```

Browser code is classic `<script>` files on `window.Booma` (no bundler, no modules, no `fetch`), and the pure modules also
`require()` in Node, which is how they are tested.

## Verification, honestly

- `npm test` passes (363 tests): the engine against the original demo's figures, every route and cue of all four trips,
  the evidence rules, forbidden wording, no external requests, palette discipline and computed colour contrast.
- Checked **by hand in a browser** (Chromium): every screen at phone width (375 px) for console errors, horizontal overflow,
  touch-target sizes and computed text contrast (worst case 5.22:1); the whole flow including layers, the walk (pause,
  speed, exit, skip) and the feedback saving; the two-column layout at 1280 px by measurement; the map's keyboard controls.
- Loaded **from `file://`** in headless Chrome: the identity site, the Welcome screen, and the Plan screen with the map
  drawn from the street graph.
- **Not done:** a real screen reader, real phones, Firefox and Safari, a full accessibility audit, and any user testing.

## Unfinished and known limits

- **Validation not run.** The five-person stated-preference test is written down (`docs/VALIDATION.md`), with an empty results
  sheet. There are **no results**. Nothing here shows people would choose a longer route.
- **No field observations**, so every comfort number is a simulation. Quietest is not a safety guarantee.
- **Pitch not rehearsed, no backup video recorded.**
- **Identity.** The owl is a direction asset, not a final logo. The name, tagline and logo are not legally cleared or
  user-tested. No font files are bundled: Space Grotesk and IBM Plex Sans Arabic show only where installed, otherwise system
  fonts. No code licence has been chosen.
- **Scope.** One metro station, one district, one direction. English UI with the Arabic brand only. No shade or heat model, no
  time-dependent conditions, no live data, accounts, backend or community reports.
- **Small rough edges.** The meter and the word can disagree at a boundary (a high-band value can fill three of five squares).
  On a very small map the layer legend takes much of the space. Feedback is stored on the device and has no export.

## Credits

Street data © OpenStreetMap contributors, ODbL 1.0 ([openstreetmap.org/copyright](https://www.openstreetmap.org/copyright)).
Booma began from the earlier **QuietMap** prototype, which is untouched: its street graph, estimate rules and routing ideas
were read and ported into this new repository, where the engine, the evidence model, the map and every screen are new.
