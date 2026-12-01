/*
 * Data tests: the generated street graph (app/data/graph.js).
 *
 * They check the SHAPE and HONESTY of the data, not just that it loads: counts, schema, facts kept apart from
 * estimates, no leaked paths or secrets, the size budget, and that the committed file is exactly what the builder
 * produces from the committed OpenStreetMap cache (so nobody can hand-edit numbers).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildGraph, QUERIES, BUILDER_VERSION, ESTIMATE_MODEL_VERSION } from '../scripts/build-graph.mjs'

const require = createRequire(import.meta.url)
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const GRAPH_JS = join(ROOT, 'app', 'data', 'graph.js')
const data = require('../app/data/graph.js')
const cache = JSON.parse(readFileSync(join(ROOT, 'data', 'source', 'overpass-cache.json'), 'utf8'))
const f = data.facts
const e = f.edges
const est = data.estimates.edges
const N = e.a.length // segments
const J = f.nodes.length / 2 // junctions

test('counts match the reference extract: 2,475 junctions and 3,564 segments', () => {
  assert.equal(J, 2475)
  assert.equal(N, 3564)
  assert.equal(data.meta.counts.junctions, 2475)
  assert.equal(data.meta.counts.segments, 3564)
  assert.equal(data.meta.counts.segmentsOutsideMainNetwork, 19)
  assert.equal(data.meta.counts.totalLengthM, e.len.reduce((s, v) => s + v, 0))
  assert.equal(data.meta.counts.mappedTrees, 0, 'the cached extract has no mapped trees, and the file must not pretend otherwise')
})

test('meta records provenance: source, licence, snapshot, bbox, versions', () => {
  const m = data.meta
  assert.equal(m.source, 'OpenStreetMap contributors (ODbL 1.0)')
  assert.equal(m.snapshotDate, '2026-11-29')
  assert.match(m.osmBaseTimestamp, /^2026-11-29T\d\d:\d\d:\d\dZ$/)
  assert.deepEqual(m.bbox, { south: 24.6545, west: 46.72, north: 24.682, east: 46.75 })
  assert.equal(m.builderVersion, BUILDER_VERSION)
  assert.equal(m.estimateModelVersion, ESTIMATE_MODEL_VERSION)
  assert.equal(data.estimates.model.version, ESTIMATE_MODEL_VERSION)
  assert.match(m.attribution, /OpenStreetMap contributors/)
})

test('schema: every column has one entry per segment and every index points at something real', () => {
  assert.deepEqual(Object.keys(data), ['meta', 'facts', 'estimates'])
  for (const col of ['a', 'b', 'len', 'cls', 'name', 'park', 'greenPct', 'way', 'geom']) {
    assert.equal(e[col].length, N, `facts.edges.${col} length`)
  }
  for (const col of ['noise', 'crowd', 'green']) assert.equal(est[col].length, N, `estimates.edges.${col} length`)
  assert.equal(Number.isInteger(J), true, 'nodes is a flat [lng, lat, ...] array')
  for (let i = 0; i < N; i++) {
    assert.ok(e.a[i] >= 0 && e.a[i] < J && e.b[i] >= 0 && e.b[i] < J, `edge ${i} endpoints`)
    assert.notEqual(e.a[i], e.b[i], `edge ${i} is not a loop`)
    assert.ok(Number.isInteger(e.len[i]) && e.len[i] >= 0, `edge ${i} length is an integer number of metres`)
    assert.ok(e.cls[i] >= 0 && e.cls[i] < f.classes.length, `edge ${i} class index`)
    assert.ok(e.name[i] >= 0 && e.name[i] < f.names.length, `edge ${i} name index`)
    assert.ok(e.park[i] >= -1 && e.park[i] < f.parks.length, `edge ${i} park index`)
    assert.ok(e.greenPct[i] >= 0 && e.greenPct[i] <= 100, `edge ${i} greenPct`)
    assert.equal(e.geom[i].length % 2, 0, `edge ${i} geometry is dx,dy pairs`)
    for (const col of ['noise', 'crowd', 'green']) {
      assert.ok(Number.isInteger(est[col][i]) && est[col][i] >= 0 && est[col][i] <= 100, `edge ${i} estimate ${col} in 0..100`)
    }
  }
  assert.equal(f.names[0], '', 'name index 0 means "no English name"')
  // Overpass returns whole ways, so a long avenue can stick out of the query box (here by up to about 1.3 km).
  // Everything must still be in the neighbourhood of Al Malaz: within 0.02 degrees (about 2 km) of the box.
  const { south, west, north, east } = data.meta.bbox
  const margin = 0.02
  let outside = 0
  for (let i = 0; i < J; i++) {
    const lng = f.nodes[2 * i] / 1e5
    const lat = f.nodes[2 * i + 1] / 1e5
    assert.ok(lng >= west - margin && lng <= east + margin && lat >= south - margin && lat <= north + margin, `node ${i} near the extract bbox`)
    if (lng < west || lng > east || lat < south || lat > north) outside++
  }
  assert.ok(outside < J * 0.1, 'most junctions are inside the box; only whole-way overshoot is outside')
  // the network is connected (the builder keeps only the largest component)
  const parent = Array.from({ length: J }, (_, i) => i)
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]]
      x = parent[x]
    }
    return x
  }
  for (let i = 0; i < N; i++) parent[find(e.a[i])] = find(e.b[i])
  assert.equal(new Set(Array.from({ length: J }, (_, i) => find(i))).size, 1, 'one connected component')
})

test('sparse OSM tags keep unknown unknown: only edges that have the tag are listed, with raw values', () => {
  const expected = { maxspeed: 283, lanes: 680, surface: 478, lit: 223, sidewalk: 21 }
  assert.deepEqual(Object.keys(f.tags), ['maxspeed', 'lanes', 'surface', 'lit', 'sidewalk'])
  for (const [key, count] of Object.entries(expected)) {
    const rows = f.tags[key]
    assert.equal(rows.length, count, `${key}: number of segments whose way carries the tag`)
    assert.ok(rows.length < N, `${key} is mapped for fewer segments than exist: missing means unknown, not "none"`)
    let prev = -1
    for (const [id, value] of rows) {
      assert.ok(Number.isInteger(id) && id > prev && id < N, `${key}: edge ids ascend and exist`)
      assert.equal(typeof value, 'string', `${key}: raw OSM value kept as text`)
      prev = id
    }
  }
  assert.deepEqual([...new Set(f.tags.lit.map((r) => r[1]))], ['yes'], 'this extract only ever says lit=yes; the build must not invent lit=no')
})

test('facts and estimates are separate structures with disjoint, named columns', () => {
  assert.deepEqual(Object.keys(e), ['a', 'b', 'len', 'cls', 'name', 'park', 'greenPct', 'way', 'geom'])
  assert.deepEqual(Object.keys(est), ['noise', 'crowd', 'green'])
  for (const forbidden of ['noise', 'crowd', 'green']) {
    assert.ok(!(forbidden in e), `facts.edges must not carry the estimate column "${forbidden}"`)
    assert.ok(!(forbidden in f), `facts must not carry "${forbidden}"`)
  }
  assert.ok(!('len' in est) && !('cls' in est) && !('park' in est))
  assert.match(data.estimates.model.status, /not a measurement/)
  // the estimate model is written into the data, so a reader can see exactly what produced the numbers
  assert.equal(data.estimates.model.formulas.length, 3)
  assert.equal(data.estimates.model.busyPlaces.length, 3)
})

test('approximate green circles are estimates: they never leak into the park or green-share FACTS', () => {
  // Park names are facts only if an OpenStreetMap polygon carries them. Read the polygons straight from the cache.
  const polys = cache[QUERIES.green].elements
  const polygonNames = new Set(
    polys.map((p) => (p.tags && (p.tags['name:en'] || p.tags.name)) || '').filter((n) => /^[\x20-\x7e]+$/.test(n) && n !== ''),
  )
  assert.ok(f.parks.length > 0)
  for (const name of f.parks) assert.ok(polygonNames.has(name), `park "${name}" must come from an OSM polygon`)
  // QuietMap's circles were named after these two places; neither is an OSM park polygon in this extract
  assert.ok(!f.parks.includes('Malaz Zoo'))
  assert.ok(!f.parks.includes('Kuwait Roundabout Garden'))
  // the green-share fact counts polygons only: edges with a named park polygon are mostly inside polygons
  for (let i = 0; i < N; i++) if (e.park[i] >= 0) assert.ok(e.greenPct[i] >= 40, `edge ${i} sits in a named park, so greenPct is at least 40`)
})

test('street names are ASCII only (or empty); no Arabic names ship in the data', () => {
  for (const n of f.names) assert.match(n, /^[\x20-\x7e]*$/)
  for (const n of f.parks) assert.match(n, /^[\x20-\x7e]+$/)
})

test('estimates reproduce the earlier prototype exactly (checksums taken from its generated graph, edge by edge)', () => {
  const sum = (a) => a.reduce((s, v) => s + v, 0)
  const weighted = (a) => a.reduce((s, v, i) => (s + v * ((i % 97) + 1)) % 1000003, 0)
  assert.deepEqual([sum(est.noise), weighted(est.noise)], [163861, 44272])
  assert.deepEqual([sum(est.crowd), weighted(est.crowd)], [136036, 680712])
  assert.deepEqual([sum(est.green), weighted(est.green)], [95104, 597705])
  assert.equal(sum(e.len), 274676)
})

test('estimate model constants are the documented ones', () => {
  const m = data.estimates.model
  assert.deepEqual(m.classNoise.primary, 84)
  assert.deepEqual(m.classNoise.residential, 40)
  assert.deepEqual(m.classCrowd.secondary, 64)
  assert.deepEqual(m.busyPlaces, [
    { place: 'metro', bump: 28, radiusM: 150 },
    { place: 'zoo', bump: 20, radiusM: 260 },
    { place: 'hospital', bump: 14, radiusM: 130 },
  ])
  assert.deepEqual(m.greenCircles.map((c) => [c.place, c.radiusM, c.weight]), [['kap', 320, 0.6], ['zoo', 330, 0.6], ['kuwait', 110, 0.6]])
})

test('no absolute paths, personal names, secrets or network addresses in the data file', () => {
  const text = readFileSync(GRAPH_JS, 'utf8')
  // (a street can legitimately be called "Ahmed ...", so a person is detected through paths, not through first names)
  const patterns = [/[A-Za-z]:\\/, /\/Users\//, /\/home\//, /OneDrive/i, /Desktop/i, /password/i, /secret/i, /api[_-]?key/i, /token/i, /https?:\/\//i, /@[a-z0-9-]+\.[a-z]{2,}/i]
  for (const p of patterns) assert.ok(!p.test(text), `graph.js must not match ${p}`)
  assert.ok(!/quietmap/i.test(text), 'the earlier product name must not appear in shipped data')
})

test('graph.js is pure ASCII: non-ASCII text is escaped, so it loads correctly whatever charset a page declares', () => {
  const text = readFileSync(GRAPH_JS, 'utf8')
  assert.ok(!/[^\x00-\x7f]/.test(text))
  assert.equal(data.meta.attribution, String.fromCharCode(169) + ' OpenStreetMap contributors (ODbL)', 'and the escape decodes to the copyright sign')
})

test('size budget: well under 600 KB so the page loads fast from file://', () => {
  const bytes = statSync(GRAPH_JS).size
  assert.ok(bytes < 600 * 1024, `graph.js is ${bytes} bytes`)
  assert.ok(bytes > 50 * 1024, 'and it is a real extract, not a stub')
})

test('determinism: building twice gives identical bytes, and the committed file is exactly the build output', () => {
  const first = buildGraph(cache)
  const second = buildGraph(cache)
  assert.equal(Buffer.compare(Buffer.from(first.js), Buffer.from(second.js)), 0, 'two builds are byte-identical')
  assert.equal(first.js, readFileSync(GRAPH_JS, 'utf8'), 'app/data/graph.js is up to date: run `npm run build:data` after changing the builder')
  assert.deepEqual(first.data, data, 'the loaded object equals the build output')
  assert.equal(first.report.junctions, 2475)
  assert.equal(first.report.segments, 3564)
})

test('the file is a classic script that works in both worlds: browser global and Node require', async () => {
  const vm = await import('node:vm')
  const src = readFileSync(GRAPH_JS, 'utf8')
  const sandbox = { console }
  sandbox.window = sandbox // a browser: window === the global object
  vm.createContext(sandbox)
  vm.runInContext(src, sandbox, { filename: 'graph.js' })
  assert.ok(sandbox.window.Booma && sandbox.window.Booma.GRAPH_DATA, 'sets window.Booma.GRAPH_DATA')
  assert.equal(sandbox.window.Booma.GRAPH_DATA.facts.edges.a.length, 3564)
  assert.equal(typeof sandbox.module, 'undefined', 'and does not need module or require in a browser')
  assert.ok(!/\b(import|export)\s/.test(src.replace(/\/\*[\s\S]*?\*\//g, '')), 'no ES module syntax')
})
