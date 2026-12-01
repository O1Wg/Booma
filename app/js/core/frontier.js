/*
 * Booma core: the exact route search.
 *
 * WHY NOT A WEIGHTED SUM? The earlier prototype blended length, noise, crowd and greenery into one cost and ran A*. That can only
 * ever return routes on the CONVEX hull of the trade-off, so for the demo trip every blend collapsed onto the Fastest
 * or the "peaceful" route and no genuine middle route existed in its output, even though the street network has
 * several. This module instead enumerates the exact Pareto frontier of two additive criteria:
 *
 *   length      metres of mapped street                       (what extra walking costs)
 *   exposure    sum over segments of length * (noise + crowd)  (how much estimated stimulation the walk soaks up)
 *
 * A route is on the frontier when no other route is at least as short AND at least as quiet. Every frontier route is
 * a defensible answer to some trade-off between the two; choosing among them is roles.js's job, not this file's.
 *
 * ALGORITHM: bi-criteria label-setting (Martins 1984). Labels are settled in lexicographic order of (length,
 * exposure), which makes dominance a one-number test per junction: a label survives only if its exposure is below
 * every earlier label at that junction. Two Dijkstra runs from the destination give admissible bounds:
 *   - shortest remaining length  -> prune anything that cannot finish within the detour cap
 *   - least remaining exposure   -> prune anything that cannot beat the best exposure already found at the destination
 * All quantities are integers (metres, and metres * stimulation points), so comparisons are exact and the output is
 * deterministic: no floating-point ties, no randomness, no clock.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})

  /** Minimal binary min-heap of integer ids ordered by a caller-supplied compare(a, b) (negative = a first). */
  function IdHeap(compare) {
    this.items = []
    this.compare = compare
  }
  IdHeap.prototype.push = function (id) {
    var h = this.items
    var compare = this.compare
    var i = h.length
    h.push(id)
    while (i > 0) {
      var p = (i - 1) >> 1
      if (compare(id, h[p]) >= 0) break
      h[i] = h[p]
      i = p
    }
    h[i] = id
  }
  IdHeap.prototype.pop = function () {
    var h = this.items
    var compare = this.compare
    var top = h[0]
    var last = h.pop()
    if (h.length) {
      var i = 0
      for (;;) {
        var l = 2 * i + 1
        if (l >= h.length) break
        var r = l + 1
        var m = r < h.length && compare(h[r], h[l]) < 0 ? r : l
        if (compare(h[m], last) >= 0) break
        h[i] = h[m]
        i = m
      }
      h[i] = last
    }
    return top
  }
  Object.defineProperty(IdHeap.prototype, 'size', {
    get: function () {
      return this.items.length
    },
  })

  /** Single-source shortest distances over the undirected graph for any non-negative per-edge cost array. */
  function dijkstra(graph, source, cost) {
    var dist = new Float64Array(graph.nodeCount).fill(Infinity)
    var done = new Uint8Array(graph.nodeCount)
    // A junction can be queued several times at different distances; each queue entry has its own id, and stale
    // entries are skipped through `done` when they surface.
    var entryKey = []
    var entryNode = []
    var heap = new IdHeap(function (a, b) {
      return entryKey[a] - entryKey[b] || a - b
    })
    var queue = function (node, key) {
      entryKey.push(key)
      entryNode.push(node)
      heap.push(entryKey.length - 1)
    }
    dist[source] = 0
    queue(source, 0)
    while (heap.size) {
      var u = entryNode[heap.pop()]
      if (done[u]) continue
      done[u] = 1
      for (var p = graph.adjStart[u]; p < graph.adjStart[u + 1]; p++) {
        var to = graph.adjTo[p]
        if (done[to]) continue
        var nd = dist[u] + cost[graph.adjEdge[p]]
        if (nd < dist[to]) {
          dist[to] = nd
          queue(to, nd)
        }
      }
    }
    return dist
  }

  /** exposure of each edge = length * stimulation (integers) */
  function exposureCosts(graph) {
    var cost = new Float64Array(graph.edgeCount)
    for (var e = 0; e < graph.edgeCount; e++) cost[e] = graph.lenM[e] * graph.stim[e]
    return cost
  }

  /**
   * Exact Pareto frontier of (length, exposure) between two junctions, within `maxDetour` x the shortest length.
   * Returns null when the destination cannot be reached. Otherwise:
   *   { fastestLenM, capM, routes: [{ lenM, exposure, edgeIds, nodeIds }], stats }
   * `routes` is ordered by increasing length; length strictly increases and exposure strictly decreases along it.
   * routes[0] is the shortest route (ties broken toward lower exposure).
   */
  function search(graph, src, dst, maxDetour) {
    var lenM = graph.lenM
    var expE = exposureCosts(graph)
    var dLen = dijkstra(graph, dst, lenM) // graph is undirected: distances to dst
    var fastestLenM = dLen[src]
    if (!isFinite(fastestLenM)) return null
    var capM = fastestLenM * maxDetour
    var dExp = dijkstra(graph, dst, expE)

    // label storage (struct of arrays); a label id doubles as its creation order and is the final tie-break
    var nodeOf = []
    var lenOf = []
    var expOf = []
    var prevOf = []
    var edgeOf = []
    var newLabel = function (node, len, exp, prev, edge) {
      nodeOf.push(node)
      lenOf.push(len)
      expOf.push(exp)
      prevOf.push(prev)
      edgeOf.push(edge)
      return nodeOf.length - 1
    }
    var heap = new IdHeap(function (a, b) {
      return lenOf[a] - lenOf[b] || expOf[a] - expOf[b] || a - b
    })
    var minExp = new Float64Array(graph.nodeCount).fill(Infinity) // best exposure among SETTLED labels per junction
    var finals = []
    var settled = 0

    heap.push(newLabel(src, 0, 0, -1, -1))
    while (heap.size) {
      var L = heap.pop()
      var v = nodeOf[L]
      if (expOf[L] >= minExp[v]) continue // an earlier label is at least as short and at least as quiet
      minExp[v] = expOf[L]
      settled++
      if (v === dst) {
        finals.push(L)
        continue
      }
      for (var p = graph.adjStart[v]; p < graph.adjStart[v + 1]; p++) {
        var e = graph.adjEdge[p]
        var to = graph.adjTo[p]
        var len2 = lenOf[L] + lenM[e]
        if (len2 + dLen[to] > capM) continue // cannot finish within the detour cap
        var exp2 = expOf[L] + expE[e]
        if (exp2 >= minExp[to]) continue // dominated at the next junction
        if (exp2 + dExp[to] >= minExp[dst]) continue // cannot beat a route already found
        heap.push(newLabel(to, len2, exp2, L, e))
      }
    }

    var routes = finals.map(function (label) {
      var edgeIds = []
      var nodeIds = [nodeOf[label]]
      for (var x = label; prevOf[x] >= 0; x = prevOf[x]) {
        edgeIds.push(edgeOf[x])
        nodeIds.push(nodeOf[prevOf[x]])
      }
      return { lenM: lenOf[label], exposure: expOf[label], edgeIds: edgeIds.reverse(), nodeIds: nodeIds.reverse() }
    })
    return { fastestLenM: fastestLenM, capM: capM, routes: routes, stats: { labels: nodeOf.length, settled: settled } }
  }

  /**
   * Metres of route A that run along segments also used by route B. Overlap is directional: a short route can sit
   * entirely inside a long one (overlap 1.0 one way, small the other way).
   */
  function sharedLengthM(graph, edgeIdsA, edgeIdsB) {
    var inB = {}
    edgeIdsB.forEach(function (id) {
      inB[id] = true
    })
    var shared = 0
    edgeIdsA.forEach(function (id) {
      if (inB[id]) shared += graph.lenM[id]
    })
    return shared
  }

  /** Share (0..1) of route A's mapped length that is also on route B. */
  function overlapShare(graph, edgeIdsA, edgeIdsB) {
    var total = 0
    edgeIdsA.forEach(function (id) {
      total += graph.lenM[id]
    })
    return total ? sharedLengthM(graph, edgeIdsA, edgeIdsB) / total : 1
  }

  var api = {
    IdHeap: IdHeap,
    dijkstra: dijkstra,
    exposureCosts: exposureCosts,
    search: search,
    sharedLengthM: sharedLengthM,
    overlapShare: overlapShare,
  }
  Booma.Frontier = api
  if (typeof module === 'object' && module.exports) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
