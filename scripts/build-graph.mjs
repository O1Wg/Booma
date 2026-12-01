#!/usr/bin/env node
/**
 * Booma street-graph builder. DEV-TIME ONLY: the app never runs this and never calls the network.
 *
 *   node scripts/build-graph.mjs              rebuild app/data/graph.js from data/source/overpass-cache.json
 *                                             (offline, deterministic: same input -> byte-identical output)
 *   node scripts/build-graph.mjs --check      rebuild in memory and exit 1 if app/data/graph.js is out of date
 *   node scripts/build-graph.mjs --refresh    first refetch the three Overpass queries (needs internet, never
 *                                             required; rewrites the cache, so the snapshot date moves)
 *   options: --cache <file>  --out <file>  --endpoint <url>  --retry-ms <n>   (defaults: the repo paths, public Overpass, 4000)
 *
 * WHAT IT DOES (ported from the old QuietMap prototype's generate-graph.mjs, same rules so the original demo
 * reproduces): walkable highway classes only; drops foot=no|private and access=no|private (unless foot=yes);
 * drops parking aisles, driveways, drive-throughs and car tunnels; splits ways at junctions; keeps the largest
 * connected component. Expected result for the committed snapshot: 2,475 junctions and 3,564 segments.
 *
 * FACTS and ESTIMATES are kept apart on purpose (see docs/DATA.md and docs/ARCHITECTURE.md section 3):
 *
 *   facts      what OpenStreetMap says (geometry, class, name, tags) and what Booma computes from geometry alone
 *              (length, share of the segment inside mapped green polygons, mapped trees nearby).
 *   estimates  numbers produced by the formulas below. They are simulations from road type and nearby busy
 *              places. They are NOT measurements and the UI must always label them as estimates.
 *
 * ESTIMATE MODEL "booma-estimates/1" (per segment; every constant is also written into the output file):
 *
 *   fracGreen = share of sample points (every ~12 m along the segment) inside a mapped green polygon (weight 1)
 *               or, only where OSM has no polygon, inside one of three APPROXIMATE green circles (weight 0.6).
 *               The circles are estimates, so they feed the formulas but never the fact fields.
 *   green     = clamp(round(14 + 70*fracGreen + min(18, 3*treesPer100) + (4 if path/footway/pedestrian/cycleway/track)), 8, 96)
 *   noise     = clamp(round(classNoise + (6 if maxspeed >= 60) + (4 if lanes >= 3) + (6 if midpoint within 150 m of
 *               the hospital) - 0.12*(green - 30)), 8, 97)
 *   crowd     = clamp(round(classCrowd + sum over metro/zoo/hospital of bump*max(0, 1 - d/radius)
 *               - (6 if fracGreen >= 0.5)), 5, 95)
 *   (classNoise / classCrowd tables, bumps and radii are in ESTIMATE_MODEL below; d = distance from the segment
 *    midpoint to the place, from app/js/core/places.js)
 *
 * OUTPUT app/data/graph.js: a classic script (works from file://). In a browser it sets
 * window.Booma.GRAPH_DATA, under Node it also module.exports the same object. Layout (columnar, compact):
 *
 *   meta       source, licence, snapshot date, bbox, builder + estimate-model versions, counts
 *   facts      classes[], names[] ("" first; ASCII names only), parks[] (ASCII-named OSM park polygons)
 *              nodes[]        flat [lng, lat, lng, lat, ...] in 1e-5 degrees (integers, ~1.1 m)
 *              edges{}        columns indexed by edge id: a, b (node indexes), len (metres, integer), cls, name
 *                             (indexes), park (index or -1), greenPct (0-100, share inside mapped polygons),
 *                             way (OSM way id), geom (inner shape points as [dx, dy, ...] deltas in 1e-5 degrees,
 *                             starting from node a; end nodes excluded)
 *              tags{}         sparse raw OSM values: maxspeed, lanes, surface, lit, sidewalk as [[edgeId, "value"], ...]
 *              trees[]        sparse [[edgeId, count]] of mapped trees within 14 m of the segment
 *   estimates  model{} (tables, formulas, version) and edges{} columns noise, crowd, green (0-100)
 *
 * Unknown stays unknown: a segment that has no surface/lit/sidewalk tag is simply absent from tags{}; the engine
 * reports how much of a route is mapped (coverage) and never treats missing as "none".
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const Geo = require('../app/js/core/geo.js')
const Places = require('../app/js/core/places.js')

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_CACHE = join(ROOT, 'data', 'source', 'overpass-cache.json')
const DEFAULT_OUT = join(ROOT, 'app', 'data', 'graph.js')
const DEFAULT_ENDPOINT = 'https://overpass-api.de/api/interpreter'

export const BUILDER_VERSION = '1.0.0'
export const FORMAT = 'booma-graph/1'
export const ESTIMATE_MODEL_VERSION = 'booma-estimates/1'

/* ------------------------------------------------------------------------------------------------------------ *
 * The three Overpass queries. The cache keys are these exact strings (they are what QuietMap sent), so do not
 * reformat them: a changed byte means a cache miss.
 * ------------------------------------------------------------------------------------------------------------ */
const BBOX = '24.6545,46.7200,24.6820,46.7500' // south, west, north, east: Al Malaz plus a margin around the demo places
const QUERY_HEAD = '[out:json][timeout:120];'
const WALKABLE_LIST = [
  'pedestrian', 'footway', 'path', 'cycleway', 'track', 'living_street', 'service', 'residential',
  'unclassified', 'tertiary', 'secondary', 'primary', 'trunk', 'corridor',
]
const WALKABLE = new Set(WALKABLE_LIST)
export const QUERIES = {
  ways: `${QUERY_HEAD}way["highway"~"^(${WALKABLE_LIST.join('|')})$"](${BBOX});out geom;`,
  green:
    `${QUERY_HEAD}(way["leisure"~"^(park|garden|nature_reserve)$"](${BBOX});` +
    `way["landuse"~"^(grass|forest|recreation_ground|village_green|meadow)$"](${BBOX});` +
    `way["natural"~"^(wood|scrub|grassland)$"](${BBOX}););out geom;`,
  trees: `${QUERY_HEAD}node["natural"="tree"](${BBOX});out skel;`,
}

/* ------------------------------------------------------------------------------------------------------------ *
 * Estimate model. Same numbers as QuietMap's generator. These are modelling choices, not measurements.
 * ------------------------------------------------------------------------------------------------------------ */
const place = (id) => Places.byId[id]
const ESTIMATE_MODEL = {
  version: ESTIMATE_MODEL_VERSION,
  status: 'simulated estimate, not a measurement',
  origin: 'Rule set carried over unchanged from the earlier prototype of this project, so that its original demo journey reproduces.',
  classNoise: {
    pedestrian: 20, footway: 22, path: 16, cycleway: 24, track: 20, corridor: 20, living_street: 26, service: 32,
    residential: 40, unclassified: 46, tertiary: 60, secondary: 74, primary: 84, trunk: 92,
  },
  classCrowd: {
    pedestrian: 45, footway: 30, path: 18, cycleway: 22, track: 12, corridor: 30, living_street: 26, service: 24,
    residential: 34, unclassified: 38, tertiary: 52, secondary: 64, primary: 72, trunk: 78,
  },
  noiseDefault: 40,
  crowdDefault: 34,
  noiseAdjust: { fastRoadMinKmh: 60, fastRoadAdd: 6, manyLanesMin: 3, manyLanesAdd: 4, hospitalRadiusM: 150, hospitalAdd: 6, greenCoefficient: 0.12, greenPivot: 30, min: 8, max: 97 },
  crowdAdjust: { greenFractionMin: 0.5, greenSubtract: 6, min: 5, max: 95 },
  greenAdjust: { base: 14, perFraction: 70, treeCap: 18, perTreeDensity: 3, pathBonus: 4, pathClasses: ['path', 'footway', 'pedestrian', 'cycleway', 'track'], min: 8, max: 96 },
  // Crowd rises near places where people gather: bump * max(0, 1 - distance / radius). Coordinates: app/js/core/places.js.
  busyPlaces: [
    { place: 'metro', bump: 28, radiusM: 150 },
    { place: 'zoo', bump: 20, radiusM: 260 },
    { place: 'hospital', bump: 14, radiusM: 130 },
  ],
  // Approximate green areas used ONLY where OSM has no polygon. Estimates (weight 0.6), never written as facts.
  greenCircles: [
    { place: 'kap', radiusM: 320, weight: 0.6 },
    { place: 'zoo', radiusM: 330, weight: 0.6 },
    { place: 'kuwait', radiusM: 110, weight: 0.6 },
  ],
  sampleStepM: 12,
  treeRadiusM: 14,
  formulas: [
    'green = clamp(round(14 + 70*fracGreen + min(18, 3*treesPer100) + 4 if path-like class), 8, 96)',
    'noise = clamp(round(classNoise + 6 if maxspeed>=60 + 4 if lanes>=3 + 6 if near hospital - 0.12*(green-30)), 8, 97)',
    'crowd = clamp(round(classCrowd + sum(bump*max(0, 1 - d/radius)) over metro, zoo, hospital - 6 if fracGreen>=0.5), 5, 95)',
  ],
}
const PATH_LIKE = new Set(ESTIMATE_MODEL.greenAdjust.pathClasses)
const CAR_CLASSES = new Set(['tertiary', 'secondary', 'primary', 'trunk', 'unclassified'])
const TAG_KEYS = ['maxspeed', 'lanes', 'surface', 'lit', 'sidewalk']
const lngLat = (id) => [place(id).lng, place(id).lat]

/* ------------------------------------------------------------------------------------------------------------ *
 * Small geometry helpers (hav = Geo.distance so that build and runtime share one definition of a metre)
 * ------------------------------------------------------------------------------------------------------------ */
const hav = Geo.distance
const clamp = Geo.clamp
const lengthOf = (c) => c.reduce((s, p, i) => (i ? s + hav(c[i - 1], p) : 0), 0)
const KX = Math.cos((24.67 * Math.PI) / 180) * 111320
const KY = 110574
const xy = (p) => [p[0] * KX, p[1] * KY]

/** Douglas-Peucker with a tolerance in metres; keeps both end points. */
function simplify(pts, tol) {
  const P = pts.map(xy)
  const keep = new Set([0, pts.length - 1])
  const dp = (s, e) => {
    let max = 0
    let mi = -1
    const [x1, y1] = P[s]
    const [x2, y2] = P[e]
    const dx = x2 - x1
    const dy = y2 - y1
    const len = Math.hypot(dx, dy) || 1
    for (let i = s + 1; i < e; i++) {
      const d = Math.abs(dy * P[i][0] - dx * P[i][1] + x2 * y1 - y2 * x1) / len
      if (d > max) { max = d; mi = i }
    }
    if (max > tol && mi > 0) { keep.add(mi); dp(s, mi); dp(mi, e) }
  }
  dp(0, pts.length - 1)
  return [...keep].sort((a, b) => a - b).map((i) => pts[i])
}

/** Ray casting; ring is an array of [lng, lat]. */
function pointInRing(pt, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** Points roughly every `step` metres along a polyline (midpoints of equal sub-steps). */
function samplePoints(pts, step) {
  const out = []
  for (let i = 1; i < pts.length; i++) {
    const seg = hav(pts[i - 1], pts[i])
    const n = Math.max(1, Math.round(seg / step))
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n
      out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t])
    }
  }
  return out.length ? out : [pts[0]]
}

/** English/ASCII name only: the app UI is English and ships no Arabic street names. Anything else becomes "". */
const asciiName = (tags) => {
  const n = tags['name:en'] || tags.name || ''
  return /^[\x20-\x7e]+$/.test(n) ? n : ''
}

/* ------------------------------------------------------------------------------------------------------------ *
 * Build
 * ------------------------------------------------------------------------------------------------------------ */

function requireResponse(cache, key, label) {
  const res = cache[key]
  if (!res || !Array.isArray(res.elements)) {
    throw new Error(
      `The Overpass cache has no entry for the "${label}" query. Rebuild with --refresh (needs internet) or restore data/source/overpass-cache.json.`,
    )
  }
  return res
}

function prepareGreen(greenRes, treesRes) {
  const polys = greenRes.elements
    .filter((e) => e.type === 'way' && e.geometry && e.geometry.length > 3)
    .map((e) => {
      const ring = e.geometry.map((g) => [g.lon, g.lat])
      const xs = ring.map((p) => p[0])
      const ys = ring.map((p) => p[1])
      return { ring, name: asciiName(e.tags || {}), minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) }
    })
  const trees = treesRes.elements.filter((e) => e.type === 'node').map((e) => [e.lon, e.lat])
  // coarse grid so tree lookups stay fast
  const CELL = 0.0003
  const grid = new Map()
  trees.forEach((t, idx) => {
    const k = `${Math.floor(t[0] / CELL)},${Math.floor(t[1] / CELL)}`
    if (!grid.has(k)) grid.set(k, [])
    grid.get(k).push(idx)
  })
  /** indexes of trees within m metres of p */
  const treesNear = (p, m) => {
    const hits = []
    const cx = Math.floor(p[0] / CELL)
    const cy = Math.floor(p[1] / CELL)
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const idx of grid.get(`${cx + dx},${cy + dy}`) ?? []) if (hav(p, trees[idx]) <= m) hits.push(idx)
      }
    }
    return hits
  }
  const circles = ESTIMATE_MODEL.greenCircles.map((c) => ({ ...c, center: lngLat(c.place) }))
  /** Which mapped polygon (a FACT) contains the point? */
  const polygonAt = (p) => {
    for (const poly of polys) {
      if (p[0] < poly.minX || p[0] > poly.maxX || p[1] < poly.minY || p[1] > poly.maxY) continue
      if (pointInRing(p, poly.ring)) return poly
    }
    return null
  }
  /** Is the point inside an approximate green circle (an ESTIMATE, used only where no polygon covers it)? */
  const circleAt = (p) => circles.find((c) => hav(p, c.center) <= c.radiusM) ?? null
  return { polys, trees, treesNear, polygonAt, circleAt }
}

/** Walkable, allowed ways, split at junctions into raw segments, restricted to the largest connected network. */
function buildNetwork(waysRes) {
  const ways = waysRes.elements.filter((e) => {
    if (e.type !== 'way' || !e.geometry || !e.nodes || e.nodes.length < 2) return false
    const t = e.tags || {}
    if (!WALKABLE.has(t.highway)) return false
    if (t.area === 'yes') return false
    if (t.foot === 'no' || t.foot === 'private') return false
    if ((t.access === 'no' || t.access === 'private') && t.foot !== 'yes') return false
    if (['parking_aisle', 'driveway', 'drive-through'].includes(t.service)) return false
    if (t.tunnel && t.tunnel !== 'no' && CAR_CLASSES.has(t.highway) && t.foot !== 'yes') return false
    return true
  })
  const use = new Map()
  for (const w of ways) for (const id of w.nodes) use.set(id, (use.get(id) ?? 0) + 1)
  const coordOf = new Map()
  for (const w of ways) w.nodes.forEach((id, i) => coordOf.set(id, [w.geometry[i].lon, w.geometry[i].lat]))

  const raw = [] // { a, b (OSM node ids), pts, tags, way }
  for (const w of ways) {
    let start = 0
    for (let i = 1; i < w.nodes.length; i++) {
      const last = i === w.nodes.length - 1
      if (last || use.get(w.nodes[i]) > 1) {
        const pts = w.geometry.slice(start, i + 1).map((g) => [g.lon, g.lat])
        if (w.nodes[start] !== w.nodes[i] && pts.length >= 2) raw.push({ a: w.nodes[start], b: w.nodes[i], pts, tags: w.tags || {}, way: w.id })
        start = i
      }
    }
  }

  // largest connected component (union-find)
  const parent = new Map()
  const find = (x) => {
    while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x) }
    return x
  }
  for (const e of raw) { if (!parent.has(e.a)) parent.set(e.a, e.a); if (!parent.has(e.b)) parent.set(e.b, e.b) }
  for (const e of raw) parent.set(find(e.a), find(e.b))
  const sizes = new Map()
  for (const id of parent.keys()) sizes.set(find(id), (sizes.get(find(id)) ?? 0) + 1)
  const main = [...sizes.entries()].sort((a, b) => b[1] - a[1])[0][0]
  const kept = raw.filter((e) => find(e.a) === main)
  return { ways, raw, kept, coordOf }
}

/** Per-segment estimates. Inputs are facts (class, tags, geometry) plus the green share including circles. */
function estimateFor({ cls, tags, mid, fracGreenEst, treesPer100 }) {
  const M = ESTIMATE_MODEL
  const classBonus = PATH_LIKE.has(cls) ? M.greenAdjust.pathBonus : 0
  const green = clamp(
    Math.round(M.greenAdjust.base + M.greenAdjust.perFraction * fracGreenEst + Math.min(M.greenAdjust.treeCap, treesPer100 * M.greenAdjust.perTreeDensity) + classBonus),
    M.greenAdjust.min, M.greenAdjust.max,
  )
  const speed = parseInt(tags.maxspeed ?? '', 10)
  const lanes = parseInt(tags.lanes ?? '', 10)
  const A = M.noiseAdjust
  const nearHospital = hav(mid, lngLat('hospital')) <= A.hospitalRadiusM ? A.hospitalAdd : 0
  const noise = clamp(
    Math.round((M.classNoise[cls] ?? M.noiseDefault) + (speed >= A.fastRoadMinKmh ? A.fastRoadAdd : 0) + (lanes >= A.manyLanesMin ? A.manyLanesAdd : 0) + nearHospital - A.greenCoefficient * (green - A.greenPivot)),
    A.min, A.max,
  )
  let crowd = M.classCrowd[cls] ?? M.crowdDefault
  for (const p of M.busyPlaces) crowd += p.bump * Math.max(0, 1 - hav(mid, lngLat(p.place)) / p.radiusM)
  if (fracGreenEst >= M.crowdAdjust.greenFractionMin) crowd -= M.crowdAdjust.greenSubtract
  crowd = clamp(Math.round(crowd), M.crowdAdjust.min, M.crowdAdjust.max)
  return { noise, crowd, green }
}

/** Build the graph data object and its text form from the three cached Overpass responses. Pure and deterministic. */
export function buildGraph(cache) {
  const waysRes = requireResponse(cache, QUERIES.ways, 'walkable ways')
  const greenRes = requireResponse(cache, QUERIES.green, 'green areas')
  const treesRes = requireResponse(cache, QUERIES.trees, 'trees')

  const stamps = [waysRes, greenRes, treesRes].map((r) => r.osm3s && r.osm3s.timestamp_osm_base).filter(Boolean).sort()
  if (stamps.length === 0) throw new Error('The cached Overpass responses carry no osm3s.timestamp_osm_base, so the snapshot date is unknown.')
  const green = prepareGreen(greenRes, treesRes)
  const { ways, raw, kept, coordOf } = buildNetwork(waysRes)

  // dictionaries (first-appearance order keeps the output stable and diff-friendly)
  const classes = []
  const names = ['']
  const parks = []
  const idx = (list, v) => { let i = list.indexOf(v); if (i < 0) { i = list.length; list.push(v) } return i }

  const nodeIndex = new Map()
  const nodes = []
  const nodeIdx = (osmId) => {
    if (!nodeIndex.has(osmId)) { nodeIndex.set(osmId, nodes.length); nodes.push(coordOf.get(osmId)) }
    return nodeIndex.get(osmId)
  }
  const q5 = (v) => Math.round(v * 1e5)

  const cols = { a: [], b: [], len: [], cls: [], name: [], park: [], greenPct: [], way: [], geom: [] }
  const est = { noise: [], crowd: [], green: [] }
  const tags = Object.fromEntries(TAG_KEYS.map((k) => [k, []]))
  const treeFacts = []

  kept.forEach((e, edgeId) => {
    const t = e.tags
    const cls = t.highway
    const lenM = lengthOf(e.pts)
    const samples = samplePoints(e.pts, ESTIMATE_MODEL.sampleStepM)

    let polyHits = 0
    let circleHits = 0
    let treeHits = 0
    const treeSet = new Set()
    const parkHits = new Map()
    for (const s of samples) {
      const poly = green.polygonAt(s)
      if (poly) {
        polyHits++
        if (poly.name) parkHits.set(poly.name, (parkHits.get(poly.name) ?? 0) + 1)
      } else if (green.circleAt(s)) {
        circleHits++
      }
      const near = green.treesNear(s, ESTIMATE_MODEL.treeRadiusM)
      treeHits += near.length
      near.forEach((i) => treeSet.add(i))
    }
    // FACT: named park polygon the segment mostly lies in (OSM polygons only, ASCII names only)
    let park = null
    let best = 0
    for (const [n, c] of parkHits) if (c > best) { best = c; park = n }
    if (best / samples.length < 0.4) park = null

    // ESTIMATE inputs: QuietMap weighted the approximate circles at 0.6 and polygons at 1
    const fracGreenEst = (polyHits + 0.6 * circleHits) / samples.length
    const treesPer100 = (treeHits / samples.length) * (100 / ESTIMATE_MODEL.sampleStepM) * 0.25 // each tree is counted by several nearby samples
    const mid = samples[Math.floor(samples.length / 2)]
    const m = estimateFor({ cls, tags: t, mid, fracGreenEst, treesPer100 })

    // inner geometry as integer deltas (1e-5 degrees ~ 1 m), starting from the quantised node a so decoding is exact
    const inner = simplify(e.pts, 2.5).slice(1, -1)
    const geom = []
    let px = q5(e.pts[0][0])
    let py = q5(e.pts[0][1])
    for (const p of inner) {
      const x = q5(p[0])
      const y = q5(p[1])
      geom.push(x - px, y - py)
      px = x
      py = y
    }

    const a = nodeIdx(e.a)
    const b = nodeIdx(e.b)
    cols.a.push(a)
    cols.b.push(b)
    cols.len.push(Math.round(lenM))
    cols.cls.push(idx(classes, cls))
    const nm = asciiName(t)
    cols.name.push(nm ? idx(names, nm) : 0)
    cols.park.push(park ? idx(parks, park) : -1)
    cols.greenPct.push(Math.round((polyHits / samples.length) * 100))
    cols.way.push(e.way)
    cols.geom.push(geom)
    est.noise.push(m.noise)
    est.crowd.push(m.crowd)
    est.green.push(m.green)
    for (const k of TAG_KEYS) if (t[k] !== undefined) tags[k].push([edgeId, String(t[k])])
    if (treeSet.size) treeFacts.push([edgeId, treeSet.size])
  })

  const totalLenM = cols.len.reduce((s, v) => s + v, 0)
  const lenByClass = {}
  cols.cls.forEach((c, i) => { lenByClass[classes[c]] = (lenByClass[classes[c]] ?? 0) + cols.len[i] })
  const [south, west, north, east] = BBOX.split(',').map(Number)

  const data = {
    meta: {
      format: FORMAT,
      product: 'Booma',
      source: 'OpenStreetMap contributors (ODbL 1.0)',
      attribution: '© OpenStreetMap contributors (ODbL)',
      extract: 'Cached Overpass API responses, committed in the repository. The app never calls Overpass or any other service.',
      snapshotDate: stamps[0].slice(0, 10),
      osmBaseTimestamp: stamps[0],
      bbox: { south, west, north, east },
      builderVersion: BUILDER_VERSION,
      estimateModelVersion: ESTIMATE_MODEL_VERSION,
      counts: {
        junctions: nodes.length,
        segments: cols.a.length,
        totalLengthM: totalLenM,
        lengthByClassM: lenByClass,
        osmWaysFetched: waysRes.elements.length,
        osmWaysUsable: ways.length,
        segmentsOutsideMainNetwork: raw.length - kept.length,
        greenPolygons: green.polys.length,
        namedGreenPolygons: green.polys.filter((p) => p.name).length,
        mappedTrees: green.trees.length,
      },
      units: {
        nodes: 'flat [lng, lat, ...] in 1e-5 degrees',
        len: 'metres, rounded to integer',
        geom: 'inner shape points as [dx, dy, ...] deltas in 1e-5 degrees, starting from node a',
        estimates: 'integers 0-100; higher noise/crowd = more, higher green = greener',
      },
    },
    facts: {
      classes,
      names,
      parks,
      nodes: nodes.flatMap((p) => [q5(p[0]), q5(p[1])]),
      edges: cols,
      tags,
      trees: treeFacts,
    },
    estimates: {
      model: ESTIMATE_MODEL,
      edges: est,
    },
  }
  const js = toScript(data)
  return {
    data,
    js,
    report: {
      junctions: nodes.length,
      segments: cols.a.length,
      totalLengthM: totalLenM,
      lengthByClassM: lenByClass,
      segmentsOutsideMainNetwork: raw.length - kept.length,
      parks,
      greenPolygons: green.polys.length,
      namedGreenPolygons: green.polys.filter((p) => p.name).length,
      mappedTrees: green.trees.length,
      tagSegments: Object.fromEntries(TAG_KEYS.map((k) => [k, tags[k].length])),
      snapshotDate: data.meta.snapshotDate,
      bytes: Buffer.byteLength(js, 'utf8'),
    },
  }
}

/* ------------------------------------------------------------------------------------------------------------ *
 * Serialisation: a classic script that works in the browser (window.Booma.GRAPH_DATA) and under Node (module.exports)
 * ------------------------------------------------------------------------------------------------------------ */

/** JSON, but objects down to `prettyDepth` get one entry per line; arrays and deeper values stay on one line. */
function stringify(value, level = 0, prettyDepth = 3) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || level >= prettyDepth) return JSON.stringify(value)
  const pad = '  '.repeat(level + 1)
  const entries = Object.entries(value).map(([k, v]) => `${pad}${JSON.stringify(k)}: ${stringify(v, level + 1, prettyDepth)}`)
  return `{\n${entries.join(',\n')}\n${'  '.repeat(level)}}`
}

/** Escape every non-ASCII character (they only occur inside JSON strings) so the script loads correctly whatever charset a page declares. */
const asciiOnly = (text) => text.replace(/[^\x00-\x7f]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'))

function toScript(data) {
  return [
    '/*',
    ' * Booma street graph for Al Malaz, Riyadh. GENERATED by scripts/build-graph.mjs: do not edit by hand.',
    ' * Street facts and geometry: (c) OpenStreetMap contributors, ODbL 1.0 (cached snapshot; see meta).',
    ' * "facts" are read from OpenStreetMap or computed from its geometry. "estimates" are simulated by documented',
    ' * rules (see estimates.model) and are NOT measurements. Format and rules: docs/DATA.md.',
    ' */',
    ';(function (root) {',
    "  'use strict'",
    '  var data = ' + asciiOnly(stringify(data)).replace(/\n/g, '\n  '),
    '  var Booma = (root.Booma = root.Booma || {})',
    '  Booma.GRAPH_DATA = data',
    "  if (typeof module === 'object' && module.exports) module.exports = data",
    "})(typeof globalThis !== 'undefined' ? globalThis : this)",
    '',
  ].join('\n')
}

/* ------------------------------------------------------------------------------------------------------------ *
 * Optional refresh from the public Overpass API (never required; the committed cache is the source of truth)
 * ------------------------------------------------------------------------------------------------------------ */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function fetchOverpass(label, query, endpoint, retryMs) {
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'User-Agent': 'booma-graph-builder/1.0', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(query),
      })
      const text = await res.text()
      if (res.ok && text.startsWith('{')) {
        const json = JSON.parse(text)
        if (Array.isArray(json.elements)) {
          console.log(`  ${label}: ok (${json.elements.length} elements)`)
          return json
        }
      }
      console.log(`  ${label}: HTTP ${res.status}, retrying (${attempt}/6)`)
    } catch (err) {
      console.log(`  ${label}: ${err.message}, retrying (${attempt}/6)`)
    }
    await sleep(retryMs * attempt)
  }
  throw new Error(`Overpass query failed: ${label}`)
}

async function refreshCache(cacheFile, endpoint, retryMs) {
  console.log(`Refetching OpenStreetMap data from ${endpoint} ...`)
  const next = {}
  next[QUERIES.ways] = await fetchOverpass('walkable ways', QUERIES.ways, endpoint, retryMs)
  next[QUERIES.green] = await fetchOverpass('green areas', QUERIES.green, endpoint, retryMs)
  next[QUERIES.trees] = await fetchOverpass('trees', QUERIES.trees, endpoint, retryMs)
  // Only replace the cache once all three answers are in; write then rename so a crash cannot leave half a file.
  mkdirSync(dirname(cacheFile), { recursive: true })
  const tmp = cacheFile + '.tmp'
  writeFileSync(tmp, JSON.stringify(next))
  renameSync(tmp, cacheFile)
}

/* ------------------------------------------------------------------------------------------------------------ *
 * CLI
 * ------------------------------------------------------------------------------------------------------------ */
function parseArgs(argv) {
  const opts = { refresh: false, check: false, cache: DEFAULT_CACHE, out: DEFAULT_OUT, endpoint: DEFAULT_ENDPOINT, retryMs: 4000 }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--refresh') opts.refresh = true
    else if (a === '--check') opts.check = true
    else if (a === '--cache') opts.cache = resolve(argv[++i])
    else if (a === '--out') opts.out = resolve(argv[++i])
    else if (a === '--endpoint') opts.endpoint = argv[++i]
    else if (a === '--retry-ms') opts.retryMs = Number(argv[++i])
    else throw new Error(`Unknown option: ${a}`)
  }
  return opts
}

export function formatReport(r) {
  const km = (m) => (m / 1000).toFixed(1)
  const byClass = Object.entries(r.lengthByClassM)
    .sort((x, y) => y[1] - x[1])
    .map(([k, v]) => `${k} ${km(v)}`)
    .join(', ')
  return [
    `Street graph: ${r.junctions.toLocaleString('en-US')} junctions, ${r.segments.toLocaleString('en-US')} segments, ${km(r.totalLengthM)} km (snapshot ${r.snapshotDate})`,
    `  dropped ${r.segmentsOutsideMainNetwork} segments outside the main connected network`,
    `  km by class: ${byClass}`,
    `  green polygons: ${r.greenPolygons} (${r.namedGreenPolygons} with an English name), mapped trees: ${r.mappedTrees}`,
    `  segments with OSM tags: ${Object.entries(r.tagSegments).map(([k, v]) => `${k} ${v}`).join(', ')}`,
    `  named park polygons seen on segments: ${r.parks.join(', ') || 'none'}`,
    `  output size: ${(r.bytes / 1024).toFixed(0)} KB`,
  ].join('\n')
}

async function main(argv) {
  const opts = parseArgs(argv)
  if (opts.refresh) await refreshCache(opts.cache, opts.endpoint, opts.retryMs)
  if (!existsSync(opts.cache)) throw new Error(`Cache file not found: ${opts.cache}`)
  const cache = JSON.parse(readFileSync(opts.cache, 'utf8'))
  const { js, report } = buildGraph(cache)
  console.log(formatReport(report))
  if (opts.check) {
    const current = existsSync(opts.out) ? readFileSync(opts.out, 'utf8') : ''
    if (current !== js) {
      console.error('app/data/graph.js is out of date. Run: npm run build:data')
      process.exitCode = 1
    } else {
      console.log('app/data/graph.js is up to date.')
    }
    return
  }
  mkdirSync(dirname(opts.out), { recursive: true })
  writeFileSync(opts.out, js)
  console.log(`  wrote ${opts.out === DEFAULT_OUT ? 'app/data/graph.js' : opts.out}`)
}

// Run only when executed directly (tests import buildGraph without side effects).
const invoked = process.argv[1] ? resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase() : false
if (invoked) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err.message)
    process.exitCode = 1
  })
}
