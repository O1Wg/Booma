/*
 * Booma core: turn a path through the street graph into a Route the UI can draw and read.
 *
 * Assembles the polyline (including the short straight-line link from each pin to its nearest mapped junction,
 * which is NOT a mapped path and is disclosed as such), per-segment attributes for the map layers, turn
 * instructions (ported from the earlier prototype), aggregates, coverage of optional OSM tags, and the indicator set.
 *
 * Distances: distanceM = mapped street length + the two pin links, each rounded to whole metres, so the parts shown
 * always add up. durationMin = round(distanceM / 75), never less than 1. That is an ESTIMATE at a fixed pace.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var isNode = typeof module === 'object' && module.exports
  var Constants = isNode ? require('./constants.js') : Booma.Constants
  var Geo = isNode ? require('./geo.js') : Booma.Geo
  var Indicators = isNode ? require('./indicators.js') : Booma.Indicators
  if (!Constants) throw new Error('Booma.Constants is missing: load js/core/constants.js before routes.js')
  if (!Geo) throw new Error('Booma.Geo is missing: load js/core/geo.js before routes.js')
  if (!Indicators) throw new Error('Booma.Indicators is missing: load js/core/indicators.js before routes.js')

  function toSet(list) {
    var s = {}
    list.forEach(function (v) {
      s[v] = true
    })
    return s
  }
  var MAIN = toSet(Constants.MAIN_ROAD_CLASSES)
  var MINOR = toSet(Constants.MINOR_PATH_CLASSES)

  function pct(part, whole) {
    return whole > 0 ? Math.round((100 * part) / whole) : 0
  }

  /**
   * Polyline from the origin pin to the destination pin through the path's junctions.
   * Returns { coords, nodeAt } where nodeAt[i] is the index in coords of the path's i-th junction.
   */
  function assemble(graph, from, to, nodeIds, edges) {
    var coords = []
    var nodeAt = []
    var push = function (p) {
      var last = coords[coords.length - 1]
      if (!last || last[0] !== p[0] || last[1] !== p[1]) coords.push([p[0], p[1]])
      return coords.length - 1
    }
    push([from.lng, from.lat])
    nodeAt.push(push(graph.nodes[nodeIds[0]]))
    edges.forEach(function (e, i) {
      var pts = e.a === nodeIds[i] ? e.coords : e.coords.slice().reverse()
      for (var k = 1; k < pts.length; k++) push(pts[k]) // pts[0] is the junction already pushed
      nodeAt.push(coords.length - 1)
    })
    push([to.lng, to.lat])
    return { coords: coords, nodeAt: nodeAt }
  }

  /**
   * Turn-by-turn maneuvers at junctions, ported from the earlier prototype. The bend is measured over TURN.LOOK_M metres on each
   * side so tiny kinks in a street do not count; a real junction (3+ streets) needs a smaller bend than a bend
   * inside one street; two instructions are never closer than TURN.MIN_SPACING_M.
   * { at: index in coords, atM: metres along the polyline, type, name? } (the walk screen adds "depart"/"arrive")
   */
  function buildSteps(graph, coords, cum, nodeIds, nodeAt, edges) {
    var T = Constants.TURN
    var steps = []
    var lastAt = -Infinity
    for (var i = 1; i < nodeIds.length - 1; i++) {
      var idx = nodeAt[i]
      var j = idx - 1
      while (j > 0 && cum[idx] - cum[j] < T.LOOK_M) j--
      var k = idx + 1
      while (k < coords.length - 1 && cum[k] - cum[idx] < T.LOOK_M) k++
      var delta = Geo.turnDegrees(coords[j], coords[idx], coords[k])
      var size = Math.abs(delta)
      var streets = graph.adjStart[nodeIds[i] + 1] - graph.adjStart[nodeIds[i]]
      if (size < (streets >= 3 ? T.MIN_DEG_AT_JUNCTION : T.MIN_DEG_IN_STREET)) continue
      if (cum[idx] - lastAt < T.MIN_SPACING_M) continue
      var side = delta > 0 ? 'right' : 'left'
      var type = size > T.UTURN_MIN_DEG ? 'uturn' : size > T.SHARP_MIN_DEG ? 'sharp-' + side : size > T.SLIGHT_MAX_DEG ? side : 'slight-' + side
      var step = { at: idx, atM: Math.round(cum[idx]), type: type }
      if (edges[i].name) step.name = edges[i].name
      steps.push(step)
      lastAt = cum[idx]
    }
    return steps
  }

  /**
   * spec: { id, role, label, from, to (Place), snap: { srcM, dstM }, path: { nodeIds, edgeIds }, estimateModelVersion }
   * Returns a mutable Route; engine.js adds the comparison fields (extraMin, headline, ...) and then freezes the trip.
   */
  function build(graph, spec) {
    var nodeIds = spec.path.nodeIds
    var edgeIds = spec.path.edgeIds
    var edges = edgeIds.map(function (id) {
      return graph.edges[id]
    })

    var mappedM = 0
    var mainM = 0
    var minorM = 0
    var minorUnmappedM = 0
    var tagM = { surface: 0, lit: 0, sidewalk: 0 }
    var wNoise = 0
    var wCrowd = 0
    var wGreen = 0
    var exposure = 0
    var byClass = {}
    var parkM = {}
    edges.forEach(function (e) {
      var L = e.lengthM
      mappedM += L
      byClass[e.cls] = (byClass[e.cls] || 0) + L
      if (MAIN[e.cls]) mainM += L
      if (MINOR[e.cls]) {
        minorM += L
        // the compromise note is only honest for stretches where OSM says nothing about surface or lighting
        if (e.tags.surface === null && e.tags.lit === null) minorUnmappedM += L
      }
      if (e.tags.surface !== null) tagM.surface += L
      if (e.tags.lit !== null) tagM.lit += L
      if (e.tags.sidewalk !== null) tagM.sidewalk += L
      wNoise += e.est.noise * L
      wCrowd += e.est.crowd * L
      wGreen += e.est.green * L
      exposure += L * e.est.stim
      if (e.park) parkM[e.park] = (parkM[e.park] || 0) + L
    })

    var startM = Math.round(spec.snap.srcM)
    var endM = Math.round(spec.snap.dstM)
    var distanceM = mappedM + startM + endM
    var durationMinExact = distanceM / Constants.WALK_M_PER_MIN
    var durationMin = Math.max(1, Math.round(durationMinExact))

    var geometry = assemble(graph, spec.from, spec.to, nodeIds, edges)
    var cum = Geo.cumulative(geometry.coords)

    var segments = edges.map(function (e, i) {
      return {
        i0: geometry.nodeAt[i],
        i1: geometry.nodeAt[i + 1],
        edgeId: e.id,
        cls: e.cls,
        name: e.name,
        lengthM: e.lengthM,
        noise: e.est.noise,
        crowd: e.est.crowd,
        green: e.est.green,
        park: e.park,
      }
    })

    // a named park counts as "passes through" when the route spends enough metres AND enough of its length in it
    var parks = Object.keys(parkM)
      .map(function (name) {
        return { name: name, lengthM: parkM[name] }
      })
      .sort(function (a, b) {
        return b.lengthM - a.lengthM || (a.name < b.name ? -1 : 1)
      })
    var top = parks[0]
    var via = top && top.lengthM >= Constants.PARK_VIA_MIN_M && top.lengthM / mappedM >= Constants.PARK_VIA_MIN_SHARE ? top.name : null

    var mainRoadPct = pct(mainM, mappedM)
    var coverage = { surfacePct: pct(tagM.surface, mappedM), lightingPct: pct(tagM.lit, mappedM), sidewalkPct: pct(tagM.sidewalk, mappedM) }
    // Nothing mapped (a zero-length route) means we cannot estimate anything: unknown, never zero.
    var has = mappedM > 0
    var noiseIndex = has ? wNoise / mappedM : null
    var crowdIndex = has ? wCrowd / mappedM : null
    var greenIndex = has ? wGreen / mappedM : null
    var linkNote =
      startM + endM >= Constants.ACCESS_LINK_NOTE_MIN_M
        ? 'Includes about ' + (startM + endM) + ' m of straight-line link between the pin and the nearest mapped street (not a mapped path).'
        : null

    return {
      id: spec.id,
      role: spec.role,
      label: spec.label,
      roleNote: null,
      originId: spec.from.id,
      destinationId: spec.to.id,
      distanceM: distanceM,
      mappedM: mappedM,
      durationMin: durationMin,
      durationMinExact: durationMinExact,
      extraMin: 0,
      extraM: 0,
      mainRoadPct: mainRoadPct,
      via: via,
      parks: parks,
      coords: geometry.coords,
      cumM: cum,
      accessLinks: { startM: startM, endM: endM, totalM: startM + endM, note: linkNote },
      steps: buildSteps(graph, geometry.coords, cum, nodeIds, geometry.nodeAt, edges),
      segments: segments,
      edgeIds: edgeIds.slice(),
      nodeIds: nodeIds.slice(),
      coverage: coverage,
      byClass: byClass,
      minorPathPct: pct(minorM, mappedM),
      minorUnmappedPct: pct(minorUnmappedM, mappedM),
      stats: {
        noiseIndex: noiseIndex,
        crowdIndex: crowdIndex,
        greenIndex: greenIndex,
        stimulation: has ? exposure / (Constants.STIMULATION_UNITS_MAX * mappedM) : null,
        exposure: exposure,
      },
      overlapWithFastestPct: 100,
      eligible: true,
      indicators: Indicators.forRoute({
        durationMin: durationMin,
        distanceM: distanceM,
        startM: startM,
        endM: endM,
        mainRoadPct: mainRoadPct,
        noiseIndex: noiseIndex,
        crowdIndex: crowdIndex,
        greenIndex: greenIndex,
        coverage: coverage,
        estimateModelVersion: graph.meta.estimateModelVersion,
      }),
    }
  }

  var api = { build: build, assemble: assemble, buildSteps: buildSteps }
  Booma.Routes = api
  if (isNode) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
