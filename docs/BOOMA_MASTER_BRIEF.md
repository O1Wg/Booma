# بُومَة | BOOMA
## Master product brief — v1.0

**Product:** Human-centred pedestrian navigation  
**Stage:** Three-day hackathon MVP; seven-day follow-through  
**Starting market:** Riyadh, Saudi Arabia  
**Previous name:** QuietMap  
**Tagline:** See beyond the route. | للطرق أسرار.  
**Brand personality:** The Silent Observer — mysterious, observant, intelligent.

## 0. Instructions for Claude Code or Codex

Use this brief as the product source of truth for evolving the existing QuietMap repository into Booma. First inspect the existing application, documentation, routes, assets and working features. Summarise what already exists, what is missing and the smallest set of changes needed. Then implement in priority order, preserving working functionality and the existing architecture unless there is a concrete reason to change it. Do not rebuild from scratch just for the rebrand. Treat the old project documentation as historical context wherever it conflicts with this brief.

Make small, reversible changes. Use existing tools and dependencies where practical. Do not add paid services, accounts, a backend, live tracking or unrelated features. Verify the existing build and tests before and after changes where possible. If a requirement cannot be implemented honestly with the available data, mark it unavailable or simulated rather than inventing a real-world capability. Deliver a working demo, a short README with run instructions and limitations, and a summary of changes and unfinished work. This is a product brief, not a prescribed technical architecture. Do not claim to have performed field observations or user testing that have not actually happened.

## 1. Problem, vision and positioning

Conventional walking navigation tends to prioritise time and distance. Some pedestrians would rather take a longer route if it avoids crowds, heavy traffic or other uncomfortable environments. Booma helps them understand the differences between walking routes and choose for themselves.

**Core philosophy:** The fastest route is not necessarily the right route.  
**Signature feature:** Explainable route recommendations. Personalisation supports the explanation, rather than replacing the user's judgement.  
**Primary design principle:** Personal freedom. Recommend, explain, never force.

Booma is an urban navigation product, not a meditation application, mental health treatment, or a proven replacement for conventional maps. The project is locally rooted and globally adaptable: each city's environmental priorities may differ.

The problem is plausible and potentially important for sensory-sensitive pedestrians, but the demand and actual comfort benefits remain unvalidated. A distinctive philosophy alone is not a competitive moat. The three biggest objections are environmental data reliability, easy replication by established map providers, and the possibility that a quieter route is less safe or accessible.

## 2. Primary user and use case

**Omar**, 24, is a hypothetical Riyadh metro commuter who finds crowded streets uncomfortable, prefers predictable surroundings and wants control over his walking journey. He may accept extra walking time, but the app must not assume everyone will. He leaves a metro station, selects a nearby destination, indicates that he wants to avoid crowds and noise, compares three alternatives, reads the trade-offs, and chooses his own route. At arrival, he can review the journey and optionally provide feedback.

Primary audience: sensory-sensitive pedestrians. Secondary audiences: people seeking solitude, then recreational walkers. These are hypotheses, not validated market segments. Initial scope is metro-to-destination walking journeys using the existing Al Malaz area and supported locations. No citywide expansion is required for the hackathon.

## 3. Scope and experience

| Step | Experience |
|---|---|
| 1. Welcome | Brief introduction; clear action to start. No lengthy onboarding. |
| 2. Plan | Choose a supported metro origin and nearby destination. |
| 3. Preferences | Simple independent controls for avoiding crowds, avoiding noise and preferring greenery. Shade only if defensible data is available; otherwise show unavailable or defer. |
| 4. Compare | Fastest, Balanced and Quietest alternatives where distinct routes exist. Show walking time, environmental indicators, recommendation reasoning and trade-offs. |
| 5. Explore | Toggle map layers for crowds, noise and greenery where supported; default to a clean map. |
| 6. Walk | Short simulated turn-by-turn journey with occasional contextual environmental explanations. Clearly label simulation; do not imply GPS. |
| 7. Arrive | Summary of time and environmental trade-offs, optional quick feedback and return to planning. |

### Must ship (P0)

- Rebrand the existing app as Booma, preserving useful working features.
- Supported metro origin and destination selection; at least one complete demo journey.
- Replace the four abstract moods with simple environmental preferences.
- Compare available, meaningfully distinct routes; explain why one matches selected preferences and show its compromises. Do not silently substitute a duplicate route to reach three options.
- Allow users to select any available route regardless of recommendation. Show a neutral state when no preferences are selected; do not suggest a personalised match without inputs.
- Clearly identify simulated estimates, observed conditions and verified street facts wherever they influence a decision. Unknown is not zero.
- Provide an understandable, high-contrast, responsive core flow; use text or icons as well as colour. Provide clear empty/error states and a way back to change preferences.

### Should ship (P1, only after P0 works)

- Toggleable environmental layers with legends and source/status labels.
- Short simulated navigation with sparse environmental cues, a simulation indicator and a way to exit.
- Journey report and optional feedback (crowds, noise, would you choose this route again?). For simulated journeys, ask about the demo or expectations, not actual street comfort; never treat simulated feedback as field evidence.
- Basic keyboard navigation and a check of mobile layouts; core accessibility is mandatory regardless of P1.

### Later / explicitly out of scope

Arabic/RTL interface expansion (retain Arabic brand now), additional metro stations and cities, shade/heat models, time-dependent conditions, community reports, live GPS and live crowd/noise measurements, accounts, backend, payments, social features, AI chatbots. No fake live updates or claims of medical benefit. No new feature should displace the working comparison flow.

## 4. Environmental information and recommendation rules

Use a hybrid approach: real street characteristics where verified, limited manual observations when actually collected, and clearly labelled estimates or simulations for gaps. Record the source/status of each indicator; observations should include date/time and location and must not be treated as universally true. Road type is a proxy, not a direct measurement of crowd density or noise. Do not invent precise decibels, measured crowd counts, or shade percentages. A missing indicator should be marked unknown and should not improve a route's score.

Show a concise explanation tied to the user's actual selections and available evidence: e.g. “Four extra minutes, with less main-road exposure. Crowd levels are estimated.” The labels Fastest, Balanced and Quietest describe relative choices among supported demo alternatives, not guarantees. Quietest means lowest estimated stimulation among eligible alternatives, subject to available data; if evidence is insufficient, say so. Do not route through known unsafe, prohibited or inaccessible segments merely to avoid crowds; unknown safety/accessibility must not be presented as verified safety. The prototype is not suitable for real-world turn-by-turn reliance.

### Canonical demo example (user-provided; not independently verified)

Al Malaz Metro Station → Malaz Zoo:

| Route | Walking time | Share of route on main roads |
|---|---:|---:|
| Fastest | 38 min | 83% |
| Balanced | 40 min* | 58%* |
| Quietest | 42 min | 37% |

*Balanced numbers are illustrative placeholders, not calculated route results. Replace with actual supported route values or omit the alternative if it does not exist. Verify location labels, route geometry and timing against the existing project before presenting them. The 38/42-minute and 83/37% figures came from the original demo, not independent field measurements. The comparison is +4 minutes and −46 percentage points in main-road share (about 55% relative reduction in that share). It is not a measured 55% reduction in noise, crowds, or discomfort.

## 5. Brand and interface system

**Name:** بُومَة / BOOMA (Booma in prose). Owl symbolism: an observant guide that notices what ordinary maps overlook. Avoid a cute mascot, superhero mask, pointed ears, bat wings, cat-like features or an aggressive expression. Use a minimal geometric woodland owl: rounded silhouette, balanced eyes, small beak, simple shapes; legible at app-icon size and in one colour. The earlier sketches are direction references, not final assets.

**Selected palette #252 — Urban Brutalism 02**

| Role | Hex |
|---|---|
| Obsidian background | #141414 |
| Streetlight Amber accent | #FFBC68 |
| Primary text | #FFFFFF |
| Urban Grey secondary map elements | #696D71 |

Use amber for the selected route and primary action, with dark text on amber. Keep unselected routes distinct using line patterns, labels and contrast. Reserve separate, clearly labelled semantic warning states; do not rely on amber alone to indicate safety or danger. Grey is not automatically suitable for small text on black; use a lighter neutral when needed. Test actual map and UI contrast. Avoid gratuitous gradients, leaf motifs, excessive rounded wellness cards and distracting animation.

Typography recommendation: IBM Plex Sans Arabic for Arabic and Space Grotesk for English headings; use a readable sans-serif for body text and sensible fallbacks. Avoid adding font/network dependencies that jeopardise the offline demo. Use structured spacing, strong typography, map-first layouts and limited visual clutter.

Voice: approximately 80% quiet intelligence, 20% urban confidence. Short, observant, direct; no motivational coaching or exaggerated claims.

- Welcome: “The city has more than one path.”
- Route selection: “Three routes. Your choice.” (Only when three are actually available.)
- Recommendation: “Four extra minutes. Less main-road exposure.”
- Arrival: “Journey complete.”
- Feedback: “Did the route meet your expectations?”

The old QuietMap identity felt generic because sage, leaves, soft language and serif styling signalled wellness rather than urban mobility. Booma should feel like an intelligent map, not a relaxation product. Name, tagline and logo have not been legally cleared or user-tested.

## 6. Validation and acceptance

Primary success criterion: preliminary evidence that people will choose a longer route when it offers a more comfortable-looking journey. Recruit five adults who regularly walk or use public transport; aim to include people who dislike crowds. Show two alternatives with comparable presentation, clear data limitations and no recommendation badge. Alternate the order across participants. Ask which they would choose, why, the maximum acceptable detour, and what information would make them trust the recommendation. Record anonymous choices and reasons with consent. Do not coach participants. This is a stated-preference test, not proof of actual walking comfort or market fit.

Proposed targets (not results): at least 3/5 choose the longer, more comfortable-looking route; at least 4/5 correctly explain the trade-off. If time permits a separate core-flow usability check, aim for 4/5 completing it unaided. Report actual counts even if targets are missed. Follow later with safe, comparative real-world walks if feasible.

Demo acceptance: a new user can select a supported trip, choose preferences, compare available alternatives, understand the recommendation and select a different route; all environmental estimates are labelled; unsupported data does not appear verified; no dead-end screens in the core flow; the demo runs without relying on a paid service. Test narrow/mobile and desktop layouts, keyboard controls and readable contrast. Where optional features are unfinished, hide or clearly mark them instead of presenting broken interactions.

## 7. Pitch and demonstration

### One-line description
Booma is a pedestrian navigation application that explains environmental differences between routes, giving people the freedom to choose how they experience their city.

### 30-second pitch
Every navigation app asks where you want to go. But rarely does it ask how you want to get there. For people who find crowded, noisy streets overwhelming, the fastest route isn't always the best. That's why we created Booma — بومة. It considers your environmental preferences, compares walking routes and explains their trade-offs. The final choice is yours. Booma. See beyond the route.

### Two-minute demo script
| Time | Show / say |
|---|---|
| 0:00–0:20 | Problem: leaving the metro after a tiring day; fastest may not be most comfortable. |
| 0:20–0:35 | Open Booma and select a supported metro trip. “You decide what matters.” |
| 0:35–0:50 | Select avoid crowds and noise. |
| 0:50–1:15 | Compare routes and explain the four-minute trade-off using the verified demo figures or clearly labelled placeholders. Select any route to show freedom. |
| 1:15–1:35 | Show environmental layers and simulated navigation if implemented; explain data limitations. |
| 1:35–1:50 | Show journey summary and optional feedback if implemented; otherwise show the comparison summary. |
| 1:50–2:00 | Close: “We aren't trying to make everyone walk faster. We're giving people more control over how they walk. Booma. See beyond the route.” |

Judge answers: Google could copy this; the hackathon tests a different navigation experience, not a proven moat. Current environmental estimates are unvalidated; real street facts and manual observations are the next evidence layer. Quietness is not a safety guarantee. Report the actual five-person test outcome if collected, otherwise say validation is pending. Do not claim live data, real GPS or verified comfort.

## 8. Seven-day action plan

The first three days are the hackathon delivery window. Days 4–7 are follow-through, not prerequisites. Timeboxes are suggested; cut P1 features before cutting explanation, user choice or honest labelling.

| Day | Focus | Smallest steps / exit condition |
|---|---|---|
| 1 | Audit and rebrand (2–4 h) | Inspect repo and run baseline; freeze scope; update name, colours, typography and owl direction; replace moods with preferences. Core screens still work. |
| 2 | Core product (3–5 h) | Confirm supported route data; implement comparison, recommendation explanations, free selection and data labels. If feasible, make a short manual observation pass on safe public streets and record real findings; otherwise retain labelled simulation. One complete trip works. |
| 3 | Validate and present (3–5 h) | Run five quick preference tests; fix blocking issues; rehearse the two-minute demo; record a backup video; add P1 features only if core is stable. Report actual results or pending status. Hackathon build ready. |
| 4 | Evidence (1–2 h) | Organise anonymous responses; list the top reasons for choosing each route and the main trust concerns. Revise assumptions, not the results. |
| 5 | Refinement (2–3 h) | Fix the top usability issues; refine map layers, navigation simulation or arrival report in that order as needed. Test contrast and mobile flow. |
| 6 | Field feasibility (1–2 h) | Where safe and practical, observe selected streets at a documented time or plan comparative walks. Record missing data and update labels. No unverified claims. |
| 7 | Package (1–2 h) | Update README, limitations, screenshots, demo recording and short pitch; record known gaps and next steps. Verify the demo runs. |

## 9. Delivery checklist and stop rule

- [ ] Existing repository inspected and working functionality preserved.
- [ ] Booma branding applied consistently; no unintended QuietMap references in user-facing screens.
- [ ] Core flow and route explanations work; recommendations can be rejected.
- [ ] All simulated/estimated data clearly labelled; missing information handled honestly.
- [ ] At least one supported trip is demo-ready; three alternatives only where supported.
- [ ] Five-person test attempted, with actual results or pending status documented.
- [ ] Build/run instructions, limitations, changes and remaining work documented.
- [ ] Two-minute pitch rehearsed and backup demo recorded if feasible.

**Stop rule:** Once the core comparison flow works, the evidence is honestly represented and the demo is presentable, stop adding features. If time runs out, defer layers, animation and arrival feedback before compromising the core.

**Unresolved decisions and limitations:** Exact supported station/destination inventory, verified route geometry, actual observations, user-test results, final owl asset, accessibility verification and name/trademark/domain availability. The proposed success thresholds, timeboxes, fallback route behaviour and implementation priority order are planning decisions, not measured outcomes. No repository was inspected in preparing this brief.
