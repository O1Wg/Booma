/*
 * Booma core: the public engine. This is the only file the UI needs to know about.
 *
 *   Booma.Engine.places                          { all, origins, destinations, byId, district }
 *   Booma.Engine.planTrip(originId, destId)      -> Trip   (pure and memoised)
 *   Booma.Engine.evaluate(trip, prefs)           -> Evaluation (pure)
 *   Booma.Engine.CONSTANTS / STATUS / PREFERENCES / SENTENCES
 *   Booma.Engine.getGraph()                      decoded street network (for the map), read-only
 *   Booma.Engine.dataInfo()                      source, attribution, snapshot date, model versions, counts
 *
 * Shapes are documented in docs/ARCHITECTURE.md section 5. Trips and evaluations are deeply frozen: copy before
 * you sort or edit anything.
 *
 * BROWSER LOAD ORDER (classic scripts, paths relative to app/index.html). tests/engine-umd.test.mjs loads exactly this
 * list in a simulated browser global, so keep the two in step:
 *
 *   data/graph.js           js/core/constants.js     js/core/geo.js          js/core/places.js
 *   js/core/graph.js        js/core/frontier.js      js/core/indicators.js   js/core/roles.js
 *   js/core/routes.js       js/core/explain.js       js/core/recommend.js    js/core/engine.js
 *
 * A module whose dependency has not loaded yet throws an error naming the missing file.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var isNode = typeof module === 'object' && module.exports
  function need(name, file) {
    var dep = isNode ? require('./' + file) : Booma[name]
    if (!dep) throw new Error('Booma.' + name + ' is missing: load js/core/' + file + ' before engine.js')
    return dep
  }
  var Constants = need('Constants', 'constants.js')
  var Places = need('Places', 'places.js')
  var Graph = need('Graph', 'graph.js')
  var Frontier = need('Frontier', 'frontier.js')
  var Indicators = need('Indicators', 'indicators.js')
  var Roles = need('Roles', 'roles.js')
  var Routes = need('Routes', 'routes.js')
  var Explain = need('Explain', 'explain.js')
  var Recommend = need('Recommend', 'recommend.js')

  function deepFreeze(o) {
    Object.keys(o).forEach(function (k) {
      if (o[k] && typeof o[k] === 'object') deepFreeze(o[k])
    })
    return Object.freeze(o)
  }

  var ROLE_ORDER = ['fastest', 'balanced', 'quietest']
  var ROLE_LABEL = { fastest: 'Fastest', balanced: 'Balanced', quietest: 'Quietest' }

  function hasOwn(o, k) {
    return Object.prototype.hasOwnProperty.call(o, k)
  }
  function failure(code, message) {
    return deepFreeze({ ok: false, error: { code: code, message: message } })
  }

  var memo = Object.create(null)

  /** Compute a trip once; planTrip memoises the result. */
  function compute(from, to) {
    var graph = Graph.get()
    var a = Graph.nearestNode(graph, from.lat, from.lng)
    var b = Graph.nearestNode(graph, to.lat, to.lng)
    if (a.node === b.node) {
      // both pins hang off the same junction: there is no walk along mapped streets to compare
      return failure('too-close', from.name + ' and ' + to.name + ' are too close together to compare walking routes.')
    }
    var frontier = Frontier.search(graph, a.node, b.node, Constants.MAX_DETOUR)
    if (!frontier) {
      return failure('no-path', 'No walking route between ' + from.name + ' and ' + to.name + ' exists in the mapped streets.')
    }
    var picked = Roles.assign(graph, frontier)

    var routes = []
    ROLE_ORDER.forEach(function (role) {
      var path = picked[role]
      if (!path) return
      routes.push(
        Routes.build(graph, {
          id: from.id + '__' + to.id + '__' + role,
          role: role,
          label: ROLE_LABEL[role],
          from: from,
          to: to,
          snap: { srcM: a.distM, dstM: b.distM },
          path: path,
        }),
      )
    })

    // comparison fields need the Fastest route (always first), then the words need every route
    var fastest = routes[0]
    routes.forEach(function (r) {
      r.extraMin = r.durationMin - fastest.durationMin
      r.extraM = r.distanceM - fastest.distanceM
      r.overlapWithFastestPct = Math.round(100 * Frontier.overlapShare(graph, r.edgeIds, fastest.edgeIds))
    })
    routes.forEach(function (r) {
      r.headline = Explain.routeHeadline(r, routes)
      r.roleNote = Explain.roleNote(r, routes)
    })

    var absent = picked.absent.map(function (entry) {
      return { role: entry.role, label: ROLE_LABEL[entry.role], code: entry.code, message: Explain.absentMessage(entry) }
    })

    return deepFreeze({
      ok: true,
      originId: from.id,
      destinationId: to.id,
      from: from,
      to: to,
      routes: routes,
      absent: absent,
      headline: Explain.tripHeadline(routes.length),
      model: {
        search: 'exact bi-criteria search on length and estimated stimulation (noise + crowd)',
        detourCap: Constants.MAX_DETOUR,
        paceMPerMin: Constants.WALK_M_PER_MIN,
        frontierSize: frontier.routes.length,
        fastestMappedM: frontier.fastestLenM,
        snapshotDate: graph.meta.snapshotDate,
        source: graph.meta.source,
        estimateModelVersion: graph.meta.estimateModelVersion,
      },
    })
  }

  /** Plan a supported journey. Never throws for bad input: returns { ok: false, error: { code, message } }. */
  function planTrip(originId, destinationId) {
    if (typeof originId !== 'string' || typeof destinationId !== 'string') {
      return failure('unknown-place', 'Choose a starting point and a destination.')
    }
    if (!hasOwn(Places.byId, originId) || !hasOwn(Places.byId, destinationId)) {
      return failure('unknown-place', 'Booma does not know that place. Choose one of the supported places.')
    }
    var from = Places.byId[originId]
    var to = Places.byId[destinationId]
    if (from.id === to.id) return failure('same-place', 'The start and the destination are the same place.')
    if (from.role !== 'origin' || to.role !== 'destination') {
      return failure('unsupported-pair', 'This prototype only plans walks from a metro station to a nearby destination.')
    }
    var key = from.id + '>' + to.id
    if (!memo[key]) memo[key] = compute(from, to)
    return memo[key]
  }

  function dataInfo() {
    var m = Graph.get().meta
    return {
      source: m.source,
      attribution: m.attribution,
      snapshotDate: m.snapshotDate,
      osmBaseTimestamp: m.osmBaseTimestamp,
      bbox: m.bbox,
      builderVersion: m.builderVersion,
      estimateModelVersion: m.estimateModelVersion,
      counts: m.counts,
    }
  }

  var api = {
    places: Places,
    planTrip: planTrip,
    evaluate: Recommend.evaluate,
    CONSTANTS: Constants,
    STATUS: Indicators.STATUS,
    SENTENCES: Indicators.SENTENCES,
    PREFERENCES: Recommend.PREFERENCES,
    ROLES: ROLE_ORDER,
    getGraph: Graph.get,
    dataInfo: dataInfo,
  }
  Booma.Engine = api
  if (isNode) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
