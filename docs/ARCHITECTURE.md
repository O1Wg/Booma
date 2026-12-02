# Booma — architecture, rules and contracts

Status: working document for the hackathon MVP. The product source of truth is
[`BOOMA_MASTER_BRIEF.md`](./BOOMA_MASTER_BRIEF.md); where this file and the brief disagree, the brief wins.
If code and this file disagree, fix whichever is wrong **and say so in the commit**.

## 1. Principles

1. **Honest by construction.** Every number that can influence a decision carries an evidence status
   (street fact / estimate / observed / unknown / unavailable). Unknown is never zero and never improves a route.
2. **Recommend, explain, never force.** Every route is selectable regardless of recommendation. With no
   preferences selected there is **no** recommendation (neutral state).
3. **No backend, no paid service, no network at run time, no dependencies.** Everything opens by double-clicking
   an `index.html` (file://) and also under `npm start`. Node >= 20 is only needed for tests and the dev server.
4. **Classic scripts, no build step for browser code.** Files attach to `window.Booma`. Pure modules also export
   via `module.exports` so Node tests can `require()` them (UMD-lite, see §8).
5. **Small, reversible changes.** One concern per commit. The old QuietMap repository is read-only reference.

## 2. Repository layout

```
index.html                 Part 1 — identity site (start, story, logo, colour, type, voice, rules)
assets/css/tokens.css      shared design tokens (palette #252, type stacks, space, focus)   [exists]
assets/css/base.css        shared kernel: reset, buttons, status tags, focus                [exists]
assets/css/site.css        identity-site-only styles
assets/js/site.js          identity-site-only behaviour (progressive enhancement only)
assets/img/                booma-mark.svg, booma-icon.svg, favicon.svg (+ variants)         [exist]
app/index.html             Part 2 — the app
app/css/app.css            app-only styles
app/js/core/               pure logic, no DOM: constants, geo, places, graph, frontier, indicators, roles, routes, explain, recommend, engine
app/js/ui/                 DOM: map component, screens, router/state
app/data/graph.js          GENERATED street graph (window.Booma.GRAPH_DATA + module.exports)
data/source/overpass-cache.json   raw OpenStreetMap extract (ODbL), copied from the QuietMap build cache
scripts/serve.mjs          zero-dependency static server (npm start)                         [exists]
scripts/build-graph.mjs    graph builder: reads data/source/*, writes app/data/graph.js (npm run build:data; --check; --refresh)
scripts/report-trips.mjs   prints the real numbers of every supported trip for human review and checks the canonical demo
tests/                     node:test files (npm test): data*.test.mjs, engine*.test.mjs, ...
docs/                      brief, this file, DATA.md, UI-SPEC.md, VALIDATION.md, PITCH.md
```

## 3. Evidence model (the heart of the product)

| status | UI label | meaning | examples in this prototype |
|---|---|---|---|
| `fact` | **Street fact** | Read from OpenStreetMap geometry/tags (snapshot 2026-11-29). Not checked on the ground by Booma. | route length, street names, share of route on primary/secondary/trunk roads, named park a route crosses |
| `estimate` | **Estimate** | Produced by a Booma prototype rule from street facts. Not measured. | walking time (fixed 4.5 km/h pace), crowd level, noise level, greenery level |
| `observed` | **Observed** | A manual field observation with date, time and place. **None have been collected.** | — (the UI states "No field observations yet") |
| `unknown` | **Unknown** | Nothing collected. Never treated as zero, safe or good. | safety, step-free access, lighting, observed comfort |
| `unavailable` | **Unavailable** | No defensible data source exists in the prototype. | shade |

Rules:

- Road type is a **proxy**. Crowd/noise levels are *simulated estimates derived from road class, speed/lanes where
  mapped, proximity to the metro station/zoo/hospital and mapped greenery*. They are shown as coarse levels
  (low / moderate / high) with a 5-step meter — **never** as decibels, head-counts, percentages-of-noise or scores.
- Time is `max(1, round(distance / 75 m per min))`, where distance is the mapped street length plus the two straight-line pin links; it is an estimate (pace-dependent) and says so.
- "Main-road share" = share of the route's *mapped length* on OSM `highway=primary|secondary|trunk`. It is a street
  fact, and it is a proxy for exposure — not a measurement of noise or crowds. Never write "X% less noise".
- Safety and accessibility are **never** shown as verified. Every route carries `safety: unknown` and
  `access: unknown` with the sentence in §5.6.
- Anything a user could read as live, GPS, medical or "verified safe" is forbidden (see §7 copy rules).

## 4. Data pipeline (`scripts/build-graph.mjs`)

Input: `data/source/overpass-cache.json`, three cached Overpass responses (walkable ways, green areas, trees) for bbox
`24.6545,46.7200,24.6820,46.7500`, Al Malaz, Riyadh, OSM base timestamp 2026-11-29. The cache keys are the exact query
strings the old prototype sent, so the build is **offline and deterministic**: the same cache gives byte-identical output.
`npm run build:data` rebuilds `app/data/graph.js`; `node scripts/build-graph.mjs --check` fails if the committed file is
stale; `--refresh` may refetch from Overpass (never required; the snapshot date then moves; the tests exercise it only
against a loopback stand-in server, never the real service).

Rules (ported from the old generator, so the original demo reproduces): walkable highway classes only; drops
`foot=no|private`, `access=no|private` (unless `foot=yes`), parking aisles, driveways, drive-throughs, car tunnels; splits
ways at junctions; keeps the largest connected component. Result: **2,475 junctions, 3,564 segments, 274.7 km** (19 segments
outside the main network dropped). When the builder was ported, every segment's length, class, noise, crowd and green was
compared with the old prototype's generated graph and matched exactly (`tests/data.test.mjs` pins checksums of that result);
only the park-name fact differs, because it now comes from OSM polygons alone (below).

Output `app/data/graph.js` (about 230 KB; a classic script that sets `window.Booma.GRAPH_DATA` and `module.exports`):
`meta` (source, ODbL, snapshot date, bbox, builder and estimate-model versions, counts), `facts` and `estimates`, kept in
**separate structures**. Per segment, *facts*: endpoints, length (whole metres), OSM highway class, English/ASCII street
name (else empty), OSM way id, the named park polygon it mostly lies in (OSM polygons only), the share of it inside mapped
green polygons, mapped trees within 14 m (none in this extract) and, sparse and as raw OSM text, `maxspeed`, `lanes`,
`surface`, `lit`, `sidewalk`. A segment without a tag is *unknown*, not "none": the engine reports how much of a route is
mapped (coverage) and never reads absence as zero. Per segment, *estimates* (formulas in the script header, in
`estimates.model` and in `DATA.md`; the old prototype's rule set): `noise`, `crowd`, `green` (0-100 integers).
Approximate green circles, used where OSM has no polygon, feed the estimate formulas only and never a fact field.
Overpass returns whole ways, so 167 of the 2,475 junctions (at most about 1.3 km out) lie outside the query box.

## 5. Engine (`app/js/core/*`, public surface `Booma.Engine`)

### 5.1 Public API

```js
Booma.Engine.places                    // { all, origins, destinations, byId, district }
Booma.Engine.planTrip(originId, destinationId)   // -> Trip (pure; memoised; deeply frozen: copy before sorting)
Booma.Engine.evaluate(trip, prefs)               // -> Evaluation (pure; deeply frozen)
Booma.Engine.CONSTANTS                           // planning constants, §5.5 (frozen)
Booma.Engine.STATUS                              // { fact, estimate, observed, unknown, unavailable } each { id, label, blurb }
Booma.Engine.SENTENCES                           // the mandatory sentences, §5.6
Booma.Engine.PREFERENCES                         // [{ key, indicator, better, label }] the three independent preferences
Booma.Engine.ROLES                               // ['fastest', 'balanced', 'quietest']
Booma.Engine.getGraph()                          // decoded street network for the map (read-only); same as Booma.Graph.get()
Booma.Engine.dataInfo()                          // { source, attribution, snapshotDate, bbox, versions, counts } for "Data & limits"
```

Also public: `Booma.Indicators.band(index)` / `.meterSteps(index)` (the bands the map layers use) and
`Booma.Geo.pointAt(coords, cumM, d)` / `.nextStep(steps, d)` (a marker along a route for the simulated walk).

`Place`: `{ id, name, kind, kindLabel, role: 'origin'|'destination', lat, lng, labelDir, demo? }`. Supported origin: `metro`
(Al Malaz Metro Station). Destinations: `zoo` (Malaz Zoo, the demo journey), `kap` (King Abdullah Park), `kuwait` (Kuwait
Roundabout Garden), `hospital` (Alam El Teb Hospital). `kindLabel` is a neutral label ("Zoo", "Park"); there are **no**
descriptions, because the old prototype's blurbs ("shaded paths", "busier at weekends", "calm walk") were unverifiable.

`Trip` = `{ ok:true, originId, destinationId, from, to, routes: Route[], absent: Absent[], headline, model }`, or
`{ ok:false, error:{ code, message } }` with `code` one of `unknown-place`, `same-place`, `unsupported-pair`, `too-close`,
`no-path` (planTrip never throws for bad input). `routes` are ordered Fastest, Balanced, Quietest and contain **only meaningfully distinct
routes**, never a duplicate to reach three. `headline` is "Three routes. Your choice." **only** when three exist ("Two
routes. Your choice." / "One route found." otherwise). `absent` = `[{ role, label, code, message }]` explains each missing
role in plain words (`code`: `no-distinct-route` | `not-meaningfully-quieter`). `model` = `{ search, detourCap, paceMPerMin,
frontierSize, fastestMappedM, snapshotDate, source, estimateModelVersion }`.

`Route` = `{ id, role, label, roleNote, originId, destinationId, headline, eligible,
distanceM, mappedM, durationMin, durationMinExact, extraMin, extraM, overlapWithFastestPct,
mainRoadPct, via, parks:[{name,lengthM}], coverage:{surfacePct,lightingPct,sidewalkPct}, byClass, minorPathPct, minorUnmappedPct,
coords:[[lng,lat]…], cumM:[…], accessLinks:{startM,endM,totalM,note|null},
steps:[{at, atM, type, name?}], segments:[{i0,i1,edgeId,cls,name,lengthM,noise,crowd,green,park}], edgeIds, nodeIds,
stats:{noiseIndex,crowdIndex,greenIndex,stimulation,exposure}, indicators }`.

- `distanceM` = `mappedM` (sum of mapped segment lengths) + the two pin links, each rounded, so the parts add up.
  `durationMin` = `max(1, round(distanceM / 75))` (an estimate); `extraMin` = displayed minutes minus the Fastest route's
  displayed minutes (so numbers on screen add up); `extraM` likewise in metres.
- `coords` runs from the origin pin to the destination pin and includes the short straight-line link from each pin to the
  nearest mapped junction (`accessLinks`), disclosed as "not a mapped path". Anything before `segments[0].i0` or after the
  last `segments[].i1` is a link. `cumM[i]` is the distance along `coords` at vertex `i` (it can differ from `distanceM` by a few metres).
- `segments` has one entry per mapped segment, in order, indexing into `coords`; `noise`/`crowd`/`green` there are the 0-100
  estimate indices for the map layers (never display the number; use `Booma.Indicators.band`). `steps` are turn
  instructions ported from the old prototype (`at` = index in `coords`, `atM` = metres along, `type` = `left|right|slight-*|sharp-*|uturn`).
- `via` is the named OSM park polygon the route spends at least 150 m and 20% of its length in, else null.
- `stats` holds the unrounded route means (0-100 indices; mean stimulation 0..1; exposure in metre-points) for tests and
  review. They are **not** for display.

`Indicator` = `{ id, label, status, value|null, unit|null, level:'low'|'moderate'|'high'|null, steps:1..5|null, better:
'lower'|'higher'|null, display, detail, source }` (+ `parts` on `coverage`). Indicators on every route, in this order and with
these statuses: `time` (estimate), `distance` (fact), `mainRoad` (fact), `crowd`, `noise`, `greenery` (estimates; `value` is
an internal 0-100 index: **show `display`, `level` and `steps`, never the number**), `shade` (unavailable), `safety`,
`access` (unknown, "Not verified"), `observed` (unknown, "None yet"), `coverage` (fact: surface / lighting / sidewalk mapped
for N% of the route; unmapped is *unknown*, not absent). An estimate that cannot be computed becomes an `unknown`
indicator with no value, never a zero.

`Evaluation` = `{ neutral, prefs, selected, recommendedId|null, insufficientEvidence, reason, tied, message,
perRoute: { [routeId]: { fit:'best'|'good'|'weak'|null, fitLabel, internalScore, headline, bullets:[{text,status}],
compromises:[string], dataNote } } }`. `reason` is null | `no-preferences` | `single-route` | `no-evidence` | `no-difference` |
`no-routes`. `message` is the sentence for the top of the compare screen ("Quietest — Four extra minutes. Less main-road
exposure. You can choose any route."). `internalScore` is for tests; it is never shown.

### 5.2 Route search (`frontier.js`)

Exact **bi-criteria label-setting (Martins)** on (length, exposure), pruned at `length ≤ MAX_DETOUR × shortest`.
Stimulation per metre = `noise + crowd` (each 0-100, equal weight; greenery is a separate preference); exposure = Σ length ×
stimulation. Everything is an integer, so comparisons are exact and the output is deterministic. Two Dijkstra runs from the
destination bound the search (remaining length against the cap, remaining exposure against the best exposure found). The result
is the complete Pareto frontier (Metro to Zoo: 40 routes in a few milliseconds), tested against an independent naive implementation. A
weighted-sum A* cannot return the in-between routes: for the demo pair every blend collapses onto Fastest or the old
"peaceful" route, although the network holds several genuinely different intermediate routes.

### 5.3 Role assignment (`roles.js`; relative labels, not guarantees)

- **Fastest**: minimum length (ties go to lower exposure).
- **Quietest**: among frontier routes that cut mean stimulation by at least `MIN_STIMULATION_REDUCTION` (relative, inclusive)
  **and** are distinct from Fastest, the one minimising `exposure/exposure_fastest + length/length_fastest` (extra distance and
  extra quiet weighed equally; parameter-free). If none qualifies it is absent (`not-meaningfully-quieter`), so that message is
  literally true within the detour cap. *The rule was chosen for being parameter-free and then checked against the original demo,
  which it reproduces from the street data: Metro to Zoo 38 min / 83% main roads (Fastest) against 42 min / 37% (Quietest).*
- **Balanced**: a frontier route strictly between Fastest and Quietest in length, distinct from both, nearest (Euclidean) to the
  middle of the trade-off in the plane where x = share of the extra distance and y = share of the exposure cut (Fastest is
  (0,0), Quietest (1,1)); closer-to-start routes win ties. Absent (`no-distinct-route`) if none qualifies, or if there is no Quietest.
- **Distinct** = neither route shares more than `DISTINCT_MAX_OVERLAP` (85%) of its mapped length with the other **and** they differ
  by at least 8 points of main-road share or one exact minute (75 m).
- The brief's Balanced numbers (40 min*, 58%*) are **placeholders**; Booma shows only what it computes. (For the demo trip
  the computed Balanced happens to be 40 min and 60%; nothing was tuned toward the placeholder.)

### 5.4 Preferences and recommendation (`recommend.js`)

`prefs = { avoidCrowds, avoidNoise, preferGreenery }`: three independent booleans (only `true` selects). **None selected ⇒
`neutral: true`, `recommendedId: null`**, no "match" language anywhere; the bullets then describe all three estimates. Otherwise,
per selected preference each route's benefit is in [0,1] *relative to the routes shown*: the best estimate scores 1 and the
worst 0 (lower is better for crowd and noise, higher for greenery). If the best-to-worst spread is below `MEANINGFUL_DIFF`
(6 index points) or fewer than two routes have a usable value, that preference has **no evidence**, is not used to rank, and
its bullets say "about the same". score = mean benefit over the preferences with evidence. An `unknown`, null or
non-estimate indicator contributes **zero** and can never raise a score. Scores within `TIE_BAND` of the top are a tie and
the **shorter** route is recommended (`tied: true`, and the message says so). When nothing can honestly be concluded,
`insufficientEvidence` is true and `recommendedId` null, with `reason` `single-route`, `no-evidence` (unknown, or only one
value) or `no-difference` (spread too small, or every route scores about the same). The user can always pick any route.
`fit` is `best` within the tie band of the top, `good` from `FIT_GOOD_FROM`, otherwise `weak`.

### 5.5 Constants (planning decisions, not measured facts; all in `constants.js`, each with its reason, pinned by tests)

`WALK_M_PER_MIN = 75` (4.5 km/h) · `MAX_DETOUR = 1.30` · `MAIN_ROAD_CLASSES = primary, secondary, trunk` ·
`MINOR_PATH_CLASSES = service, footway, path, track, pedestrian, cycleway, corridor` · `STIMULATION_UNITS_MAX = 200` ·
`MIN_STIMULATION_REDUCTION = 0.10` · `DISTINCT_MAX_OVERLAP = 0.85`, `DISTINCT_MIN_MAIN_ROAD_POINTS = 8`,
`DISTINCT_MIN_EXACT_MINUTES = 1` · bands (index < 35 low, 35-59 moderate, ≥ 60 high; meter steps = round(index/20) clamped
1..5) · `TIE_BAND = 0.05` · `MEANINGFUL_DIFF = 6` index points per estimate · `FIT_GOOD_FROM = 0.5` ·
`MEANINGFUL_MAIN_ROAD_POINTS = 8` · `MINOR_PATH_NOTE_MIN_PCT = 10` · `ACCESS_LINK_NOTE_MIN_M = 5` · `PARK_VIA_MIN_M = 150`,
`PARK_VIA_MIN_SHARE = 0.2` · the turn-instruction thresholds (`TURN`).

### 5.6 Mandatory sentences (verbatim; `Booma.Engine.SENTENCES`)

- Safety/access (`indicators.safety.detail`, `.access.detail`): "Not verified. Booma leaves out segments that OpenStreetMap
  marks as no-foot or private. It has no data on pavements, crossings, lighting, kerbs or traffic, so it cannot say a route is
  safe or step-free."
- Crowd/noise (`indicators.crowd.detail`, `.noise.detail`): "Estimated from road type and nearby busy places. Not measured."
- Quietest (`route.roleNote`): "Lowest estimated stimulation among the routes shown — not a guarantee."
- Access links (`route.accessLinks.note`, when the links total at least 5 m): "Includes about N m of straight-line link between
  the pin and the nearest mapped street (not a mapped path)."
- Every evaluation's `dataNote` begins "Crowd and noise are simulated estimates from road type and nearby busy places, not measurements."

## 6. UI contract (summary — details belong to the UI code)

Flow: Welcome → Plan → Preferences → Compare → (Explore layers) → Walk (simulated) → Arrive. Hash routing
(`#/plan` …); a reload on a deep link with no state redirects to the start (no dead ends); every screen has a way back.

- **P0**: rebrand; Plan (supported origin + destination, demo journey obvious); Preferences (three independent
  switches + shade shown as *Unavailable*); Compare (distinct routes only, any route selectable, neutral state when no
  preferences, reasons + compromises, status tag on every number); high contrast, responsive, keyboard-operable;
  empty/error states.
- **P1** (built after P0 worked): layers (crowds/noise/greenery) with legend + status label, default clean map; simulated
  walk with sparse environmental cues, a persistent "Simulation — not GPS" marker and an exit; arrival summary +
  optional feedback worded for a *simulated* journey (never field evidence); keyboard and mobile pass. See
  [`UI-SPEC.md`](./UI-SPEC.md) section 10 for what was built and where it differs from the plan.
- The map is an offline **schematic** drawn from the street graph (SVG; pan/zoom/keyboard), not tiles. Attribution:
  "© OpenStreetMap contributors (ODbL)".

## 7. Copy rules

Voice ≈ 80% quiet intelligence / 20% urban confidence: short, observant, direct. No motivational coaching.
Approved lines: "The city has more than one path." · "Three routes. Your choice." (only if three exist) ·
"Four extra minutes. Less main-road exposure." · "Journey complete." · "Did the route meet your expectations?"

Forbidden: live / real-time / GPS (except "not GPS") · "safe route" / "verified" about safety · comfort or calm *scores* ·
decibels · "% less noise/crowds" · medical or wellness claims (anxiety, stress, healing, therapy) · "AI-powered" ·
unverifiable place blurbs · any claim of field observations or user testing that did not happen.
Never leave "QuietMap" in anything user-facing (it may appear only in README/docs history).

## 8. Conventions

UMD-lite module pattern (browser global + Node `require`):

```js
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var isNode = typeof module === 'object' && module.exports
  var Geo = isNode ? require('./geo.js') : Booma.Geo   // dependencies
  if (!Geo) throw new Error('Booma.Geo is missing: load js/core/geo.js before thing.js')   // fail loudly, name the file
  // ... implementation ...
  var api = { /* public */ }
  Booma.Thing = api
  if (isNode) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
```

- No `import`/`export`, no `fetch`, no external URL in any `src`/`href`/`url()` that loads a resource.
- Core code (`app/js/core/*`) is pure: no DOM, no clock (`Date`), no `Math.random`, no network, no storage, no timers. A test scans for it.
- `package.json` has no `"type"` field (CommonJS). Test and script files use `.mjs`.
- Relative paths only. Pages must work from `file://`.
- Tests: `node --test` (Node's built-in runner). No test dependencies.
- Agents/automation do **not** run `git commit`; the maintainer commits per concern.

### Browser load order

Classic scripts, paths relative to `app/index.html`, in this order (a module whose dependency has not loaded throws an
error naming the missing file; `tests/engine-umd.test.mjs` loads exactly this list in a simulated browser global):

```
data/graph.js
js/core/constants.js
js/core/geo.js
js/core/places.js
js/core/graph.js
js/core/frontier.js
js/core/indicators.js
js/core/roles.js
js/core/routes.js
js/core/explain.js
js/core/recommend.js
js/core/engine.js
```

## 9. Verification checklist (see also the brief §6 and §9)

`npm test` green · canonical demo reproduced (Metro→Zoo 38/42 min, 83/37%) · every route card shows a status tag on
every number · neutral state shows no recommendation · selecting a non-recommended route works · no external requests ·
no "QuietMap" in user-facing files · 375 px and 1280 px layouts · keyboard-only run-through · contrast tests pass.
