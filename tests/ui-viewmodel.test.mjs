/*
 * UI view-model tests: app/js/ui/viewmodel.js turns REAL engine output into what each screen shows.
 *
 * The real trips and real evaluations (all four supported trips, every preference combination) prove the honesty rules on
 * the real data: card order, the neutral state, the badge, a status tag on every displayed number, unknown never shown as
 * zero, no raw 0-100 index anywhere. Hand-made trips (cloned from a real one) prove what real data never produces: a
 * missing route and its absent note, a lone route.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const Engine = require('../app/js/core/engine.js')
const State = require('../app/js/ui/state.js')
const Copy = require('../app/js/ui/copy.js')
const VM = require('../app/js/ui/viewmodel.js')

const DESTINATIONS = ['zoo', 'kap', 'kuwait', 'hospital']
const ROLES = ['fastest', 'balanced', 'quietest']
const idOf = (dest, role) => `metro__${dest}__${role}`
const NO_PREFS = {}
const COMBOS = [
  NO_PREFS,
  { avoidCrowds: true },
  { avoidNoise: true },
  { preferGreenery: true },
  { avoidCrowds: true, avoidNoise: true },
  { avoidCrowds: true, preferGreenery: true },
  { avoidNoise: true, preferGreenery: true },
  { avoidCrowds: true, avoidNoise: true, preferGreenery: true },
]
const trips = Object.fromEntries(DESTINATIONS.map((d) => [d, Engine.planTrip('metro', d)]))

/** A state as the app would have it, for any trip (real or hand-made): evaluation and selection come from the real rules. */
function stateOf(trip, prefs = {}, manualRouteId = null) {
  const evaluation = Engine.evaluate(trip, prefs)
  const sel = State.resolveSelection(trip, evaluation, manualRouteId)
  return { trip, evaluation, prefs: { avoidCrowds: false, avoidNoise: false, preferGreenery: false, ...prefs }, selectedRouteId: sel.id, selectionSource: sel.source }
}

/** Every string anywhere in a view-model (keys excluded), so a rule can be checked against everything a person could read. */
function strings(node, out = []) {
  if (typeof node === 'string') out.push(node)
  else if (Array.isArray(node)) node.forEach((n) => strings(n, out))
  else if (node && typeof node === 'object') Object.values(node).forEach((n) => strings(n, out))
  return out
}
/** Every object key anywhere in a view-model. */
function keys(node, out = new Set()) {
  if (Array.isArray(node)) node.forEach((n) => keys(n, out))
  else if (node && typeof node === 'object') {
    Object.keys(node).forEach((k) => out.add(k))
    Object.values(node).forEach((n) => keys(n, out))
  }
  return out
}

/** A hand-made trip: a real trip with some routes removed and the absent entries the engine would give. */
function without(dest, ...removed) {
  const real = Engine.planTrip('metro', dest)
  const clone = structuredClone(real)
  clone.routes = clone.routes.filter((r) => !removed.includes(r.role))
  clone.absent = removed.map((role) => ({
    role,
    label: role[0].toUpperCase() + role.slice(1),
    code: 'no-distinct-route',
    message: role === 'balanced' ? 'No distinct Balanced route found in the map data. Booma found no middle route that follows clearly different streets from both the Fastest and the Quietest, so it shows none rather than a near-copy.' : 'No route within a 30% detour is meaningfully quieter than the Fastest one, by Booma’s estimates. Booma shows no Quietest route rather than a near-copy.',
  }))
  clone.headline = clone.routes.length === 3 ? 'Three routes. Your choice.' : clone.routes.length === 2 ? 'Two routes. Your choice.' : 'One route found.'
  return clone
}

/* ---------------------------------------------------------------- cards and order */

test('cards come in the order Fastest, Balanced, Quietest, for every real trip, with the trip headline above them', () => {
  for (const dest of DESTINATIONS) {
    const vm = VM.compare(stateOf(trips[dest]))
    assert.equal(vm.status, 'ok')
    assert.deepEqual(vm.cards.map((c) => c.role), ROLES, dest)
    assert.deepEqual(vm.cards.map((c) => c.id), ROLES.map((r) => idOf(dest, r)))
    assert.deepEqual(vm.cards.map((c) => c.label), ['Fastest', 'Balanced', 'Quietest'])
    assert.equal(vm.headline, 'Three routes. Your choice.')
    assert.equal(vm.headline, trips[dest].headline, 'the heading is the engine’s own headline, not text written here')
    assert.deepEqual(vm.cards.map((c) => c.swatch), ['solid', 'dashed', 'dotted'], 'the line patterns the map uses')
  }
})

test('the view-model copies before it sorts: the frozen trip is untouched and its order is the same afterwards', () => {
  const trip = trips.zoo
  const before = JSON.stringify(trip)
  const ev = Engine.evaluate(trip, { avoidCrowds: true })
  const evBefore = JSON.stringify(ev)
  assert.doesNotThrow(() => VM.compare(stateOf(trip, { avoidCrowds: true })))
  assert.equal(JSON.stringify(trip), before)
  assert.equal(JSON.stringify(ev), evBefore)
  assert.ok(Object.isFrozen(trip.routes), 'the engine’s array is frozen, so sorting it in place would have thrown')
  // even a reversed (hand-made, unfrozen) trip is shown in role order
  const reversed = structuredClone(trip)
  reversed.routes.reverse()
  assert.deepEqual(VM.compare(stateOf(reversed)).cards.map((c) => c.role), ROLES)
})

test('the card header: role, estimated time with "+N min vs Fastest" on the others, and distance, each with its evidence tag', () => {
  const vm = VM.compare(stateOf(trips.zoo))
  const [fast, bal, quiet] = vm.cards
  assert.equal(fast.time.text, '38 min')
  assert.equal(fast.time.delta, null, 'Fastest has no difference against itself')
  assert.equal(bal.time.text, '40 min')
  assert.equal(bal.time.delta, '+2 min vs Fastest')
  assert.equal(quiet.time.text, '42 min')
  assert.equal(quiet.time.delta, '+4 min vs Fastest')
  for (const c of vm.cards) {
    assert.deepEqual(c.time.tag, { status: 'estimate', label: 'Estimate', className: 'tag tag--estimate' }, 'walking time is an estimate')
    assert.deepEqual(c.distance.tag, { status: 'fact', label: 'Street fact', className: 'tag tag--fact' }, 'distance is a street fact')
    assert.match(c.distance.text, /^\d+(\.\d)? ?(m|km)$/)
  }
  assert.equal(fast.distance.text, '2.8 km')
  // a route that is not slower than Fastest says so in words, not "+0 min"
  const kuwait = VM.compare(stateOf(trips.kuwait))
  assert.equal(kuwait.cards[1].time.delta, 'Same time as Fastest')
  assert.ok(!strings(kuwait).some((s) => /\+0 min/.test(s)))
})

test('the card carries the engine’s own sentences: headline, role note, and the mandatory "not a guarantee" on Quietest', () => {
  const vm = VM.compare(stateOf(trips.zoo))
  assert.equal(vm.cards[0].headline, 'The shortest walk. The most main-road exposure.')
  assert.equal(vm.cards[1].headline, 'Two extra minutes. Less main-road exposure.')
  assert.equal(vm.cards[2].headline, 'Four extra minutes. Less main-road exposure.')
  assert.equal(vm.cards[2].roleNote, 'Lowest estimated stimulation among the routes shown — not a guarantee.')
  assert.equal(vm.cards[0].roleNote, 'The shortest of the routes shown.')
})

/* ---------------------------------------------------------------- the neutral state */

test('NEUTRAL: no badge, nothing selected, no recommended or match wording anywhere, and the engine’s own message', () => {
  for (const dest of DESTINATIONS) {
    for (const prefs of [NO_PREFS, { avoidCrowds: false, avoidNoise: false, preferGreenery: false }]) {
      const vm = VM.compare(stateOf(trips[dest], prefs))
      assert.equal(vm.state, 'neutral')
      assert.equal(vm.selectedId, null)
      assert.equal(vm.message, 'No preferences selected, so Booma isn’t recommending a route. Compare them below, or set preferences.')
      for (const c of vm.cards) {
        assert.equal(c.badge, null, 'no badge')
        assert.equal(c.fit, null, 'no fit wording either')
        assert.equal(c.recommended, false)
        assert.equal(c.selected, false, 'no card is highlighted: equal footing')
      }
      for (const s of strings(vm)) assert.ok(!/\brecommended\b|\bmatch/i.test(s), `neutral copy must not recommend or match: "${s}"`)
      assert.equal(vm.preferences.none, true)
      assert.equal(vm.preferences.noneText, 'No preferences set')
      assert.deepEqual(vm.preferences.items, [])
    }
  }
})

test('NEUTRAL: a manual choice is still honoured (a person may pick Fastest) but nothing else is highlighted', () => {
  const vm = VM.compare(stateOf(trips.zoo, NO_PREFS, idOf('zoo', 'fastest')))
  assert.equal(vm.selectedId, idOf('zoo', 'fastest'))
  assert.deepEqual(vm.cards.map((c) => c.selected), [true, false, false])
  assert.ok(vm.cards.every((c) => c.badge === null))
  assert.equal(vm.state, 'neutral')
})

/* ---------------------------------------------------------------- the personalised state */

test('PERSONALISED: avoiding crowds and noise gives the recommended card the badge, pre-selects it, and shows the engine’s message', () => {
  for (const dest of DESTINATIONS) {
    const vm = VM.compare(stateOf(trips[dest], { avoidCrowds: true, avoidNoise: true }))
    assert.equal(vm.state, 'personalised')
    const [fast, bal, quiet] = vm.cards
    assert.deepEqual(quiet.badge, { text: 'Matches your preferences', icon: 'match' }, dest)
    assert.equal(fast.badge, null)
    assert.equal(bal.badge, null)
    assert.equal(vm.cards.filter((c) => c.badge).length, 1, 'exactly one badge')
    assert.equal(vm.selectedId, idOf(dest, 'quietest'), 'the recommended route is pre-selected')
    assert.deepEqual(vm.cards.map((c) => c.selected), [false, false, true])
    assert.match(vm.message, /^Quietest — .* You can choose any route\.$/)
    assert.equal(vm.selectionSource, 'recommended')
  }
  const demo = VM.compare(stateOf(trips.zoo, { avoidCrowds: true, avoidNoise: true }))
  assert.equal(demo.message, 'Quietest — Four extra minutes. Less main-road exposure. You can choose any route.')
  assert.deepEqual(demo.preferences.items.map((i) => i.label), ['Avoiding crowds', 'Avoiding noise'])
  assert.equal(demo.preferences.none, false)
})

test('PERSONALISED: the other routes show the engine’s fit wording as plain text, never as a badge', () => {
  const vm = VM.compare(stateOf(trips.zoo, { avoidCrowds: true }))
  const [fast, bal] = vm.cards
  assert.deepEqual(fast.fit, { text: 'Matches your preferences less', level: 'weak' })
  assert.deepEqual(bal.fit, { text: 'Partly matches your preferences', level: 'good' })
  assert.equal(fast.badge, null)
  assert.equal(bal.badge, null)
  assert.equal(vm.cards[2].fit, null, 'the recommended route has the badge instead')
})

test('PERSONALISED: a manual choice keeps the selection on that card; the badge stays with the recommendation', () => {
  const vm = VM.compare(stateOf(trips.zoo, { avoidCrowds: true, avoidNoise: true }, idOf('zoo', 'fastest')))
  assert.equal(vm.selectedId, idOf('zoo', 'fastest'))
  assert.equal(vm.selectionSource, 'manual')
  assert.deepEqual(vm.cards.map((c) => c.selected), [true, false, false])
  assert.deepEqual(vm.cards.map((c) => c.recommended), [false, false, true])
  assert.equal(vm.cards[2].badge.text, 'Matches your preferences')
  assert.equal(vm.cards[0].badge, null)
})

test('INSUFFICIENT EVIDENCE: Booma says so plainly, with no badge and nothing pre-selected', () => {
  for (const dest of DESTINATIONS) {
    const vm = VM.compare(stateOf(trips[dest], { preferGreenery: true }))
    assert.equal(vm.state, 'insufficient')
    assert.match(vm.message, /differ too little on what you selected for Booma to recommend one\. You can still choose any route\./)
    assert.equal(vm.selectedId, null)
    for (const c of vm.cards) {
      assert.equal(c.badge, null)
      assert.equal(c.fit, null)
      assert.equal(c.selected, false)
    }
    assert.deepEqual(vm.preferences.items.map((i) => i.label), ['Preferring greenery'])
  }
})

/* ---------------------------------------------------------------- every number carries its status */

test('every row has an evidence tag from the five statuses, with the engine’s own label and the base.css class', () => {
  for (const dest of DESTINATIONS) {
    for (const prefs of COMBOS) {
      const vm = VM.compare(stateOf(trips[dest], prefs))
      for (const c of vm.cards) {
        const tags = [c.time.tag, c.distance.tag, ...c.rows.map((r) => r.tag), ...c.why.bullets.map((b) => b.tag), ...c.why.facts.map((r) => r.tag), ...c.why.compromises.map((x) => x.tag).filter(Boolean)]
        assert.ok(tags.length >= 12)
        for (const tag of tags) {
          assert.ok(VM.STATUS_IDS.includes(tag.status), tag.status)
          assert.equal(tag.label, Engine.STATUS[tag.status].label)
          assert.equal(tag.className, `tag tag--${tag.status}`)
        }
      }
    }
  }
})

test('the four primary rows, in order, each with the right status: main roads fact, crowds / noise / greenery estimate', () => {
  for (const dest of DESTINATIONS) {
    const vm = VM.compare(stateOf(trips[dest]))
    for (const [i, c] of vm.cards.entries()) {
      const route = trips[dest].routes[i]
      assert.deepEqual(c.rows.map((r) => r.label), ['Main roads', 'Crowds', 'Noise', 'Greenery'])
      assert.deepEqual(c.rows.map((r) => r.id), ['mainRoad', 'crowd', 'noise', 'greenery'])
      assert.deepEqual(c.rows.map((r) => r.tag.status), ['fact', 'estimate', 'estimate', 'estimate'])
      assert.equal(c.rows[0].text, `${route.mainRoadPct}%`, 'main-road share is the street fact, in percent')
      assert.equal(c.rows[0].meter, null, 'a share is a number, not a meter')
      for (const r of c.rows.slice(1)) {
        const ind = route.indicators[r.id]
        assert.ok(['Low', 'Moderate', 'High'].includes(r.text))
        assert.equal(r.text, ind.display, 'the word is the engine’s display, never a number')
        assert.deepEqual(r.meter, { steps: ind.steps, of: 5, text: `level ${ind.steps} of 5` }, 'a 5-step meter plus a word')
        assert.ok(r.meter.steps >= 1 && r.meter.steps <= 5)
      }
    }
  }
})

test('rows that Booma cannot fill are labelled, not hidden: shade Unavailable, safety and access "Not verified" Unknown, observed Unknown, coverage a fact', () => {
  for (const dest of DESTINATIONS) {
    for (const c of VM.compare(stateOf(trips[dest])).cards) {
      const facts = Object.fromEntries(c.why.facts.map((r) => [r.id, r]))
      assert.deepEqual(c.why.facts.map((r) => r.id), ['shade', 'safetyAccess', 'observed', 'coverage'])
      assert.equal(facts.shade.tag.status, 'unavailable')
      assert.equal(facts.shade.tag.label, 'Unavailable')
      assert.equal(facts.shade.note, 'No defensible shade data exists in this prototype, so Booma does not estimate shade.')
      assert.equal(facts.safetyAccess.tag.status, 'unknown')
      assert.equal(facts.safetyAccess.text, 'Not verified')
      assert.equal(facts.safetyAccess.tone, 'warn')
      assert.equal(facts.safetyAccess.label, 'Safety and access')
      assert.ok(facts.safetyAccess.note.startsWith('Not verified. Booma leaves out segments that OpenStreetMap marks as no-foot or private.'), 'the mandatory sentence, word for word')
      assert.equal(facts.observed.tag.status, 'unknown')
      assert.equal(facts.observed.label, 'Observed conditions')
      assert.match(facts.observed.note, /^No field observations yet\./)
      assert.equal(facts.coverage.tag.status, 'fact')
      assert.match(facts.coverage.text, /^Surface \d+%, lighting \d+%, sidewalks \d+% mapped$/)
      for (const r of c.why.facts) assert.equal(r.meter, null, `${r.id}: no meter on something Booma does not know`)
    }
  }
})

test('an unknown estimate stays Unknown: no meter, no steps, never a zero or an empty meter that reads as zero', () => {
  const trip = structuredClone(trips.zoo)
  const quiet = trip.routes[2]
  const unknown = { ...quiet.indicators.crowd, status: 'unknown', value: null, level: null, steps: null, display: 'Unknown' }
  quiet.indicators.crowd = unknown
  const vm = VM.compare(stateOf(trip))
  const row = vm.cards[2].rows.find((r) => r.id === 'crowd')
  assert.equal(row.text, 'Unknown')
  assert.equal(row.meter, null)
  assert.equal(row.tag.status, 'unknown')
  assert.equal(row.tag.label, 'Unknown')
  // a stray number on an unknown indicator is not turned into a meter either
  quiet.indicators.crowd = { ...unknown, steps: 4 }
  assert.equal(VM.compare(stateOf(trip)).cards[2].rows.find((r) => r.id === 'crowd').meter, null)
  assert.equal(VM.meterFor(null), null)
  assert.equal(VM.meterFor({ status: 'estimate', steps: null }), null)
})

test('the "Why this route" bullets carry their status; compromises that hold a number or an estimate carry one too', () => {
  for (const dest of DESTINATIONS) {
    for (const prefs of COMBOS) {
      const ev = Engine.evaluate(trips[dest], prefs)
      const vm = VM.compare(stateOf(trips[dest], prefs))
      for (const [i, c] of vm.cards.entries()) {
        const x = ev.perRoute[trips[dest].routes[i].id]
        assert.deepEqual(c.why.bullets.map((b) => b.text), x.bullets.map((b) => b.text), 'the engine’s bullets, unchanged')
        assert.deepEqual(c.why.bullets.map((b) => b.tag.status), x.bullets.map((b) => b.status))
        assert.deepEqual(c.why.compromises.map((k) => k.text), x.compromises, 'the engine’s compromises, unchanged and in order')
        assert.equal(c.why.dataNote, x.dataNote)
        assert.ok(c.why.dataNote.startsWith('Crowd and noise are simulated estimates from road type and nearby busy places, not measurements.'))
        for (const k of c.why.compromises) {
          assert.notEqual(k.kind, 'other', `compromise not recognised, so it would carry no tag: "${k.text}"`)
          assert.ok(k.tag && ['fact', 'estimate'].includes(k.tag.status), k.text)
        }
      }
    }
  }
})

test('compromises are classified by what they claim: time is an estimate, main-road and path facts are street facts', () => {
  const route = trips.zoo.routes[2]
  const cases = [
    ['Four minutes longer than the Fastest route (about 349 m further).', 'time', 'estimate'],
    ['About 55 m further than the Fastest route, under a minute more.', 'time', 'estimate'],
    ['Estimated crowd level is higher than on the Quietest route.', 'preference', 'estimate'],
    ['Estimated noise level is higher than on the Quietest route.', 'preference', 'estimate'],
    ['Estimated greenery is lower than on the Quietest route.', 'preference', 'estimate'],
    ['More of this route is on main roads than on the Fastest route (52% against 40%).', 'mainRoad', 'fact'],
    ['About 24% of this route follows service roads, footpaths or tracks where surface and lighting are not mapped.', 'minorPath', 'fact'],
    [route.accessLinks.note, 'link', 'fact'],
  ]
  for (const [text, kind, status] of cases) assert.deepEqual(VM.classifyCompromise(text, route), { kind, status }, text)
  // something unrecognised with a number is shown as the weaker claim; without a number it carries no tag
  assert.deepEqual(VM.classifyCompromise('Something new about 12 things.', route), { kind: 'other', status: 'estimate' })
  assert.deepEqual(VM.classifyCompromise('Something new.', route), { kind: 'other', status: null })
})

test('the access-link sentence is shown (as a street fact) on every route that has one', () => {
  for (const dest of DESTINATIONS) {
    const vm = VM.compare(stateOf(trips[dest]))
    vm.cards.forEach((c, i) => {
      const note = trips[dest].routes[i].accessLinks.note
      assert.ok(note, 'every real route has a pin link of at least 5 m')
      const link = c.why.compromises.find((k) => k.kind === 'link')
      assert.equal(link.text, note)
      assert.equal(link.tag.status, 'fact')
    })
  }
})

/* ---------------------------------------------------------------- the headline and absent routes */

test('the headline counts what exists: "Three routes. Your choice." only for three, never invented for two or one', () => {
  const three = VM.compare(stateOf(trips.zoo))
  assert.equal(three.headline, 'Three routes. Your choice.')
  const noBalanced = VM.compare(stateOf(without('zoo', 'balanced')))
  assert.equal(noBalanced.headline, 'Two routes. Your choice.')
  const lone = VM.compare(stateOf(without('zoo', 'balanced', 'quietest')))
  assert.equal(lone.headline, 'One route found.')
  for (const vm of [noBalanced, lone]) assert.ok(!strings(vm).some((s) => /Three routes/.test(s)), 'the phrase appears only when three routes exist')
  assert.equal(VM.compare(stateOf(without('zoo', 'quietest'))).headline, 'Two routes. Your choice.')
})

test('absent routes: a quiet note with the engine’s message, no placeholder card and no duplicate', () => {
  const vm = VM.compare(stateOf(without('zoo', 'balanced')))
  assert.equal(vm.cards.length, 2)
  assert.deepEqual(vm.cards.map((c) => c.role), ['fastest', 'quietest'])
  assert.equal(new Set(vm.cards.map((c) => c.id)).size, 2, 'no duplicate route')
  assert.equal(vm.absent.length, 1)
  assert.equal(vm.absent[0].role, 'balanced')
  assert.equal(vm.absent[0].label, 'Balanced')
  assert.equal(vm.absent[0].lead, 'Balanced not shown.')
  assert.match(vm.absent[0].text, /^No distinct Balanced route found in the map data\./)
  assert.ok(!strings(vm.cards).some((s) => /placeholder|illustrative/i.test(s)))

  const both = VM.compare(stateOf(without('zoo', 'balanced', 'quietest')))
  assert.equal(both.cards.length, 1)
  assert.equal(both.absent.length, 2)
  assert.deepEqual(both.absent.map((a) => a.role), ['balanced', 'quietest'])
  assert.match(both.absent[1].text, /No route within a 30% detour is meaningfully quieter/)

  // real trips have all three routes, so no absent notes at all
  for (const dest of DESTINATIONS) assert.deepEqual(VM.compare(stateOf(trips[dest])).absent, [])
})

test('one route only: it is shown with the absent explanation, nothing is recommended, and it can still be chosen', () => {
  const trip = without('zoo', 'balanced', 'quietest')
  const neutral = VM.compare(stateOf(trip))
  assert.equal(neutral.cards.length, 1)
  assert.equal(neutral.state, 'neutral')
  const personalised = VM.compare(stateOf(trip, { avoidCrowds: true }))
  assert.equal(personalised.state, 'insufficient')
  assert.match(personalised.message, /Only one route was found, so there is nothing to compare and nothing to recommend\./)
  assert.equal(personalised.cards[0].badge, null)
  assert.equal(personalised.selectedId, null)
  assert.equal(VM.compare(stateOf(trip, { avoidCrowds: true }, idOf('zoo', 'fastest'))).selectedId, idOf('zoo', 'fastest'))
  assert.equal(personalised.cards[0].time.delta, null)
})

test('an engine failure becomes an error panel with the reason, and no cards', () => {
  const failed = Engine.planTrip('metro', 'nowhere')
  const vm = VM.compare({ trip: failed, evaluation: Engine.evaluate(failed, {}), prefs: {}, selectedRouteId: null, selectionSource: 'none' })
  assert.equal(vm.status, 'error')
  assert.equal(vm.title, 'Booma couldn’t plan this trip.')
  assert.equal(vm.code, 'unknown-place')
  assert.equal(vm.reason, failed.error.message)
  assert.equal(vm.another, 'Choose another destination')
  assert.ok(!('cards' in vm))
  const none = VM.compare({ trip: null, evaluation: null, prefs: {}, selectedRouteId: null })
  assert.equal(none.status, 'error')
  assert.equal(none.reason, 'Choose a destination first.')
})

/* ---------------------------------------------------------------- nothing leaks that should not be shown */

test('no raw 0-100 index, internal score or stat reaches the view-model: keys and strings', () => {
  const banned = new Set(['value', 'index', 'indices', 'stats', 'internalScore', 'score', 'noiseIndex', 'crowdIndex', 'greenIndex', 'stimulation', 'exposure', 'segments', 'coords', 'cumM'])
  for (const dest of DESTINATIONS) {
    for (const prefs of COMBOS) {
      const vm = VM.compare(stateOf(trips[dest], prefs))
      const found = [...keys(vm)].filter((k) => banned.has(k))
      assert.deepEqual(found, [], `${dest} ${JSON.stringify(prefs)} leaks keys`)
    }
  }
})

test('estimate rows and estimate sentences contain no digits: words and meters only, never a number, decibel or percentage', () => {
  for (const dest of DESTINATIONS) {
    for (const prefs of COMBOS) {
      const vm = VM.compare(stateOf(trips[dest], prefs))
      for (const c of vm.cards) {
        for (const r of c.rows.slice(1)) {
          assert.ok(!/\d/.test(r.text), `${r.label} word "${r.text}"`)
          assert.ok(/^level [1-5] of 5$/.test(r.meter.text), 'the only digits are the meter steps')
        }
        for (const b of c.why.bullets.filter((x) => x.tag.status === 'estimate')) assert.ok(!/\d/.test(b.text), `estimate bullet "${b.text}"`)
        for (const k of c.why.compromises.filter((x) => x.kind === 'preference')) assert.ok(!/\d/.test(k.text), k.text)
      }
    }
  }
})

test('the internal indices never appear as numbers in any sentence about crowds, noise or greenery', () => {
  for (const dest of DESTINATIONS) {
    const vm = VM.compare(stateOf(trips[dest], { avoidCrowds: true, avoidNoise: true, preferGreenery: true }))
    vm.cards.forEach((c, i) => {
      const route = trips[dest].routes[i]
      const internal = ['crowd', 'noise', 'greenery'].map((id) => route.indicators[id].value)
      const about = [...c.rows.slice(1).flatMap((r) => [r.text, r.meter.text, r.note || '']), ...c.why.bullets.filter((b) => b.tag.status === 'estimate').map((b) => b.text), c.aria.description.split('.').filter((s) => /crowd|noise|greener/i.test(s)).join('.')]
      for (const text of about) for (const n of internal) assert.ok(!new RegExp(`(^|[^\\d.])${n}([^\\d]|$)`).test(text), `${n} leaked into "${text}"`)
    })
  }
})

test('nothing in the view-model offers a score, a sound level, a percentage of noise or crowds, or a safety claim', () => {
  for (const dest of DESTINATIONS) {
    for (const prefs of COMBOS) {
      const vm = VM.compare(stateOf(trips[dest], prefs))
      for (const text of strings(vm)) {
        assert.ok(!/\bscores?\b|\bscored\b|\brating\b|decibel|\bdB\b/i.test(text), `"${text}"`)
        assert.ok(!/\d\s*%\s*(less|fewer|lower|quieter)/i.test(text), `"${text}"`)
        assert.ok(!/\bsafe route|safest|verified safe|\blive\b|real-?time|\bGPS\b/i.test(text), `"${text}"`)
        for (const sentence of text.split(/(?<=[.!?])\s+/)) {
          if (sentence.includes('%')) assert.ok(!/noise|crowd/i.test(sentence), `"${sentence}" mixes a percentage with noise or crowds`)
        }
      }
    }
  }
})

test('"safe" and "verified" only ever appear in the engine’s own honest negatives', () => {
  for (const dest of DESTINATIONS) {
    const vm = VM.compare(stateOf(trips[dest], { avoidCrowds: true }))
    for (const text of strings(vm)) {
      const stripped = text.replace(/Not verified\./g, '').replace(/not verified/gi, '').replace(/cannot say a route is safe or step-free/g, '')
      assert.ok(!/\bverified\b/i.test(stripped), `"${text}"`)
      assert.ok(!/\bsafe\b/i.test(stripped), `"${text}"`)
    }
  }
})

/* ---------------------------------------------------------------- accessible names */

test('each radio has a short accessible name and a description that says time, distance, headline and fit, with the evidence labels', () => {
  const vm = VM.compare(stateOf(trips.zoo, { avoidCrowds: true, avoidNoise: true }))
  const quiet = vm.cards[2]
  assert.equal(quiet.aria.name, 'Quietest')
  assert.equal(quiet.aria.description, 'Walking time 42 min, Estimate. +4 min vs Fastest. Distance 3.2 km, Street fact. Four extra minutes. Less main-road exposure. Matches your preferences.')
  assert.ok(!/\.\./.test(quiet.aria.description), 'no doubled full stops')
  assert.equal(vm.cards[0].aria.description, 'Walking time 38 min, Estimate. Distance 2.8 km, Street fact. The shortest walk. The most main-road exposure. Matches your preferences less.')
  const neutral = VM.compare(stateOf(trips.zoo))
  assert.equal(neutral.cards[2].aria.description, 'Walking time 42 min, Estimate. +4 min vs Fastest. Distance 3.2 km, Street fact. Four extra minutes. Less main-road exposure.')
  for (const c of vm.cards) {
    assert.deepEqual(c.ids, { input: `route-${c.role}`, name: `route-${c.role}-name`, desc: `route-${c.role}-desc` })
  }
})

/* ---------------------------------------------------------------- selection summary and the walk button */

test('the selection summary: status line, announcement, and the walk button that exists only when a walk screen does', () => {
  const trip = trips.zoo
  const none = VM.selection(trip, null, false)
  assert.deepEqual(none, {
    selectedId: null,
    statusText: 'No route selected yet',
    announce: '',
    walk: { available: false, enabled: false, label: null, hint: null },
  })
  const pick = VM.selection(trip, idOf('zoo', 'quietest'), false)
  assert.equal(pick.statusText, 'Selected: Quietest')
  assert.equal(pick.announce, 'Quietest selected.')
  assert.deepEqual(pick.walk, { available: false, enabled: false, label: null, hint: null }, 'no walk screen, so no walk button and no hint pointing at one')

  const walkNone = VM.selection(trip, null, true)
  assert.deepEqual(walkNone.walk, { available: true, enabled: false, label: 'Walk this route (simulation)', hint: 'Choose a route to continue.' })
  const walkPick = VM.selection(trip, idOf('zoo', 'balanced'), true)
  assert.deepEqual(walkPick.walk, { available: true, enabled: true, label: 'Walk this route (simulation)', hint: null })
  // an id that is not in the trip selects nothing
  assert.equal(VM.selection(trip, 'metro__zoo__nope', true).selectedId, null)
  assert.equal(VM.selection(null, 'x', true).selectedId, null)
})

test('compare(): the walk button only exists when a walk screen is registered', () => {
  const state = stateOf(trips.zoo, { avoidCrowds: true })
  const without_ = VM.compare(state)
  assert.equal(without_.selection.walk.available, false)
  assert.equal(without_.selection.walk.label, null)
  assert.equal(without_.selection.walk.hint, null)
  assert.ok(!strings(without_).some((s) => /walk this route/i.test(s)), 'no walk wording at all, so no broken or dead button')
  const withWalk = VM.compare(state, { walkAvailable: true })
  assert.equal(withWalk.selection.walk.enabled, true)
  assert.equal(VM.compare(stateOf(trips.zoo), { walkAvailable: true }).selection.walk.hint, 'Choose a route to continue.')
})

test('the persistent notice is the approved wording, plus one honest sentence about safety', () => {
  const vm = VM.compare(stateOf(trips.zoo))
  assert.equal(vm.notice.text, 'Crowd, noise and greenery are simulated estimates from road type and nearby busy places. Distance and main-road share come from OpenStreetMap. No field observations yet.')
  assert.equal(vm.notice.safety, 'Safety and step-free access are not verified.')
  assert.equal(vm.notice.button, 'Data and limits')
  assert.equal(vm.tripLine, 'Al Malaz Metro Station to Malaz Zoo')
  assert.equal(vm.another, 'Plan another trip')
  assert.equal(vm.preferences.change, 'Change preferences')
})

/* ---------------------------------------------------------------- Plan, Preferences, Data and limits */

test('Plan: Metro is the only origin (with its note), four destinations, the demo journey tagged, Continue waits for a choice', () => {
  const empty = VM.plan(State.initialState())
  assert.equal(empty.headline, 'Where are you walking?')
  assert.deepEqual(empty.from.options.map((o) => [o.id, o.name, o.checked, o.note]), [['metro', 'Al Malaz Metro Station', true, 'The only station supported in this prototype']])
  assert.deepEqual(empty.to.options.map((o) => o.name), ['Malaz Zoo', 'King Abdullah Park', 'Kuwait Roundabout Garden', 'Alam El Teb Hospital'])
  assert.deepEqual(empty.to.options.map((o) => o.demoTag), ['Demo journey', null, null, null])
  assert.deepEqual(empty.to.options.map((o) => o.kindLabel), ['Zoo', 'Park', 'Garden', 'Hospital'])
  assert.ok(empty.to.options.every((o) => !o.checked), 'nothing is chosen for the person')
  assert.equal(empty.canContinue, false)
  assert.equal(empty.hint, 'Choose a destination to continue.')
  assert.deepEqual(empty.demo, { id: 'zoo', label: 'Use the demo journey', note: 'Al Malaz Metro Station to Malaz Zoo' })

  const chosen = VM.plan(State.reduce(State.initialState(), { type: 'selectDestination', id: 'kap' }))
  assert.equal(chosen.canContinue, true)
  assert.equal(chosen.hint, null)
  assert.deepEqual(chosen.to.options.map((o) => o.checked), [false, true, false, false])
  assert.equal(VM.destinationAnnouncement('kap'), 'King Abdullah Park selected as the destination.')
  assert.equal(VM.destinationAnnouncement('nowhere'), '')
})

test('Preferences: three independent switches with On/Off words and an evidence line each, and shade shown as Unavailable', () => {
  const none = VM.preferences(State.initialState())
  assert.equal(none.headline, 'What matters on this walk?')
  assert.equal(none.lede, 'Choose any, none or all. You can change this later.')
  assert.deepEqual(none.rows.map((r) => r.key), ['avoidCrowds', 'avoidNoise', 'preferGreenery'])
  assert.deepEqual(none.rows.map((r) => r.label), ['Avoid crowds', 'Avoid noise', 'Prefer greenery'])
  assert.deepEqual(none.rows.map((r) => r.stateText), ['Off', 'Off', 'Off'])
  assert.equal(none.rows[0].evidence, 'Uses estimated crowd levels from road type and nearby busy places.')
  for (const r of none.rows) {
    assert.match(r.evidence, /estimated/, 'each line names its evidence')
    assert.deepEqual(r.tag, { status: 'estimate', label: 'Estimate', className: 'tag tag--estimate' })
  }
  assert.deepEqual(none.shade, {
    key: 'preferShade',
    label: 'Prefer shade',
    evidence: 'No defensible shade data yet.',
    tag: { status: 'unavailable', label: 'Unavailable', className: 'tag tag--unavailable' },
    ids: { input: 'pref-preferShade', name: 'pref-preferShade-name', desc: 'pref-preferShade-desc' },
  })
  assert.equal(none.anyOn, false)
  assert.equal(none.hint, 'With nothing selected, Booma shows the routes without recommending one.')

  const some = VM.preferences(apply(State.initialState(), { type: 'setPref', key: 'avoidNoise', value: true }))
  assert.deepEqual(some.rows.map((r) => r.on), [false, true, false])
  assert.deepEqual(some.rows.map((r) => r.stateText), ['Off', 'On', 'Off'])
  assert.equal(some.anyOn, true)
  assert.equal(some.hint, null, 'the neutral hint goes away as soon as something is on')
})
function apply(state, ...actions) {
  return actions.reduce((s, a) => State.reduce(s, a), state)
}

test('Data and limits: the five statuses, the source and snapshot, how estimates are made, what is not known, the three statements', () => {
  const vm = VM.limits()
  assert.equal(vm.title, 'Data and limits')
  assert.deepEqual(vm.evidence.items.map((i) => i.tag.label), ['Street fact', 'Estimate', 'Observed', 'Unknown', 'Unavailable'])
  assert.deepEqual(vm.evidence.items.map((i) => i.tag.className), ['tag tag--fact', 'tag tag--estimate', 'tag tag--observed', 'tag tag--unknown', 'tag tag--unavailable'])
  for (const item of vm.evidence.items) assert.equal(item.blurb, Engine.STATUS[item.tag.status].blurb)
  assert.match(vm.sources.text, /OpenStreetMap contributors under the ODbL licence, in a snapshot taken on 2026-11-29\./)
  assert.equal(vm.sources.attribution, '© OpenStreetMap contributors (ODbL)')
  assert.match(vm.sources.counts, /2,475 junctions and 3,564 street segments, about 274\.7 km/)
  assert.match(vm.estimated.text, /simulated estimates, not measurements/)
  assert.match(vm.estimated.text, /4\.5 km an hour/)
  assert.deepEqual(vm.known.items, ['Sidewalks and crossings', 'Street lighting', 'Shade', 'Time of day', 'Real crowds and real noise', 'Safety', 'Step-free access'])
  assert.equal(vm.known.safetyAccess, Engine.SENTENCES.safetyAccess)
  assert.deepEqual(vm.statements, ['No field observations have been collected.', 'Not for real-world turn-by-turn reliance.', 'Quietest is not a safety guarantee.'])
  // no template placeholder is left unfilled
  for (const s of strings(vm)) assert.ok(!/\{\w+\}/.test(s), `unfilled placeholder in "${s}"`)
})

test('no placeholder is ever left unfilled in any view-model', () => {
  for (const dest of DESTINATIONS) {
    for (const prefs of COMBOS) for (const s of strings(VM.compare(stateOf(trips[dest], prefs), { walkAvailable: true }))) assert.ok(!/\{\w+\}/.test(s), s)
  }
  for (const s of [...strings(VM.plan(State.initialState())), ...strings(VM.preferences(State.initialState()))]) assert.ok(!/\{\w+\}/.test(s), s)
})

/* ---------------------------------------------------------------- helpers */

test('groupDigits and sentence are small and exact', () => {
  assert.equal(VM.groupDigits(2475), '2,475')
  assert.equal(VM.groupDigits(999), '999')
  assert.equal(VM.groupDigits(1234567), '1,234,567')
  assert.equal(VM.sentence('Four extra minutes. Less main-road exposure.'), 'Four extra minutes. Less main-road exposure.')
  assert.equal(VM.sentence('No full stop'), 'No full stop.')
  assert.equal(VM.sentence('Two stops..'), 'Two stops.')
})

test('an unknown status is shown as Unknown, never as a street fact', () => {
  assert.deepEqual(VM.tagFor('guess'), { status: 'unknown', label: 'Unknown', className: 'tag tag--unknown' })
  assert.deepEqual(VM.tagFor(undefined), { status: 'unknown', label: 'Unknown', className: 'tag tag--unknown' })
  assert.equal(VM.tagFor('fact').label, 'Street fact')
})
