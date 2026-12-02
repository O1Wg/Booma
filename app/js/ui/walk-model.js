/*
 * Booma UI: the model behind the SIMULATED walk. Pure logic, no DOM, so Node tests can require() it (UMD-lite).
 *
 * What this is NOT: a position. Nothing here knows where anyone is. A marker is moved along a route that was already
 * drawn, at a fixed, sped-up pace, so a person can see what the comparison was about. Every screen that uses it says
 * "Simulation, not GPS".
 *
 * What it gives the walk screen
 *   - instruction(route, d, destination)   the next turn (or "continue" / "arrived") for a distance d along the route
 *   - buildCues(route)                      sparse environmental notes, derived ONLY from the route's own segments
 *   - cueIndexAt(cues, d)                   which note is current at distance d
 *   - advance(d, dtSeconds, totalM, speed)  one step of the simulated walk
 *   - remaining(route, d)                   metres and (estimated) minutes left
 *   - positionAt / trailTo                  the marker and the part already walked, as [lng, lat]
 *
 * Cues never invent anything. A stretch is a run of consecutive segments of the same kind (a named park, a main road, a
 * service road or footpath) at least MIN_STRETCH_M long. Each cue carries its parts with an evidence status:
 *   the stretch itself is a street fact (OpenStreetMap), the levels are estimates, and what Booma does not know
 *   (surface, lighting) is said as unknown. They are spaced at least SPACING_M apart, so the walk stays uncluttered.
 *   Kinds: a named park, a main road, residential streets, a service road or footpath. Other roads are not described.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var UI = (Booma.UI = Booma.UI || {})
  var isNode = typeof module === 'object' && module.exports
  var Geo = isNode ? require('../core/geo.js') : Booma.Geo
  var Constants = isNode ? require('../core/constants.js') : Booma.Constants
  var Indicators = isNode ? require('../core/indicators.js') : Booma.Indicators
  if (!Geo) throw new Error('Booma.Geo is missing: load js/core/geo.js before js/ui/walk-model.js')
  if (!Constants) throw new Error('Booma.Constants is missing: load js/core/constants.js before js/ui/walk-model.js')
  if (!Indicators) throw new Error('Booma.Indicators is missing: load js/core/indicators.js before js/ui/walk-model.js')

  /* ---------------------------------------------------------------- planning constants (choices for a readable demo, not measurements) */

  /** The whole simulated walk takes about this long at 1x, whatever the route length. */
  var SIM_SECONDS = 40
  var SPEEDS = [1, 2, 4]
  /** A background tab must not make the marker jump: one step never covers more than this many seconds. */
  var MAX_STEP_SECONDS = 1
  /** Shorter runs than this are not worth a note. */
  var MIN_STRETCH_M = 150
  /** At most one note per this many metres (a note per ~500 m on a 2-3 km walk). */
  var SPACING_M = 500
  var MAX_CUES = 5
  /** A note appears this many metres before its stretch begins. */
  var APPROACH_M = 40
  var ARRIVED_WITHIN_M = 1

  var MAIN = {}
  var MINOR = {}
  Constants.MAIN_ROAD_CLASSES.forEach(function (c) {
    MAIN[c] = true
  })
  Constants.MINOR_PATH_CLASSES.forEach(function (c) {
    MINOR[c] = true
  })
  // Residential streets get a note too, otherwise the quieter route would never be explained. Tertiary roads are neither
  // main roads nor residential streets, so they stay silent rather than being described wrongly.
  var RESIDENTIAL = { residential: true, unclassified: true, living_street: true }
  /** Which kind of note wins when two compete for the same stretch of the walk. */
  var PRIORITY = { park: 4, 'main-road': 3, residential: 3, 'minor-path': 2 }

  var TURN_TEXT = {
    left: 'Turn left',
    right: 'Turn right',
    'slight-left': 'Bear left',
    'slight-right': 'Bear right',
    'sharp-left': 'Turn sharp left',
    'sharp-right': 'Turn sharp right',
    uturn: 'Make a U-turn',
  }

  /* ---------------------------------------------------------------- small formatting helpers */

  /** 38 -> "40 m", 1240 -> "1.2 km". Rounded, because a simulated distance has no business being more exact than that. */
  function formatDistance(m) {
    var v = Math.max(0, Number(m) || 0)
    if (v >= 995) return (Math.round(v / 100) / 10).toFixed(1) + ' km' // 995 m rounds to 1000 m, which is better said as 1.0 km
    if (v >= 50) return Math.round(v / 10) * 10 + ' m'
    return Math.max(5, Math.round(v / 5) * 5) + ' m'
  }

  function totalOf(route) {
    return route.cumM[route.cumM.length - 1]
  }

  /* ---------------------------------------------------------------- the next instruction */

  /**
   * The instruction for distance d (metres along the route): a turn from route.steps, "Continue to ...", or "arrived".
   * distanceM is how far away it is; distanceText is the same, rounded, as "in 120 m" (empty once arrived).
   */
  function instruction(route, d, destinationName) {
    var total = totalOf(route)
    var dest = destinationName || 'your destination'
    if (d >= total - ARRIVED_WITHIN_M) {
      return { kind: 'arrived', text: 'You have arrived at ' + dest + '.', distanceM: 0, distanceText: '' }
    }
    var ahead = Geo.nextStep(route.steps || [], d)
    if (ahead.step) {
      var verb = TURN_TEXT[ahead.step.type] || 'Continue'
      var name = ahead.step.name ? ' onto ' + ahead.step.name : ''
      return { kind: 'turn', type: ahead.step.type, text: verb + name, distanceM: ahead.distanceTo, distanceText: 'in ' + formatDistance(ahead.distanceTo) }
    }
    return { kind: 'continue', text: 'Continue to ' + dest, distanceM: total - d, distanceText: 'in ' + formatDistance(total - d) }
  }

  /* ---------------------------------------------------------------- sparse environmental notes */

  var LEVEL_WORD = { low: 'lower', moderate: 'moderate', high: 'higher' }
  function levelWord(index) {
    var band = Indicators.band(index)
    return band ? LEVEL_WORD[band] : null
  }

  function kindOf(segment) {
    if (segment.park) return 'park'
    if (MAIN[segment.cls]) return 'main-road'
    if (MINOR[segment.cls]) return 'minor-path'
    if (RESIDENTIAL[segment.cls]) return 'residential'
    return 'street' // anything else (for example a tertiary road) is not described
  }

  /** Runs of consecutive segments of the same kind (and, for parks, the same park), with length-weighted estimate means. */
  function stretchesOf(route) {
    var out = []
    var last = null
    ;(route.segments || []).forEach(function (s) {
      var kind = kindOf(s)
      var startM = route.cumM[s.i0]
      if (last && last.kind === kind && (kind !== 'park' || last.park === s.park)) {
        last.lengthM += s.lengthM
        last.noiseSum += s.noise * s.lengthM
        last.crowdSum += s.crowd * s.lengthM
        last.greenSum += s.green * s.lengthM
        return
      }
      last = {
        kind: kind,
        park: s.park || null,
        startM: startM,
        lengthM: s.lengthM,
        noiseSum: s.noise * s.lengthM,
        crowdSum: s.crowd * s.lengthM,
        greenSum: s.green * s.lengthM,
      }
      out.push(last)
    })
    return out
  }

  function cuePartsFor(st) {
    var len = st.lengthM || 1
    var about = 'about ' + formatDistance(st.lengthM)
    var noise = levelWord(st.noiseSum / len)
    var crowd = levelWord(st.crowdSum / len)
    var green = levelWord(st.greenSum / len)
    if (st.kind === 'park') {
      var parts = [{ text: 'Through ' + st.park + ' for ' + about + '.', status: 'fact' }]
      if (green) parts.push({ text: 'Estimated greenery here: ' + green + '.', status: 'estimate' })
      return parts
    }
    if (st.kind === 'main-road' || st.kind === 'residential') {
      var levels = []
      if (noise) levels.push('Estimated noise: ' + noise + '.')
      if (crowd) levels.push('Estimated crowds: ' + crowd + '.')
      var lead = st.kind === 'main-road' ? 'Main road ahead for ' : 'Residential streets ahead for '
      var road = [{ text: lead + about + '.', status: 'fact' }]
      if (levels.length) road.push({ text: levels.join(' '), status: 'estimate' })
      return road
    }
    // minor path: what the map says is a fact; what Booma cannot say about it is said as unknown, never guessed
    return [
      { text: 'Service road or footpath ahead for ' + about + '.', status: 'fact' },
      { text: 'Surface and lighting are not verified.', status: 'unknown' },
    ]
  }

  /**
   * The notes for a route, in walking order: [{ id, kind, atM, endM, parts: [{ text, status }] }].
   * Greedy by priority (park, main road, service road or footpath), then by position, keeping SPACING_M between notes.
   */
  function buildCues(route) {
    var candidates = stretchesOf(route).filter(function (s) {
      return s.kind !== 'street' && s.lengthM >= MIN_STRETCH_M
    })
    candidates.sort(function (a, b) {
      return PRIORITY[b.kind] - PRIORITY[a.kind] || a.startM - b.startM
    })
    var chosen = []
    candidates.forEach(function (c) {
      if (chosen.length >= MAX_CUES) return
      var clear = chosen.every(function (o) {
        return Math.abs(o.startM - c.startM) >= SPACING_M
      })
      if (clear) chosen.push(c)
    })
    chosen.sort(function (a, b) {
      return a.startM - b.startM
    })
    return chosen.map(function (c, i) {
      return { id: 'cue-' + i, kind: c.kind, atM: Math.round(c.startM), endM: Math.round(c.startM + c.lengthM), parts: cuePartsFor(c) }
    })
  }

  /** Index of the current note at distance d (the latest one that is due), or -1 before the first. */
  function cueIndexAt(cues, d) {
    var idx = -1
    for (var i = 0; i < cues.length; i++) {
      if (cues[i].atM - APPROACH_M <= d) idx = i
    }
    return idx
  }

  /* ---------------------------------------------------------------- time, progress, position */

  /** One step of the simulated walk: metres after dtSeconds at `speed` times the base pace. Never past the end, never back. */
  function advance(d, dtSeconds, totalM, speed) {
    var dt = Math.min(Math.max(0, Number(dtSeconds) || 0), MAX_STEP_SECONDS)
    var factor = SPEEDS.indexOf(speed) >= 0 ? speed : 1
    return Math.min(totalM, Math.max(0, d) + (totalM / SIM_SECONDS) * factor * dt)
  }

  /** Metres left and the ESTIMATED minutes left at the fixed walking pace (rounded the same way as the route's own time). */
  function remaining(route, d) {
    var m = Math.max(0, totalOf(route) - d)
    return { m: m, minutes: Math.round(m / Constants.WALK_M_PER_MIN) }
  }

  function progressPct(route, d) {
    var total = totalOf(route)
    return total > 0 ? Math.round((Math.min(Math.max(d, 0), total) / total) * 100) : 100
  }

  /** [lng, lat] of the marker after d metres. */
  function positionAt(route, d) {
    var p = Geo.pointAt(route.coords, route.cumM, d)
    return [p.lng, p.lat]
  }

  /** The part of the route already walked, as [[lng, lat], ...], ending at the marker. */
  function trailTo(route, d) {
    var p = Geo.pointAt(route.coords, route.cumM, d)
    return route.coords.slice(0, p.index + 1).concat([[p.lng, p.lat]])
  }

  var api = {
    SIM_SECONDS: SIM_SECONDS,
    SPEEDS: SPEEDS,
    MIN_STRETCH_M: MIN_STRETCH_M,
    SPACING_M: SPACING_M,
    MAX_CUES: MAX_CUES,
    APPROACH_M: APPROACH_M,
    TURN_TEXT: TURN_TEXT,
    formatDistance: formatDistance,
    totalOf: totalOf,
    instruction: instruction,
    stretchesOf: stretchesOf,
    buildCues: buildCues,
    cueIndexAt: cueIndexAt,
    advance: advance,
    remaining: remaining,
    progressPct: progressPct,
    positionAt: positionAt,
    trailTo: trailTo,
  }
  UI.WalkModel = api
  if (isNode) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
