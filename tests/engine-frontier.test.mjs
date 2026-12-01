/*
 * Engine tests: the exact route search (frontier.js) and the role assignment (roles.js).
 *
 * The search is checked three ways: against a deliberately naive reference implementation on the real street graph,
 * against hand-computed answers on a tiny synthetic graph, and by structural properties (valid paths, strictly
 * trading length for exposure). Role selection is checked on hand-made frontiers so every rule and every honest
 * absence is exercised, including cases the real Al Malaz data never produces.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const Graph = require('../app/js/core/graph.js')
const Frontier = require('../app/js/core/frontier.js')
const Roles = require('../app/js/core/roles.js')
const Places = require('../app/js/core/places.js')
const C = require('../app/js/core/constants.js')

const graph = Graph.get()
const trips = ['zoo', 'kap', 'kuwait', 'hospital'].map((id) => {
  const from = Places.byId.metro
  const to = Places.byId[id]
  return { id, src: Graph.nearestNode(graph, from.lat, from.lng).node, dst: Graph.nearestNode(graph, to.lat, to.lng).node }
})

/* ---------------------------------------------------------------- naive reference implementations */

/** O(n^2) Dijkstra over the edge list, written independently of frontier.js. */
function naiveDijkstra(g, source, costOf) {
  const adj = Array.from({ length: g.nodeCount }, () => [])
  g.edges.forEach((e) => {
    adj[e.a].push([e.b, e.id])
    adj[e.b].push([e.a, e.id])
  })
  const dist = new Array(g.nodeCount).fill(Infinity)
  const done = new Array(g.nodeCount).fill(false)
  dist[source] = 0
  for (;;) {
    let u = -1
    for (let i = 0; i < g.nodeCount; i++) if (!done[i] && (u < 0 || dist[i] < dist[u])) u = i
    if (u < 0 || dist[u] === Infinity) break
    done[u] = true
    for (const [to, id] of adj[u]) if (dist[u] + costOf(id) < dist[to]) dist[to] = dist[u] + costOf(id)
  }
  return { dist, adj }
}

/** Plain Martins label setting with per-junction label lists and a linear-scan queue: slow, simple, complete. */
function referenceFrontier(g, src, dst, maxDetour) {
  const len = (id) => g.edges[id].lengthM
  const exposureOf = (id) => g.edges[id].lengthM * (g.edges[id].est.noise + g.edges[id].est.crowd)
  const { dist: toDst, adj } = naiveDijkstra(g, dst, len)
  const cap = toDst[src] * maxDetour
  const labels = [{ node: src, len: 0, exp: 0, dead: false }]
  const at = Array.from({ length: g.nodeCount }, () => [])
  at[src].push(labels[0])
  const queue = [labels[0]]
  while (queue.length) {
    let k = 0
    for (let i = 1; i < queue.length; i++) {
      const a = queue[i]
      const b = queue[k]
      if (a.len < b.len || (a.len === b.len && a.exp < b.exp)) k = i
    }
    const [cur] = queue.splice(k, 1)
    if (cur.dead || cur.node === dst) continue
    for (const [to, id] of adj[cur.node]) {
      const l2 = cur.len + len(id)
      if (l2 + toDst[to] > cap) continue
      const x2 = cur.exp + exposureOf(id)
      if (at[to].some((l) => !l.dead && l.len <= l2 && l.exp <= x2)) continue
      for (const l of at[to]) if (!l.dead && l2 <= l.len && x2 <= l.exp) l.dead = true
      const nl = { node: to, len: l2, exp: x2, dead: false }
      at[to] = at[to].filter((l) => !l.dead)
      at[to].push(nl)
      queue.push(nl)
      labels.push(nl)
    }
  }
  return at[dst]
    .filter((l) => !l.dead)
    .map((l) => [l.len, l.exp])
    .sort((a, b) => a[0] - b[0])
}

/* ---------------------------------------------------------------- real graph */

test('single-source distances match a naive Dijkstra on the real graph', () => {
  const lens = Float64Array.from(graph.edges, (e) => e.lengthM)
  for (const src of [0, 123, 777, 1500, 2474, trips[0].src, trips[3].dst]) {
    const fast = Frontier.dijkstra(graph, src, lens)
    const naive = naiveDijkstra(graph, src, (id) => graph.edges[id].lengthM).dist
    for (let v = 0; v < graph.nodeCount; v += 7) assert.equal(fast[v], naive[v], `distance ${src} -> ${v}`)
  }
})

test('the frontier equals an independent naive Martins search, for all four supported trips', () => {
  for (const t of trips) {
    const fast = Frontier.search(graph, t.src, t.dst, C.MAX_DETOUR)
    const ref = referenceFrontier(graph, t.src, t.dst, C.MAX_DETOUR)
    assert.deepEqual(
      fast.routes.map((r) => [r.lenM, r.exposure]),
      ref,
      `metro -> ${t.id}: same Pareto set (length, exposure)`,
    )
  }
})

test('every frontier route is a real simple path whose totals add up, and the set is strictly Pareto', () => {
  for (const t of trips) {
    const fr = Frontier.search(graph, t.src, t.dst, C.MAX_DETOUR)
    assert.ok(fr.routes.length >= 5, `metro -> ${t.id} has a frontier of ${fr.routes.length}`)
    assert.equal(fr.routes[0].lenM, fr.fastestLenM, 'the first route is the shortest')
    assert.ok(fr.routes[fr.routes.length - 1].lenM <= fr.capM, 'nothing beyond the detour cap')
    fr.routes.forEach((r, i) => {
      assert.equal(r.nodeIds[0], t.src)
      assert.equal(r.nodeIds[r.nodeIds.length - 1], t.dst)
      assert.equal(r.nodeIds.length, r.edgeIds.length + 1)
      assert.equal(new Set(r.nodeIds).size, r.nodeIds.length, 'no junction is visited twice')
      let len = 0
      let exp = 0
      r.edgeIds.forEach((id, k) => {
        const e = graph.edges[id]
        const [u, v] = [r.nodeIds[k], r.nodeIds[k + 1]]
        assert.ok((e.a === u && e.b === v) || (e.a === v && e.b === u), 'consecutive junctions are joined by the edge')
        len += e.lengthM
        exp += e.lengthM * (e.est.noise + e.est.crowd)
      })
      assert.equal(r.lenM, len)
      assert.equal(r.exposure, exp)
      if (i > 0) {
        assert.ok(r.lenM > fr.routes[i - 1].lenM, 'length strictly increases along the frontier')
        assert.ok(r.exposure < fr.routes[i - 1].exposure, 'exposure strictly decreases along the frontier')
      }
    })
  }
})

test('the shortest route reproduces the earlier prototype: 2,771 mapped metres for Metro to Zoo', () => {
  const fr = Frontier.search(graph, trips[0].src, trips[0].dst, C.MAX_DETOUR)
  assert.equal(fr.fastestLenM, 2771)
  assert.equal(fr.routes.length, 40)
})

test('a tighter detour cap can only remove routes, never change the ones that remain', () => {
  const t = trips[0]
  const wide = Frontier.search(graph, t.src, t.dst, 1.6).routes.map((r) => [r.lenM, r.exposure])
  const narrow = Frontier.search(graph, t.src, t.dst, 1.1).routes.map((r) => [r.lenM, r.exposure])
  assert.ok(narrow.length < wide.length)
  assert.deepEqual(wide.slice(0, narrow.length), narrow)
})

test('overlap is directional: a route is fully inside a longer one that contains it', () => {
  const fr = Frontier.search(graph, trips[2].src, trips[2].dst, C.MAX_DETOUR)
  const [a] = fr.routes
  assert.equal(Frontier.overlapShare(graph, a.edgeIds, a.edgeIds), 1)
  const doubled = a.edgeIds.concat(fr.routes[fr.routes.length - 1].edgeIds)
  assert.equal(Frontier.overlapShare(graph, a.edgeIds, doubled), 1)
  assert.ok(Frontier.overlapShare(graph, doubled, a.edgeIds) < 1)
  assert.equal(Frontier.overlapShare(graph, [], a.edgeIds), 1, 'an empty route is trivially the same')
})

/* ---------------------------------------------------------------- tiny synthetic graph with known answers */

function synthetic(edges, nodeCount) {
  const nodes = Array.from({ length: nodeCount }, (_, i) => [46.7 + i * 0.001, 24.66])
  return Graph.decode({
    meta: { estimateModelVersion: 'test', snapshotDate: 'test', source: 'test' },
    facts: {
      classes: ['residential', 'primary'],
      names: [''],
      parks: [],
      nodes: nodes.flatMap(([x, y]) => [Math.round(x * 1e5), Math.round(y * 1e5)]),
      edges: {
        a: edges.map((e) => e.a),
        b: edges.map((e) => e.b),
        len: edges.map((e) => e.len),
        cls: edges.map((e) => e.cls || 0),
        name: edges.map(() => 0),
        park: edges.map(() => -1),
        greenPct: edges.map(() => 0),
        way: edges.map((_, i) => i + 1),
        geom: edges.map(() => []),
      },
      tags: { maxspeed: [], lanes: [], surface: [], lit: [], sidewalk: [] },
      trees: [],
    },
    estimates: { model: {}, edges: { noise: edges.map((e) => e.noise), crowd: edges.map((e) => e.crowd), green: edges.map(() => 50) } },
  })
}

// S(0) to T(4) by three corridors and one strictly worse detour:
//   0-1-4  200 m, stimulation 160   exposure 32000
//   0-2-4  300 m, stimulation 100   exposure 30000
//   0-3-4  500 m, stimulation  20   exposure 10000
//   0-5-4  220 m, stimulation 170   exposure 37400  (longer AND louder than 0-1-4: must never appear)
const corridors = () =>
  synthetic(
    [
      { a: 0, b: 1, len: 100, noise: 80, crowd: 80 },
      { a: 1, b: 4, len: 100, noise: 80, crowd: 80 },
      { a: 0, b: 2, len: 150, noise: 50, crowd: 50 },
      { a: 2, b: 4, len: 150, noise: 50, crowd: 50 },
      { a: 0, b: 3, len: 250, noise: 10, crowd: 10 },
      { a: 3, b: 4, len: 250, noise: 10, crowd: 10 },
      { a: 0, b: 5, len: 110, noise: 85, crowd: 85 },
      { a: 5, b: 4, len: 110, noise: 85, crowd: 85 },
    ],
    6,
  )

test('synthetic corridors: the frontier is exactly the three non-dominated routes, shortest first', () => {
  const g = corridors()
  const fr = Frontier.search(g, 0, 4, 3)
  assert.deepEqual(fr.routes.map((r) => [r.lenM, r.exposure]), [[200, 32000], [300, 30000], [500, 10000]])
  assert.deepEqual(fr.routes.map((r) => r.nodeIds), [[0, 1, 4], [0, 2, 4], [0, 3, 4]])
  assert.equal(fr.fastestLenM, 200)
})

test('synthetic corridors: the detour cap prunes long corridors before they are explored', () => {
  const g = corridors()
  assert.deepEqual(Frontier.search(g, 0, 4, 1.3).routes.map((r) => r.lenM), [200], 'cap 260 m keeps only the shortest')
  assert.deepEqual(Frontier.search(g, 0, 4, 1.6).routes.map((r) => r.lenM), [200, 300], 'cap 320 m keeps two')
  assert.deepEqual(Frontier.search(g, 0, 4, 2.5).routes.map((r) => r.lenM), [200, 300, 500], 'cap 500 m is inclusive')
})

test('synthetic ties: two different paths with identical length and exposure give ONE route, deterministically', () => {
  const g = synthetic(
    [
      { a: 0, b: 1, len: 100, noise: 40, crowd: 40 },
      { a: 1, b: 3, len: 100, noise: 40, crowd: 40 },
      { a: 0, b: 2, len: 100, noise: 40, crowd: 40 },
      { a: 2, b: 3, len: 100, noise: 40, crowd: 40 },
    ],
    4,
  )
  const first = Frontier.search(g, 0, 3, 1.3)
  assert.equal(first.routes.length, 1)
  assert.deepEqual(Frontier.search(g, 0, 3, 1.3).routes, first.routes, 'same answer every time')
})

test('synthetic: among equally short routes the quieter one is the shortest route reported', () => {
  const g = synthetic(
    [
      { a: 0, b: 1, len: 100, noise: 90, crowd: 90 },
      { a: 1, b: 3, len: 100, noise: 90, crowd: 90 },
      { a: 0, b: 2, len: 100, noise: 20, crowd: 20 },
      { a: 2, b: 3, len: 100, noise: 20, crowd: 20 },
    ],
    4,
  )
  const fr = Frontier.search(g, 0, 3, 1.3)
  assert.equal(fr.routes.length, 1)
  assert.deepEqual(fr.routes[0].nodeIds, [0, 2, 3])
})

test('unreachable destinations return null instead of looping or throwing', () => {
  const g = synthetic([{ a: 0, b: 1, len: 100, noise: 10, crowd: 10 }, { a: 2, b: 3, len: 100, noise: 10, crowd: 10 }], 4)
  assert.equal(Frontier.search(g, 0, 3, 1.3), null)
})

test('a start that is also the destination gives one empty route', () => {
  const g = corridors()
  const fr = Frontier.search(g, 4, 4, 1.3)
  assert.equal(fr.routes.length, 1)
  assert.deepEqual(fr.routes[0], { lenM: 0, exposure: 0, edgeIds: [], nodeIds: [4] })
})

/* ---------------------------------------------------------------- role assignment on hand-made frontiers */

// edge lengths and classes for a fake graph: Roles only reads graph.edges[id].cls and graph.lenM[id]
const LEN = [100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 50, 100, 20, 20, 100, 20]
const CLS = ['primary', 'primary', 'primary', 'primary', 'residential', 'residential', 'residential', 'residential', 'residential', 'residential', 'residential', 'residential', 'primary', 'residential', 'residential', 'residential']
const fake = { edges: CLS.map((cls) => ({ cls })), lenM: Float64Array.from(LEN) }
/** A frontier route built from edge ids and a stimulation level (points per metre, 0..200). */
const mk = (edgeIds, stim) => {
  const lenM = edgeIds.reduce((s, id) => s + LEN[id], 0)
  return { lenM, exposure: lenM * stim, edgeIds, nodeIds: [] }
}
const F = mk([0, 1, 2, 3], 150) // 400 m, all main road, mean stimulation 0.75

test('roles: a clearly quieter, distinct middle route and a quietest route are both found', () => {
  const B = mk([0, 1, 4, 5, 10], 100) // 450 m, shares half of Fastest, 44% main
  const Q = mk([6, 7, 8, 9, 11], 40) // 500 m, nothing shared, 0% main
  const out = Roles.assign(fake, { routes: [F, B, Q] })
  assert.equal(out.fastest, F)
  assert.equal(out.quietest, Q)
  assert.equal(out.balanced, B)
  assert.deepEqual(out.absent, [])
})

test('roles: Quietest is absent when no route cuts mean stimulation by at least 10% (and Balanced goes with it)', () => {
  const R = mk([4, 5, 6, 7, 13], 138) // distinct, but mean stimulation 0.69 vs 0.75 = 8% lower
  const out = Roles.assign(fake, { routes: [F, R] })
  assert.equal(out.quietest, null)
  assert.equal(out.balanced, null)
  assert.deepEqual(out.absent, [
    { role: 'quietest', code: 'not-meaningfully-quieter' },
    { role: 'balanced', code: 'no-distinct-route', because: 'no-quietest' },
  ])
  const exactlyTen = mk([4, 5, 6, 7, 13], 135) // 0.675 vs 0.75 = exactly 10% lower: the bar is inclusive
  assert.equal(Roles.assign(fake, { routes: [F, exactlyTen] }).quietest, exactlyTen)
})

test('roles: a near-copy of Fastest is never Quietest, however quiet its numbers look', () => {
  const copy = mk([0, 1, 2, 3, 12], 60) // 95% of its length is Fastest's; 60% lower stimulation on paper
  const out = Roles.assign(fake, { routes: [F, copy] })
  assert.equal(out.quietest, null)
  assert.equal(out.absent[0].code, 'not-meaningfully-quieter')
})

test('roles: the best eligible route wins, not the best-looking ineligible one', () => {
  const copy = mk([0, 1, 2, 3, 12], 20) // lowest cost by the equal-weight rule, but a near-copy: ineligible
  const real = mk([4, 5, 6, 7, 8], 10) // eligible: distinct and far quieter
  const out = Roles.assign(fake, { routes: [F, copy, real] })
  assert.equal(out.quietest, real)
  assert.equal(out.balanced, null, 'the only route in between is the near-copy, which is not distinct from Fastest')
  assert.deepEqual(out.absent, [{ role: 'balanced', code: 'no-distinct-route', because: 'no-middle' }])
})

test('roles: Balanced is absent when every middle route is too similar to Quietest', () => {
  const Q = mk([4, 5, 6, 7, 8, 13], 20) // 520 m
  const similar = mk([4, 5, 6, 7, 8], 45) // 500 m, entirely inside Quietest's streets
  const out = Roles.assign(fake, { routes: [F, similar, Q] })
  assert.equal(out.quietest, Q)
  assert.equal(out.balanced, null)
  assert.equal(out.absent.length, 1)
  assert.equal(out.absent[0].role, 'balanced')
  assert.equal(out.absent[0].code, 'no-distinct-route')
})

test('roles: Balanced is the middle route nearest half the extra distance and half the exposure cut', () => {
  // Frontier: (400 m, 60000) Fastest, then two middle candidates, then Quietest (500 m, 20000)
  const c1 = mk([0, 1, 4, 13, 12, 5], 113) // 440 m, exposure 49720, half of it on main roads
  const c2 = mk([0, 4, 5, 10, 11, 12], 80) // 470 m, exposure 37600
  const Q = mk([6, 7, 8, 9, 11], 40) // 500 m, exposure 20000
  const out = Roles.assign(fake, { routes: [F, c1, c2, Q] })
  assert.equal(out.quietest, Q)
  // normalised position: x = share of the extra distance, y = share of the exposure cut (Fastest is 0,0 and Quietest is 1,1)
  const pos = (r) => [(r.lenM - F.lenM) / (Q.lenM - F.lenM), (F.exposure - r.exposure) / (F.exposure - Q.exposure)]
  const dist = (r) => Math.hypot(pos(r)[0] - 0.5, pos(r)[1] - 0.5)
  assert.ok(dist(c2) < dist(c1), 'by hand: c2 is at (0.70, 0.56), c1 at (0.40, 0.26)')
  assert.equal(out.balanced, c2)
  assert.ok(out.balanced.lenM > F.lenM && out.balanced.lenM < Q.lenM, 'strictly between in length')
  assert.ok(out.balanced.exposure < F.exposure && out.balanced.exposure > Q.exposure, 'and in exposure')
})

test('roles: describe() reports the displayed (rounded) main-road share and the mean stimulation', () => {
  const d = Roles.describe(fake, mk([0, 1, 4, 5, 10], 100))
  assert.equal(d.mainPct, 44)
  assert.equal(d.meanStim, 0.5)
  assert.deepEqual(Roles.describe(fake, { lenM: 0, exposure: 0, edgeIds: [] }), { mainPct: 0, meanStim: 0 })
})

test('roles: distinctness needs both different streets and a visible difference', () => {
  const dist = (x, y) => Roles.isDistinct(fake, x, y, Roles.describe(fake, x), Roles.describe(fake, y))
  const nearCopy = mk([0, 1, 2, 3, 12], 100) // 95% of its length is Fastest's own streets
  assert.equal(dist(F, nearCopy), false)
  const otherClass = mk([4, 5, 6, 7, 13], 100) // different streets, 0% main road against 100%
  assert.equal(dist(F, otherClass), true)
  // different streets, both 0% main road: only distance can tell them apart, and it takes a whole exact minute (75 m)
  const a = mk([4, 5, 6, 7], 100) // 400 m
  const b = mk([8, 9, 11, 14, 13], 100) // 420 m: 20 m apart
  const c = mk([8, 9, 11, 14, 10, 13], 100) // 470 m: 70 m apart
  const d = mk([8, 9, 11, 14, 10, 13, 15], 100) // 490 m: 90 m apart
  assert.equal(dist(a, b), false)
  assert.equal(dist(a, c), false)
  assert.equal(dist(a, d), true)
  // and a visible main-road gap of 8 points is enough on its own
  const g = mk([4, 5, 6, 7, 13, 12], 100) // 440 m, 20 m of main road in 440 m = 5%: still under 8 points from 0%
  assert.equal(dist(a, g), false)
  const h = mk([4, 5, 6, 12, 13, 14, 15], 100) // 100+100+100+20+20+100+20 = 460 m, 20 m main: 4%. (kept short of 8 points)
  assert.equal(dist(a, h), false)
})
