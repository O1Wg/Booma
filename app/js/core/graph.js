/*
 * Booma core: decode app/data/graph.js into a walkable graph and answer "which junction is nearest this pin?".
 *
 * Needs (browser load order): data/graph.js, then geo.js. In Node the data file is require()d automatically.
 *
 * The decoded graph keeps FACTS and ESTIMATES in separate places so nothing downstream can confuse them:
 *
 *   edge.<fact fields>    id, a, b, lengthM, cls, name, park, greenPct, way, tags{}, trees, coords
 *   edge.est              { noise, crowd, green, stim }   ESTIMATES (0-100; stim = noise + crowd, 0-200)
 *
 * edge.tags values are the raw OpenStreetMap strings, or null when OSM has no such tag. null means UNKNOWN,
 * never "none": a street with no lit tag is not a street without lights.
 *
 * Treat everything returned here as read-only. The hot-loop arrays (lenM, stim, adjStart/adjEdge/adjTo) are typed
 * arrays so the exact route search stays fast.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var isNode = typeof module === 'object' && module.exports
  var Geo = isNode ? require('./geo.js') : Booma.Geo
  if (!Geo) throw new Error('Booma.Geo is missing: load js/core/geo.js before graph.js')

  var TAG_KEYS = ['maxspeed', 'lanes', 'surface', 'lit', 'sidewalk']
  var Q = 1e5 // coordinates are stored as integers in 1e-5 degrees

  /** Turn the compact data object (app/data/graph.js) into the runtime graph. */
  function decode(data) {
    if (!data || !data.facts || !data.estimates) {
      throw new Error('Booma.GRAPH_DATA is missing or malformed: load data/graph.js before the engine')
    }
    var f = data.facts
    var cols = f.edges
    var est = data.estimates.edges
    var nodeCount = f.nodes.length / 2
    var edgeCount = cols.a.length

    var nodes = new Array(nodeCount)
    for (var i = 0; i < nodeCount; i++) nodes[i] = [f.nodes[2 * i] / Q, f.nodes[2 * i + 1] / Q]

    // sparse OSM tags -> one column per tag, null where OSM says nothing
    var tagCols = {}
    TAG_KEYS.forEach(function (k) {
      var col = new Array(edgeCount)
      for (var e = 0; e < edgeCount; e++) col[e] = null
      ;(f.tags[k] || []).forEach(function (pair) {
        col[pair[0]] = pair[1]
      })
      tagCols[k] = col
    })
    var treeCol = new Array(edgeCount)
    for (var t = 0; t < edgeCount; t++) treeCol[t] = 0
    ;(f.trees || []).forEach(function (pair) {
      treeCol[pair[0]] = pair[1]
    })

    var lenM = new Float64Array(edgeCount)
    var stim = new Int32Array(edgeCount)
    var edges = new Array(edgeCount)
    for (var id = 0; id < edgeCount; id++) {
      var a = cols.a[id]
      var b = cols.b[id]
      // full polyline a -> b: the end junctions plus the inner shape points (integer deltas from node a)
      var x = f.nodes[2 * a]
      var y = f.nodes[2 * a + 1]
      var coords = [[nodes[a][0], nodes[a][1]]]
      var g = cols.geom[id]
      for (var k = 0; k < g.length; k += 2) {
        x += g[k]
        y += g[k + 1]
        coords.push([x / Q, y / Q])
      }
      coords.push([nodes[b][0], nodes[b][1]])

      var noise = est.noise[id]
      var crowd = est.crowd[id]
      lenM[id] = cols.len[id]
      stim[id] = noise + crowd
      edges[id] = {
        id: id,
        a: a,
        b: b,
        lengthM: cols.len[id],
        cls: f.classes[cols.cls[id]],
        name: f.names[cols.name[id]],
        park: cols.park[id] >= 0 ? f.parks[cols.park[id]] : null,
        greenPct: cols.greenPct[id],
        way: cols.way[id],
        tags: {
          maxspeed: tagCols.maxspeed[id],
          lanes: tagCols.lanes[id],
          surface: tagCols.surface[id],
          lit: tagCols.lit[id],
          sidewalk: tagCols.sidewalk[id],
        },
        trees: treeCol[id],
        coords: coords,
        est: { noise: noise, crowd: crowd, green: est.green[id], stim: noise + crowd },
      }
    }

    // adjacency in compressed-row form; incident edges are listed in edge-id order (same order the earlier prototype used)
    var adjStart = new Int32Array(nodeCount + 1)
    for (var e1 = 0; e1 < edgeCount; e1++) {
      adjStart[cols.a[e1] + 1]++
      adjStart[cols.b[e1] + 1]++
    }
    for (var v = 0; v < nodeCount; v++) adjStart[v + 1] += adjStart[v]
    var fill = adjStart.slice(0, nodeCount)
    var adjEdge = new Int32Array(2 * edgeCount)
    var adjTo = new Int32Array(2 * edgeCount)
    for (var e2 = 0; e2 < edgeCount; e2++) {
      var ea = cols.a[e2]
      var eb = cols.b[e2]
      adjEdge[fill[ea]] = e2
      adjTo[fill[ea]++] = eb
      adjEdge[fill[eb]] = e2
      adjTo[fill[eb]++] = ea
    }

    return {
      meta: data.meta,
      model: data.estimates.model,
      nodeCount: nodeCount,
      edgeCount: edgeCount,
      nodes: nodes,
      edges: edges,
      lenM: lenM,
      stim: stim,
      adjStart: adjStart,
      adjEdge: adjEdge,
      adjTo: adjTo,
    }
  }

  var decoded = null
  /** The walking network of Al Malaz, decoded once on first use. */
  function get() {
    if (!decoded) decoded = decode(isNode ? require('../../data/graph.js') : Booma.GRAPH_DATA)
    return decoded
  }

  /** Nearest junction to a point, with the straight-line distance in metres (first one wins a tie). */
  function nearestNode(graph, lat, lng) {
    var best = 0
    var bestD = Infinity
    var p = [lng, lat]
    for (var i = 0; i < graph.nodeCount; i++) {
      var d = Geo.distance(graph.nodes[i], p)
      if (d < bestD) {
        bestD = d
        best = i
      }
    }
    return { node: best, distM: bestD }
  }

  var api = { decode: decode, get: get, nearestNode: nearestNode }
  Booma.Graph = api
  if (isNode) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
