# Booma — pitch and demo script

Source: master brief §7, mapped onto the app as it is built. **Status: the pitch has not been rehearsed and no backup
video has been recorded.** Both are on the unfinished list in the README.

## One line

Booma is a pedestrian navigation application that explains environmental differences between routes, giving people the
freedom to choose how they experience their city.

## 30 seconds

Every navigation app asks where you want to go. But rarely does it ask how you want to get there. For people who find
crowded, noisy streets overwhelming, the fastest route isn't always the best. That's why we created Booma — بومة. It
considers your environmental preferences, compares walking routes and explains their trade-offs. The final choice is
yours. Booma. See beyond the route.

## Two minutes, step by step

Run `npm start` and open <http://localhost:5757/app/> (or double-click `app/index.html`). Keep **Data and limits** one
click away.

| Time | Say | Do in the app |
|---|---|---|
| 0:00–0:20 | "You've just left the metro after a tiring day. The fastest way home is not always the most comfortable." | Welcome screen: *The city has more than one path.* |
| 0:20–0:35 | "You decide what matters." | **Start**, then **Use the demo journey**: Al Malaz Metro Station to Malaz Zoo. |
| 0:35–0:50 | "Avoid crowds. Avoid noise. And where we have no data, we say so." | Switch on **Avoid crowds** and **Avoid noise**. Point at **Prefer shade — Unavailable**. |
| 0:50–1:15 | "Three routes. Your choice. Four extra minutes, less main-road exposure — Booma recommends the Quietest, and tells you what you give up. But it is only a recommendation." | **Show routes.** Read the message and the three cards (numbers below). Then **choose a different route** (Fastest or Balanced) to show the choice is yours. |
| 1:15–1:35 | "Distance and main-road share come from OpenStreetMap. Crowds and noise are simulated estimates. We have no field observations yet." | Open **Map layers**, pick **Noise (estimate)**, show the legend. Then **Walk this route (simulation)** and point at *Simulation — Not GPS*. |
| 1:35–1:50 | "That is the journey." | **Skip to arrival.** *Journey complete.* Show the summary and the optional feedback. |
| 1:50–2:00 | "We aren't trying to make everyone walk faster. We're giving people more control over how they walk. Booma. See beyond the route." | |

## The numbers you can quote

Computed by the engine from the street data, not typed in. Reproduce them with `node scripts/report-trips.mjs`.

| Al Malaz Metro Station to Malaz Zoo | Walking time (estimate) | Distance | Share of route on main roads |
|---|---:|---:|---:|
| Fastest | 38 min | 2.8 km | 83% |
| Balanced | 40 min (+2) | 3.0 km | 60% |
| Quietest | 42 min (+4) | 3.2 km | 37% |

- **+4 minutes and 46 points less main-road share** (83% to 37%, a relative reduction of about 55% in that share). That is
  a change in *where the route runs*. It is **not** a measured 55% reduction in noise, crowds or discomfort, and must
  never be said that way.
- Fastest and Quietest reproduce the original demo's figures (38 min / 83% and 42 min / 37%).
- The brief's **Balanced numbers (40 min, 58%) were placeholders**. Booma computes its own Balanced route: 40 min, 60%.
  Nothing was tuned toward the placeholder; the match on minutes is a coincidence.
- Walking time assumes a fixed 4.5 km/h and includes about 60 m of straight-line link between the pins and the nearest
  mapped street. It is an estimate.

## Likely questions

**"Google could copy this."** Yes, and we don't claim a moat. This is a hackathon test of a different navigation
experience: explain the difference between routes and let people choose. The defensible part, if there is one, is the
evidence behind the explanation, which is the next layer to build.

**"Is the data real?"** Streets, distances and main-road share are OpenStreetMap data (a snapshot from 2026-11-29). Crowd,
noise and greenery levels are simulated estimates from road type and a few nearby busy places. Nobody has measured a decibel or
counted a pedestrian. Every number on screen says which kind it is.

**"Is the quiet route safe?"** Booma does not know. Quietest means the lowest *estimated* stimulation among the routes
shown, not a guarantee, and safety and step-free access are marked *Not verified*. OpenStreetMap has lighting tagged on
about 7% of this network and sidewalks on about 0.5%.

**"Did you test it with users?"** No. The five-person stated-preference test is designed (`docs/VALIDATION.md`) but **has
not been run**. There are no results. Validation is pending.

**"Is this live GPS?"** No. The walk is a simulation that moves a marker along the route you chose.

**"Why would anyone take a longer route?"** That is the hypothesis, and the test above is how we would check it. Some
people may; the app does not assume everyone will, which is why nothing is recommended until you say what matters.

## Do not say

Live, real-time, GPS (except "not GPS"), verified safe, safest, calm or comfort *scores*, decibels, "55% less noise", any
medical or wellness benefit, "users loved it", "tested with", "validated". The app's wording is covered by tests; yours is
covered only by this list.

## Before presenting

- [ ] `npm test` passes; `node scripts/report-trips.mjs` shows the table above.
- [ ] Open the app once from `file://` and once from `npm start`, so you know both work.
- [ ] Walk through the script once at phone width and once on the projector.
- [ ] Say out loud, once, that crowds and noise are estimates.
