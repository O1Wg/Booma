/*
 * Engine tests: the same code must run as classic <script> files in a browser AND under Node's require().
 *
 * "Browser" here is a vm context with no `module`, no `require`, no `process` and `window` === the global object:
 * exactly what a page opened from file:// gives a classic script. The documented load order is executed file by file.
 * The same context also gives a cold start for the performance check and an independent second instance of the engine,
 * whose output must be byte-identical to the Node one (determinism, no hidden state).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const APP = join(ROOT, 'app')

/** The browser load order, relative to app/index.html. Mirrored in the header of engine.js and in docs/ARCHITECTURE.md. */
const LOAD_ORDER = [
  'data/graph.js',
  'js/core/constants.js',
  'js/core/geo.js',
  'js/core/places.js',
  'js/core/graph.js',
  'js/core/frontier.js',
  'js/core/indicators.js',
  'js/core/roles.js',
  'js/core/routes.js',
  'js/core/explain.js',
  'js/core/recommend.js',
  'js/core/engine.js',
]

function freshBrowser() {
  const ctx = vm.createContext({ console })
  vm.runInContext('var window = globalThis', ctx) // like a browser: window IS the global object
  return ctx
}
function load(ctx, files = LOAD_ORDER) {
  for (const f of files) vm.runInContext(readFileSync(join(APP, f), 'utf8'), ctx, { filename: f })
  return ctx
}

const TRIPS = ['zoo', 'kap', 'kuwait', 'hospital']
const PREFS = [{}, { avoidCrowds: true }, { avoidNoise: true, preferGreenery: true }, { avoidCrowds: true, avoidNoise: true, preferGreenery: true }]

test('the documented load order works as classic scripts in a browser-like global', () => {
  const ctx = load(freshBrowser())
  assert.equal(vm.runInContext('typeof module + typeof require + typeof process', ctx), 'undefinedundefinedundefined', 'no CommonJS or Node globals in the page')
  assert.equal(vm.runInContext('window === globalThis && window.Booma === Booma', ctx), true)
  const names = vm.runInContext('Object.keys(window.Booma).sort().join(",")', ctx)
  assert.equal(names, 'Constants,Engine,Explain,Frontier,GRAPH_DATA,Geo,Graph,Indicators,Places,Recommend,Roles,Routes')
  const demo = vm.runInContext('window.Booma.Engine.planTrip("metro", "zoo")', ctx)
  assert.equal(demo.ok, true)
  assert.equal(demo.routes.length, 3)
  assert.equal(demo.headline, 'Three routes. Your choice.')
  assert.equal(demo.routes[0].durationMin, 38)
  assert.equal(demo.routes[2].mainRoadPct, 37)
})

test('the engine header, this test and docs/ARCHITECTURE.md all list the same load order', () => {
  const header = readFileSync(join(APP, 'js', 'core', 'engine.js'), 'utf8').split('*/')[0]
  const fromHeader = [...header.matchAll(/\b(?:data|js\/core)\/[a-z]+\.js\b/g)].map((m) => m[0])
  assert.deepEqual(fromHeader, LOAD_ORDER)
  const arch = readFileSync(join(ROOT, 'docs', 'ARCHITECTURE.md'), 'utf8')
  const block = arch.split(/Browser load order/i)[1]
  assert.ok(block, 'ARCHITECTURE.md has a "Browser load order" section')
  const fromDoc = [...block.split('\n## ')[0].matchAll(/\b(?:data|js\/core)\/[a-z]+\.js\b/g)].map((m) => m[0])
  assert.deepEqual(fromDoc, LOAD_ORDER)
})

test('Node require() and the browser global give byte-identical trips and evaluations (determinism, no hidden state)', () => {
  const Node = require('../app/js/core/engine.js')
  const ctx = load(freshBrowser())
  const browserJson = vm.runInContext(
    `JSON.stringify(${JSON.stringify(TRIPS)}.map(function (d) {
       var t = Booma.Engine.planTrip('metro', d)
       return [t, ${JSON.stringify(PREFS)}.map(function (p) { return Booma.Engine.evaluate(t, p) })]
     }))`,
    ctx,
  )
  const nodeJson = JSON.stringify(
    TRIPS.map((d) => {
      const t = Node.planTrip('metro', d)
      return [t, PREFS.map((p) => Node.evaluate(t, p))]
    }),
  )
  assert.equal(browserJson.length, nodeJson.length)
  assert.equal(browserJson, nodeJson)
  assert.ok(nodeJson.length > 100000, 'and it is a substantial comparison, not an empty one')
})

test('the data file registers itself in both worlds, and the engine reads whichever it finds', () => {
  const Node = require('../app/data/graph.js')
  const ctx = load(freshBrowser(), ['data/graph.js'])
  assert.equal(vm.runInContext('Booma.GRAPH_DATA.facts.edges.a.length', ctx), Node.facts.edges.a.length)
  assert.equal(vm.runInContext('window.Booma.GRAPH_DATA.meta.snapshotDate', ctx), '2026-11-29')
})

test('a module loaded before its dependency fails loudly and names the missing file', () => {
  const cases = [
    [['js/core/geo.js', 'js/core/graph.js', 'js/core/roles.js'], /Booma\.Constants is missing: load js\/core\/constants\.js before roles\.js/],
    [['js/core/constants.js', 'js/core/roles.js'], /Booma\.Frontier is missing: load js\/core\/frontier\.js before roles\.js/],
    [['js/core/constants.js', 'js/core/geo.js', 'js/core/routes.js'], /Booma\.Indicators is missing: load js\/core\/indicators\.js before routes\.js/],
    [['js/core/graph.js'], /Booma\.Geo is missing: load js\/core\/geo\.js before graph\.js/],
    [['js/core/constants.js', 'js/core/explain.js'], /Booma\.Indicators is missing/],
    [['js/core/constants.js', 'js/core/recommend.js'], /Booma\.Explain is missing: load js\/core\/explain\.js before recommend\.js/],
    [['js/core/engine.js'], /Booma\.Constants is missing: load js\/core\/constants\.js before engine\.js/],
  ]
  for (const [files, message] of cases) assert.throws(() => load(freshBrowser(), files), message, files.join(' + '))
  // all code loaded but the data script forgotten: the first plan says so
  const noData = load(freshBrowser(), LOAD_ORDER.slice(1))
  assert.throws(() => vm.runInContext('Booma.Engine.planTrip("metro", "zoo")', noData), /GRAPH_DATA is missing or malformed: load data\/graph\.js/)
})

test('each module can be required on its own under Node (every dependency is required, none is assumed)', () => {
  for (const file of LOAD_ORDER.filter((f) => f.startsWith('js/core/'))) {
    const r = spawnSync(process.execPath, ['-e', `const m = require(${JSON.stringify(join(APP, file))}); if (!m) process.exit(2)`], { encoding: 'utf8' })
    assert.equal(r.status, 0, `${file}: ${r.stderr}`)
  }
})

test('two places that hang off the same junction are refused, not turned into a zero-length "route"', () => {
  // a browser-like page whose places file puts the zoo on top of the metro station
  const ctx = freshBrowser()
  const places = readFileSync(join(APP, 'js', 'core', 'places.js'), 'utf8')
    .replace('lat: 24.67677,', 'lat: 24.66041,')
    .replace('lng: 46.73736,', 'lng: 46.74455,')
  for (const f of LOAD_ORDER) {
    vm.runInContext(f === 'js/core/places.js' ? places : readFileSync(join(APP, f), 'utf8'), ctx, { filename: f })
  }
  const trip = vm.runInContext('Booma.Engine.planTrip("metro", "zoo")', ctx)
  assert.equal(trip.ok, false)
  assert.equal(trip.error.code, 'too-close')
  assert.match(trip.error.message, /too close together/)
  assert.equal(vm.runInContext('Booma.Engine.planTrip("metro", "kap").ok', ctx), true, 'other trips are unaffected')
})

test('performance: all four trips plan in under 3 s from a cold start, and a repeat call is instant', () => {
  const ctx = load(freshBrowser())
  const t0 = process.hrtime.bigint()
  vm.runInContext(`${JSON.stringify(TRIPS)}.forEach(function (d) { Booma.Engine.planTrip('metro', d) })`, ctx)
  const planMs = Number(process.hrtime.bigint() - t0) / 1e6
  assert.ok(planMs < 3000, `four cold plans took ${planMs.toFixed(0)} ms`)
  const t1 = process.hrtime.bigint()
  const same = vm.runInContext(`(function () { var a = Booma.Engine.planTrip('metro', 'zoo'); for (var i = 0; i < 1000; i++) if (Booma.Engine.planTrip('metro', 'zoo') !== a) return false; return true })()`, ctx)
  const repeatMs = Number(process.hrtime.bigint() - t1) / 1e6
  assert.equal(same, true, 'the memoised trip is the same object')
  assert.ok(repeatMs < 50, `1000 repeat calls took ${repeatMs.toFixed(1)} ms`)
  assert.ok(planMs < 1000, `(and in practice it is far faster than the limit: ${planMs.toFixed(0)} ms)`)
})

test('evaluate is cheap enough to run on every toggle', () => {
  const Node = require('../app/js/core/engine.js')
  const trip = Node.planTrip('metro', 'zoo')
  const t0 = process.hrtime.bigint()
  for (let i = 0; i < 500; i++) Node.evaluate(trip, PREFS[i % PREFS.length])
  const ms = Number(process.hrtime.bigint() - t0) / 1e6
  assert.ok(ms < 1000, `500 evaluations took ${ms.toFixed(0)} ms`)
})

/* ---------------------------------------------------------------- core purity */

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1')
}

test('core code is pure: no DOM, no clock, no randomness, no network, no storage, no timers, no ES-module syntax', () => {
  const files = readdirSync(join(APP, 'js', 'core'))
    .filter((f) => f.endsWith('.js'))
    .map((f) => join(APP, 'js', 'core', f))
  files.push(join(APP, 'data', 'graph.js'))
  assert.ok(files.length >= 12)
  const banned = [
    [/\bDate\b/, 'the clock'],
    [/\bperformance\b/, 'timing'],
    [/Math\.random/, 'randomness'],
    [/\b(document|window|navigator|location|history|screen)\b/, 'a DOM global'],
    [/\b(localStorage|sessionStorage|indexedDB|caches|cookie)\b/, 'storage'],
    [/\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts)\b/, 'network'],
    [/\b(setTimeout|setInterval|requestAnimationFrame|queueMicrotask|setImmediate)\b/, 'timers'],
    [/\b(process|Buffer|__dirname|__filename)\b/, 'Node-only globals'],
    [/https?:\/\//, 'a web address'],
    [/^\s*(import|export)\s/m, 'ES module syntax'],
    [/\bimport\s*\(/, 'dynamic import'],
    [/\beval\s*\(|new Function\s*\(/, 'dynamic code'],
  ]
  for (const file of files) {
    const source = readFileSync(file, 'utf8')
    assert.ok(!/[^\x00-\x7f]/.test(source), `${file.replace(ROOT, '')} is pure ASCII (non-ASCII text is written as an escape), so it loads correctly whatever charset a page declares`)
    const code = stripComments(source)
    for (const [pattern, what] of banned) {
      assert.ok(!pattern.test(code), `${file.replace(ROOT, '')} must not use ${what} (${pattern})`)
    }
    // the only require() calls are local files
    for (const m of code.matchAll(/require\(\s*([^)]*)\)/g)) {
      assert.match(m[1], /^['"]\.\.?\//, `${file.replace(ROOT, '')}: require(${m[1]}) must be a relative path`)
    }
  }
})
