/*
 * Engine tests: the words. Copy rules from docs/ARCHITECTURE.md section 7, applied to EVERY sentence the engine can
 * produce for the real trips, every preference combination, the hand-made edge cases and the static dictionaries.
 *
 * The rules guard honesty, not style: nothing may imply up-to-the-minute data, satellite positioning, a safety
 * guarantee, a medical benefit, a measured level, a percentage of noise or crowds, field observation, or user testing.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const Engine = require('../app/js/core/engine.js')
const Explain = require('../app/js/core/explain.js')
const Indicators = require('../app/js/core/indicators.js')

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DESTINATIONS = ['zoo', 'kap', 'kuwait', 'hospital']
const trips = Object.fromEntries(DESTINATIONS.map((d) => [d, Engine.planTrip('metro', d)]))
const COMBOS = [
  {},
  { avoidCrowds: true },
  { avoidNoise: true },
  { preferGreenery: true },
  { avoidCrowds: true, avoidNoise: true },
  { avoidCrowds: true, avoidNoise: true, preferGreenery: true },
]

/** Sentences the engine writes about a trip (street and park names come from OpenStreetMap and are not copy). */
function tripStrings(trip) {
  const out = [trip.headline, ...trip.absent.map((a) => a.message)]
  for (const r of trip.routes) {
    out.push(r.label, r.headline, r.roleNote)
    if (r.accessLinks.note) out.push(r.accessLinks.note)
    for (const ind of Object.values(r.indicators)) {
      out.push(ind.label, ind.display, ind.detail, ind.source)
      for (const p of ind.parts || []) out.push(p.label, p.display)
    }
  }
  return out
}
function evaluationStrings(ev) {
  const out = [ev.message]
  for (const x of Object.values(ev.perRoute)) {
    out.push(x.headline, x.dataNote, ...x.compromises, ...x.bullets.map((b) => b.text))
    if (x.fitLabel) out.push(x.fitLabel)
  }
  return out
}
function staticStrings() {
  const out = []
  for (const s of Object.values(Engine.STATUS)) out.push(s.label, s.blurb)
  out.push(...Object.values(Engine.SENTENCES))
  out.push(...Object.values(Explain.MESSAGES), ...Object.values(Explain.FIT_LABEL))
  for (const role of ['quietest', 'balanced']) {
    for (const because of [undefined, 'no-quietest', 'no-middle']) out.push(Explain.absentMessage({ role, code: 'x', because }))
  }
  for (const n of [1, 2, 3, 4]) out.push(Explain.tripHeadline(n))
  for (const p of Engine.places.all) out.push(p.name, p.kindLabel)
  for (const p of Engine.PREFERENCES) out.push(p.label)
  return out
}
function allStrings() {
  const out = [...staticStrings()]
  for (const trip of Object.values(trips)) {
    out.push(...tripStrings(trip))
    for (const prefs of COMBOS) out.push(...evaluationStrings(Engine.evaluate(trip, prefs)))
  }
  return [...new Set(out)]
}

const BANNED = [
  [/\blive\b|real-?time|\bGPS\b|satellite|up-to-the-minute/i, 'implies live or positioned data'],
  [/safe route|safest|\bsafer\b|guaranteed? safe|\bsecure\b/i, 'claims safety'],
  [/\bcomfort|\bcalm\b|peaceful|relax|soothing|serene/i, 'comfort or calm language'],
  [/decibel|\bdB\b/i, 'sound units'],
  [/anxiety|stress|healing|therap|wellness|medical|\bcure|diagnos/i, 'medical or wellness claim'],
  [/\bAI\b|artificial intelligence|machine learning/i, 'AI claim'],
  [/quietmap/i, 'the earlier product name'],
  [/\b(walked|surveyed|tested|interviewed|participants?)\b/i, 'claims fieldwork or user testing'],
  [/\bscore\b|\bscored\b|\brating\b/i, 'a score or rating'],
]

test('no sentence implies live data, safety guarantees, comfort scores, medical claims, fieldwork or testing', () => {
  const texts = allStrings()
  assert.ok(texts.length > 150, `scanned ${texts.length} distinct strings`)
  for (const text of texts) {
    for (const [pattern, why] of BANNED) assert.ok(!pattern.test(text), `"${text}" ${why}`)
    // "verified" and "safe" only inside the two honest negatives
    const stripped = text.replace(/Not verified\./g, '').replace(/not verified/gi, '').replace(/cannot say a route is safe or step-free/g, '')
    assert.ok(!/\bverified\b/i.test(stripped), `"${text}" uses "verified" for anything but "not verified"`)
    assert.ok(!/\bsafe\b/i.test(stripped), `"${text}" uses "safe" outside the mandatory not-verified sentence`)
    // "measured" only in "not measured / not measurements"
    const noMeasure = text.replace(/not measured|not measurements|not a measurement/gi, '')
    assert.ok(!/\bmeasured\b|\bmeasurements?\b/i.test(noMeasure), `"${text}" claims a measurement`)
  }
})

test('no percentage is ever attached to noise or crowds, and nothing says "% less/more"', () => {
  for (const text of allStrings()) {
    for (const sentence of text.split(/(?<=[.!?])\s+/)) {
      if (sentence.includes('%')) assert.ok(!/noise|crowd/i.test(sentence), `"${sentence}" mixes a percentage with noise or crowds`)
    }
    assert.ok(!/\d\s*%\s*(less|fewer|lower|quieter|reduction|reduced|drop|decrease)/i.test(text), `"${text}"`)
    assert.ok(!/(less|fewer|lower|quieter|reduced)\s+(noise|crowds?)\s+by/i.test(text), `"${text}"`)
  }
})

test('estimate levels are shown as words and meters, never as numbers, decibels or counts', () => {
  for (const trip of Object.values(trips)) {
    for (const r of trip.routes) {
      for (const id of ['crowd', 'noise', 'greenery']) {
        const ind = r.indicators[id]
        assert.ok(['Low', 'Moderate', 'High'].includes(ind.display))
        assert.ok(!/\d/.test(ind.display + ind.detail + ind.label), `${id} text carries no digits`)
      }
    }
  }
})

test('numbers up to ten are spelled out in the prose; larger numbers and metres stay as digits', () => {
  for (const text of allStrings()) {
    assert.ok(!/\b(?:[0-9]|10)\s+(?:extra\s+)?minutes?\b/i.test(text), `"${text}" has a small number as a digit`)
  }
  assert.equal(Explain.count(0), 'zero')
  assert.equal(Explain.count(4), 'four')
  assert.equal(Explain.count(10), 'ten')
  assert.equal(Explain.count(11), '11')
  assert.equal(Explain.count(38), '38')
  assert.equal(Explain.minutesWord(1), 'one minute')
  assert.equal(Explain.minutesWord(12), '12 minutes')
})

test('route headlines are short, in the brief’s voice, and say what actually differs', () => {
  const voice = /^(?:The only route found\.|The shortest walk\.(?: The most main-road exposure\.)?|(?:Same time|(?:One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten|\d+) extra minutes?)\.(?: (?:Less|More) main-road exposure\.| Lower estimated (?:crowds and noise|crowds|noise)\.)?)$/
  for (const trip of Object.values(trips)) {
    for (const r of trip.routes) {
      assert.match(r.headline, voice, r.headline)
      assert.ok(r.headline.length < 70)
    }
  }
  assert.equal(trips.zoo.routes[2].headline, 'Four extra minutes. Less main-road exposure.', 'the brief’s own example, produced from the data')
  assert.equal(trips.zoo.routes[0].headline, 'The shortest walk. The most main-road exposure.')
  // the sentence promising less main-road exposure is only used when the share really fell by a visible amount
  for (const trip of Object.values(trips)) {
    const fast = trip.routes[0]
    for (const r of trip.routes.slice(1)) {
      const delta = r.mainRoadPct - fast.mainRoadPct
      assert.equal(/Less main-road exposure/.test(r.headline), delta <= -Engine.CONSTANTS.MEANINGFUL_MAIN_ROAD_POINTS)
      assert.equal(/More main-road exposure/.test(r.headline), delta >= Engine.CONSTANTS.MEANINGFUL_MAIN_ROAD_POINTS)
    }
  }
})

test('"Three routes. Your choice." appears only when three routes exist', () => {
  assert.equal(Explain.tripHeadline(3), 'Three routes. Your choice.')
  assert.equal(Explain.tripHeadline(2), 'Two routes. Your choice.')
  assert.equal(Explain.tripHeadline(1), 'One route found.')
  for (const trip of Object.values(trips)) assert.equal(/Three routes/.test(trip.headline), trip.routes.length === 3)
  const everywhere = allStrings().filter((t) => /Three routes\. Your choice\./.test(t))
  assert.deepEqual(everywhere, ['Three routes. Your choice.'], 'the phrase exists as one string, produced only for three routes')
})

test('the mandatory sentences are present, word for word', () => {
  const SAFETY = 'Not verified. Booma leaves out segments that OpenStreetMap marks as no-foot or private. It has no data on pavements, crossings, lighting, kerbs or traffic, so it cannot say a route is safe or step-free.'
  for (const trip of Object.values(trips)) {
    for (const r of trip.routes) {
      assert.equal(r.indicators.safety.detail, SAFETY)
      assert.equal(r.indicators.access.detail, SAFETY)
      assert.equal(r.indicators.crowd.detail, 'Estimated from road type and nearby busy places. Not measured.')
      assert.equal(r.indicators.noise.detail, 'Estimated from road type and nearby busy places. Not measured.')
      assert.equal(r.indicators.observed.display, 'None yet')
      assert.match(r.indicators.observed.detail, /^No field observations yet\./)
      if (r.role === 'quietest') assert.equal(r.roleNote, 'Lowest estimated stimulation among the routes shown — not a guarantee.')
      assert.equal(r.accessLinks.note, `Includes about ${r.accessLinks.totalM} m of straight-line link between the pin and the nearest mapped street (not a mapped path).`)
      for (const prefs of COMBOS) {
        const x = Engine.evaluate(trip, prefs).perRoute[r.id]
        assert.ok(x.compromises.includes(r.accessLinks.note), 'the link disclosure travels with the explanation')
        assert.ok(x.dataNote.startsWith('Crowd and noise are simulated estimates from road type and nearby busy places, not measurements.'))
      }
    }
  }
  assert.equal(Engine.SENTENCES.safetyAccess, SAFETY)
  assert.equal(Indicators.SENTENCES.quietest, 'Lowest estimated stimulation among the routes shown — not a guarantee.')
})

test('absent roles are explained in plain words, with no hidden or padded alternative', () => {
  const quiet = Explain.absentMessage({ role: 'quietest', code: 'not-meaningfully-quieter' })
  assert.match(quiet, /No route within a 30% detour is meaningfully quieter than the Fastest one/)
  assert.match(quiet, /rather than a near-copy/)
  const middle = Explain.absentMessage({ role: 'balanced', code: 'no-distinct-route', because: 'no-middle' })
  assert.match(middle, /^No distinct Balanced route found in the map data\./)
  assert.match(middle, /rather than a near-copy/)
  const none = Explain.absentMessage({ role: 'balanced', code: 'no-distinct-route', because: 'no-quietest' })
  assert.match(none, /no meaningfully quieter route/)
  for (const m of [quiet, middle, none]) assert.ok(!/placeholder|illustrative|estimated 40|58/i.test(m), 'never presents the brief’s placeholder Balanced numbers')
})

test('only plain punctuation and the two typographic marks the copy uses appear in engine sentences', () => {
  for (const text of allStrings()) assert.match(text, /^[\x20-\x7e—’]*$/, `"${text}"`)
})

test('every status label is one of the five, and the UI labels match the architecture', () => {
  assert.deepEqual(Object.values(Engine.STATUS).map((s) => s.id), ['fact', 'estimate', 'observed', 'unknown', 'unavailable'])
  for (const trip of Object.values(trips)) {
    for (const r of trip.routes) for (const ind of Object.values(r.indicators)) assert.ok(ind.status in Engine.STATUS)
  }
})

/* ---------------------------------------------------------------- source files: keep the scan-friendly words out of app/ */

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]))
}

test('the engine and data sources contain no banned words even in comments (so a repository-wide scan stays clean)', () => {
  const files = [...walk(join(ROOT, 'app', 'js', 'core')), join(ROOT, 'app', 'data', 'graph.js')].filter((f) => f.endsWith('.js'))
  assert.ok(files.length >= 11)
  const words = [/quietmap/i, /\bGPS\b/, /real-?time/i, /\blive\b/i, /decibel/i, /\bcalm\b/i, /\bcomfort\b/i, /AI-powered/i, /anxiety|healing|therapy|wellness/i]
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    for (const w of words) assert.ok(!w.test(text), `${file.replace(ROOT, '')} contains ${w}`)
  }
})
