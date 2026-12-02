/*
 * P1 logic, run against the REAL engine output (all four trips, all three roles): the simulated walk model, the optional
 * feedback storage, the arrival summary and the layer picker. Pure functions only; the DOM is checked in a browser.
 *
 * What these tests protect (the honesty rules of the brief):
 *   - the walk never invents a note: every cue is derived from the route's own segments, carries an evidence status, and
 *     stays sparse;
 *   - the simulated walk cannot overshoot, run backwards or jump when a tab was in the background;
 *   - feedback is always flagged simulated, validated, stored in one place, and never throws;
 *   - "Journey complete." is only ever built from a chosen route, and says the walk was simulated.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const Engine = require('../app/js/core/engine.js')
const Copy = require('../app/js/ui/copy.js')
const State = require('../app/js/ui/state.js')
const VM = require('../app/js/ui/viewmodel.js')
const Walk = require('../app/js/ui/walk-model.js')
const Feedback = require('../app/js/ui/feedback.js')

const DESTINATIONS = ['zoo', 'kap', 'kuwait', 'hospital']
const trips = Object.fromEntries(DESTINATIONS.map((d) => [d, Engine.planTrip('metro', d)]))
const allRoutes = DESTINATIONS.flatMap((d) => trips[d].routes.map((r) => ({ dest: d, route: r, trip: trips[d] })))
const apply = (state, ...actions) => actions.reduce((s, a) => State.reduce(s, a), state)

/** Words the app must never use (docs/ARCHITECTURE.md section 7). "GPS" only inside a "not GPS" disclaimer. */
const FORBIDDEN = [/real-?time/i, /\blive\b/i, /decibel/i, /\bcalm\b/i, /\bcomfort/i, /safe route|verified safe/i, /\bGPS\b/, /\d+\s?%\s+(?:less|quieter)/i]

/* ---------------------------------------------------------------- walk model: cues */

test('there are twelve real routes to test against (four trips, three roles each)', () => {
  assert.equal(allRoutes.length, 12)
  for (const { trip } of allRoutes) assert.equal(trip.ok, true)
})

test('cues: sparse, in walking order, spaced out, and never more than the cap', () => {
  for (const { dest, route } of allRoutes) {
    const label = `${dest} ${route.role}`
    const cues = Walk.buildCues(route)
    const total = Walk.totalOf(route)
    assert.ok(cues.length >= 1, `${label}: at least one note on a 2-3 km walk`)
    assert.ok(cues.length <= Walk.MAX_CUES, `${label}: at most ${Walk.MAX_CUES}`)
    cues.forEach((c, i) => {
      assert.ok(c.atM >= 0 && c.atM < total, `${label}: cue ${i} starts on the route`)
      assert.ok(c.endM > c.atM, `${label}: cue ${i} has a length`)
      if (i > 0) {
        assert.ok(c.atM > cues[i - 1].atM, `${label}: in walking order`)
        assert.ok(c.atM - cues[i - 1].atM >= Walk.SPACING_M - 1, `${label}: notes are at least ${Walk.SPACING_M} m apart (${cues[i - 1].atM} -> ${c.atM})`)
      }
    })
  }
})

test('cues: every part has an evidence status, the stretch itself is a street fact, estimates say they are estimates', () => {
  const kinds = new Set()
  for (const { dest, route } of allRoutes) {
    for (const cue of Walk.buildCues(route)) {
      kinds.add(cue.kind)
      assert.ok(cue.parts.length >= 1)
      assert.equal(cue.parts[0].status, 'fact', `${dest} ${route.role}: the stretch comes from the map`)
      for (const part of cue.parts) {
        assert.ok(['fact', 'estimate', 'unknown'].includes(part.status), `status ${part.status}`)
        assert.ok(part.text.length > 10 && /[.]$/.test(part.text), `a sentence: ${part.text}`)
        if (part.status === 'estimate') assert.match(part.text, /^Estimated /, 'an estimate is called an estimate')
        for (const re of FORBIDDEN) assert.ok(!re.test(part.text), `${part.text} matches ${re}`)
      }
      if (cue.kind === 'minor-path') assert.ok(cue.parts.some((p) => p.status === 'unknown' && /not verified/.test(p.text)), 'surface and lighting are said as unknown')
    }
  }
  // the real routes exercise every kind of note: parks, main roads, residential streets, service roads/footpaths
  for (const k of ['park', 'main-road', 'residential', 'minor-path']) assert.ok(kinds.has(k), `a real route produces a "${k}" note`)
})

test('cues are derived from the route, never invented: each one matches the segments under it', () => {
  const main = new Set(Engine.CONSTANTS.MAIN_ROAD_CLASSES)
  const residential = new Set(['residential', 'unclassified', 'living_street'])
  for (const { dest, route } of allRoutes) {
    for (const cue of Walk.buildCues(route)) {
      // Edge lengths are whole metres and cumM is the geometric distance, so the two drift by a few metres over a long stretch:
      // judge the segments well inside the stretch, not the ones right at its ends.
      const MARGIN = 25
      const under = route.segments.filter((s) => route.cumM[s.i0] >= cue.atM - 1 && route.cumM[s.i0] < cue.endM - 1)
      assert.ok(under.length >= 1, `${dest} ${route.role}: segments under the note`)
      const length = under.reduce((sum, s) => sum + s.lengthM, 0)
      assert.ok(length >= Walk.MIN_STRETCH_M - 1, `${dest} ${route.role}: the stretch is at least ${Walk.MIN_STRETCH_M} m (${length})`)
      const inside = under.filter((s) => route.cumM[s.i0] >= cue.atM + MARGIN && route.cumM[s.i0] < cue.endM - MARGIN)
      if (cue.kind === 'main-road') assert.ok(inside.every((s) => main.has(s.cls) && !s.park), `${dest} ${route.role}: only main-road segments`)
      if (cue.kind === 'residential') assert.ok(inside.every((s) => residential.has(s.cls) && !s.park), `${dest} ${route.role}: only residential segments`)
      if (cue.kind === 'park') {
        const names = new Set(inside.map((s) => s.park))
        assert.equal(names.size, 1, 'one named park')
        assert.ok(cue.parts[0].text.includes([...names][0]), 'the note names that park')
      }
    }
  }
})

test('cues are deterministic and do not touch the (frozen) route', () => {
  for (const { route } of allRoutes) {
    assert.deepEqual(Walk.buildCues(route), Walk.buildCues(route))
    assert.ok(Object.isFrozen(route), 'the engine hands out frozen routes: the model must only read them')
  }
})

test('cueIndexAt: nothing before the first note, then each note in turn as it comes within the approach distance', () => {
  const route = trips.zoo.routes[2]
  const cues = Walk.buildCues(route)
  assert.equal(Walk.cueIndexAt(cues, -5), -1)
  assert.equal(Walk.cueIndexAt([], 100), -1)
  cues.forEach((c, i) => {
    assert.equal(Walk.cueIndexAt(cues, c.atM - Walk.APPROACH_M - 1) < i, true, `before note ${i}`)
    assert.equal(Walk.cueIndexAt(cues, c.atM - Walk.APPROACH_M), i, `note ${i} is current once within ${Walk.APPROACH_M} m of its stretch`)
  })
  assert.equal(Walk.cueIndexAt(cues, Walk.totalOf(route)), cues.length - 1)
})

/* ---------------------------------------------------------------- walk model: instructions, time, position */

test('formatDistance: rounded, never falsely exact', () => {
  assert.equal(Walk.formatDistance(0), '5 m')
  assert.equal(Walk.formatDistance(4), '5 m')
  assert.equal(Walk.formatDistance(38), '40 m')
  assert.equal(Walk.formatDistance(49), '50 m')
  assert.equal(Walk.formatDistance(123), '120 m')
  assert.equal(Walk.formatDistance(994), '990 m')
  assert.equal(Walk.formatDistance(995), '1.0 km', '995 m would round to "1000 m", which is said as 1.0 km')
  assert.equal(Walk.formatDistance(999), '1.0 km')
  assert.equal(Walk.formatDistance(1240), '1.2 km')
  assert.equal(Walk.formatDistance(-3), '5 m', 'a negative distance is clamped')
  assert.equal(Walk.formatDistance('abc'), '5 m')
})

test('instruction: a turn from the route steps, "continue" after the last turn, and "arrived" at the end', () => {
  for (const { route, trip } of allRoutes) {
    const total = Walk.totalOf(route)
    const start = Walk.instruction(route, 0, trip.to.name)
    assert.ok(['turn', 'continue'].includes(start.kind), 'the walk starts with a turn or a continue')
    assert.match(start.distanceText, /^in \d+(\.\d)? (m|km)$/)
    const end = Walk.instruction(route, total, trip.to.name)
    assert.deepEqual(end, { kind: 'arrived', text: 'You have arrived at ' + trip.to.name + '.', distanceM: 0, distanceText: '' })
    // walking along the whole route, every instruction is one of the known verbs, and the arrival comes only at the end
    for (let d = 0; d < total - 5; d += 25) {
      const ins = Walk.instruction(route, d, trip.to.name)
      assert.notEqual(ins.kind, 'arrived', `${route.id} @${d}`)
      if (ins.kind === 'turn') assert.ok(Object.values(Walk.TURN_TEXT).some((verb) => ins.text.startsWith(verb)), ins.text)
      else assert.equal(ins.text, 'Continue to ' + trip.to.name)
      assert.ok(ins.distanceM >= 0 && ins.distanceM <= total + 1)
    }
  }
  const route = trips.zoo.routes[0]
  assert.match(Walk.instruction(route, 0).text.length ? Walk.instruction(route, route.cumM[route.cumM.length - 1] - 30).text : '', /Continue to your destination|Turn|Bear|Make/, 'a missing name falls back to "your destination"')
})

test('advance: forward only, capped at the end, capped per step, speed factors, and a whole walk takes about SIM_SECONDS at 1x', () => {
  const total = 3000
  assert.equal(Walk.advance(0, 0, total, 1), 0)
  assert.equal(Walk.advance(10, -5, total, 1), 10, 'time never runs backwards')
  assert.equal(Walk.advance(total - 1, 5, total, 4), total, 'never past the end')
  assert.equal(Walk.advance(0, 100, total, 1), total / Walk.SIM_SECONDS, 'a huge step (a background tab) moves one second at most')
  assert.equal(Walk.advance(0, 1, total, 2), 2 * (total / Walk.SIM_SECONDS))
  assert.equal(Walk.advance(0, 1, total, 4), 4 * (total / Walk.SIM_SECONDS))
  assert.equal(Walk.advance(0, 1, total, 3), total / Walk.SIM_SECONDS, 'an unknown speed is 1x')
  assert.equal(Walk.advance(0, 1, total, 'fast'), total / Walk.SIM_SECONDS)
  assert.deepEqual(Walk.SPEEDS, [1, 2, 4])
  for (const speed of Walk.SPEEDS) {
    let d = 0
    let seconds = 0
    while (d < total && seconds < 200) {
      d = Walk.advance(d, 0.1, total, speed)
      seconds += 0.1
    }
    assert.ok(Math.abs(seconds - Walk.SIM_SECONDS / speed) < 0.5, `${speed}x takes about ${Walk.SIM_SECONDS / speed} s (took ${seconds.toFixed(1)})`)
    assert.equal(d, total)
  }
})

test('remaining: the estimated minutes left at the start equal the minutes the route card shows', () => {
  for (const { dest, route } of allRoutes) {
    assert.equal(Walk.remaining(route, 0).minutes, route.durationMin, `${dest} ${route.role}`)
    const total = Walk.totalOf(route)
    assert.deepEqual(Walk.remaining(route, total), { m: 0, minutes: 0 })
    assert.equal(Walk.remaining(route, total + 500).m, 0, 'never negative')
    const half = Walk.remaining(route, total / 2)
    assert.ok(half.minutes <= Math.ceil(route.durationMin / 2) + 1 && half.minutes >= Math.floor(route.durationMin / 2) - 1)
  }
})

test('progressPct, positionAt and trailTo: the marker starts at the first point, ends at the last, and the trail follows it', () => {
  for (const { route } of allRoutes) {
    const total = Walk.totalOf(route)
    assert.equal(Walk.progressPct(route, 0), 0)
    assert.equal(Walk.progressPct(route, total), 100)
    assert.equal(Walk.progressPct(route, total * 2), 100)
    assert.equal(Walk.progressPct(route, -1), 0)
    assert.deepEqual(Walk.positionAt(route, 0), route.coords[0])
    assert.deepEqual(Walk.positionAt(route, total), route.coords[route.coords.length - 1])
    for (const f of [0.1, 0.5, 0.9]) {
      const trail = Walk.trailTo(route, total * f)
      assert.ok(trail.length >= 2 || f === 0, 'a trail of at least the start and the marker')
      assert.deepEqual(trail[trail.length - 1], Walk.positionAt(route, total * f), 'the trail ends at the marker')
      assert.deepEqual(trail[0], route.coords[0], 'and begins at the start')
    }
  }
})

/* ---------------------------------------------------------------- feedback */

/** A storage that behaves like localStorage, so the module can be tested without a browser. */
function fakeStorage(initial = {}) {
  const data = { ...initial }
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v) }, removeItem: (k) => { delete data[k] } }
}
const walked = (prefs = {}, role = 'quietest') => {
  let s = apply(State.initialState(), { type: 'selectDestination', id: 'zoo' }, { type: 'setPrefs', prefs })
  s = apply(s, { type: 'selectRoute', id: `metro__zoo__${role}` })
  return apply(s, { type: 'patchWalk', patch: { status: 'done', progressM: 3100 } })
}

test('feedback: a record is always flagged simulated, carries only valid answers, and names no one', () => {
  const s = apply(walked({ avoidCrowds: true, avoidNoise: true }), { type: 'patchFeedback', patch: { expectation: 'partly', again: 'unsure' } })
  const r = Feedback.buildRecord(s, '2026-12-02T10:00:00.000Z')
  assert.deepEqual(r, {
    v: 1, simulated: true, savedAt: '2026-12-02T10:00:00.000Z', originId: 'metro', destinationId: 'zoo', routeRole: 'quietest',
    prefs: { avoidCrowds: true, avoidNoise: true, preferGreenery: false }, expectation: 'partly', again: 'unsure',
  })
  assert.deepEqual(Object.keys(r).sort(), ['again', 'destinationId', 'expectation', 'originId', 'prefs', 'routeRole', 'savedAt', 'simulated', 'v'])
  // anything that is not one of the allowed answers is dropped, never stored
  const bad = apply(walked(), { type: 'patchFeedback', patch: { expectation: 'maybe', again: '<script>' } })
  const rb = Feedback.buildRecord(bad, null)
  assert.equal(rb.expectation, null)
  assert.equal(rb.again, null)
  assert.equal(rb.savedAt, null)
  assert.equal(Feedback.hasAnswer(bad), false)
})

test('feedback: hasAnswer is true only for a valid answer, so an empty form saves nothing', () => {
  assert.equal(Feedback.hasAnswer(walked()), false)
  assert.equal(Feedback.hasAnswer(null), false)
  for (const [key, value] of [['expectation', 'yes'], ['expectation', 'partly'], ['expectation', 'no'], ['again', 'yes'], ['again', 'no'], ['again', 'unsure']]) {
    assert.equal(Feedback.hasAnswer(apply(walked(), { type: 'patchFeedback', patch: { [key]: value } })), true, `${key}=${value}`)
  }
  assert.deepEqual(Feedback.EXPECTATION, ['yes', 'partly', 'no'])
  assert.deepEqual(Feedback.AGAIN, ['yes', 'no', 'unsure'])
})

test('feedback: the first answer adds a record, later answers update the SAME record, another journey adds another', () => {
  const storage = fakeStorage()
  let s = apply(walked(), { type: 'patchFeedback', patch: { expectation: 'yes' } })
  let res = Feedback.save(storage, Feedback.buildRecord(s, 't1'), s.feedback.slot)
  assert.deepEqual(res, { ok: true, slot: 0 })
  s = apply(s, { type: 'patchFeedback', patch: { slot: res.slot, again: 'no' } })
  res = Feedback.save(storage, Feedback.buildRecord(s, 't2'), s.feedback.slot)
  assert.deepEqual(res, { ok: true, slot: 0 }, 'the same journey updates its record')
  assert.equal(Feedback.readAll(storage).length, 1)
  assert.equal(Feedback.readAll(storage)[0].again, 'no')
  assert.equal(Feedback.readAll(storage)[0].expectation, 'yes')
  // a new journey (fresh feedback, slot null) is a second record
  const next = apply(walked({}, 'fastest'), { type: 'patchFeedback', patch: { expectation: 'no' } })
  assert.deepEqual(Feedback.save(storage, Feedback.buildRecord(next, 't3'), next.feedback.slot), { ok: true, slot: 1 })
  assert.equal(Feedback.readAll(storage).length, 2)
  assert.deepEqual(Object.keys(storage.data), [Feedback.KEY], 'exactly one key is written')
  assert.equal(Feedback.KEY, 'booma.feedback.v1')
})

test('feedback: storage that is missing, full, blocked or corrupt never throws and says so', () => {
  const s = apply(walked(), { type: 'patchFeedback', patch: { expectation: 'yes' } })
  const record = Feedback.buildRecord(s, 't')
  assert.deepEqual(Feedback.save(null, record, null), { ok: false, slot: null })
  assert.deepEqual(Feedback.save(undefined, record, 3), { ok: false, slot: 3 })
  const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError') } }
  assert.deepEqual(Feedback.save(full, record, null), { ok: false, slot: null })
  const blocked = { getItem: () => { throw new Error('SecurityError') }, setItem: () => { throw new Error('SecurityError') } }
  assert.deepEqual(Feedback.save(blocked, record, null), { ok: false, slot: null })
  assert.deepEqual(Feedback.readAll(blocked), [])
  // corrupt or foreign data is ignored, and the next save starts clean around it
  for (const text of ['not json', '{"a":1}', '[1,"x",null]', '[{"v":2,"simulated":true}]', '[{"v":1,"simulated":false}]']) {
    assert.deepEqual(Feedback.readAll(fakeStorage({ [Feedback.KEY]: text })), [], text)
  }
  // a record that is not flagged simulated is refused outright
  assert.deepEqual(Feedback.save(fakeStorage(), { ...record, simulated: false }, null), { ok: false, slot: null })
  assert.deepEqual(Feedback.save(fakeStorage(), null, null), { ok: false, slot: null })
})

test('feedback: the list is capped, keeping the newest', () => {
  const storage = fakeStorage()
  const s = apply(walked(), { type: 'patchFeedback', patch: { expectation: 'yes' } })
  let slot = null
  for (let i = 0; i < Feedback.MAX_RECORDS + 5; i++) slot = Feedback.save(storage, Feedback.buildRecord(s, 'n' + i), null).slot
  const all = Feedback.readAll(storage)
  assert.equal(all.length, Feedback.MAX_RECORDS)
  assert.equal(all[all.length - 1].savedAt, 'n' + (Feedback.MAX_RECORDS + 4))
  assert.equal(slot, Feedback.MAX_RECORDS - 1)
})

/* ---------------------------------------------------------------- arrival summary */

test('arrival: "Journey complete.", says the walk was simulated, and reuses the Compare card for the chosen route', () => {
  const s = walked({ avoidCrowds: true, avoidNoise: true }, 'quietest')
  const a = VM.arrival(s)
  assert.equal(a.status, 'ok')
  assert.equal(a.title, 'Journey complete.')
  assert.equal(a.simulated, 'This was a simulated walk. Nothing here was measured on the street.')
  assert.equal(a.routeLabel, 'Quietest')
  assert.equal(a.time.text, '42 min')
  assert.equal(a.time.tag.status, 'estimate')
  assert.equal(a.time.delta, '+4 min vs Fastest')
  assert.equal(a.distance.tag.status, 'fact')
  assert.equal(a.headline, 'Four extra minutes. Less main-road exposure.')
  assert.deepEqual(a.rows.map((r) => r.id), ['mainRoad', 'crowd', 'noise', 'greenery'])
  for (const row of a.rows) assert.ok(row.tag && row.tag.label, `${row.id} carries its evidence tag`)
  // the comparison that matters: main roads against the Fastest route, a street fact
  assert.equal(a.mainLine.text, 'Main roads: 37% of this route, 83% of the Fastest route.')
  assert.equal(a.mainLine.tag.status, 'fact')
  assert.ok(a.compromises.length >= 1)
  for (const c of a.compromises) assert.ok(c.text && (c.tag === null || c.tag.label), 'a compromise with a number has a tag')
  assert.equal(a.nothingGaveUp, null)
  assert.equal(a.feedback.title, 'Optional feedback')
  assert.deepEqual(a.feedback.questions.map((q) => q.legend), ['Did the route meet your expectations?', 'Would you choose this route again?'])
  assert.deepEqual(a.feedback.questions[0].options.map((o) => o.value), ['yes', 'partly', 'no'])
  assert.deepEqual(a.feedback.questions[1].options.map((o) => o.value), ['yes', 'no', 'unsure'])
  assert.match(a.feedback.note, /not how a real street feels/)
  assert.equal(a.feedback.saved, 'Saved on this device only. Nothing is sent anywhere.')
})

test('arrival: the Fastest route gave nothing up and has no comparison line; no chosen route gives no summary', () => {
  const fast = VM.arrival(walked({}, 'fastest'))
  assert.equal(fast.mainLine, null)
  assert.equal(fast.nothingGaveUp, 'Nothing: this is the Fastest route.')
  assert.equal(VM.arrival(State.initialState()).status, 'missing')
  assert.equal(VM.arrival(null).status, 'missing')
  const noRoute = apply(State.initialState(), { type: 'selectDestination', id: 'zoo' })
  assert.equal(VM.arrival(noRoute).status, 'missing', 'a trip with nothing chosen has no summary')
})

test('arrival: every real route builds a summary whose text passes the copy rules and whose numbers all have a status', () => {
  for (const { dest, route } of allRoutes) {
    const s = apply(State.initialState(), { type: 'selectDestination', id: dest }, { type: 'selectRoute', id: route.id }, { type: 'patchWalk', patch: { status: 'done' } })
    const a = VM.arrival(s)
    assert.equal(a.status, 'ok', route.id)
    const texts = [a.title, a.simulated, a.headline, a.time.text, a.distance.text, a.mainLine && a.mainLine.text, ...a.rows.map((r) => r.text), ...a.compromises.map((c) => c.text), a.dataNote].filter(Boolean)
    for (const t of texts) for (const re of FORBIDDEN) assert.ok(!re.test(t), `${route.id}: "${t}" matches ${re}`)
    for (const row of a.rows) assert.ok(row.tag, `${route.id} ${row.id}`)
    assert.ok(!/\b\d{2,3}\s?\/\s?100\b/.test(texts.join(' ')), 'no raw index leaks')
  }
})

/* ---------------------------------------------------------------- layers and copy */

test('layers: a clean map by default, three estimate layers each tagged Estimate, announcements say what happened', () => {
  const none = VM.layers(State.initialState())
  assert.equal(none.current, 'none')
  assert.equal(none.summary, 'Map layers')
  assert.deepEqual(none.options.map((o) => o.id), ['none', 'crowd', 'noise', 'greenery'])
  assert.deepEqual(none.options.map((o) => o.label), ['None (clean map)', 'Crowds (estimate)', 'Noise (estimate)', 'Greenery (estimate)'])
  assert.deepEqual(none.options.map((o) => o.selected), [true, false, false, false])
  assert.equal(none.options[0].tag, null, 'the clean map is not an estimate')
  for (const o of none.options.slice(1)) assert.equal(o.tag.status, 'estimate', `${o.id} is an estimate`)
  const noise = VM.layers(apply(State.initialState(), { type: 'setLayer', layer: 'noise' }))
  assert.equal(noise.summary, 'Map layers: Noise (estimate)')
  assert.deepEqual(noise.options.map((o) => o.selected), [false, false, true, false])
  assert.equal(VM.layers({ layer: 'decibels' }).current, 'none', 'an unknown layer is the clean map')
  assert.equal(VM.layerAnnouncement('none'), 'Map layer off. Clean map.')
  assert.equal(VM.layerAnnouncement('crowd'), 'Crowds (estimate) layer shown on the map.')
  assert.match(none.lead, /estimates .* not measurements/)
})

test('copy: the new strings keep the voice (approved lines, "Not GPS" only as a disclaimer, no forbidden words)', () => {
  assert.equal(Copy.arrive.title, 'Journey complete.')
  assert.equal(Copy.arrive.expectation.legend, 'Did the route meet your expectations?')
  assert.match(Copy.walk.simNote, /^Not GPS\./)
  assert.equal(Copy.walk.simTag, 'Simulation')
  assert.equal(Copy.notices['walk-first'], 'Walk the route first.')
  for (const group of [Copy.walk, Copy.arrive, Copy.layers]) {
    const strings = []
    ;(function collect(n) { if (typeof n === 'string') strings.push(n); else if (n && typeof n === 'object') Object.values(n).forEach(collect) })(group)
    for (const text of strings) {
      for (const re of FORBIDDEN) if (re.test(text)) assert.match(text, /not GPS/i, `"${text}" matches ${re} (only a "not GPS" disclaimer may)`)
    }
  }
  // the simulation marker is on screen whenever the walk is, so every walk string that could imply a position says simulated
  assert.match(Copy.walk.statusWalking, /simulated/i)
  assert.match(Copy.walk.statusDone, /simulated/i)
  assert.match(Copy.walk.arrivedText, /simulated/i)
  assert.match(Copy.walk.announceStart, /not GPS/i)
})
