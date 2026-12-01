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
app/js/core/               pure logic: geo, graph, frontier search, roles, indicators, recommend, explain, engine
app/js/ui/                 DOM: map component, screens, router/state
app/data/graph.js          GENERATED street graph (window.Booma.GRAPH_DATA + module.exports)
data/source/overpass-cache.json   raw OpenStreetMap extract (ODbL), copied from the QuietMap build cache
scripts/serve.mjs          zero-dependency static server (npm start)                         [exists]
scripts/build-graph.mjs    graph builder: reads data/source/*, writes app/data/graph.js (npm run build:data)
tests/                     node:test files (npm test)
docs/                      brief, this file, DATA.md, VALIDATION.md, PITCH.md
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
- Time is `round(distance / 75 m per min)`; it is an estimate (pace-dependent) and says so.
- "Main-road share" = share of the route's *mapped length* on OSM `highway=primary|secondary|trunk`. It is a street
  fact, and it is a proxy for exposure — not a measurement of noise or crowds. Never write "X% less noise".
- Safety and accessibility are **never** shown as verified. Every route carries `safety: unknown` and
  `access: unknown` with the sentence in §5.6.
- Anything a user could read as live, GPS, medical or "verified safe" is forbidden (see §7 copy rules).

## 4. Data pipeline (`scripts/build-graph.mjs`)

Input: `data/source/overpass-cache.json` (3 cached Overpass responses: walkable ways, green areas, trees for bbox
`24.6545,46.7200,24.6820,46.7500`, Al Malaz, Riyadh). Offline and deterministic; a `--refresh` flag may refetch.
Output: `app/data/graph.js`.

Derived from the QuietMap generator (`C:\Users\ahmed\OneDrive\Desktop\QuietMap\scripts\generate-graph.mjs`,
read-only reference): walkable classes only; drops `foot=no|private`, `access=no|private` (unless `foot=yes`),
parking aisles/driveways/drive-throughs, car tunnels; splits ways at junctions; keeps the largest connected
component. Expected result for the existing snapshot: **2,475 junctions, 3,564 segments** — a different count is a
bug or a deliberate, documented change.

Facts and estimates are stored **separately** (different arrays / a clearly named `estimates` block), with
`meta` recording source, ODbL licence, snapshot date, bbox, builder version and the estimate-model version.
Per edge facts: endpoints, length (m), highway class, street name (ASCII only, else empty), named park polygon the
edge mostly lies in, fraction inside mapped green polygons, mapped trees nearby, and — when present in the OSM
tags — `maxspeed`, `lanes`, `surface`, `lit`, `sidewalk` (kept so the UI can show *coverage*: "lighting is mapped for 0% of
this route" is honest; "no lighting" is not). Per edge estimates (build-time, documented formulas in the script header,
same rule set as QuietMap so the original demo reproduces): `noise`, `crowd` (0–100, higher = more), `green` (0–100, higher = greener).

Approximate green-area circles that QuietMap used where OSM has no polygon are **estimates**, not facts — keep them out
of the fact fields.

## 5. Engine (`app/js/core/*`, public surface `Booma.Engine`)

### 5.1 Public API

```js
Booma.Engine.places                    // { all, origins, destinations, byId }
Booma.Engine.planTrip(originId, destinationId)   // -> Trip (pure; memoised)
Booma.Engine.evaluate(trip, prefs)               // -> Evaluation (pure)
Booma.Engine.CONSTANTS                           // planning constants, §5.5
Booma.Engine.STATUS                              // { fact:{label,blurb}, estimate:{...}, observed, unknown, unavailable }
```

`Place`: `{ id, name, kind, kindLabel, role: 'origin'|'destination', lat, lng, labelDir, demo? }`.
Supported origin: `metro` (Al Malaz Metro Station). Destinations: `zoo` (Malaz Zoo, the demo journey), `kap`
(King Abdullah Park), `kuwait` (Kuwait Roundabout Garden), `hospital` (Alam El Teb Hospital). Descriptions are
neutral kind labels — **no** unverifiable blurbs (QuietMap's "shaded paths", "busier at weekends", "calm walk" claims are dropped).

`Trip` = `{ ok:true, originId, destinationId, from, to, routes: Route[], absent: Absent[], headline, model }`
(or `{ ok:false, error:{ code, message } }`). `routes` are ordered Fastest → Balanced → Quietest and contain **only
meaningfully distinct routes** — never a duplicate to reach three. `headline` is "Three routes. Your choice." **only**
when three exist ("Two routes. Your choice." / "One route found." otherwise). `absent` explains each missing role
(`no-distinct-route` | `not-meaningfully-quieter`) in plain words for the UI.

`Route` = `{ id, role, label, distanceM, durationMin, durationMinExact, extraMin, coords:[[lng,lat]…], accessLinks:{startM,endM},
steps:[{at, type, name?, atM}], segments:[{i0,i1,cls,name,lengthM,noise,crowd,green,park}], edgeIds, indicators, eligible }`.
`extraMin` = displayed minutes minus the Fastest route's displayed minutes (so numbers on screen add up).
`coords` includes the short straight-line link from each pin to the nearest mapped junction (`accessLinks`); it is
disclosed as "not a mapped path".

`Indicator` = `{ id, label, status, value|null, unit|null, level:'low'|'moderate'|'high'|null, steps:1..5|null,
display, detail, source }`. Indicators on every route: `time`, `distance`, `mainRoad` (fact), `crowd`, `noise`,
`greenery` (estimates), `shade` (unavailable), `safety`, `access` (unknown), `observed` (unknown: "No field
observations yet"), plus `coverage` facts (surface / lighting / sidewalk mapped for N% of length).

`Evaluation` = `{ neutral, prefs, recommendedId|null, insufficientEvidence, message,
perRoute: { [routeId]: { fit:'best'|'good'|'weak'|null, headline, bullets:[{text,status}], compromises:[string], dataNote } } }`.

### 5.2 Route search

Exact **bi-criteria label-setting (Martins)** on (length, stimulation exposure), pruned at
`length ≤ MAX_DETOUR × fastest`. Stimulation per edge = `(noise + crowd) / 200` (0..1; equal weight, greenery is a
separate preference); exposure = Σ length × stimulation. This finds genuinely different intermediate routes that
weighted-sum A* cannot (verified on the QuietMap graph: Metro→Zoo has no distinct Balanced under weight sweeps, but
has several on the exact Pareto frontier).

### 5.3 Role assignment (relative labels, not guarantees)

- **Fastest**: minimum length (ties → lower exposure).
- **Quietest**: frontier point minimising `exposure/exposure_fastest + length/length_fastest` (equal weight for
  extra distance and stimulation). Must reduce mean stimulation by ≥ `MIN_STIMULATION_REDUCTION` **and** be
  distinct from Fastest, else it is absent (`not-meaningfully-quieter`). *This rule reproduces the original demo
  exactly for Metro→Zoo: 38 min / 83% main roads (Fastest) vs 42 min / 37% (Quietest).* The rule was chosen for
  being parameter-free; it was then checked against that demo — say so in docs.
- **Balanced**: frontier point strictly between Fastest and Quietest in length, distinct from both, closest to the
  middle of the trade-off (normalised length/exposure plane). Absent (`no-distinct-route`) if none qualifies.
- **Distinct** = shared edge length ≤ `DISTINCT_MAX_OVERLAP` (either direction) **and** differs from every other
  displayed route by ≥ 8 points of main-road share or ≥ 1 exact minute.
- The brief's Balanced numbers (40 min*, 58%*) are **placeholders**; Booma shows only what it computes.

### 5.4 Preferences and recommendation

`prefs = { avoidCrowds, avoidNoise, preferGreenery }` (booleans, independent). **None selected ⇒ `neutral: true`,
`recommendedId: null`**, no "match" language anywhere. Otherwise, per selected preference compute each route's
benefit in [0,1] *relative to the alternatives shown* (lower crowd/noise estimate, higher greenery estimate); a
difference smaller than the meaningful-difference constant counts as "no meaningful difference". Score = mean
benefit over preferences that have evidence. The highest score is recommended; scores within `TIE_BAND` are won by
the **shorter** route. If no selected preference has evidence, or the best route is not better than the others,
set `insufficientEvidence` and say so — do not guess. An `unknown`/`null` indicator contributes **zero** benefit and
can never raise a score. The user can always pick any route.

### 5.5 Constants (planning decisions, not measured facts)

`WALK_M_PER_MIN = 75` (4.5 km/h) · `MAX_DETOUR = 1.30` · `MAIN_ROAD_CLASSES = primary, secondary, trunk` ·
`MIN_STIMULATION_REDUCTION = 0.10` · `DISTINCT_MAX_OVERLAP = 0.85` · band edges for levels (index < 35 low,
35–59 moderate, ≥ 60 high; meter steps = round(index/20) clamped 1..5) · `TIE_BAND` · meaningful-difference
thresholds. All live in one exported object, with a comment saying why, and are covered by tests.

### 5.6 Mandatory sentences (use verbatim or very close)

- Safety/access: "Not verified. Booma leaves out segments that OpenStreetMap marks as no-foot or private. It has no data
  on pavements, crossings, lighting, kerbs or traffic, so it cannot say a route is safe or step-free."
- Crowd/noise: "Estimated from road type and nearby busy places. Not measured."
- Quietest: "Lowest estimated stimulation among the routes shown — not a guarantee."
- Access links: "Includes about N m of straight-line link between the pin and the nearest mapped street (not a mapped path)."

## 6. UI contract (summary — details belong to the UI code)

Flow: Welcome → Plan → Preferences → Compare → (Explore layers) → Walk (simulated) → Arrive. Hash routing
(`#/plan` …); a reload on a deep link with no state redirects to the start (no dead ends); every screen has a way back.

- **P0**: rebrand; Plan (supported origin + destination, demo journey obvious); Preferences (three independent
  switches + shade shown as *Unavailable*); Compare (distinct routes only, any route selectable, neutral state when no
  preferences, reasons + compromises, status tag on every number); high contrast, responsive, keyboard-operable;
  empty/error states.
- **P1** (only after P0 works): layers (crowds/noise/greenery) with legend + status label, default clean map; simulated
  walk with sparse environmental cues, a persistent "Simulation — not GPS" marker and an exit; arrival summary +
  optional feedback worded for a *simulated* journey (never field evidence); keyboard and mobile pass.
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
  var Geo = typeof module === 'object' && module.exports ? require('./geo.js') : Booma.Geo   // dependencies
  // ... implementation ...
  var api = { /* public */ }
  Booma.Thing = api
  if (typeof module === 'object' && module.exports) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
```

- No `import`/`export`, no `fetch`, no external URL in any `src`/`href`/`url()` that loads a resource.
- `package.json` has no `"type"` field (CommonJS). Test and script files use `.mjs`.
- Relative paths only. Pages must work from `file://`.
- Tests: `node --test` (Node's built-in runner). No test dependencies.
- Agents/automation do **not** run `git commit`; the maintainer commits per concern.

## 9. Verification checklist (see also the brief §6 and §9)

`npm test` green · canonical demo reproduced (Metro→Zoo 38/42 min, 83/37%) · every route card shows a status tag on
every number · neutral state shows no recommendation · selecting a non-recommended route works · no external requests ·
no "QuietMap" in user-facing files · 375 px and 1280 px layouts · keyboard-only run-through · contrast tests pass.
