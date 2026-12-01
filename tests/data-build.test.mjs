/*
 * Data build tests: the command-line behaviour of scripts/build-graph.mjs.
 *
 * Nothing here touches the internet. The optional --refresh path is exercised against a throwaway server bound to
 * 127.0.0.1 that answers from the committed cache, so the retry/validation/atomic-write code is really run.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildGraph, QUERIES } from '../scripts/build-graph.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = join(ROOT, 'scripts', 'build-graph.mjs')
const GRAPH_JS = join(ROOT, 'app', 'data', 'graph.js')
const CACHE = join(ROOT, 'data', 'source', 'overpass-cache.json')
const cache = JSON.parse(readFileSync(CACHE, 'utf8'))

const tmp = () => mkdtempSync(join(tmpdir(), 'booma-build-'))

test('the cache keys are the exact query strings the builder sends (byte-identical, so the cache hits)', () => {
  for (const [label, query] of Object.entries(QUERIES)) {
    assert.ok(query in cache, `cache has an entry for the "${label}" query`)
  }
  assert.deepEqual(Object.keys(cache).sort(), Object.values(QUERIES).sort(), 'and nothing else is cached')
  assert.ok(QUERIES.ways.startsWith('[out:json][timeout:120];'))
})

test('--check passes on the committed file and prints the build report', () => {
  const r = spawnSync(process.execPath, [SCRIPT, '--check'], { cwd: ROOT, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /2,475 junctions, 3,564 segments/)
  assert.match(r.stdout, /km by class: residential/)
  assert.match(r.stdout, /app\/data\/graph\.js is up to date/)
})

test('--check fails (exit 1) when the output file differs', () => {
  const dir = tmp()
  try {
    const stale = join(dir, 'graph.js')
    writeFileSync(stale, readFileSync(GRAPH_JS, 'utf8') + '\n// edited by hand\n')
    const r = spawnSync(process.execPath, [SCRIPT, '--check', '--out', stale], { cwd: ROOT, encoding: 'utf8' })
    assert.equal(r.status, 1)
    assert.match(r.stderr, /out of date/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a normal build is offline: it never calls fetch, and --out writes exactly the committed bytes', () => {
  const dir = tmp()
  try {
    const out = join(dir, 'graph.js')
    // --import runs first and replaces fetch with a trap; any network attempt would fail the build
    const trap = 'data:text/javascript,globalThis.fetch=function(){throw new Error("NETWORK USED")}'
    const r = spawnSync(process.execPath, ['--import', trap, SCRIPT, '--out', out], { cwd: ROOT, encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(readFileSync(out, 'utf8'), readFileSync(GRAPH_JS, 'utf8'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a missing cache entry fails with advice to use --refresh, and an unknown option is rejected', () => {
  assert.throws(() => buildGraph({}), /--refresh/)
  const partial = { [QUERIES.ways]: cache[QUERIES.ways] }
  assert.throws(() => buildGraph(partial), /green areas/)
  const r = spawnSync(process.execPath, [SCRIPT, '--nonsense'], { cwd: ROOT, encoding: 'utf8' })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /Unknown option/)
})

test('a cache without snapshot timestamps is refused rather than given an invented date', () => {
  const stripped = JSON.parse(JSON.stringify(cache))
  for (const k of Object.keys(stripped)) delete stripped[k].osm3s
  assert.throws(() => buildGraph(stripped), /snapshot date is unknown/)
})

/** Start a loopback server that answers Overpass-style POSTs from the cache; null if sockets are unavailable. */
async function startStandIn(answer) {
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const query = new URLSearchParams(body).get('data')
      answer(query, req, res)
    })
  })
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
  } catch {
    return null
  }
  return { server, url: `http://127.0.0.1:${server.address().port}/api/interpreter` }
}

function run(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { cwd: ROOT })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (c) => (stdout += c))
    child.stderr.on('data', (c) => (stderr += c))
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  })
}

test('--refresh refetches the three queries (loopback stand-in), rewrites the cache and rebuilds identical data', async (t) => {
  const served = []
  const standIn = await startStandIn((query, req, res) => {
    served.push(query)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(cache[query]))
  })
  if (!standIn) return t.skip('cannot open a loopback socket in this environment')
  const dir = tmp()
  try {
    const tmpCache = join(dir, 'cache.json')
    const out = join(dir, 'graph.js')
    const r = await run(['--refresh', '--cache', tmpCache, '--out', out, '--endpoint', standIn.url, '--retry-ms', '1'])
    assert.equal(r.code, 0, r.stderr + r.stdout)
    assert.deepEqual(served, [QUERIES.ways, QUERIES.green, QUERIES.trees], 'asked for exactly the three queries, in order')
    assert.deepEqual(JSON.parse(readFileSync(tmpCache, 'utf8')), cache, 'the refreshed cache holds the served responses')
    assert.equal(readFileSync(out, 'utf8'), readFileSync(GRAPH_JS, 'utf8'), 'and the rebuild is byte-identical')
    assert.ok(!existsSync(tmpCache + '.tmp'), 'no half-written temp file is left behind')
  } finally {
    standIn.server.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('--refresh that cannot get an answer leaves the existing cache untouched and fails', async (t) => {
  const standIn = await startStandIn((query, req, res) => {
    res.writeHead(504, { 'Content-Type': 'text/plain' })
    res.end('gateway timeout')
  })
  if (!standIn) return t.skip('cannot open a loopback socket in this environment')
  const dir = tmp()
  try {
    const tmpCache = join(dir, 'cache.json')
    writeFileSync(tmpCache, JSON.stringify(cache))
    const before = readFileSync(tmpCache, 'utf8')
    const r = await run(['--refresh', '--cache', tmpCache, '--out', join(dir, 'graph.js'), '--endpoint', standIn.url, '--retry-ms', '1'])
    assert.equal(r.code, 1)
    assert.match(r.stderr, /Overpass query failed/)
    assert.equal(readFileSync(tmpCache, 'utf8'), before, 'the cache file is exactly as it was')
  } finally {
    standIn.server.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
