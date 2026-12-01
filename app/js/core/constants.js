/*
 * Booma core: every planning constant in ONE place (exported as Booma.Engine.CONSTANTS).
 *
 * These are PLANNING DECISIONS, not measured facts. Each one says why it has the value it has, so a reader can
 * argue with the number rather than hunt for it. Tests pin them (tests/engine.test.mjs) so a change is deliberate.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})

  function deepFreeze(o) {
    Object.keys(o).forEach(function (k) {
      if (o[k] && typeof o[k] === 'object') deepFreeze(o[k])
    })
    return Object.freeze(o)
  }

  var CONSTANTS = {
    // ---------------------------------------------------------------- pace
    /** Walking pace: 4.5 km/h = 75 m per minute, the earlier prototype's pace; every minute shown is an ESTIMATE at this pace. */
    WALK_M_PER_MIN: 75,

    // ---------------------------------------------------------------- route search
    /**
     * Longest detour any displayed route may take, as a multiple of the shortest mapped route. 1.30 = at most 30%
     * longer. It stops "quieter" from becoming "absurdly far": the canonical Metro to Zoo trade is about +12%.
     */
    MAX_DETOUR: 1.3,

    /** OSM highway classes counted as "main roads" for the main-road share (a street fact and a proxy, not a measurement). */
    MAIN_ROAD_CLASSES: ['primary', 'secondary', 'trunk'],

    /**
     * Classes for which OSM usually has no surface or lighting detail: service roads, footpaths, tracks. A route that
     * leans on them gets a compromise note, because Booma cannot say what they are like to walk on.
     */
    MINOR_PATH_CLASSES: ['service', 'footway', 'path', 'track', 'pedestrian', 'cycleway', 'corridor'],

    // ---------------------------------------------------------------- stimulation (the search objective)
    /**
     * Stimulation per metre = noise + crowd, each 0-100, so 0-200 (noise and crowd weigh the same; greenery is a
     * separate preference and is NOT part of "quietest"). Exposure = sum of length * stimulation. Integers on purpose:
     * the search compares exposures exactly, with no floating-point ties.
     */
    STIMULATION_UNITS_MAX: 200,

    /**
     * Quietest must lower the MEAN stimulation (exposure / length) by at least this share relative to Fastest, else
     * there is no meaningfully quieter route and Quietest is reported absent. 10% is a modest bar: below it the
     * estimate model's own rounding and class tables make the difference indistinguishable from noise.
     */
    MIN_STIMULATION_REDUCTION: 0.1,

    // ---------------------------------------------------------------- distinctness (never a near-copy to reach three)
    /** Two routes are "the same route" if more than 85% of either one's mapped length is shared with the other. */
    DISTINCT_MAX_OVERLAP: 0.85,
    /** ...and they must also differ in something a reader can see: this many points of main-road share... */
    DISTINCT_MIN_MAIN_ROAD_POINTS: 8,
    /** ...or at least this many exact minutes (75 m) of walking. */
    DISTINCT_MIN_EXACT_MINUTES: 1,

    // ---------------------------------------------------------------- levels shown to people (never raw numbers)
    /** Estimate index (0-100) bands: below 35 = low, 35 to 59 = moderate, 60 and above = high. */
    LEVEL_MODERATE_FROM: 35,
    LEVEL_HIGH_FROM: 60,
    /** Meter steps = round(index / 20) clamped to 1..5, so a 5-step meter has 20-point steps. */
    METER_STEP_POINTS: 20,

    // ---------------------------------------------------------------- preferences and recommendation
    /**
     * Scores (0..1) within this band are a tie, and a tie goes to the SHORTER route. 0.05 = five hundredths of the
     * best-to-worst spread: anything closer is not a difference worth sending someone on a longer walk for.
     */
    TIE_BAND: 0.05,
    /**
     * Smallest best-to-worst spread, in estimate-index points, that counts as a difference between routes for a
     * preference. Below it Booma says "about the same" instead of inventing a winner. One meter step is 20 points;
     * 6 is under a third of a step, well above rounding error.
     */
    MEANINGFUL_DIFF: { crowd: 6, noise: 6, greenery: 6 },
    /** A route whose score is at least this share of the best counts as "good" (still not "best"). */
    FIT_GOOD_FROM: 0.5,

    // ---------------------------------------------------------------- explanation thresholds
    /** Main-road share must move by this many points before a headline says "less/more main-road exposure". */
    MEANINGFUL_MAIN_ROAD_POINTS: 8,
    /** Mention service roads / footpaths / tracks as a compromise when at least this share of the route is on them with no surface or lighting mapped. */
    MINOR_PATH_NOTE_MIN_PCT: 10,
    /** Mention the straight-line pin links when they total at least this many metres. */
    ACCESS_LINK_NOTE_MIN_M: 5,
    /** A named park counts as "passes through" when the route spends at least this long in it AND at least this share of its length (the earlier prototype's rule). */
    PARK_VIA_MIN_M: 150,
    PARK_VIA_MIN_SHARE: 0.2,

    // ---------------------------------------------------------------- turn instructions (ported from the earlier prototype)
    TURN: {
      /** Look this far (metres) before and after a junction to measure the bend, not just the neighbouring vertex. */
      LOOK_M: 10,
      /** A bend at a real junction (3+ streets) is announced from this many degrees; a bend inside one street needs more. */
      MIN_DEG_AT_JUNCTION: 22,
      MIN_DEG_IN_STREET: 50,
      /** 55 degrees and below is "slight", above 125 "sharp", above 165 a U-turn. */
      SLIGHT_MAX_DEG: 55,
      SHARP_MIN_DEG: 125,
      UTURN_MIN_DEG: 165,
      /** Do not announce two turns closer than this many metres. */
      MIN_SPACING_M: 35,
    },
  }

  var api = deepFreeze(CONSTANTS)
  Booma.Constants = api
  if (typeof module === 'object' && module.exports) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
