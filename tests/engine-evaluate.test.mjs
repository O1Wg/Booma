/*
 * Engine tests: evaluate(trip, prefs), the recommendation rules.
 *
 * Real trips prove the behaviour on the real data. Hand-made trips (cloned from a real one, with chosen indicator
 * values) prove the rules that real data never exercises: unknown indicators, ties, conflicting preferences, a lone route.
 * The brief's rule is the spine: no preferences means no recommendation, unknown never improves a score, and when
 * nothing can honestly be concluded the engine says so instead of guessing.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const Engine = require('../app/js/core/engine.js')
const Indicators = require('../app/js/core/indicators.js')

const C = Engine.CONSTANTS
const DESTINATIONS = ['zoo', 'kap', 'kuwait', 'hospital']
const trips = Object.fromEntries(DESTINATIONS.map((d) => [d, Engine.planTrip('metro', d)]))
const KEYS = ['avoidCrowds', 'avoidNoise', 'preferGreenery']
const COMBOS = [
  {},
  { avoidCrowds: true },
  { avoidNoise: true },
  { preferGreenery: true },
  { avoidCrowds: true, avoidNoise: true },
  { avoidCrowds: true, preferGreenery: true },
  { avoidNoise: true, preferGreenery: true },
  { avoidCrowds: true, avoidNoise: true, preferGreenery: true },
]

/** Every sentence an evaluation produced, flattened. */
function strings(ev) {
  const out = [ev.message]
  for (const x of Object.values(ev.perRoute)) {
    out.push(x.headline, x.dataNote, ...x.compromises, ...x.bullets.map((b) => b.text))
    if (x.fitLabel) out.push(x.fitLabel)
  }
  return out
}

/** A hand-made trip: real route structure, chosen distances and indicator values. index null = unknown. */
function synth(specs) {
  const base = Engine.planTrip('metro', 'zoo').routes[0]
  const routes = specs.map((s, i) => {
    const r = structuredClone(base) // a thawed deep copy
    const role = s.role || ['fastest', 'balanced', 'quietest'][i]
    r.role = role
    r.label = role[0].toUpperCase() + role.slice(1)
    r.id = `synthetic__${role}`
    r.distanceM = s.distanceM
    r.durationMin = Math.max(1, Math.round(s.distanceM / 75))
    r.mainRoadPct = s.mainRoadPct === undefined ? 50 : s.mainRoadPct
    const mk = (id, label, better, index) => Indicators.levelIndicator({ id, label, better, index, source: 'test', detail: 'test' })
    r.indicators.crowd = mk('crowd', 'Crowds', 'lower', s.crowd === undefined ? 50 : s.crowd)
    r.indicators.noise = mk('noise', 'Noise', 'lower', s.noise === undefined ? 50 : s.noise)
    r.indicators.greenery = mk('greenery', 'Greenery', 'higher', s.green === undefined ? 50 : s.green)
    return r
  })
  const fast = routes[0]
  routes.forEach((r) => {
    r.extraMin = r.durationMin - fast.durationMin
    r.extraM = r.distanceM - fast.distanceM
  })
  return { ok: true, originId: 'metro', destinationId: 'zoo', routes, absent: [], headline: 'test' }
}

/** Independent restatement of the documented scoring rule, used as an oracle for the real trips. */
function oracle(trip, prefs) {
  const specs = Engine.PREFERENCES.filter((s) => prefs[s.key] === true)
  if (!specs.length) return { neutral: true }
  const rs = trip.routes
  const evidence = []
  for (const s of specs) {
    const vals = rs.map((r) => r.indicators[s.indicator].value)
    const known = vals.filter((v) => v !== null)
    if (known.length < 2) continue
    const lo = Math.min(...known)
    const hi = Math.max(...known)
    if (hi - lo < C.MEANINGFUL_DIFF[s.indicator]) continue
    evidence.push(vals.map((v) => (v === null ? 0 : s.better === 'lower' ? (hi - v) / (hi - lo) : (v - lo) / (hi - lo))))
  }
  if (rs.length < 2 || !evidence.length) return { insufficient: true }
  const scores = rs.map((_, i) => evidence.reduce((sum, b) => sum + b[i], 0) / evidence.length)
  const top = Math.max(...scores)
  if (top - Math.min(...scores) <= C.TIE_BAND) return { insufficient: true }
  const finalists = scores.map((s, i) => [s, i]).filter(([s]) => s >= top - C.TIE_BAND).map(([, i]) => i)
  const pick = finalists.reduce((best, i) => (rs[i].distanceM < rs[best].distanceM ? i : best), finalists[0])
  return { recommendedId: rs[pick].id, scores }
}

/* ---------------------------------------------------------------- the neutral state */

test('no preferences: neutral, no recommendation, no match language, whatever way "none" is spelled', () => {
  const nones = [undefined, null, {}, { avoidCrowds: false, avoidNoise: false, preferGreenery: false }, { somethingElse: true }, { avoidCrowds: 'yes' }, { avoidCrowds: 1 }, 'avoidCrowds']
  for (const dest of DESTINATIONS) {
    for (const prefs of nones) {
      const ev = Engine.evaluate(trips[dest], prefs)
      assert.equal(ev.neutral, true, JSON.stringify(prefs))
      assert.equal(ev.recommendedId, null)
      assert.equal(ev.insufficientEvidence, false, 'neutral is not "insufficient evidence": there is simply no input to answer')
      assert.equal(ev.reason, 'no-preferences')
      assert.deepEqual(ev.selected, [])
      assert.deepEqual(ev.prefs, { avoidCrowds: false, avoidNoise: false, preferGreenery: false })
      assert.equal(ev.message, 'No preferences selected, so Booma isn’t recommending a route. Compare them below, or set preferences.')
      assert.deepEqual(Object.keys(ev.perRoute), trips[dest].routes.map((r) => r.id))
      for (const x of Object.values(ev.perRoute)) {
        assert.equal(x.fit, null)
        assert.equal(x.fitLabel, null)
        assert.equal(x.internalScore, null)
      }
      for (const s of strings(ev)) assert.ok(!/match|recommended|best for|suits|fits your|best route|for you/i.test(s), `neutral copy must not pick or match: "${s}"`)
    }
  }
})

test('neutral explanations still describe the routes: every number is labelled, nothing is hidden', () => {
  const ev = Engine.evaluate(trips.zoo, {})
  const quiet = ev.perRoute['metro__zoo__quietest']
  assert.equal(quiet.headline, 'Four extra minutes. Less main-road exposure.')
  assert.deepEqual(quiet.bullets.map((b) => b.status), ['estimate', 'estimate', 'estimate', 'fact'])
  assert.ok(quiet.compromises.some((c) => /^Four minutes longer than the Fastest route/.test(c)))
  assert.ok(quiet.compromises.some((c) => /straight-line link/.test(c)))
  assert.match(quiet.dataNote, /Crowd and noise are simulated estimates from road type and nearby busy places, not measurements\./)
})

/* ---------------------------------------------------------------- real trips, every combination */

test('every trip x every preference combination follows the documented scoring rule', () => {
  for (const dest of DESTINATIONS) {
    for (const prefs of COMBOS) {
      const ev = Engine.evaluate(trips[dest], prefs)
      const want = oracle(trips[dest], prefs)
      const label = `${dest} ${JSON.stringify(prefs)}`
      if (want.neutral) {
        assert.equal(ev.neutral, true, label)
        continue
      }
      assert.equal(ev.neutral, false, label)
      assert.deepEqual(ev.selected, KEYS.filter((k) => prefs[k]), label)
      if (want.insufficient) {
        assert.equal(ev.insufficientEvidence, true, label)
        assert.equal(ev.recommendedId, null, label)
        assert.ok(['no-difference', 'no-evidence', 'single-route'].includes(ev.reason), label)
        for (const x of Object.values(ev.perRoute)) assert.equal(x.fit, null)
      } else {
        assert.equal(ev.insufficientEvidence, false, label)
        assert.equal(ev.recommendedId, want.recommendedId, label)
        assert.equal(ev.reason, null)
        trips[dest].routes.forEach((r, i) => assert.ok(Math.abs(ev.perRoute[r.id].internalScore - want.scores[i]) < 1e-12, `${label} score of ${r.label}`))
      }
    }
  }
})

test('demo trip: avoiding crowds, noise or both recommends the Quietest route, with reasons and compromises', () => {
  for (const prefs of [{ avoidCrowds: true }, { avoidNoise: true }, { avoidCrowds: true, avoidNoise: true }, { avoidCrowds: true, avoidNoise: true, preferGreenery: true }]) {
    const ev = Engine.evaluate(trips.zoo, prefs)
    assert.equal(ev.recommendedId, 'metro__zoo__quietest', JSON.stringify(prefs))
    assert.equal(ev.message, 'Quietest — Four extra minutes. Less main-road exposure. You can choose any route.')
    const q = ev.perRoute['metro__zoo__quietest']
    assert.equal(q.fit, 'best')
    assert.equal(q.fitLabel, 'Matches your preferences')
    assert.equal(q.internalScore, 1)
    assert.ok(q.compromises.some((c) => /minutes longer/.test(c)), 'the cost of the choice is stated')
    assert.equal(ev.perRoute['metro__zoo__fastest'].fit, 'weak')
    assert.equal(ev.perRoute['metro__zoo__fastest'].internalScore, 0)
  }
  const ev = Engine.evaluate(trips.zoo, { avoidCrowds: true })
  assert.equal(ev.perRoute['metro__zoo__balanced'].fit, 'good')
  assert.ok(ev.perRoute['metro__zoo__fastest'].compromises.includes('Estimated crowd level is higher than on the Quietest route.'))
})

test('preference bullets mention only what was chosen, each carries its evidence status, and "greenery" needs real evidence', () => {
  const crowds = Engine.evaluate(trips.zoo, { avoidCrowds: true })
  for (const x of Object.values(crowds.perRoute)) {
    const text = x.bullets.map((b) => b.text).join(' ')
    assert.match(text, /crowd level/)
    assert.ok(!/noise level|greenery/i.test(text), 'unselected preferences are not argued')
    assert.deepEqual(x.bullets.map((b) => b.status), ['estimate', 'fact'])
  }
  // the demo trip's three routes are within a few index points of each other on greenery: no meaningful difference
  const green = Engine.evaluate(trips.zoo, { preferGreenery: true })
  assert.equal(green.insufficientEvidence, true)
  assert.equal(green.reason, 'no-difference')
  assert.equal(green.recommendedId, null)
  assert.match(green.message, /differ too little/)
  for (const x of Object.values(green.perRoute)) assert.match(x.bullets[0].text, /^Estimated greenery is about the same on the routes shown \(\w+\)\.$/)
})

test('naming a mapped park is a street fact and only appears when greenery is the point', () => {
  const kap = trips.kap
  const withVia = kap.routes.filter((r) => r.via)
  assert.ok(withVia.length >= 1, 'at least one King Abdullah Park route passes through the mapped park polygon')
  const green = Engine.evaluate(kap, { preferGreenery: true })
  const crowds = Engine.evaluate(kap, { avoidCrowds: true })
  for (const r of kap.routes) {
    const park = green.perRoute[r.id].bullets.find((b) => /Passes through/.test(b.text))
    assert.equal(Boolean(park), Boolean(r.via))
    if (park) assert.deepEqual(park, { text: `Passes through ${r.via} (a mapped park area).`, status: 'fact' })
    assert.ok(!crowds.perRoute[r.id].bullets.some((b) => /Passes through/.test(b.text)))
  }
})

test('fit labels follow the scores: best within the tie band of the top, good from 0.5, otherwise weak', () => {
  for (const dest of DESTINATIONS) {
    for (const prefs of COMBOS.slice(1)) {
      const ev = Engine.evaluate(trips[dest], prefs)
      if (ev.recommendedId === null) continue
      const top = ev.perRoute[ev.recommendedId].internalScore
      for (const x of Object.values(ev.perRoute)) {
        const want = x.internalScore >= top - C.TIE_BAND ? 'best' : x.internalScore >= C.FIT_GOOD_FROM ? 'good' : 'weak'
        assert.equal(x.fit, want)
        assert.equal(x.fitLabel, { best: 'Matches your preferences', good: 'Partly matches your preferences', weak: 'Matches your preferences less' }[want])
      }
    }
  }
})

test('every bullet carries a valid evidence status and every explanation is complete', () => {
  for (const dest of DESTINATIONS) {
    for (const prefs of COMBOS) {
      const ev = Engine.evaluate(trips[dest], prefs)
      for (const [id, x] of Object.entries(ev.perRoute)) {
        assert.ok(trips[dest].routes.some((r) => r.id === id))
        assert.ok(x.headline.length > 0 && x.dataNote.length > 0)
        assert.ok(x.bullets.length >= 2)
        for (const b of x.bullets) {
          assert.ok(Object.keys(Engine.STATUS).includes(b.status), `bullet status ${b.status}`)
          assert.equal(typeof b.text, 'string')
          assert.ok(b.text.length > 10)
        }
        for (const c of x.compromises) assert.equal(typeof c, 'string')
      }
    }
  }
})

test('evaluate is pure: same input, same output; it never changes the trip; results are frozen', () => {
  const before = JSON.stringify(trips.zoo)
  const a = Engine.evaluate(trips.zoo, { avoidCrowds: true, avoidNoise: true })
  const b = Engine.evaluate(trips.zoo, { avoidNoise: true, avoidCrowds: true })
  assert.deepEqual(a, b)
  assert.equal(JSON.stringify(trips.zoo), before)
  assert.ok(Object.isFrozen(a) && Object.isFrozen(a.perRoute) && Object.isFrozen(a.perRoute['metro__zoo__quietest'].bullets))
  const prefs = { avoidCrowds: true }
  Engine.evaluate(trips.zoo, prefs)
  assert.deepEqual(prefs, { avoidCrowds: true }, 'the caller’s preference object is left alone')
})

test('a failed trip or no trip evaluates to an empty result, not an exception', () => {
  for (const bad of [Engine.planTrip('metro', 'nowhere'), null, undefined, {}, { ok: true, routes: [] }]) {
    const ev = Engine.evaluate(bad, { avoidCrowds: true })
    assert.equal(ev.recommendedId, null)
    assert.deepEqual(ev.perRoute, {})
    assert.equal(ev.reason, 'no-routes')
  }
})

/* ---------------------------------------------------------------- unknown is not zero */

test('an unknown estimate never improves a route: unknown crowd does not win by looking like zero crowd', () => {
  // if null were read as 0 the shortest route would look like the quietest on crowds and win
  const trip = synth([{ distanceM: 3000, crowd: null }, { distanceM: 3200, crowd: 40 }, { distanceM: 3400, crowd: 60 }])
  const ev = Engine.evaluate(trip, { avoidCrowds: true })
  assert.equal(ev.recommendedId, 'synthetic__balanced')
  const [a, b, c] = trip.routes.map((r) => ev.perRoute[r.id])
  assert.equal(a.internalScore, 0, 'unknown contributes zero benefit')
  assert.ok(a.internalScore <= Math.min(b.internalScore, c.internalScore))
  assert.equal(a.fit, 'weak')
  assert.deepEqual(a.bullets[0], { text: 'Crowd level is unknown for this route.', status: 'unknown' })
  assert.match(a.dataNote, /Crowd level is unknown for this route\./)
})

test('turning the best route’s estimate to unknown can only move the recommendation away from it', () => {
  const known = synth([{ distanceM: 3000, crowd: 60 }, { distanceM: 3200, crowd: 50 }, { distanceM: 3400, crowd: 30 }])
  assert.equal(Engine.evaluate(known, { avoidCrowds: true }).recommendedId, 'synthetic__quietest')
  const hidden = synth([{ distanceM: 3000, crowd: 60 }, { distanceM: 3200, crowd: 50 }, { distanceM: 3400, crowd: null }])
  const ev = Engine.evaluate(hidden, { avoidCrowds: true })
  assert.notEqual(ev.recommendedId, 'synthetic__quietest')
  assert.equal(ev.perRoute['synthetic__quietest'].internalScore, 0)
  // 60 vs 50 is a 10-point gap, so there is still a meaningful difference among the two known routes
  assert.equal(ev.recommendedId, 'synthetic__balanced')
})

test('if nothing can honestly be concluded, say so: all unknown, only one known, or no meaningful gap', () => {
  const allUnknown = Engine.evaluate(synth([{ distanceM: 3000, crowd: null, noise: null }, { distanceM: 3200, crowd: null, noise: null }, { distanceM: 3400, crowd: null, noise: null }]), { avoidCrowds: true, avoidNoise: true })
  assert.equal(allUnknown.insufficientEvidence, true)
  assert.equal(allUnknown.recommendedId, null)
  assert.equal(allUnknown.reason, 'no-evidence')
  assert.match(allUnknown.message, /no usable estimate/)
  for (const x of Object.values(allUnknown.perRoute)) {
    assert.equal(x.fit, null)
    assert.equal(x.internalScore, null)
    assert.equal(x.bullets[0].status, 'unknown')
  }

  const oneKnown = Engine.evaluate(synth([{ distanceM: 3000, crowd: 20 }, { distanceM: 3200, crowd: null }, { distanceM: 3400, crowd: null }]), { avoidCrowds: true })
  assert.equal(oneKnown.insufficientEvidence, true)
  assert.equal(oneKnown.reason, 'no-evidence', 'one known value has nothing to be compared with')
  assert.equal(oneKnown.recommendedId, null)
  assert.match(oneKnown.perRoute['synthetic__fastest'].bullets[0].text, /known only for this route/)

  const flat = Engine.evaluate(synth([{ distanceM: 3000, crowd: 50 }, { distanceM: 3200, crowd: 52 }, { distanceM: 3400, crowd: 55 }]), { avoidCrowds: true })
  assert.equal(flat.insufficientEvidence, true)
  assert.equal(flat.reason, 'no-difference')
  assert.equal(flat.recommendedId, null)
  assert.match(flat.perRoute['synthetic__quietest'].bullets[0].text, /about the same/)
})

test('unknown on one preference does not block another: only the preference with evidence ranks the routes', () => {
  const trip = synth([{ distanceM: 3000, crowd: null, noise: 70 }, { distanceM: 3200, crowd: null, noise: 55 }, { distanceM: 3400, crowd: null, noise: 40 }])
  const ev = Engine.evaluate(trip, { avoidCrowds: true, avoidNoise: true })
  assert.equal(ev.recommendedId, 'synthetic__quietest')
  assert.equal(ev.insufficientEvidence, false)
  assert.equal(ev.perRoute['synthetic__quietest'].internalScore, 1, 'the unknown preference neither helps nor dilutes the score')
})

test('a unavailable or non-estimate indicator is never read as a number', () => {
  const trip = synth([{ distanceM: 3000 }, { distanceM: 3200 }, { distanceM: 3400 }])
  trip.routes[2].indicators.crowd = { ...trip.routes[2].indicators.crowd, status: 'unknown', value: 5, level: 'low' } // a stray number on an unknown
  trip.routes[0].indicators.crowd = { ...trip.routes[0].indicators.crowd, status: 'estimate', value: 60 }
  trip.routes[1].indicators.crowd = { ...trip.routes[1].indicators.crowd, status: 'estimate', value: 45 }
  const ev = Engine.evaluate(trip, { avoidCrowds: true })
  assert.equal(ev.recommendedId, 'synthetic__balanced', 'the unknown 5 is ignored, so 45 is the quietest known')
})

/* ---------------------------------------------------------------- meaningful differences and ties */

test('a difference smaller than the meaningful threshold is "about the same"; exactly the threshold counts', () => {
  const below = Engine.evaluate(synth([{ distanceM: 3000, crowd: 60 }, { distanceM: 3200, crowd: 57 }, { distanceM: 3400, crowd: 55 }]), { avoidCrowds: true })
  assert.equal(below.insufficientEvidence, true, 'a 5-point spread is under the 6-point threshold')
  const at = Engine.evaluate(synth([{ distanceM: 3000, crowd: 60 }, { distanceM: 3200, crowd: 57 }, { distanceM: 3400, crowd: 54 }]), { avoidCrowds: true })
  assert.equal(at.insufficientEvidence, false, 'a 6-point spread is a meaningful difference')
  assert.equal(at.recommendedId, 'synthetic__quietest')
})

test('ties go to the shorter route: equal best values, and values inside the tie band', () => {
  const equal = Engine.evaluate(synth([{ distanceM: 3000, crowd: 60 }, { distanceM: 3300, crowd: 40 }, { distanceM: 3600, crowd: 40 }]), { avoidCrowds: true })
  assert.equal(equal.recommendedId, 'synthetic__balanced', 'two equally quiet routes: the shorter wins')
  assert.equal(equal.tied, true)
  assert.match(equal.message, /Another route fits about as well; Booma suggests the shorter one\./)
  assert.equal(equal.perRoute['synthetic__quietest'].fit, 'best', 'the tied route is also a best fit; it is just not the suggestion')

  // 39 vs 40 against a worst of 60: scores 1.000 and 0.952, a gap of 0.048, inside the 0.05 band
  const inside = Engine.evaluate(synth([{ distanceM: 3000, crowd: 60 }, { distanceM: 3300, crowd: 40 }, { distanceM: 3600, crowd: 39 }]), { avoidCrowds: true })
  assert.equal(inside.recommendedId, 'synthetic__balanced')
  assert.equal(inside.tied, true)
  // 38 vs 40: scores 1.000 and 0.909, a gap of 0.091, outside the band: the clearly quieter (longer) route wins
  const outside = Engine.evaluate(synth([{ distanceM: 3000, crowd: 60 }, { distanceM: 3300, crowd: 40 }, { distanceM: 3600, crowd: 38 }]), { avoidCrowds: true })
  assert.equal(outside.recommendedId, 'synthetic__quietest')
  assert.equal(outside.tied, false)
})

test('conflicting preferences that tie are resolved toward the shorter route, openly', () => {
  // crowds favour the Fastest, noise favours the Quietest; the middle route is poor on both
  const trip = synth([
    { distanceM: 3000, crowd: 40, noise: 70 },
    { distanceM: 3200, crowd: 65, noise: 65 },
    { distanceM: 3400, crowd: 70, noise: 40 },
  ])
  const ev = Engine.evaluate(trip, { avoidCrowds: true, avoidNoise: true })
  const [a, b, c] = trip.routes.map((r) => ev.perRoute[r.id].internalScore)
  assert.ok(Math.abs(a - 0.5) < 1e-12 && Math.abs(c - 0.5) < 1e-12 && b < 0.2)
  assert.equal(ev.recommendedId, 'synthetic__fastest')
  assert.equal(ev.tied, true)
  assert.ok(ev.perRoute['synthetic__quietest'].compromises.some((x) => /crowd level is higher than on the Fastest route/.test(x)))
  assert.ok(ev.perRoute['synthetic__fastest'].compromises.some((x) => /noise level is higher than on the Quietest route/.test(x)))
})

test('when every route scores about the same, no route is singled out', () => {
  const trip = synth([
    { distanceM: 3000, crowd: 40, noise: 70 },
    { distanceM: 3200, crowd: 55, noise: 55 },
    { distanceM: 3400, crowd: 70, noise: 40 },
  ])
  const ev = Engine.evaluate(trip, { avoidCrowds: true, avoidNoise: true })
  assert.equal(ev.insufficientEvidence, true)
  assert.equal(ev.reason, 'no-difference')
  assert.equal(ev.recommendedId, null)
})

test('a single route has nothing to compare: say so and recommend nothing', () => {
  const ev = Engine.evaluate(synth([{ distanceM: 3000, crowd: 40 }]), { avoidCrowds: true })
  assert.equal(ev.insufficientEvidence, true)
  assert.equal(ev.reason, 'single-route')
  assert.equal(ev.recommendedId, null)
  assert.match(ev.message, /Only one route was found/)
  const neutral = Engine.evaluate(synth([{ distanceM: 3000, crowd: 40 }]), {})
  assert.equal(neutral.neutral, true)
})

test('greenery works in the opposite direction: the greener route is the better one', () => {
  const ev = Engine.evaluate(synth([{ distanceM: 3000, green: 20 }, { distanceM: 3200, green: 38 }, { distanceM: 3400, green: 60 }]), { preferGreenery: true })
  assert.equal(ev.recommendedId, 'synthetic__quietest')
  assert.match(ev.perRoute['synthetic__quietest'].bullets[0].text, /^Highest estimated greenery of the routes shown/)
  assert.match(ev.perRoute['synthetic__fastest'].bullets[0].text, /^Lowest estimated greenery of the routes shown/)
  assert.match(ev.perRoute['synthetic__balanced'].bullets[0].text, /^Estimated greenery sits in the middle/)
  assert.ok(ev.perRoute['synthetic__fastest'].compromises.includes('Estimated greenery is lower than on the Quietest route.'))
})

test('preferences are independent: adding one with no evidence changes nothing; adding one with evidence can', () => {
  const trip = synth([
    { distanceM: 3000, crowd: 60, noise: 50, green: 50 },
    { distanceM: 3200, crowd: 45, noise: 50, green: 50 },
    { distanceM: 3400, crowd: 30, noise: 50, green: 50 },
  ])
  const alone = Engine.evaluate(trip, { avoidCrowds: true })
  const plusFlat = Engine.evaluate(trip, { avoidCrowds: true, avoidNoise: true, preferGreenery: true })
  assert.equal(alone.recommendedId, plusFlat.recommendedId)
  for (const r of trip.routes) assert.equal(alone.perRoute[r.id].internalScore, plusFlat.perRoute[r.id].internalScore)
  const trip2 = synth([
    { distanceM: 3000, crowd: 60, noise: 50, green: 50 },
    { distanceM: 3200, crowd: 45, noise: 50, green: 70 },
    { distanceM: 3400, crowd: 30, noise: 50, green: 30 },
  ])
  assert.equal(Engine.evaluate(trip2, { avoidCrowds: true }).recommendedId, 'synthetic__quietest')
  assert.equal(Engine.evaluate(trip2, { preferGreenery: true }).recommendedId, 'synthetic__balanced')
  assert.equal(Engine.evaluate(trip2, { avoidCrowds: true, preferGreenery: true }).recommendedId, 'synthetic__balanced', '(0.5 + 1) / 2 for the middle route against (1 + 0) / 2 for the quietest')
})

/* ---------------------------------------------------------------- wording for cases the real data does not produce */

test('headlines say "More main-road exposure" or fall back to what the estimates show, and call them estimates', () => {
  const trip = synth([
    { distanceM: 3000, mainRoadPct: 40, crowd: 60, noise: 70 },
    { distanceM: 3300, mainRoadPct: 52, crowd: 50, noise: 60 }, // 12 points MORE main road: say so
    { distanceM: 3600, mainRoadPct: 44, crowd: 55, noise: 62 }, // share barely moved; only noise is meaningfully lower (8 points)
  ])
  const ev = Engine.evaluate(trip, {})
  assert.equal(ev.perRoute['synthetic__balanced'].headline, 'Four extra minutes. More main-road exposure.')
  assert.ok(ev.perRoute['synthetic__balanced'].compromises.includes('More of this route is on main roads than on the Fastest route (52% against 40%).'))
  assert.equal(ev.perRoute['synthetic__quietest'].headline, 'Eight extra minutes. Lower estimated noise.')
  assert.equal(ev.perRoute['synthetic__fastest'].headline, 'The shortest walk.', 'Fastest only claims "the most main-road exposure" when every other route has visibly less')
  const both = synth([{ distanceM: 3000, mainRoadPct: 40, crowd: 60, noise: 70 }, { distanceM: 3075, mainRoadPct: 42, crowd: 50, noise: 60 }])
  assert.equal(Engine.evaluate(both, {}).perRoute['synthetic__balanced'].headline, 'One extra minute. Lower estimated crowds and noise.')
  const crowdsOnly = synth([{ distanceM: 3000, mainRoadPct: 40, crowd: 60, noise: 70 }, { distanceM: 3075, mainRoadPct: 42, crowd: 50, noise: 68 }])
  assert.equal(Engine.evaluate(crowdsOnly, {}).perRoute['synthetic__balanced'].headline, 'One extra minute. Lower estimated crowds.')
  const nothing = synth([{ distanceM: 3000, mainRoadPct: 40, crowd: 60, noise: 70 }, { distanceM: 3000, mainRoadPct: 42, crowd: 59, noise: 68 }])
  assert.equal(Engine.evaluate(nothing, {}).perRoute['synthetic__balanced'].headline, 'Same time.')
})

test('a route only a little longer says so in metres; one with nothing mapped on minor paths stays quiet about them', () => {
  const real = Engine.evaluate(trips.kuwait, {})
  assert.ok(real.perRoute['metro__kuwait__balanced'].compromises.includes('About 55 m further than the Fastest route, under a minute more.'))
  assert.ok(!real.perRoute['metro__kuwait__balanced'].compromises.some((c) => /service roads/.test(c)), 'no minor-path note when there are no minor paths')
  const same = synth([{ distanceM: 3000 }, { distanceM: 3005 }])
  assert.ok(!Engine.evaluate(same, {}).perRoute['synthetic__balanced'].compromises.some((c) => /further|longer/.test(c)), 'five metres is not a compromise worth a sentence')
})

test('unknown and unavailable estimates are named as such in the data note', () => {
  const trip = synth([{ distanceM: 3000, crowd: null, noise: null, green: null }, { distanceM: 3200 }])
  const note = Engine.evaluate(trip, {}).perRoute['synthetic__fastest'].dataNote
  assert.match(note, /Crowd level, Noise level, Greenery are unknown for this route./)
})

test('"lowest" is claimed only by a route nobody beats; a close second is "among the lowest"', () => {
  const low = Engine.evaluate(synth([{ distanceM: 3000, crowd: 44 }, { distanceM: 3200, crowd: 40 }, { distanceM: 3400, crowd: 60 }]), { avoidCrowds: true })
  assert.equal(low.perRoute['synthetic__fastest'].bullets[0].text, 'Among the lowest estimated crowd levels of the routes shown (moderate).')
  assert.equal(low.perRoute['synthetic__balanced'].bullets[0].text, 'Lowest estimated crowd level of the routes shown (moderate).')
  assert.equal(low.perRoute['synthetic__quietest'].bullets[0].text, 'Highest estimated crowd level of the routes shown (high).')
  const high = Engine.evaluate(synth([{ distanceM: 3000, crowd: 60 }, { distanceM: 3200, crowd: 56 }, { distanceM: 3400, crowd: 40 }]), { avoidCrowds: true })
  assert.equal(high.perRoute['synthetic__fastest'].bullets[0].text, 'Highest estimated crowd level of the routes shown (high).')
  assert.equal(high.perRoute['synthetic__balanced'].bullets[0].text, 'Among the highest estimated crowd levels of the routes shown (moderate).')
  assert.equal(high.perRoute['synthetic__quietest'].bullets[0].text, 'Lowest estimated crowd level of the routes shown (moderate).')
  assert.ok(high.perRoute['synthetic__balanced'].compromises.includes('Estimated crowd level is higher than on the Quietest route.'), 'a near-worst route still names what it gives up')
  assert.ok(!low.perRoute['synthetic__fastest'].compromises.some((c) => /crowd level is higher/.test(c)), 'a near-best route gives up nothing meaningful')
  const green = Engine.evaluate(synth([{ distanceM: 3000, green: 30 }, { distanceM: 3200, green: 52 }, { distanceM: 3400, green: 55 }]), { preferGreenery: true })
  assert.equal(green.perRoute['synthetic__balanced'].bullets[0].text, 'Among the highest estimated greenery of the routes shown (moderate).')
  assert.equal(green.perRoute['synthetic__quietest'].bullets[0].text, 'Highest estimated greenery of the routes shown (moderate).')
  assert.equal(green.perRoute['synthetic__fastest'].bullets[0].text, 'Lowest estimated greenery of the routes shown (low).')
})
