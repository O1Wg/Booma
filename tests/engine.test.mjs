/*
 * Engine tests: planTrip() and everything a Route promises.
 *
 * The canonical demo (Al Malaz Metro Station to Malaz Zoo: Fastest 38 min / 83% main roads, Quietest 42 min / 37%)
 * is reproduced from the street data, never copied. The Balanced route is asserted by RELATION (strictly between,
 * distinct from both), not by number: the brief's 40 min / 58% are illustrative placeholders, not results.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const Engine = require('../app/js/core/engine.js')
const Frontier = require('../app/js/core/frontier.js')
const Graph = require('../app/js/core/graph.js')

const C = Engine.CONSTANTS
const graph = Engine.getGraph()
const DESTINATIONS = ['zoo', 'kap', 'kuwait', 'hospital']
const trips = Object.fromEntries(DESTINATIONS.map((d) => [d, Engine.planTrip('metro', d)]))

const overlap = (a, b) => Math.max(Frontier.overlapShare(graph, a.edgeIds, b.edgeIds), Frontier.overlapShare(graph, b.edgeIds, a.edgeIds))

/* ---------------------------------------------------------------- the canonical demo */

test('canonical demo: Metro to Zoo reproduces Fastest 38 min / 83% and Quietest 42 min / 37% from the street data', () => {
  const trip = trips.zoo
  assert.equal(trip.ok, true)
  const [fast, , quiet] = trip.routes
  assert.equal(fast.role, 'fastest')
  assert.equal(quiet.role, 'quietest')
  assert.equal(fast.durationMin, 38)
  assert.equal(fast.mainRoadPct, 83)
  assert.equal(quiet.durationMin, 42)
  assert.equal(quiet.mainRoadPct, 37)
  assert.equal(quiet.extraMin, 4, 'four extra minutes')
  assert.equal(fast.mainRoadPct - quiet.mainRoadPct, 46, '46 points less main road')
  assert.equal(Math.round(((fast.mainRoadPct - quiet.mainRoadPct) / fast.mainRoadPct) * 100), 55, 'about 55% relative reduction of the main-road SHARE (not of noise or crowds)')
})

test('canonical demo: the numbers behind it are the earlier prototype’s, to the metre', () => {
  const [fast, , quiet] = trips.zoo.routes
  assert.equal(fast.mappedM, 2771)
  assert.deepEqual([fast.accessLinks.startM, fast.accessLinks.endM], [58, 2])
  assert.equal(fast.distanceM, 2831)
  assert.equal(Math.round(fast.durationMinExact * 100) / 100, 37.75)
  assert.equal(quiet.mappedM, 3120)
  assert.equal(quiet.distanceM, 3180)
  assert.equal(Math.round(quiet.durationMinExact * 100) / 100, 42.4)
  assert.equal(trips.zoo.model.frontierSize, 40)
})

test('canonical demo: a Balanced route exists, strictly between Fastest and Quietest, distinct from both', () => {
  const [fast, bal, quiet] = trips.zoo.routes
  assert.equal(bal.role, 'balanced')
  assert.equal(trips.zoo.headline, 'Three routes. Your choice.')
  assert.ok(fast.mappedM < bal.mappedM && bal.mappedM < quiet.mappedM, 'between in distance')
  assert.ok(fast.durationMin <= bal.durationMin && bal.durationMin <= quiet.durationMin, 'between in minutes')
  assert.ok(fast.stats.exposure > bal.stats.exposure && bal.stats.exposure > quiet.stats.exposure, 'between in exposure')
  assert.ok(fast.stats.stimulation > bal.stats.stimulation && bal.stats.stimulation > quiet.stats.stimulation, 'between in stimulation')
  assert.ok(overlap(bal, fast) <= C.DISTINCT_MAX_OVERLAP, 'follows different streets from Fastest')
  assert.ok(overlap(bal, quiet) <= C.DISTINCT_MAX_OVERLAP, 'and from Quietest')
  const visible = (a, b) => Math.abs(a.mainRoadPct - b.mainRoadPct) >= C.DISTINCT_MIN_MAIN_ROAD_POINTS || Math.abs(a.mappedM - b.mappedM) >= C.DISTINCT_MIN_EXACT_MINUTES * C.WALK_M_PER_MIN
  assert.ok(visible(bal, fast) && visible(bal, quiet), 'and differs in something a reader can see')
  assert.ok(bal.extraMin >= 0 && bal.extraMin <= quiet.extraMin)
})

/* ---------------------------------------------------------------- every supported trip */

for (const dest of DESTINATIONS) {
  test(`metro -> ${dest}: routes are distinct, within the detour cap, ordered, and add up`, () => {
    const trip = trips[dest]
    assert.equal(trip.ok, true)
    assert.equal(trip.originId, 'metro')
    assert.equal(trip.destinationId, dest)
    const { routes, absent } = trip
    assert.ok(routes.length >= 2 || absent.length > 0, 'at least two routes, or a documented honest absence')
    assert.ok(routes.length >= 1 && routes.length <= 3)

    // headline: three only when three exist
    if (routes.length === 3) assert.equal(trip.headline, 'Three routes. Your choice.')
    else assert.ok(!/three/i.test(trip.headline), 'never promises three when fewer exist')
    assert.equal(trip.headline, { 3: 'Three routes. Your choice.', 2: 'Two routes. Your choice.', 1: 'One route found.' }[routes.length])

    // roles, labels, order, ids
    const order = ['fastest', 'balanced', 'quietest']
    assert.deepEqual(routes.map((r) => r.role), order.filter((role) => routes.some((r) => r.role === role)), 'ordered Fastest, Balanced, Quietest')
    routes.forEach((r) => {
      assert.equal(r.label, r.role[0].toUpperCase() + r.role.slice(1))
      assert.equal(r.id, `metro__${dest}__${r.role}`)
      assert.equal(r.eligible, true)
    })
    assert.equal(routes[0].role, 'fastest')

    // absent roles are exactly the roles missing from routes, each with a plain-language reason
    assert.deepEqual(absent.map((a) => a.role).sort(), order.filter((role) => !routes.some((r) => r.role === role)).sort())
    absent.forEach((a) => {
      assert.ok(['no-distinct-route', 'not-meaningfully-quieter'].includes(a.code))
      assert.equal(typeof a.message, 'string')
      assert.ok(a.message.length > 20)
    })

    // detour cap, exact totals
    const fastest = routes[0]
    routes.forEach((r) => {
      assert.ok(r.mappedM <= trip.model.fastestMappedM * C.MAX_DETOUR, `${r.label} stays within the ${C.MAX_DETOUR}x detour cap`)
      assert.equal(r.distanceM, r.mappedM + r.accessLinks.startM + r.accessLinks.endM, 'the parts add up to the total')
      assert.equal(r.durationMin, Math.max(1, Math.round(r.distanceM / C.WALK_M_PER_MIN)))
      assert.equal(r.durationMinExact, r.distanceM / C.WALK_M_PER_MIN)
      assert.equal(r.extraMin, r.durationMin - fastest.durationMin, 'extraMin is displayed minutes minus the Fastest displayed minutes')
      assert.equal(r.extraM, r.distanceM - fastest.distanceM)
      assert.ok(r.extraMin >= 0)
      assert.equal(r.overlapWithFastestPct, Math.round(100 * Frontier.overlapShare(graph, r.edgeIds, fastest.edgeIds)))
    })
    assert.equal(fastest.extraMin, 0)
    assert.equal(fastest.overlapWithFastestPct, 100)

    // the distinctness rule holds for EVERY pair actually shown
    for (let i = 0; i < routes.length; i++) {
      for (let j = i + 1; j < routes.length; j++) {
        const [a, b] = [routes[i], routes[j]]
        assert.ok(overlap(a, b) <= C.DISTINCT_MAX_OVERLAP, `${a.label} and ${b.label} share at most ${C.DISTINCT_MAX_OVERLAP} of their streets`)
        const visible =
          Math.abs(a.mainRoadPct - b.mainRoadPct) >= C.DISTINCT_MIN_MAIN_ROAD_POINTS ||
          Math.abs(a.mappedM - b.mappedM) >= C.DISTINCT_MIN_EXACT_MINUTES * C.WALK_M_PER_MIN
        assert.ok(visible, `${a.label} and ${b.label} differ visibly`)
        assert.notDeepEqual(a.edgeIds, b.edgeIds, 'never the same route twice')
      }
    }

    // longer means quieter, in the sense the labels claim
    for (let i = 1; i < routes.length; i++) {
      assert.ok(routes[i].mappedM > routes[i - 1].mappedM, 'distance rises along the roles')
      assert.ok(routes[i].stats.exposure < routes[i - 1].stats.exposure, 'estimated exposure falls along the roles')
      assert.ok(routes[i].stats.stimulation < routes[i - 1].stats.stimulation, 'and so does mean estimated stimulation')
    }
    const quiet = routes.find((r) => r.role === 'quietest')
    if (quiet) {
      assert.ok(1 - quiet.stats.stimulation / fastest.stats.stimulation >= C.MIN_STIMULATION_REDUCTION - 1e-9, 'Quietest cuts stimulation by at least the minimum')
    }
  })

  test(`metro -> ${dest}: every displayed route lies on the exact Pareto frontier (no dominated route is ever shown)`, () => {
    const trip = trips[dest]
    const a = Graph.nearestNode(graph, trip.from.lat, trip.from.lng).node
    const b = Graph.nearestNode(graph, trip.to.lat, trip.to.lng).node
    const frontier = Frontier.search(graph, a, b, C.MAX_DETOUR).routes
    trip.routes.forEach((r) => {
      const hit = frontier.find((f) => f.lenM === r.mappedM && f.exposure === r.stats.exposure)
      assert.ok(hit, `${r.label} (${r.mappedM} m) is a frontier route`)
      assert.deepEqual(hit.edgeIds, r.edgeIds)
    })
  })

  test(`metro -> ${dest}: geometry, segments, steps and links are internally consistent`, () => {
    for (const r of trips[dest].routes) {
      const { coords, segments, steps, cumM } = r
      // polyline runs from the origin pin to the destination pin
      assert.deepEqual(coords[0], [trips[dest].from.lng, trips[dest].from.lat])
      assert.deepEqual(coords[coords.length - 1], [trips[dest].to.lng, trips[dest].to.lat])
      assert.equal(cumM.length, coords.length)
      for (let i = 1; i < cumM.length; i++) assert.ok(cumM[i] >= cumM[i - 1])
      assert.ok(Math.abs(cumM[cumM.length - 1] - r.distanceM) / r.distanceM < 0.03, 'drawn length is within 3% of the stated distance')
      // segments tile the mapped part of the polyline, in order, one per edge
      assert.equal(segments.length, r.edgeIds.length)
      assert.equal(segments.reduce((s, x) => s + x.lengthM, 0), r.mappedM)
      segments.forEach((s, i) => {
        assert.ok(s.i0 >= 0 && s.i1 < coords.length && s.i0 <= s.i1)
        if (i > 0) assert.equal(s.i0, segments[i - 1].i1, 'consecutive segments share a junction')
        assert.equal(s.edgeId, r.edgeIds[i])
        assert.equal(s.cls, graph.edges[s.edgeId].cls)
        assert.equal(s.noise, graph.edges[s.edgeId].est.noise)
        assert.equal(typeof s.name, 'string')
      })
      assert.ok(segments[0].i0 <= 1, 'the only thing before the first segment is the start link')
      assert.ok(segments[segments.length - 1].i1 >= coords.length - 2, 'and after the last one, the end link')
      // access links: disclosed, not drawn as a mapped path
      assert.ok(r.accessLinks.startM >= 0 && r.accessLinks.endM >= 0)
      assert.equal(r.accessLinks.totalM, r.accessLinks.startM + r.accessLinks.endM)
      assert.equal(r.accessLinks.note !== null, r.accessLinks.totalM >= C.ACCESS_LINK_NOTE_MIN_M)
      if (r.accessLinks.note) assert.match(r.accessLinks.note, /^Includes about \d+ m of straight-line link between the pin and the nearest mapped street \(not a mapped path\)\.$/)
      // turn instructions
      const types = ['left', 'right', 'slight-left', 'slight-right', 'sharp-left', 'sharp-right', 'straight', 'uturn']
      steps.forEach((s, i) => {
        assert.ok(types.includes(s.type), `step type ${s.type}`)
        assert.ok(s.at > 0 && s.at < coords.length - 1)
        assert.equal(s.atM, Math.round(cumM[s.at]))
        if (i > 0) {
          assert.ok(s.at > steps[i - 1].at)
          assert.ok(s.atM - steps[i - 1].atM >= C.TURN.MIN_SPACING_M - 1, 'turns are never announced closer than the minimum spacing')
        }
        if ('name' in s) assert.ok(s.name.length > 0)
      })
    }
  })

  test(`metro -> ${dest}: every route carries the full indicator set with the right evidence status`, () => {
    for (const r of trips[dest].routes) {
      const ind = r.indicators
      assert.deepEqual(Object.keys(ind), ['time', 'distance', 'mainRoad', 'crowd', 'noise', 'greenery', 'shade', 'safety', 'access', 'observed', 'coverage'])
      const status = Object.fromEntries(Object.entries(ind).map(([k, v]) => [k, v.status]))
      assert.deepEqual(status, {
        time: 'estimate',
        distance: 'fact',
        mainRoad: 'fact',
        crowd: 'estimate',
        noise: 'estimate',
        greenery: 'estimate',
        shade: 'unavailable',
        safety: 'unknown',
        access: 'unknown',
        observed: 'unknown',
        coverage: 'fact',
      })
      for (const [id, v] of Object.entries(ind)) {
        assert.equal(v.id, id)
        assert.ok(v.label && v.display && v.detail && v.source, `${id} has label, display, detail and source`)
        assert.ok(Object.keys(Engine.STATUS).includes(v.status))
      }
      // levels and meters exist for the three estimates only; unknown and unavailable never get a value
      for (const id of ['crowd', 'noise', 'greenery']) {
        const v = ind[id]
        assert.ok(['low', 'moderate', 'high'].includes(v.level))
        assert.ok(v.steps >= 1 && v.steps <= 5)
        assert.equal(v.steps, Math.max(1, Math.min(5, Math.round(v.value / C.METER_STEP_POINTS))))
        assert.equal(v.level, v.value >= C.LEVEL_HIGH_FROM ? 'high' : v.value >= C.LEVEL_MODERATE_FROM ? 'moderate' : 'low')
        assert.equal(v.display, { low: 'Low', moderate: 'Moderate', high: 'High' }[v.level])
        assert.ok(!/\d/.test(v.display), 'the raw index is never the display')
      }
      for (const id of ['shade', 'safety', 'access', 'observed']) {
        assert.equal(ind[id].value, null)
        assert.equal(ind[id].level, null)
        assert.equal(ind[id].steps, null)
      }
      assert.equal(ind.shade.display, 'Unavailable')
      assert.equal(ind.safety.display, 'Not verified')
      assert.equal(ind.mainRoad.value, r.mainRoadPct)
      assert.equal(ind.time.value, r.durationMin)
      assert.equal(ind.distance.value, r.distanceM)
      // coverage: how much of the route has the tag mapped, as a fact; unmapped is not "none"
      assert.deepEqual(ind.coverage.parts.map((p) => p.id), ['surface', 'lighting', 'sidewalk'])
      ind.coverage.parts.forEach((p) => assert.ok(p.value >= 0 && p.value <= 100 && p.unit === '%'))
      assert.deepEqual(r.coverage, { surfacePct: ind.coverage.parts[0].value, lightingPct: ind.coverage.parts[1].value, sidewalkPct: ind.coverage.parts[2].value })
    }
  })
}

test('route aggregates equal an independent recomputation from the street graph', () => {
  const MINOR = ['service', 'footway', 'path', 'track', 'pedestrian', 'cycleway', 'corridor']
  for (const dest of DESTINATIONS) {
    for (const r of trips[dest].routes) {
      const es = r.edgeIds.map((id) => graph.edges[id])
      const total = es.reduce((s, e) => s + e.lengthM, 0)
      const mean = (f) => es.reduce((s, e) => s + f(e) * e.lengthM, 0) / total
      const share = (pred) => es.filter(pred).reduce((s, e) => s + e.lengthM, 0)
      assert.equal(total, r.mappedM)
      // estimate indicators are length-weighted means of the segment estimates, rounded to the displayed index
      for (const [id, pick] of [['crowd', (e) => e.est.crowd], ['noise', (e) => e.est.noise], ['greenery', (e) => e.est.green]]) {
        assert.equal(r.indicators[id].value, Math.round(mean(pick)), `${r.label} ${id}`)
      }
      assert.ok(Math.abs(r.stats.stimulation - mean((e) => e.est.stim) / 200) < 1e-9)
      assert.equal(r.stats.exposure, es.reduce((s, e) => s + e.lengthM * e.est.stim, 0))
      // coverage: how much of the route has the OSM tag at all (unmapped is unknown, never "none")
      assert.equal(r.coverage.surfacePct, Math.round((100 * share((e) => e.tags.surface !== null)) / total))
      assert.equal(r.coverage.lightingPct, Math.round((100 * share((e) => e.tags.lit !== null)) / total))
      assert.equal(r.coverage.sidewalkPct, Math.round((100 * share((e) => e.tags.sidewalk !== null)) / total))
      // service roads, footpaths and tracks, and the part of them with neither surface nor lighting mapped
      assert.equal(r.minorPathPct, Math.round((100 * share((e) => MINOR.includes(e.cls))) / total))
      assert.equal(r.minorUnmappedPct, Math.round((100 * share((e) => MINOR.includes(e.cls) && e.tags.surface === null && e.tags.lit === null)) / total))
      assert.deepEqual(Object.values(r.byClass).reduce((s, v) => s + v, 0), total)
      for (const [cls, m] of Object.entries(r.byClass)) assert.equal(m, share((e) => e.cls === cls))
      // the park fact: named OSM polygon with enough metres AND share, else null
      const parkM = {}
      es.forEach((e) => e.park && (parkM[e.park] = (parkM[e.park] || 0) + e.lengthM))
      const best = Object.entries(parkM).sort((a, b) => b[1] - a[1])[0]
      assert.equal(r.via, best && best[1] >= C.PARK_VIA_MIN_M && best[1] / total >= C.PARK_VIA_MIN_SHARE ? best[0] : null)
    }
  }
})

test('golden: the twelve routes and their turn instructions are exactly the ones reviewed (change deliberately)', () => {
  // The instruction sequences were compared, route by route, with the earlier prototype's turn-instruction code run on
  // its own generated graph: 12 of 12 identical (types and street names). These digests pin that result.
  const sha = (lines) => createHash('sha1').update(lines.join('\n')).digest('hex')
  const all = DESTINATIONS.flatMap((d) => trips[d].routes)
  assert.equal(sha(all.map((r) => r.edgeIds.join(','))), '4aa759d50aa3945def553d2b50a5cf419c33ab46', 'segment sequences')
  assert.equal(sha(all.map((r) => r.steps.map((s) => s.type + (s.name ? ':' + s.name : '')).join('|'))), '50ac83d50da27fcb1a01fe4b7d6e280bffc45df3', 'turn instructions')
  // and the demo Fastest route reads sensibly: nine instructions, the first after 1.3 km along the main road
  assert.deepEqual(
    trips.zoo.routes[0].steps,
    [
      { at: 28, atM: 1361, type: 'slight-right', name: "Al Ahsa'" },
      { at: 49, atM: 2366, type: 'right' },
      { at: 52, atM: 2466, type: 'slight-left' },
      { at: 55, atM: 2516, type: 'right' },
      { at: 60, atM: 2609, type: 'left' },
      { at: 63, atM: 2651, type: 'right' },
      { at: 66, atM: 2697, type: 'right' },
      { at: 70, atM: 2734, type: 'right' },
      { at: 73, atM: 2772, type: 'slight-right' },
    ],
  )
})

test('main-road share is the length share on primary, secondary and trunk roads, computed from the segments', () => {
  for (const dest of DESTINATIONS) {
    for (const r of trips[dest].routes) {
      const main = r.segments.filter((s) => ['primary', 'secondary', 'trunk'].includes(s.cls)).reduce((s, x) => s + x.lengthM, 0)
      assert.equal(r.mainRoadPct, Math.round((100 * main) / r.mappedM))
    }
  }
})

test('the four trips tell different stories: the engine does not return the same routes for every destination', () => {
  const keys = DESTINATIONS.map((d) => trips[d].routes.map((r) => r.edgeIds.join('-')).join('|'))
  assert.equal(new Set(keys).size, 4)
})

/* ---------------------------------------------------------------- places, errors, memoisation, immutability */

test('places: one metro origin, four destinations, neutral kind labels and no unverifiable blurbs', () => {
  const p = Engine.places
  assert.deepEqual(p.origins.map((x) => x.id), ['metro'])
  assert.deepEqual(p.destinations.map((x) => x.id), ['zoo', 'kap', 'kuwait', 'hospital'])
  assert.deepEqual(p.all.map((x) => x.id), ['metro', 'zoo', 'kap', 'kuwait', 'hospital'])
  assert.equal(p.byId.metro.name, 'Al Malaz Metro Station')
  assert.equal(p.byId.zoo.name, 'Malaz Zoo')
  assert.equal(p.byId.kap.name, 'King Abdullah Park')
  assert.equal(p.byId.kuwait.name, 'Kuwait Roundabout Garden')
  assert.equal(p.byId.hospital.name, 'Alam El Teb Hospital')
  assert.deepEqual(p.all.filter((x) => x.demo).map((x) => x.id), ['zoo'], 'only the Zoo is the demo journey')
  assert.deepEqual([p.byId.metro.lat, p.byId.metro.lng], [24.66041, 46.74455])
  assert.deepEqual([p.byId.zoo.lat, p.byId.zoo.lng], [24.67677, 46.73736])
  assert.deepEqual([p.byId.hospital.lat, p.byId.hospital.lng], [24.6713, 46.73308])
  for (const place of p.all) {
    assert.deepEqual(Object.keys(place).filter((k) => !['demo'].includes(k)).sort(), ['id', 'kind', 'kindLabel', 'labelDir', 'lat', 'lng', 'name', 'role'])
    assert.ok(['top', 'bottom', 'left', 'right'].includes(place.labelDir))
    assert.ok(!('blurb' in place) && !('description' in place))
  }
  assert.deepEqual(p.all.map((x) => x.kindLabel), ['Metro station', 'Zoo', 'Park', 'Garden', 'Hospital'])
  assert.ok(Object.isFrozen(p.all) && Object.isFrozen(p.byId.zoo))
})

test('unknown places, unsupported pairs and bad input return ok:false with a code and a message, never a throw', () => {
  const cases = [
    [['metro', 'nowhere'], 'unknown-place'],
    [['nowhere', 'zoo'], 'unknown-place'],
    [['__proto__', 'zoo'], 'unknown-place'],
    [['metro', 'constructor'], 'unknown-place'],
    [['metro', 'toString'], 'unknown-place'],
    [[undefined, 'zoo'], 'unknown-place'],
    [['metro'], 'unknown-place'],
    [[null, null], 'unknown-place'],
    [[42, 'zoo'], 'unknown-place'],
    [[{ id: 'metro' }, 'zoo'], 'unknown-place'],
    [['', ''], 'unknown-place'],
    [['metro', 'metro'], 'same-place'],
    [['zoo', 'zoo'], 'same-place'],
    [['zoo', 'metro'], 'unsupported-pair'],
    [['kap', 'zoo'], 'unsupported-pair'],
    [['hospital', 'kuwait'], 'unsupported-pair'],
  ]
  for (const [args, code] of cases) {
    let trip
    assert.doesNotThrow(() => {
      trip = Engine.planTrip(...args)
    }, `planTrip(${JSON.stringify(args)})`)
    assert.equal(trip.ok, false, JSON.stringify(args))
    assert.equal(trip.error.code, code, JSON.stringify(args))
    assert.equal(typeof trip.error.message, 'string')
    assert.ok(trip.error.message.length > 10)
    assert.ok(!('routes' in trip), 'a failed trip has no routes to mistake for results')
  }
})

test('planTrip is pure and memoised: the same trip comes back as the very same frozen object', () => {
  const again = Engine.planTrip('metro', 'zoo')
  assert.equal(again, trips.zoo)
  assert.ok(Object.isFrozen(again) && Object.isFrozen(again.routes) && Object.isFrozen(again.routes[0]))
  assert.ok(Object.isFrozen(again.routes[0].coords) && Object.isFrozen(again.routes[0].coords[0]) && Object.isFrozen(again.routes[0].indicators.crowd))
  assert.throws(() => {
    again.routes[0].durationMin = 1
  }, TypeError)
  assert.throws(() => again.routes.push({}), TypeError)
  // the trip does not alias the shared street graph, so freezing it cannot freeze (or be changed through) the graph
  assert.ok(!Object.isFrozen(graph.nodes[0]))
  assert.notEqual(again.routes[0].coords[1], graph.nodes[again.routes[0].nodeIds[0]])
})

test('memoised calls are effectively free', () => {
  const t0 = process.hrtime.bigint()
  for (let i = 0; i < 1000; i++) Engine.planTrip('metro', 'zoo')
  const ms = Number(process.hrtime.bigint() - t0) / 1e6
  assert.ok(ms < 50, `1000 memoised calls took ${ms} ms`)
})

/* ---------------------------------------------------------------- constants (planning decisions, pinned) */

test('constants are pinned and frozen: changing one is a deliberate act that updates this test and docs', () => {
  assert.equal(C.WALK_M_PER_MIN, 75)
  assert.equal(C.MAX_DETOUR, 1.3)
  assert.deepEqual(C.MAIN_ROAD_CLASSES, ['primary', 'secondary', 'trunk'])
  assert.equal(C.MIN_STIMULATION_REDUCTION, 0.1)
  assert.equal(C.DISTINCT_MAX_OVERLAP, 0.85)
  assert.equal(C.DISTINCT_MIN_MAIN_ROAD_POINTS, 8)
  assert.equal(C.DISTINCT_MIN_EXACT_MINUTES, 1)
  assert.equal(C.LEVEL_MODERATE_FROM, 35)
  assert.equal(C.LEVEL_HIGH_FROM, 60)
  assert.equal(C.METER_STEP_POINTS, 20)
  assert.equal(C.STIMULATION_UNITS_MAX, 200)
  assert.equal(C.TIE_BAND, 0.05)
  assert.deepEqual(C.MEANINGFUL_DIFF, { crowd: 6, noise: 6, greenery: 6 })
  assert.equal(C.FIT_GOOD_FROM, 0.5)
  assert.equal(C.MEANINGFUL_MAIN_ROAD_POINTS, 8)
  assert.equal(C.MINOR_PATH_NOTE_MIN_PCT, 10)
  assert.equal(C.ACCESS_LINK_NOTE_MIN_M, 5)
  assert.equal(C.PARK_VIA_MIN_M, 150)
  assert.equal(C.PARK_VIA_MIN_SHARE, 0.2)
  assert.deepEqual(C.TURN, { LOOK_M: 10, MIN_DEG_AT_JUNCTION: 22, MIN_DEG_IN_STREET: 50, SLIGHT_MAX_DEG: 55, SHARP_MIN_DEG: 125, UTURN_MIN_DEG: 165, MIN_SPACING_M: 35 })
  assert.ok(Object.isFrozen(C) && Object.isFrozen(C.TURN) && Object.isFrozen(C.MEANINGFUL_DIFF))
  assert.equal(Engine.CONSTANTS, C)
})

test('STATUS has the five evidence statuses with labels and plain-language meanings', () => {
  assert.deepEqual(Object.keys(Engine.STATUS), ['fact', 'estimate', 'observed', 'unknown', 'unavailable'])
  assert.deepEqual(Object.values(Engine.STATUS).map((s) => s.label), ['Street fact', 'Estimate', 'Observed', 'Unknown', 'Unavailable'])
  for (const s of Object.values(Engine.STATUS)) assert.ok(s.blurb.length > 20)
  assert.match(Engine.STATUS.observed.blurb, /None have been collected/)
})

test('dataInfo() reports the source, licence attribution, snapshot and model versions for the "Data & limits" screen', () => {
  const info = Engine.dataInfo()
  assert.equal(info.source, 'OpenStreetMap contributors (ODbL 1.0)')
  assert.equal(info.snapshotDate, '2026-11-29')
  assert.equal(info.estimateModelVersion, 'booma-estimates/1')
  assert.equal(info.counts.junctions, 2475)
  assert.equal(info.counts.segments, 3564)
  assert.match(info.attribution, /OpenStreetMap contributors/)
})

test('walk helpers: a marker moves along the drawn route and the next turn is found', () => {
  const Geo = require('../app/js/core/geo.js')
  const r = trips.zoo.routes[2]
  const start = Geo.pointAt(r.coords, r.cumM, 0)
  assert.deepEqual([start.lng, start.lat], r.coords[0])
  const end = Geo.pointAt(r.coords, r.cumM, 1e9)
  assert.deepEqual([end.lng, end.lat], r.coords[r.coords.length - 1])
  const mid = Geo.pointAt(r.coords, r.cumM, r.cumM[r.cumM.length - 1] / 2)
  assert.ok(mid.index > 0 && mid.index < r.coords.length - 1)
  const first = Geo.nextStep(r.steps, 0)
  assert.equal(first.step, r.steps[0])
  assert.equal(first.distanceTo, r.steps[0].atM)
  assert.equal(Geo.nextStep(r.steps, r.steps[r.steps.length - 1].atM).step, null, 'past the last turn there is no next turn')
  assert.deepEqual(Geo.pointAt([[1, 2]], [0], 5), { lng: 1, lat: 2, index: 0 })
})

test('the review report runs, prints every trip and role, and confirms the canonical demo', async () => {
  const { spawnSync } = await import('node:child_process')
  const { dirname, join } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'report-trips.mjs')
  const text = spawnSync(process.execPath, [script], { encoding: 'utf8' })
  assert.equal(text.status, 0, text.stderr + text.stdout)
  for (const name of ['Malaz Zoo', 'King Abdullah Park', 'Kuwait Roundabout Garden', 'Alam El Teb Hospital']) assert.ok(text.stdout.includes(name), name)
  // Table rows only: a role name followed by its minutes. (The report also prints one explanation line per role,
  // which starts with the same word followed by text, so the digit is what tells the two apart.)
  assert.equal((text.stdout.match(/^\s+Fastest\s+\d/gm) || []).length, 4)
  assert.equal((text.stdout.match(/^\s+Balanced\s+\d/gm) || []).length, 4)
  assert.equal((text.stdout.match(/^\s+Quietest\s+\d/gm) || []).length, 4)
  assert.ok(!/FAIL/.test(text.stdout))
  assert.match(text.stdout, /PASS {2}Quietest has 46 points less main road/)
  assert.match(text.stdout, /illustrative placeholders/)

  const json = spawnSync(process.execPath, [script, '--json'], { encoding: 'utf8' })
  assert.equal(json.status, 0)
  const report = JSON.parse(json.stdout)
  assert.equal(report.trips.length, 4)
  assert.equal(report.data.snapshotDate, '2026-11-29')
  assert.ok(Object.values(report.canonicalDemo).every(Boolean))
  const zoo = report.trips.find((t) => t.destination === 'zoo')
  assert.deepEqual(zoo.routes.map((r) => [r.role, r.minutes, r.mainRoadPct]).filter((r) => r[0] !== 'Balanced'), [['Fastest', 38, 83], ['Quietest', 42, 37]])
})
