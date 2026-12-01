/*
 * Booma core: choose which routes on the Pareto frontier become Fastest, Balanced and Quietest.
 *
 * The labels are RELATIVE choices among the supported demo alternatives, not guarantees (brief section 4):
 *
 *   Fastest    the shortest mapped route (ties: the one with less estimated stimulation).
 *   Quietest   among frontier routes that (a) cut mean estimated stimulation by at least MIN_STIMULATION_REDUCTION
 *              relative to Fastest and (b) are DISTINCT from Fastest, the one minimising
 *                  exposure / exposure_fastest + length / length_fastest
 *              i.e. extra distance and extra quiet are weighed equally, with no tunable weight. The rule was picked
 *              for being parameter-free and was then checked against the original demo, which it reproduces:
 *              Metro to Zoo, 38 min / 83% main roads (Fastest) against 42 min / 37% (Quietest).
 *   Balanced   a frontier route strictly between Fastest and Quietest in length, DISTINCT from both, closest to the
 *              middle of the trade-off: half the extra distance AND half the exposure reduction, measured in the
 *              normalised (length, exposure) plane where Fastest is (0, 0) and Quietest is (1, 1).
 *
 * A role that cannot be filled honestly is reported ABSENT with a code; the caller never pads the list with a
 * duplicate to reach three routes.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var isNode = typeof module === 'object' && module.exports
  var Constants = isNode ? require('./constants.js') : Booma.Constants
  var Frontier = isNode ? require('./frontier.js') : Booma.Frontier
  if (!Constants) throw new Error('Booma.Constants is missing: load js/core/constants.js before roles.js')
  if (!Frontier) throw new Error('Booma.Frontier is missing: load js/core/frontier.js before roles.js')

  var ABSENT = {
    NOT_QUIETER: 'not-meaningfully-quieter',
    NO_DISTINCT: 'no-distinct-route',
  }

  /** Summary numbers for one frontier route: main-road share (rounded, as displayed) and mean stimulation (0..1). */
  function describe(graph, route) {
    var main = {}
    Constants.MAIN_ROAD_CLASSES.forEach(function (c) {
      main[c] = true
    })
    var mainLen = 0
    route.edgeIds.forEach(function (id) {
      if (main[graph.edges[id].cls]) mainLen += graph.lenM[id]
    })
    return {
      mainPct: route.lenM ? Math.round((100 * mainLen) / route.lenM) : 0,
      meanStim: route.lenM ? route.exposure / (Constants.STIMULATION_UNITS_MAX * route.lenM) : 0,
    }
  }

  /**
   * Two routes are distinct when they do not share more than DISTINCT_MAX_OVERLAP of either one's length AND a reader
   * can see a difference: main-road share by DISTINCT_MIN_MAIN_ROAD_POINTS, or walking time by a whole exact minute.
   */
  function isDistinct(graph, a, b, da, db) {
    var overlap = Math.max(Frontier.overlapShare(graph, a.edgeIds, b.edgeIds), Frontier.overlapShare(graph, b.edgeIds, a.edgeIds))
    if (overlap > Constants.DISTINCT_MAX_OVERLAP) return false
    var mainGap = Math.abs(da.mainPct - db.mainPct)
    var metreGap = Math.abs(a.lenM - b.lenM)
    return mainGap >= Constants.DISTINCT_MIN_MAIN_ROAD_POINTS || metreGap >= Constants.DISTINCT_MIN_EXACT_MINUTES * Constants.WALK_M_PER_MIN
  }

  /**
   * frontier: the result of Frontier.search (routes ordered by increasing length).
   * Returns { fastest, quietest, balanced, absent } where the first three are frontier routes (or null) and
   * absent is [{ role, code }] for each role that could not be filled.
   */
  function assign(graph, frontier) {
    var routes = frontier.routes
    var info = routes.map(function (r) {
      return describe(graph, r)
    })
    var fastest = routes[0]
    var out = { fastest: fastest, quietest: null, balanced: null, absent: [] }

    // ---- Quietest: best equal-weight trade, among routes that are meaningfully quieter AND distinct ----
    var qi = -1
    var best = Infinity
    if (fastest.exposure > 0) {
      for (var i = 1; i < routes.length; i++) {
        var reduction = 1 - info[i].meanStim / info[0].meanStim
        // the bar is inclusive; the epsilon keeps "exactly 10% lower" from failing on binary rounding (0.0999999...)
        if (reduction < Constants.MIN_STIMULATION_REDUCTION - 1e-9) continue
        if (!isDistinct(graph, fastest, routes[i], info[0], info[i])) continue
        var cost = routes[i].exposure / fastest.exposure + routes[i].lenM / fastest.lenM
        if (cost < best) {
          best = cost
          qi = i
        }
      }
    }
    if (qi < 0) {
      out.absent.push({ role: 'quietest', code: ABSENT.NOT_QUIETER })
      out.absent.push({ role: 'balanced', code: ABSENT.NO_DISTINCT, because: 'no-quietest' })
      return out
    }
    out.quietest = routes[qi]

    // ---- Balanced: strictly between, distinct from both, nearest the middle of the normalised trade-off ----
    var spanLen = routes[qi].lenM - fastest.lenM
    var spanExp = fastest.exposure - routes[qi].exposure
    var bi = -1
    var nearest = Infinity
    for (var j = 1; j < qi; j++) {
      if (!(routes[j].lenM > fastest.lenM && routes[j].lenM < routes[qi].lenM)) continue
      if (!isDistinct(graph, fastest, routes[j], info[0], info[j])) continue
      if (!isDistinct(graph, routes[j], routes[qi], info[j], info[qi])) continue
      var x = (routes[j].lenM - fastest.lenM) / spanLen // share of the extra distance
      var y = (fastest.exposure - routes[j].exposure) / spanExp // share of the exposure reduction
      var d = Math.sqrt(Math.pow(x - 0.5, 2) + Math.pow(y - 0.5, 2))
      if (d < nearest) {
        nearest = d
        bi = j
      }
    }
    if (bi >= 0) out.balanced = routes[bi]
    else out.absent.push({ role: 'balanced', code: ABSENT.NO_DISTINCT, because: 'no-middle' })
    return out
  }

  var api = { ABSENT: ABSENT, assign: assign, isDistinct: isDistinct, describe: describe }
  Booma.Roles = api
  if (isNode) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
