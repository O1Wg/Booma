# Booma app — UI specification

Companion to [`ARCHITECTURE.md`](./ARCHITECTURE.md) (engine contract, evidence model, copy rules) and
[`BOOMA_MASTER_BRIEF.md`](./BOOMA_MASTER_BRIEF.md) (source of truth). The engine already exists under
`app/js/core/` — read its code for exact shapes. This file says how the **app** (`app/index.html`) looks and behaves.

## 1. Shell

`app/index.html`, classic scripts only, works from `file://`.

- Stylesheets in order: `../assets/css/tokens.css`, `../assets/css/base.css`, `css/app.css`, `css/map.css`.
- Scripts at end of `<body>`, in dependency order: `data/graph.js`, `js/core/*.js`, `js/ui/map.js`, the other
  `js/ui/*.js`, `js/ui/app.js` (boots last).
- `<noscript>`: "Booma needs JavaScript to compare routes. The identity site (../index.html) works without it."
- Banner: owl mark (inline `<svg>` using `fill="currentColor"` + the path from `assets/img/booma-mark.svg`, amber), wordmark
  **BOOMA** (display font, tracked) and Arabic **بُومَة** (`lang="ar" dir="rtl"`), link "Identity" → `../index.html`,
  button "Data & limits" (opens the dialog in §7).
- Skip link to `#main`. One `<section>` per screen inside `<main id="main">`; only the active one is visible
  (`hidden` attribute). On every screen change: move focus to that screen's `<h1 tabindex="-1">`, update
  `document.title` ("Plan · Booma"), and announce via a polite live region.
- A thin persistent strip under the banner: "Prototype · Al Malaz, Riyadh · Street data © OpenStreetMap
  contributors (ODbL)". This is attribution and honesty, not decoration.
- Language: English UI. Only the brand (name, tagline) is bilingual. No RTL layout work (out of scope).

## 2. State and routing

Hash routes: `#/` welcome · `#/plan` · `#/preferences` · `#/compare` · `#/walk` · `#/arrive`. Browser back/forward
must work. State:

```js
{ originId: 'metro', destinationId: null, prefs: { avoidCrowds:false, avoidNoise:false, preferGreenery:false },
  trip: null, evaluation: null, selectedRouteId: null, layer: 'none', walk: {...}, feedback: {...} }
```

- `trip = Booma.Engine.planTrip(originId, destinationId)`, `evaluation = Booma.Engine.evaluate(trip, prefs)` —
  recompute whenever destination or prefs change. Never cache stale evaluation.
- Keep destination + prefs in `sessionStorage` (inside try/catch; ignore failures) so a reload on `#/compare` works.
- **No dead ends.** Guards: `#/preferences` / `#/compare` without a destination → `#/plan` with the inline note "Choose a
  destination first."; `#/walk` / `#/arrive` without a selected route → `#/compare` (or `#/plan` if no trip). Unknown hash →
  welcome. Every screen has a visible way back.
- A global `error` listener shows a dismissible banner "Something went wrong. Reload to start again." with a Reload button.

## 3. Screens (P0 unless marked P1)

### Welcome `#/`
Large owl mark, h1 "The city has more than one path.", line "Booma compares walking routes and explains the
trade-offs. The choice is yours.", brand lines "See beyond the route." and "للطرق أسرار.", primary **Start**
(→ plan), note "Prototype for Al Malaz, Riyadh. Crowd and noise are simulated estimates." and a quiet link to the
identity site. No lengthy onboarding.

### Plan `#/plan`
h1 "Where are you walking?" Two grouped radio lists (native `<input type="radio">`):
**From** — Al Malaz Metro Station (selected; note "The only station supported in this prototype");
**To** — Malaz Zoo (tag "Demo journey"), King Abdullah Park, Kuwait Roundabout Garden, Alam El Teb Hospital.
A schematic map preview shows all five pins (labels, no routes); clicking a destination pin selects it.
**Continue** is disabled until a destination is chosen, with the hint "Choose a destination to continue." plus a
secondary shortcut **Use the demo journey** (selects Malaz Zoo and goes to Preferences). Back → welcome.

### Preferences `#/preferences`
h1 "What matters on this walk?" and "Choose any, none or all. You can change this later."
Three independent switches (native checkbox with `role="switch"`, visible On/Off **text** and a check icon, not colour alone):
**Avoid crowds** · **Avoid noise** · **Prefer greenery**, each with a one-line description that names its evidence
("Uses estimated crowd levels from road type and nearby busy places."). A fourth, disabled row **Prefer shade** with the
`Unavailable` tag and "No defensible shade data yet." When nothing is on, show: "With nothing selected, Booma shows the
routes without recommending one." Buttons: **Show routes** (primary), **Back**.

### Compare `#/compare` (the core of the product)
- Map + panel (§5). h2 = `trip.headline` ("Three routes. Your choice." only when three exist).
- Preference summary chips ("Avoiding crowds", "Avoiding noise", "Preferring greenery") or "No preferences set", plus
  **Change preferences** (→ preferences, keeps the trip).
- **Neutral state** (no prefs): no badge, no "recommended", no match language. Message: "No preferences selected, so
  Booma isn't recommending a route. Compare them below, or set preferences."
- **Personalised state**: the recommended route gets a text badge "Matches your preferences" (+ icon) and a sentence
  at the top naming the route and why ("Quietest — Four extra minutes. Less main-road exposure."), followed by
  "You can choose any route." If `evaluation.insufficientEvidence`, say so plainly instead of recommending.
- One card per route in `trip.routes` (native radio group; ALL selectable regardless of recommendation).
  **Neutral state: NO route is pre-selected** (equal footing — pre-selecting Fastest would quietly act as a
  recommendation): the map draws every route in the unselected style, no card is highlighted, and "Walk this route" is
  disabled/hidden with the hint "Choose a route to continue." **Personalised state:** the recommended route is
  pre-selected (with its badge) until the user chooses another; a manual choice is kept when preferences change
  (unless that route no longer exists), and never overridden.
  Card contents: role label + line-pattern swatch (solid / dashed / dotted); estimated time (`38 min`), `+4 min`
  vs Fastest (omit on Fastest), distance; headline sentence from the evaluation; indicator rows, **each with its
  status tag**: Main roads `83%` Street fact · Crowds meter+word Estimate · Noise meter+word Estimate · Greenery
  meter+word Estimate · Shade "Unavailable" · Safety & access "Not verified" (Unknown); a **Why this route**
  disclosure (bullets with status tags, compromises, data note, access-link and coverage lines).
- For each entry in `trip.absent`, show a quiet note using its message (e.g. "No distinct Balanced route found in the
  map data."). Never show a placeholder card or a duplicate route.
- Persistent notice: "Crowd, noise and greenery are simulated estimates from road type and nearby busy places. Distance and
  main-road share come from OpenStreetMap. No field observations yet." + **Data & limits** button.
- Actions: **Walk this route (simulation)** → walk (P1; until P1 exists, hide it — never show a broken button);
  **Change preferences**; **Back to plan**.
- Engine failure (`ok:false`): error panel "Booma couldn't plan this trip." + reason + buttons to choose another
  destination. One route only: show it with the `absent` explanation.
- Mobile: selecting a card also scrolls/focuses so the map highlight is visible; the primary action bar is sticky.

### Explore layers (P1, inside Compare)
A "Map layers" control: radio group **None (clean map)** (default) / **Crowds (estimate)** / **Noise (estimate)** /
**Greenery (estimate)**. Segments are recoloured by estimated band using **neutral luminance and line width**, not
amber and not hue alone: low = thin #696D71, moderate = medium #B4B8BC, high = thick #FFFFFF. A legend lists the three
levels in words, the unit-free meaning ("estimated — not measured"), the source/status tag, and for greenery "mapped
parks and trees (OpenStreetMap) plus estimate". Amber stays reserved for the selected route.

### Walk (P1) `#/walk`
Simulated turn-by-turn. A persistent `Simulation — not GPS` marker (use `.tag--sim`) is always visible. Instruction
card (next turn + distance, from `route.steps`), progress bar, remaining distance/time (estimates), a sparse
environmental cue region (`aria-live="polite"`, at most one cue per ~600 m, e.g. "Main road ahead. Estimated noise: higher." with
the Estimate tag; derived from `route.segments`, never invented), controls: Pause/Resume, speed (1× / 2× / 4×), Skip to arrival,
**Exit simulation** (confirm, → compare). Map follows the walker with a trail. The whole walk takes about 40 s at 1×.
Honour `prefers-reduced-motion` (step positions instead of smooth animation).

### Arrive (P1) `#/arrive`
h1 "Journey complete." Summary of the chosen route: estimated time and difference vs Fastest, main-road share (fact),
crowd/noise/greenery bands (estimates) and the one-sentence trade-off. State clearly: "This was a simulated walk."
Optional feedback worded for a **simulated** journey: "Did the route meet your expectations?" (Yes / Partly / No) and
"Would you choose this route again?" (Yes / No / Not sure), note "Your answers describe the demo and what you expected from the
comparison, not real street comfort. Saved on this device only." Stored in `localStorage` key `booma.feedback.v1`
with `simulated: true` (try/catch). Buttons: **Plan another journey**, **Back to routes**.

## 4. Visual language

Obsidian canvas, white text, `--booma-mist` secondary text, Urban Grey for map streets and large text only. **Amber is
reserved for the selected route and the primary action; text on amber is obsidian.** Squared, structured, map-first;
radius ≤ 4px; no gradients, no leaf motifs, no wellness cards, no glow, no decorative animation (motion only for
state change and respects `prefers-reduced-motion`). Headings use the display stack, body the body stack.
State is never colour alone: selected = amber border + check + the word "Selected"; recommended = text badge;
status = shape + border style + words (`.tag--*` from `base.css`); meters = filled segments + a word.
Warning uses `--booma-warn` + "!" icon + words, never amber.

## 5. Layout

- ≥ 960px: Plan/Compare/Walk are two columns: map fills the remaining width, panel 28–34rem wide scrolls independently.
- < 960px: stacked; map first with height `clamp(240px, 38svh, 420px)`, panel below; the primary action bar is sticky
  at the bottom with an obsidian background and a top rule.
- Works from 360px to 1600px, no horizontal scroll, 44px minimum targets, focus always visible.

## 6. Map component — `Booma.Map` (`app/js/ui/map.js`, `app/css/map.css`)

Offline **schematic** map drawn as SVG from the decoded street graph — **no tiles, no network, no library**.
Project lng/lat to metres (equirectangular around the graph centre, `x = (lng-lng0)*cos(lat0)*111320`,
`y = -(lat-lat0)*110574`) and drive a `viewBox`.

```js
const map = Booma.Map.create(container, {
  places,                     // Booma.Engine.places.all
  ariaLabel: 'Schematic map of Al Malaz, Riyadh',
  onPlaceClick(placeId) {},
  onRouteClick(routeId) {},
})
map.setPins({ originId, destinationId, showAll })         // showAll: all places labelled (plan); else only origin/destination
map.setRoutes(routes, selectedId)                         // Route[] from the engine; draws coords
map.setSelected(routeId)
map.setLayer('none' | 'crowd' | 'noise' | 'greenery')     // P1: recolour base streets by estimated band
map.setWalker(lngLat | null, trailCoords | null)          // P1: simulated position + travelled trail
map.fit(coordsOrNull, { padding })                        // frame given coords, or all pins
map.follow(bool, zoom?)                                   // P1: keep the walker in view
map.describe()                                            // string for assistive tech: routes, selected, layer
map.destroy()
```

- Base network: one `<path>` per class group, never one element per segment; main roads (primary/secondary/trunk)
  slightly thicker and lighter (`--booma-street-major`), the rest `--booma-grey`, thin. Must pan/zoom smoothly with ~3,500 segments.
- Routes: each with a **casing** (obsidian) under the line for separation. Unselected = light neutral (white/mist) with a
  pattern by role — Fastest solid, Balanced dashed, Quietest dotted — plus an on-map label ("FASTEST 38 min"). Selected =
  amber, thicker, label with dark text on amber, drawn on top. Clicking a route/label calls `onRouteClick`.
- Pins: origin = filled white circle, destination = filled white square, others (plan only) = hollow ring; every pin has a
  text label with a halo (obsidian stroke, `paint-order: stroke`). Pin buttons are focusable and keyboard-activatable
  (`role="button"`, `aria-label`).
- Interaction: wheel zoom (towards cursor), drag pan, pinch zoom and two-finger pan (Pointer Events), **keyboard**:
  container is focusable (`tabindex="0"`, `role="group"`, visible focus), arrows pan, `+`/`-` zoom, `0` reset; plus real
  zoom in / zoom out / reset **buttons** (44px). Clamp zoom to sensible bounds; never lose the map off-screen.
- Resize-safe (ResizeObserver) and idempotent: calling setters repeatedly with the same data must not flicker or leak
  listeners; `destroy()` removes everything.
- Attribution inside the map: "© OpenStreetMap contributors (ODbL)" (text, in the SVG/HTML overlay, not a link that loads anything).
- The map is **supplementary**: everything a user needs is also in the cards. Provide the text alternative via
  `aria-describedby` / `describe()`.

## 7. "Data & limits" dialog (native `<dialog>`, focus returns to the opener, Esc closes)

Plain-language list of the five evidence statuses with their `.tag` styles; the sources (OpenStreetMap, snapshot
2026-11-29, ODbL); what is estimated and how in one paragraph; what is **not** known (sidewalks, crossings, lighting, shade,
time of day, real crowds and noise, safety, step-free access); "No field observations have been collected."; "Not
for real-world turn-by-turn reliance."; "Quietest is not a safety guarantee."

## 8. Accessibility checklist

Landmarks; one h1 per screen; heading order; native inputs; labels programmatically associated; `aria-live` for route changes
and walk cues; focus moved on navigation and returned after dialogs; 4.5:1 text and 3:1 non-text contrast;
`prefers-reduced-motion`; works at 200% zoom; no information by colour alone; keyboard-only run-through of the whole flow;
touch targets ≥ 44px; 360px layout without horizontal scroll.

## 9. Files

`app/index.html`, `app/css/app.css`, `app/css/map.css`, `app/js/ui/map.js`, `app/js/ui/app.js` (state + router + boot),
`app/js/ui/screens/*.js` (one per screen), `app/js/ui/copy.js` (all approved strings, so tests can scan them),
`app/js/ui/dom.js` (tiny `h()` element helper). Tests: `tests/ui-*.test.mjs` for pure UI logic (state reducers, copy rules,
view-model builders) and a static scan for forbidden phrases/external URLs.

## 10. What was built, and where it differs from the plan above

Everything in sections 1-9 exists. The differences, all deliberate:

- **Neutral state** (section 3): no route is pre-selected and nothing is recommended; the map draws every route with equal
  footing. In the personalised state the recommended route is pre-selected, and a manual choice is never overridden.
- **Arrive needs a finished walk.** The guard (`state.js`) sends `#/arrive` to Compare, with the visible note "Walk the route
  first.", unless the simulated walk reached the end, so "Journey complete." is never shown for a journey that did not happen.
  Redirect notices are shown on Compare as well as announced.
- **Layers** are a collapsed `<details>` in the Compare panel holding a native radio group (None, Crowds, Noise, Greenery;
  each estimate tagged Estimate), not an overlay on the map. The map draws the layer by line **width** and tone, never amber,
  with a legend (words, Estimate tag, source sentence) that route chips treat as an obstacle.
- **Walk.** The marker is white (amber stays the selected route), the walked part is dimmed, the camera follows it. Controls:
  Pause or Resume, speed 1x / 2x / 4x (about 40 s at 1x), Skip to arrival, and Exit simulation, which asks first and pauses the
  simulation while it asks. It stays on the Walk screen at the end and offers "See the journey summary" (focus moves there) instead of
  jumping away. Progress is a native `<progress>`. Cues come from the route's own segments (a named park, a main road, residential
  streets, a service road or footpath), at least 150 m long and 500 m apart, each part carrying its evidence status.
- **Feedback** is two questions in a native radio group, saved to `localStorage` key `booma.feedback.v1` as
  `{ v, simulated: true, savedAt, originId, destinationId, routeRole, prefs, expectation, again }`; the screen says whether
  saving worked. It stays on the device, is not exported, and is never field evidence.
- **Shared pieces:** `Booma.UI.Parts` (rows and lists) is exported by `screens/compare.js` and reused by `screens/arrive.js`.
- **Not built:** a Walk-screen setting to stop following the walker; an export of the feedback; the Arabic interface.
- **Motion.** The brief warns against distracting animation, so it is narrow and enforced by tests: `animation` and `@keyframes`
  may exist only inside `@media (prefers-reduced-motion: no-preference)`, nothing loops, and every sequence ends within 4 s. There are two
  uses: the identity site's hero map draws itself once (alternatives, then the amber route, then the pin), and an app screen fades in for
  about 240 ms when it is shown. Under reduced motion the page is simply its final state.
- **Demo GIFs.** `docs/demo.gif` and `docs/identity.gif` are recorded from the real pages by `npm run demo:gif`.