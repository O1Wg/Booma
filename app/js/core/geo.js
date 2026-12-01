/*
 * Booma core: geometry helpers (pure, no DOM, no clock, no randomness).
 *
 * Coordinates are [lng, lat] pairs in degrees (GeoJSON order) everywhere in the engine, because that is how
 * OpenStreetMap geometry is stored in app/data/graph.js. Distances are metres.
 *
 * The haversine radius (6,371,000 m) and the planar bearing are the same as the project's earlier prototype on
 * purpose: the canonical demo numbers (38 / 42 minutes) were produced with exactly this arithmetic.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})

  var EARTH_RADIUS_M = 6371000

  function rad(deg) {
    return (deg * Math.PI) / 180
  }

  /** Great-circle distance in metres between two [lng, lat] points. */
  function distance(a, b) {
    var dLat = rad(b[1] - a[1])
    var dLng = rad(b[0] - a[0])
    var s = Math.pow(Math.sin(dLat / 2), 2) + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.pow(Math.sin(dLng / 2), 2)
    return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(s))
  }

  /** Length in metres of a polyline of [lng, lat] points. */
  function pathLength(coords) {
    var total = 0
    for (var i = 1; i < coords.length; i++) total += distance(coords[i - 1], coords[i])
    return total
  }

  /** Cumulative distance (metres) at every vertex of a polyline; cum[0] is 0. */
  function cumulative(coords) {
    var cum = [0]
    for (var i = 1; i < coords.length; i++) cum.push(cum[i - 1] + distance(coords[i - 1], coords[i]))
    return cum
  }

  /**
   * Compass bearing in degrees from a to b on a locally flat plane (longitude scaled by cos(latitude)).
   * Good enough for turn detection over tens of metres; it is not a navigation-grade bearing.
   */
  function bearing(a, b) {
    var dx = (b[0] - a[0]) * Math.cos(rad(a[1]))
    var dy = b[1] - a[1]
    return (Math.atan2(dx, dy) * 180) / Math.PI
  }

  /** Signed turn in degrees (-180..180, positive = right) when walking a -> b then b -> c. */
  function turnDegrees(a, b, c) {
    return ((bearing(b, c) - bearing(a, b) + 540) % 360) - 180
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v))
  }

  /**
   * Position after walking d metres along a polyline whose cumulative distances are `cum` (see cumulative()).
   * Returns { lng, lat, index } where index is the vertex the current stretch starts from. d is clamped to the line.
   * Used by the simulated walk; it moves a marker along a drawn route and says nothing about where a person is.
   */
  function pointAt(coords, cum, d) {
    if (coords.length < 2) return { lng: coords[0][0], lat: coords[0][1], index: 0 }
    var dist = clamp(d, 0, cum[cum.length - 1])
    var i = 1
    while (i < coords.length - 1 && cum[i] < dist) i++
    var segLen = cum[i] - cum[i - 1] || 1
    var t = clamp((dist - cum[i - 1]) / segLen, 0, 1)
    return {
      lng: coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t,
      lat: coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t,
      index: i - 1,
    }
  }

  /** The next turn strictly ahead of distance d (with a 4 m grace), and how far away it is; step is null past the last turn. */
  function nextStep(steps, d) {
    for (var i = 0; i < steps.length; i++) {
      if (steps[i].atM > d + 4) return { step: steps[i], distanceTo: steps[i].atM - d }
    }
    return { step: null, distanceTo: 0 }
  }

  /** Round to a fixed number of decimals without leaving binary noise such as 0.30000000000000004. */
  function roundTo(v, decimals) {
    var k = Math.pow(10, decimals)
    return Math.round(v * k) / k
  }

  var api = {
    EARTH_RADIUS_M: EARTH_RADIUS_M,
    distance: distance,
    pathLength: pathLength,
    cumulative: cumulative,
    bearing: bearing,
    turnDegrees: turnDegrees,
    clamp: clamp,
    roundTo: roundTo,
    pointAt: pointAt,
    nextStep: nextStep,
  }

  Booma.Geo = api
  if (typeof module === 'object' && module.exports) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
