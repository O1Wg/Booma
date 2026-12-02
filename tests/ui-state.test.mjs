/*
 * UI state tests: every transition, guard and selection rule in app/js/ui/state.js.
 *
 * Real trips (the engine is finished and frozen) prove the behaviour on the real data. A small fake engine proves what the
 * real data never produces: a recommendation that MOVES between two preference sets, a failed trip, a single route.
 * Storage is always an injected fake, never a real sessionStorage, so corrupt data and a throwing storage can be tested.
 *
 * The rules under test are the product's spine: neutral means nothing is pre-selected, personalised pre-selects the
 * recommendation, and a manual choice is kept and never overridden.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const Engine = require('../app/js/core/engine.js')
const State = require('../app/js/ui/state.js')

const DESTINATIONS = ['zoo', 'kap', 'kuwait', 'hospital']
const idOf = (dest, role) => `metro__${dest}__${role}`
const apply = (state, ...actions) => actions.reduce((s, a) => State.reduce(s, a), state)

/** An in-memory stand-in for sessionStorage. */
function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => void data.set(k, String(v)),
    removeItem: (k) => void data.delete(k),
  }
}
const throwingStorage = () => ({
  getItem() {
    throw new Error('SecurityError: storage is blocked')
  },
  setItem() {
    throw new Error('QuotaExceededError')
  },
  removeItem() {
    throw new Error('SecurityError')
  },
})

/**
 * A fake engine: real places and real trips, but evaluate() answers from a table, so a test can make the recommendation
 * move from one route to another. Only the fields the reducers read are filled in.
 */
function fakeEngine(table, planOverride) {
  return {
    places: Engine.places,
    planTrip: planOverride || Engine.planTrip,
    evaluate(trip, prefs) {
      const key = ['avoidCrowds', 'avoidNoise', 'preferGreenery'].filter((k) => prefs[k] === true).join('+')
      const role = table[key]
      const routes = (trip && trip.routes) || []
      const hit = role ? routes.find((r) => r.role === role) : null
      return { neutral: key === '', recommendedId: hit ? hit.id : null, insufficientEvidence: key !== '' && !hit, prefs, perRoute: {} }
    },
  }
}
const reduceWith = (engine) => (state, ...actions) => actions.reduce((s, a) => State.reduce(s, a, engine), state)

/* ---------------------------------------------------------------- initial state and the reserved fields */

test('the initial state has the documented shape: Metro as origin, nothing else chosen, reserved fields in place', () => {
  const s = State.initialState()
  assert.equal(s.originId, 'metro')
  assert.equal(s.destinationId, null)
  assert.deepEqual(s.prefs, { avoidCrowds: false, avoidNoise: false, preferGreenery: false })
  assert.equal(s.trip, null)
  assert.equal(s.evaluation, null)
  assert.equal(s.selectedRouteId, null)
  assert.equal(s.manualRouteId, null)
  assert.equal(s.selectionSource, 'none')
  assert.equal(s.layer, 'none')
  assert.equal(s.walk.status, 'idle')
  assert.deepEqual(s.feedback, { expectation: null, again: null, slot: null })
  assert.deepEqual(State.PREF_KEYS, ['avoidCrowds', 'avoidNoise', 'preferGreenery'], 'the same three keys the engine reads')
})

/* ---------------------------------------------------------------- hash routes */

test('parseHash: the six routes, canonical and forgiving forms, and unknown hashes fall back to the welcome screen', () => {
  for (const [hash, name] of [
    ['', 'welcome'],
    ['#', 'welcome'],
    ['#/', 'welcome'],
    ['#/plan', 'plan'],
    ['#/preferences', 'preferences'],
    ['#/compare', 'compare'],
    ['#/walk', 'walk'],
    ['#/arrive', 'arrive'],
    ['#/compare/', 'compare'],
    ['#/COMPARE', 'compare'],
    [undefined, 'welcome'],
    [null, 'welcome'],
  ]) {
    assert.deepEqual(State.parseHash(hash), { name, known: true }, String(hash))
  }
  for (const hash of ['#/nowhere', '#plan', '#main', '#/welcome', '#/plan/extra', '#/plan?x=1', '#//', 'plan', '#/compare#x', 42, {}, ['#/plan']]) {
    assert.deepEqual(State.parseHash(hash), { name: 'welcome', known: false }, String(hash))
  }
})

test('hashFor is the inverse of parseHash for every route, and unknown names map to the start', () => {
  assert.equal(State.hashFor('welcome'), '#/')
  for (const name of State.ROUTES) assert.equal(State.parseHash(State.hashFor(name)).name, name)
  assert.equal(State.hashFor('plan'), '#/plan')
  assert.equal(State.hashFor('nowhere'), '#/')
})

/* ---------------------------------------------------------------- guards: no dead ends */

const P0 = ['welcome', 'plan', 'preferences', 'compare']
const ALL = [...P0, 'walk', 'arrive']

test('guard: welcome and plan are always reachable', () => {
  const s = State.initialState()
  for (const name of ['welcome', 'plan']) assert.deepEqual(State.guard(name, s, P0), { name, redirected: false, notice: null, reason: null })
})

test('guard: preferences and compare without a destination go to plan with the note "choose-destination"', () => {
  const s = State.initialState()
  for (const name of ['preferences', 'compare']) {
    assert.deepEqual(State.guard(name, s, P0), { name: 'plan', redirected: true, notice: 'choose-destination', reason: 'no-destination' }, name)
  }
  const withDestination = apply(s, { type: 'selectDestination', id: 'zoo' })
  for (const name of ['preferences', 'compare']) assert.equal(State.guard(name, withDestination, P0).name, name)
  assert.equal(State.guard('compare', withDestination, P0).redirected, false)
})

test('guard: walk and arrive are not routes until their screens register: they go to the welcome screen, quietly', () => {
  const s = apply(State.initialState(), { type: 'selectDestination', id: 'zoo' }, { type: 'setPref', key: 'avoidCrowds', value: true })
  assert.ok(s.selectedRouteId, 'a route is selected, so only the missing screen is the problem')
  for (const name of ['walk', 'arrive']) {
    assert.deepEqual(State.guard(name, s, P0), { name: 'welcome', redirected: true, notice: null, reason: 'unavailable' }, name)
  }
})

test('guard (once walk and arrive exist): no selected route goes back to compare, no trip goes back to plan', () => {
  const none = State.initialState()
  for (const name of ['walk', 'arrive']) {
    assert.deepEqual(State.guard(name, none, ALL), { name: 'plan', redirected: true, notice: 'choose-destination', reason: 'no-trip' }, `${name} with no trip`)
  }
  const neutral = apply(none, { type: 'selectDestination', id: 'zoo' })
  assert.equal(neutral.selectedRouteId, null, 'neutral: nothing is selected')
  for (const name of ['walk', 'arrive']) {
    assert.deepEqual(State.guard(name, neutral, ALL), { name: 'compare', redirected: true, notice: 'choose-route', reason: 'no-route' }, `${name} with no selection`)
  }
  const chosen = apply(neutral, { type: 'selectRoute', id: idOf('zoo', 'balanced') })
  assert.deepEqual(State.guard('walk', chosen, ALL), { name: 'walk', redirected: false, notice: null, reason: null }, 'walk with a selection')
})

test('guard: Arrive needs a FINISHED simulated walk, so "Journey complete." is never shown for a journey that did not happen', () => {
  const chosen = apply(State.initialState(), { type: 'selectDestination', id: 'zoo' }, { type: 'selectRoute', id: idOf('zoo', 'balanced') })
  const notWalked = { name: 'compare', redirected: true, notice: 'walk-first', reason: 'not-walked' }
  assert.deepEqual(State.guard('arrive', chosen, ALL), notWalked, 'never walked')
  for (const status of ['idle', 'walking', 'paused']) {
    assert.deepEqual(State.guard('arrive', apply(chosen, { type: 'patchWalk', patch: { status } }), ALL), notWalked, `status ${status}`)
  }
  const walked = apply(chosen, { type: 'patchWalk', patch: { status: 'done', progressM: 2900 } })
  assert.deepEqual(State.guard('arrive', walked, ALL), { name: 'arrive', redirected: false, notice: null, reason: null })
  // a different route is a different journey: the finished walk does not carry over
  const other = apply(walked, { type: 'selectRoute', id: idOf('zoo', 'quietest') })
  assert.deepEqual(State.guard('arrive', other, ALL), notWalked)
})

test('guard: an unknown name is the welcome screen, and a missing "available" list does not filter anything', () => {
  const s = State.initialState()
  assert.deepEqual(State.guard('nowhere', s, ALL), { name: 'welcome', redirected: true, notice: null, reason: null })
  assert.equal(State.guard('walk', apply(s, { type: 'selectDestination', id: 'zoo' }, { type: 'selectRoute', id: idOf('zoo', 'fastest') })).name, 'walk')
})

test('guard: a failed trip still opens compare (it shows the error panel), but cannot be walked', () => {
  const failing = fakeEngine({}, () => ({ ok: false, error: { code: 'no-path', message: 'No walking route exists.' } }))
  const s = reduceWith(failing)(State.initialState(failing), { type: 'selectDestination', id: 'zoo' })
  assert.equal(s.trip.ok, false)
  assert.equal(State.guard('compare', s, ALL).name, 'compare')
  assert.deepEqual(State.guard('walk', s, ALL), { name: 'compare', redirected: true, notice: 'choose-route', reason: 'no-route' })
})

/* ---------------------------------------------------------------- destination */

test('selectDestination plans the trip and evaluates it at once, and chooses nothing in the neutral state', () => {
  for (const dest of DESTINATIONS) {
    const s = apply(State.initialState(), { type: 'selectDestination', id: dest })
    assert.equal(s.destinationId, dest)
    assert.equal(s.trip.ok, true)
    assert.equal(s.trip.destinationId, dest)
    assert.equal(s.evaluation.neutral, true)
    assert.equal(s.selectedRouteId, null, `${dest}: neutral state pre-selects nothing`)
    assert.equal(s.selectionSource, 'none')
    assert.equal(s.manualRouteId, null)
  }
})

test('selectDestination ignores anything that is not a supported destination, and returns the very same state object', () => {
  const s = apply(State.initialState(), { type: 'selectDestination', id: 'zoo' })
  for (const id of ['metro', 'nowhere', '', undefined, null, 7, {}, [], '__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    assert.equal(State.reduce(s, { type: 'selectDestination', id }), s, String(id))
  }
  assert.equal(State.reduce(s, { type: 'selectDestination', id: 'zoo' }), s, 'choosing the same destination again changes nothing')
})

test('changing the destination clears the manual route choice, because the routes are different routes', () => {
  let s = apply(State.initialState(), { type: 'selectDestination', id: 'zoo' }, { type: 'selectRoute', id: idOf('zoo', 'fastest') })
  assert.equal(s.selectedRouteId, idOf('zoo', 'fastest'))
  s = apply(s, { type: 'selectDestination', id: 'kap' })
  assert.equal(s.manualRouteId, null)
  assert.equal(s.selectedRouteId, null)
  assert.equal(s.trip.destinationId, 'kap')
})

test('clearDestination empties the trip, the evaluation and the selection', () => {
  const s = apply(State.initialState(), { type: 'selectDestination', id: 'zoo' }, { type: 'setPref', key: 'avoidNoise', value: true })
  assert.ok(s.selectedRouteId)
  const cleared = State.reduce(s, { type: 'clearDestination' })
  assert.equal(cleared.destinationId, null)
  assert.equal(cleared.trip, null)
  assert.equal(cleared.evaluation, null)
  assert.equal(cleared.selectedRouteId, null)
  assert.equal(cleared.prefs.avoidNoise, true, 'preferences are kept')
  assert.equal(State.reduce(cleared, { type: 'clearDestination' }), cleared)
})

/* ---------------------------------------------------------------- preferences and the evaluation */

test('setPref recomputes the evaluation immediately: it is never stale', () => {
  let s = apply(State.initialState(), { type: 'selectDestination', id: 'zoo' })
  assert.equal(s.evaluation.neutral, true)
  s = apply(s, { type: 'setPref', key: 'avoidCrowds', value: true })
  assert.equal(s.evaluation.neutral, false)
  assert.deepEqual(s.evaluation.prefs, { avoidCrowds: true, avoidNoise: false, preferGreenery: false })
  assert.equal(s.evaluation.recommendedId, idOf('zoo', 'quietest'))
  s = apply(s, { type: 'setPref', key: 'avoidCrowds', value: false })
  assert.equal(s.evaluation.neutral, true)
  assert.equal(s.evaluation.recommendedId, null)
  // the stored objects are what the engine returns now, not an old copy
  assert.deepEqual(s.evaluation, Engine.evaluate(s.trip, s.prefs))
  assert.equal(s.trip, Engine.planTrip('metro', 'zoo'))
})

test('setPref only accepts a known key and a real boolean; anything else leaves the state untouched', () => {
  const s = apply(State.initialState(), { type: 'selectDestination', id: 'zoo' })
  const bad = [
    { type: 'setPref', key: 'avoidCrowds', value: 'true' },
    { type: 'setPref', key: 'avoidCrowds', value: 1 },
    { type: 'setPref', key: 'avoidCrowds', value: null },
    { type: 'setPref', key: 'avoidCrowds' },
    { type: 'setPref', key: 'preferShade', value: true },
    { type: 'setPref', key: '__proto__', value: true },
    { type: 'setPref', value: true },
    { type: 'setPref', key: 'avoidCrowds', value: false }, // already false
  ]
  for (const action of bad) assert.equal(State.reduce(s, action), s, JSON.stringify(action))
})

test('setPrefs normalises like the engine does: only `true` selects', () => {
  const s = State.initialState()
  const next = State.reduce(s, { type: 'setPrefs', prefs: { avoidCrowds: true, avoidNoise: 'yes', preferGreenery: 1, extra: true } })
  assert.deepEqual(next.prefs, { avoidCrowds: true, avoidNoise: false, preferGreenery: false })
  assert.equal(State.reduce(s, { type: 'setPrefs', prefs: null }), s, 'nothing selected stays nothing selected')
  assert.equal(State.reduce(next, { type: 'setPrefs', prefs: { avoidCrowds: true } }), next, 'an identical set is not a change')
})

test('the state is never mutated: reducers return new objects and leave the old one alone', () => {
  const before = State.initialState()
  const snapshot = JSON.stringify(before)
  const after = State.reduce(before, { type: 'setPref', key: 'avoidCrowds', value: true })
  assert.notEqual(after, before)
  assert.notEqual(after.prefs, before.prefs)
  assert.equal(JSON.stringify(before), snapshot)
  const trip = Engine.planTrip('metro', 'zoo')
  const tripJson = JSON.stringify(trip)
  apply(before, { type: 'selectDestination', id: 'zoo' }, { type: 'selectRoute', id: idOf('zoo', 'balanced') })
  assert.equal(JSON.stringify(trip), tripJson, 'the engine trip is frozen and untouched')
})

/* ---------------------------------------------------------------- selection rules */

test('NEUTRAL: with no preference on, no route is selected, whatever the destination', () => {
  for (const dest of DESTINATIONS) {
    const s = apply(State.initialState(), { type: 'selectDestination', id: dest })
    assert.equal(s.selectedRouteId, null)
    assert.equal(s.evaluation.recommendedId, null)
    assert.equal(State.resolveSelection(s.trip, s.evaluation, null).source, 'none')
  }
})

test('PERSONALISED: the recommended route is pre-selected, labelled as recommended, and not as a manual choice', () => {
  for (const dest of DESTINATIONS) {
    const s = apply(State.initialState(), { type: 'selectDestination', id: dest }, { type: 'setPref', key: 'avoidCrowds', value: true }, { type: 'setPref', key: 'avoidNoise', value: true })
    assert.equal(s.selectedRouteId, idOf(dest, 'quietest'), dest)
    assert.equal(s.selectedRouteId, s.evaluation.recommendedId)
    assert.equal(s.selectionSource, 'recommended')
    assert.equal(s.manualRouteId, null)
  }
})

test('PERSONALISED, no evidence: if Booma cannot honestly recommend, nothing is pre-selected', () => {
  const s = apply(State.initialState(), { type: 'selectDestination', id: 'zoo' }, { type: 'setPref', key: 'preferGreenery', value: true })
  assert.equal(s.evaluation.insufficientEvidence, true)
  assert.equal(s.evaluation.recommendedId, null)
  assert.equal(s.selectedRouteId, null)
  assert.equal(s.selectionSource, 'none')
})

test('the pre-selection follows the recommendation while the person has not chosen: it moves when preferences change', () => {
  const engine = fakeEngine({ avoidCrowds: 'quietest', preferGreenery: 'balanced', avoidNoise: 'fastest' })
  const run = reduceWith(engine)
  let s = run(State.initialState(engine), { type: 'selectDestination', id: 'zoo' }, { type: 'setPref', key: 'avoidCrowds', value: true })
  assert.equal(s.selectedRouteId, idOf('zoo', 'quietest'))
  assert.equal(s.selectionSource, 'recommended')
  s = run(s, { type: 'setPref', key: 'avoidCrowds', value: false }, { type: 'setPref', key: 'preferGreenery', value: true })
  assert.equal(s.selectedRouteId, idOf('zoo', 'balanced'), 'recommendation moved, so the pre-selection moved')
  s = run(s, { type: 'setPref', key: 'preferGreenery', value: false })
  assert.equal(s.selectedRouteId, null, 'back to neutral: nothing is selected again')
})

test('MANUAL CHOICE is kept when preferences change and is never overridden by the recommendation', () => {
  const engine = fakeEngine({ avoidCrowds: 'quietest', preferGreenery: 'balanced' })
  const run = reduceWith(engine)
  let s = run(State.initialState(engine), { type: 'selectDestination', id: 'zoo' }, { type: 'selectRoute', id: idOf('zoo', 'fastest') })
  assert.equal(s.selectionSource, 'manual')
  assert.equal(s.selectedRouteId, idOf('zoo', 'fastest'), 'the neutral state lets a person choose Fastest')
  s = run(s, { type: 'setPref', key: 'avoidCrowds', value: true })
  assert.equal(s.evaluation.recommendedId, idOf('zoo', 'quietest'), 'Booma now recommends Quietest...')
  assert.equal(s.selectedRouteId, idOf('zoo', 'fastest'), '...but the person chose Fastest and keeps it')
  assert.equal(s.selectionSource, 'manual')
  s = run(s, { type: 'setPref', key: 'avoidCrowds', value: false }, { type: 'setPref', key: 'preferGreenery', value: true })
  assert.equal(s.selectedRouteId, idOf('zoo', 'fastest'))
  s = run(s, { type: 'setPref', key: 'preferGreenery', value: false })
  assert.equal(s.selectedRouteId, idOf('zoo', 'fastest'), 'and back to neutral: still theirs')
})

test('choosing the route that is already pre-selected makes it a manual choice, so later changes cannot move it', () => {
  const engine = fakeEngine({ avoidCrowds: 'quietest', preferGreenery: 'balanced' })
  const run = reduceWith(engine)
  let s = run(State.initialState(engine), { type: 'selectDestination', id: 'zoo' }, { type: 'setPref', key: 'avoidCrowds', value: true })
  assert.equal(s.selectionSource, 'recommended')
  s = run(s, { type: 'selectRoute', id: idOf('zoo', 'quietest') })
  assert.equal(s.selectionSource, 'manual')
  assert.equal(s.manualRouteId, idOf('zoo', 'quietest'))
  s = run(s, { type: 'setPref', key: 'avoidCrowds', value: false }, { type: 'setPref', key: 'preferGreenery', value: true })
  assert.equal(s.selectedRouteId, idOf('zoo', 'quietest'), 'it does not drift to the new recommendation')
})

test('a manual choice of a route that is no longer there falls back to the recommendation (or to nothing)', () => {
  // a destination whose Balanced route disappears: the second trip has only two routes
  const trip = Engine.planTrip('metro', 'zoo')
  const twoRoutes = { ...structuredClone(trip), routes: trip.routes.filter((r) => r.role !== 'balanced'), absent: [{ role: 'balanced', label: 'Balanced', code: 'no-distinct-route', message: 'No distinct Balanced route found in the map data.' }] }
  const lone = State.resolveSelection(twoRoutes, { recommendedId: idOf('zoo', 'quietest') }, idOf('zoo', 'balanced'))
  assert.deepEqual(lone, { id: idOf('zoo', 'quietest'), source: 'recommended', manual: null })
  assert.deepEqual(State.resolveSelection(twoRoutes, { recommendedId: null }, idOf('zoo', 'balanced')), { id: null, source: 'none', manual: null })
  assert.deepEqual(State.resolveSelection(twoRoutes, null, idOf('zoo', 'fastest')), { id: idOf('zoo', 'fastest'), source: 'manual', manual: idOf('zoo', 'fastest') })
})

test('selectRoute accepts any route of the current trip, regardless of the recommendation, and nothing else', () => {
  const base = apply(State.initialState(), { type: 'selectDestination', id: 'zoo' }, { type: 'setPref', key: 'avoidCrowds', value: true }, { type: 'setPref', key: 'avoidNoise', value: true })
  for (const role of ['fastest', 'balanced', 'quietest']) {
    const s = State.reduce(base, { type: 'selectRoute', id: idOf('zoo', role) })
    assert.equal(s.selectedRouteId, idOf('zoo', role), `${role} is selectable even though Quietest is recommended`)
  }
  for (const id of [idOf('kap', 'fastest'), 'nowhere', '', undefined, null, 3, {}]) assert.equal(State.reduce(base, { type: 'selectRoute', id }), base, String(id))
  assert.equal(State.reduce(State.initialState(), { type: 'selectRoute', id: idOf('zoo', 'fastest') }).selectedRouteId, null, 'no trip, no route to select')
})

test('clearRoute forgets the manual choice and the recommendation (if any) takes over again', () => {
  let s = apply(State.initialState(), { type: 'selectDestination', id: 'zoo' }, { type: 'setPref', key: 'avoidNoise', value: true }, { type: 'selectRoute', id: idOf('zoo', 'fastest') })
  assert.equal(s.selectedRouteId, idOf('zoo', 'fastest'))
  s = State.reduce(s, { type: 'clearRoute' })
  assert.equal(s.selectedRouteId, idOf('zoo', 'quietest'))
  assert.equal(s.selectionSource, 'recommended')
  assert.equal(State.reduce(s, { type: 'clearRoute' }), s)
})

test('a failed trip leaves nothing selected and an empty evaluation, without throwing', () => {
  const failing = fakeEngine({}, () => ({ ok: false, error: { code: 'too-close', message: 'Too close.' } }))
  const s = reduceWith(failing)(State.initialState(failing), { type: 'selectDestination', id: 'zoo' }, { type: 'setPref', key: 'avoidCrowds', value: true })
  assert.equal(s.trip.ok, false)
  assert.equal(s.selectedRouteId, null)
  assert.equal(s.selectionSource, 'none')
  assert.equal(State.reduce(s, { type: 'selectRoute', id: 'anything' }), s)
})

test('the real engine returns an empty evaluation for a failed trip, and the reducer copes with it', () => {
  const trip = Engine.planTrip('metro', 'nowhere')
  assert.equal(trip.ok, false)
  assert.deepEqual(State.resolveSelection(trip, Engine.evaluate(trip, { avoidCrowds: true }), null), { id: null, source: 'none', manual: null })
})

/* ---------------------------------------------------------------- layer, walk, feedback */

test('layer, walk and feedback are validated, and start afresh when the route changes', () => {
  let s = apply(State.initialState(), { type: 'selectDestination', id: 'zoo' }, { type: 'selectRoute', id: idOf('zoo', 'balanced') })
  s = apply(s, { type: 'setLayer', layer: 'noise' })
  assert.equal(s.layer, 'noise')
  assert.equal(State.reduce(s, { type: 'setLayer', layer: 'decibels' }), s, 'an unknown layer is ignored')
  assert.equal(State.reduce(s, { type: 'setLayer', layer: 'noise' }), s)
  s = apply(s, { type: 'patchWalk', patch: { status: 'walking', progressM: 120 } }, { type: 'patchFeedback', patch: { expectation: 'partly' } })
  assert.deepEqual(s.walk, { status: 'walking', progressM: 120, speed: 1 })
  assert.equal(s.feedback.expectation, 'partly')
  assert.equal(State.reduce(s, { type: 'patchWalk', patch: null }), s)
  assert.equal(State.reduce(s, { type: 'patchWalk', patch: [1] }), s)
  // choosing the same route again, or changing a preference, keeps the walk; a different route resets it
  const same = apply(s, { type: 'setPref', key: 'preferGreenery', value: true })
  assert.equal(same.walk.progressM, 120)
  const other = apply(s, { type: 'selectRoute', id: idOf('zoo', 'quietest') })
  assert.deepEqual(other.walk, { status: 'idle', progressM: 0, speed: 1 })
  assert.deepEqual(other.feedback, { expectation: null, again: null, slot: null })
  assert.deepEqual(apply(s, { type: 'reset' }), State.initialState())
})

test('unknown actions and non-actions are harmless', () => {
  const s = State.initialState()
  for (const action of [undefined, null, 'reset', 3, {}, { type: 'explode' }, { type: undefined }]) assert.equal(State.reduce(s, action), s, JSON.stringify(action))
})

test('determinism: the same actions always give the same state', () => {
  const actions = [
    { type: 'selectDestination', id: 'hospital' },
    { type: 'setPref', key: 'avoidNoise', value: true },
    { type: 'selectRoute', id: idOf('hospital', 'balanced') },
    { type: 'setPref', key: 'preferGreenery', value: true },
  ]
  const a = JSON.stringify(apply(State.initialState(), ...actions))
  const b = JSON.stringify(apply(State.initialState(), ...actions))
  assert.equal(a, b)
})

/* ---------------------------------------------------------------- persistence */

test('serialise keeps only the destination, the preferences and the person’s own choice; nothing derived', () => {
  const s = apply(State.initialState(), { type: 'selectDestination', id: 'kap' }, { type: 'setPref', key: 'avoidCrowds', value: true }, { type: 'selectRoute', id: idOf('kap', 'fastest') })
  const saved = JSON.parse(State.serialise(s))
  assert.deepEqual(saved, {
    v: 1,
    originId: 'metro',
    destinationId: 'kap',
    prefs: { avoidCrowds: true, avoidNoise: false, preferGreenery: false },
    manualRouteId: idOf('kap', 'fastest'),
  })
  assert.ok(!('trip' in saved) && !('evaluation' in saved) && !('selectedRouteId' in saved), 'derived data is recomputed, never stored')
})

test('storage round trip: destination, preferences and a manual choice come back, and the rest is recomputed', () => {
  const storage = fakeStorage()
  const s = apply(State.initialState(), { type: 'selectDestination', id: 'kuwait' }, { type: 'setPref', key: 'avoidNoise', value: true }, { type: 'selectRoute', id: idOf('kuwait', 'balanced') })
  assert.equal(State.saveState(storage, s), true)
  const back = State.loadState(storage)
  assert.equal(back.destinationId, 'kuwait')
  assert.deepEqual(back.prefs, s.prefs)
  assert.equal(back.selectedRouteId, idOf('kuwait', 'balanced'))
  assert.equal(back.selectionSource, 'manual')
  assert.deepEqual(back.evaluation, s.evaluation)
  assert.equal(back.trip, s.trip, 'the engine memoises the trip')
})

test('reload on #/compare: a pre-selected recommendation is re-derived, not stored', () => {
  const storage = fakeStorage()
  const s = apply(State.initialState(), { type: 'selectDestination', id: 'zoo' }, { type: 'setPref', key: 'avoidCrowds', value: true }, { type: 'setPref', key: 'avoidNoise', value: true })
  assert.equal(s.selectionSource, 'recommended')
  State.saveState(storage, s)
  assert.equal(JSON.parse(storage.getItem(State.STORAGE_KEY)).manualRouteId, null)
  const back = State.loadState(storage)
  assert.equal(back.selectedRouteId, idOf('zoo', 'quietest'))
  assert.equal(back.selectionSource, 'recommended')
})

test('a neutral reload still chooses nothing', () => {
  const storage = fakeStorage()
  State.saveState(storage, apply(State.initialState(), { type: 'selectDestination', id: 'hospital' }))
  const back = State.loadState(storage)
  assert.equal(back.destinationId, 'hospital')
  assert.equal(back.selectedRouteId, null)
})

test('corrupt, foreign or outdated saved data is ignored: the app starts fresh and never throws', () => {
  const key = State.STORAGE_KEY
  const fresh = State.initialState()
  const junk = [
    'not json at all {',
    '',
    'null',
    '[]',
    '42',
    '"text"',
    '{}',
    JSON.stringify({ v: 2, destinationId: 'zoo' }),
    JSON.stringify({ destinationId: 'zoo' }),
    JSON.stringify([{ v: 1, destinationId: 'zoo' }]),
  ]
  for (const text of junk) {
    const back = State.loadState(fakeStorage({ [key]: text }))
    assert.deepEqual(back, fresh, text)
  }
})

test('saved values are validated one by one: an unknown destination, a bad preference or a foreign route is dropped', () => {
  const key = State.STORAGE_KEY
  const load = (data) => State.loadState(fakeStorage({ [key]: JSON.stringify({ v: 1, ...data }) }))

  assert.equal(load({ destinationId: 'atlantis' }).destinationId, null)
  assert.equal(load({ destinationId: 'metro' }).destinationId, null, 'an origin is not a destination')
  assert.equal(load({ destinationId: ['zoo'] }).destinationId, null)
  assert.equal(load({ destinationId: '__proto__' }).destinationId, null)
  assert.equal(load({ originId: 'zoo', destinationId: 'zoo' }).originId, 'metro', 'a destination is not an origin')
  assert.deepEqual(load({ prefs: { avoidCrowds: 'true', avoidNoise: 1, preferGreenery: true, preferShade: true } }).prefs, { avoidCrowds: false, avoidNoise: false, preferGreenery: true })
  assert.deepEqual(load({ prefs: 'yes' }).prefs, { avoidCrowds: false, avoidNoise: false, preferGreenery: false })
  // a manual route that belongs to another destination, or to no destination at all, is not restored
  assert.equal(load({ destinationId: 'zoo', manualRouteId: idOf('kap', 'fastest') }).selectedRouteId, null)
  assert.equal(load({ manualRouteId: idOf('zoo', 'fastest') }).selectedRouteId, null)
  assert.equal(load({ destinationId: 'zoo', manualRouteId: 12 }).selectedRouteId, null)
  assert.equal(load({ destinationId: 'zoo', manualRouteId: idOf('zoo', 'balanced') }).selectedRouteId, idOf('zoo', 'balanced'))
})

test('storage that throws (blocked, private mode, quota) or is missing never breaks anything', () => {
  const s = apply(State.initialState(), { type: 'selectDestination', id: 'zoo' })
  assert.doesNotThrow(() => State.loadState(throwingStorage()))
  assert.deepEqual(State.loadState(throwingStorage()), State.initialState())
  assert.equal(State.saveState(throwingStorage(), s), false)
  assert.equal(State.saveState(null, s), false)
  assert.equal(State.saveState(undefined, s), false)
  assert.deepEqual(State.loadState(null), State.initialState())
  assert.doesNotThrow(() => State.clearSaved(throwingStorage()))
  assert.doesNotThrow(() => State.clearSaved(null))
  const storage = fakeStorage()
  State.saveState(storage, s)
  State.clearSaved(storage)
  assert.equal(storage.getItem(State.STORAGE_KEY), null)
})

/* ---------------------------------------------------------------- store */

test('the store hydrates from storage, saves on every real change and stays quiet on a no-op', () => {
  const storage = fakeStorage()
  const store = State.createStore({ storage })
  const seen = []
  const off = store.subscribe((state, action) => seen.push([action.type, state.destinationId]))
  assert.equal(store.getState().destinationId, null)

  store.dispatch({ type: 'selectDestination', id: 'zoo' })
  store.dispatch({ type: 'selectDestination', id: 'zoo' }) // no change
  store.dispatch({ type: 'setPref', key: 'avoidCrowds', value: 'maybe' }) // invalid
  store.dispatch({ type: 'setPref', key: 'avoidCrowds', value: true })
  assert.deepEqual(seen, [['selectDestination', 'zoo'], ['setPref', 'zoo']])
  assert.equal(JSON.parse(storage.getItem(State.STORAGE_KEY)).destinationId, 'zoo')
  assert.equal(JSON.parse(storage.getItem(State.STORAGE_KEY)).prefs.avoidCrowds, true)

  off()
  store.dispatch({ type: 'setPref', key: 'avoidNoise', value: true })
  assert.equal(seen.length, 2, 'unsubscribed')

  // a second store over the same storage is a "reload"
  const reloaded = State.createStore({ storage })
  assert.equal(reloaded.getState().destinationId, 'zoo')
  assert.deepEqual(reloaded.getState().prefs, { avoidCrowds: true, avoidNoise: true, preferGreenery: false })
  assert.equal(reloaded.getState().selectedRouteId, idOf('zoo', 'quietest'))
})

test('the store keeps working when storage throws', () => {
  const store = State.createStore({ storage: throwingStorage() })
  assert.doesNotThrow(() => store.dispatch({ type: 'selectDestination', id: 'zoo' }))
  assert.equal(store.getState().destinationId, 'zoo')
  assert.doesNotThrow(() => State.createStore({}))
  assert.doesNotThrow(() => State.createStore())
})

test('a listener that unsubscribes while being notified does not break the others', () => {
  const store = State.createStore({})
  const calls = []
  const offA = store.subscribe(() => {
    calls.push('a')
    offA()
  })
  store.subscribe(() => calls.push('b'))
  store.dispatch({ type: 'selectDestination', id: 'zoo' })
  store.dispatch({ type: 'selectDestination', id: 'kap' })
  assert.deepEqual(calls, ['a', 'b', 'b'])
})

/* ---------------------------------------------------------------- the screens registry */

const fakeScreen = (id, extra = {}) => ({ id, title: id[0].toUpperCase() + id.slice(1), render() {}, ...extra })

test('screens register themselves; later screens (walk, arrive) need nothing else', () => {
  const reg = State.createRegistry()
  assert.deepEqual(reg.ids(), [])
  assert.equal(reg.has('plan'), false)
  assert.equal(reg.get('plan'), null)
  reg.register(fakeScreen('welcome'))
  reg.register(fakeScreen('plan'))
  assert.deepEqual(reg.ids(), ['welcome', 'plan'])
  assert.equal(reg.has('plan'), true)
  assert.equal(reg.get('plan').title, 'Plan')
  assert.ok(Object.isFrozen(reg.get('plan')), 'a registered definition cannot be swapped later')

  // the guard reads exactly this list: walk is unknown until it registers, then it is a real route
  const s = apply(State.initialState(), { type: 'selectDestination', id: 'zoo' }, { type: 'selectRoute', id: idOf('zoo', 'fastest') })
  assert.equal(State.guard('walk', s, reg.ids()).name, 'welcome')
  reg.register(fakeScreen('walk'))
  assert.equal(State.guard('walk', s, reg.ids()).name, 'walk')
})

test('registering a screen with an unknown id, no render, no title, or twice is an error that says what is wrong', () => {
  const reg = State.createRegistry()
  assert.throws(() => reg.register(fakeScreen('settings')), /unknown screen id "settings"/)
  assert.throws(() => reg.register(null), /unknown screen id/)
  assert.throws(() => reg.register({ id: 'plan', title: 'Plan' }), /needs a render\(ctx\) function/)
  assert.throws(() => reg.register({ id: 'plan', render() {} }), /needs a title/)
  assert.throws(() => reg.register({ id: 'plan', title: '', render() {} }), /needs a title/)
  reg.register(fakeScreen('plan'))
  assert.throws(() => reg.register(fakeScreen('plan')), /already registered/)
})

test('the module exposes the shared registry as Booma.UI.screens in the browser world', () => {
  assert.equal(typeof State.screens.register, 'function')
  assert.equal(globalThis.Booma.UI.screens, State.screens)
  assert.equal(globalThis.Booma.UI.State, State)
})
