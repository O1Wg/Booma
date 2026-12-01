/*
 * Booma core: the evidence taxonomy and the indicator builders.
 *
 * Every number or sentence that can influence a decision carries one of five evidence statuses. The UI shows the
 * label next to the value; the engine never lets an unknown behave like a zero (docs/ARCHITECTURE.md section 3).
 *
 *   fact         read from OpenStreetMap geometry/tags (cached snapshot). Not checked on the ground by Booma.
 *   estimate     produced by a Booma prototype rule from street facts. Not measured.
 *   observed     a manual field observation with date, time and place. NONE have been collected.
 *   unknown      nothing collected. Never counted as zero or as good news, never presented as a guarantee.
 *   unavailable  no defensible data source exists in this prototype (shade).
 *
 * Estimate indicators (crowd, noise, greenery) carry an internal 0-100 index in `value` so the recommender can
 * compare routes. That number is NOT for display: people see `display` (Low / Moderate / High), `level` and the
 * 5-step `steps` meter. Never as a sound level in units, a head-count or a score.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var isNode = typeof module === 'object' && module.exports
  var Constants = isNode ? require('./constants.js') : Booma.Constants
  var Geo = isNode ? require('./geo.js') : Booma.Geo
  if (!Constants) throw new Error('Booma.Constants is missing: load js/core/constants.js before indicators.js')
  if (!Geo) throw new Error('Booma.Geo is missing: load js/core/geo.js before indicators.js')

  function deepFreeze(o) {
    Object.keys(o).forEach(function (k) {
      if (o[k] && typeof o[k] === 'object') deepFreeze(o[k])
    })
    return Object.freeze(o)
  }

  var STATUS = deepFreeze({
    fact: {
      id: 'fact',
      label: 'Street fact',
      blurb: 'Read from OpenStreetMap geometry and tags (cached snapshot). Not checked on the ground by Booma.',
    },
    estimate: {
      id: 'estimate',
      label: 'Estimate',
      blurb: 'Produced by a Booma prototype rule from street facts. Simulated, not measured.',
    },
    observed: {
      id: 'observed',
      label: 'Observed',
      blurb: 'A manual field observation with date, time and place. None have been collected yet.',
    },
    unknown: {
      id: 'unknown',
      label: 'Unknown',
      blurb: 'Nothing has been collected. Unknown is never counted as zero or as good news, and never presented as a guarantee.',
    },
    unavailable: {
      id: 'unavailable',
      label: 'Unavailable',
      blurb: 'No defensible data source exists for this in the prototype.',
    },
  })

  /** Sentences the product promises to show, word for word (docs/ARCHITECTURE.md section 5.6). */
  var SENTENCES = deepFreeze({
    safetyAccess:
      'Not verified. Booma leaves out segments that OpenStreetMap marks as no-foot or private. It has no data on pavements, crossings, lighting, kerbs or traffic, so it cannot say a route is safe or step-free.',
    crowdNoise: 'Estimated from road type and nearby busy places. Not measured.',
    greenery: 'Estimated from mapped green areas, path type and approximate park outlines. Not measured.',
    quietest: 'Lowest estimated stimulation among the routes shown \u2014 not a guarantee.',
    shade: 'No defensible shade data exists in this prototype, so Booma does not estimate shade.',
    observed: 'No field observations yet. Crowd and noise levels are simulated, not observed.',
    mainRoad:
      'Share of the mapped route on OpenStreetMap primary, secondary or trunk roads. A proxy for traffic exposure, not a measurement of noise or crowds.',
    coverage:
      'Share of the route where OpenStreetMap records this detail. Unmapped does not mean absent: it means Booma does not know.',
  })

  var LEVEL_WORD = { low: 'Low', moderate: 'Moderate', high: 'High' }

  /** low / moderate / high for a 0-100 estimate index; null when there is no index (unknown stays unknown). */
  function band(index) {
    if (index === null || index === undefined || !isFinite(index)) return null
    if (index >= Constants.LEVEL_HIGH_FROM) return 'high'
    if (index >= Constants.LEVEL_MODERATE_FROM) return 'moderate'
    return 'low'
  }

  /** 1..5 meter steps for a 0-100 estimate index; null when there is no index. */
  function meterSteps(index) {
    if (index === null || index === undefined || !isFinite(index)) return null
    return Geo.clamp(Math.round(index / Constants.METER_STEP_POINTS), 1, 5)
  }

  function formatDistance(m) {
    return m < 1000 ? m + ' m' : (m / 1000).toFixed(1) + ' km'
  }

  function base(id, label, status, source) {
    return {
      id: id,
      label: label,
      status: status,
      value: null,
      unit: null,
      level: null,
      steps: null,
      better: null,
      display: '',
      detail: '',
      source: source,
    }
  }

  /**
   * An estimate indicator on a 0-100 index (crowd, noise, greenery). index null/NaN means we could not estimate it:
   * the result is an UNKNOWN indicator with no value, level or steps, never a zero.
   * better: 'lower' (crowd, noise) or 'higher' (greenery) says which direction is good for the matching preference.
   */
  function levelIndicator(spec) {
    var hasIndex = spec.index !== null && spec.index !== undefined && isFinite(spec.index)
    var ind = base(spec.id, spec.label, hasIndex ? 'estimate' : 'unknown', spec.source)
    ind.better = spec.better
    ind.detail = spec.detail
    if (!hasIndex) {
      ind.display = 'Unknown'
      return ind
    }
    var index = Math.round(spec.index)
    ind.value = index
    ind.level = band(index)
    ind.steps = meterSteps(index)
    ind.display = LEVEL_WORD[ind.level]
    return ind
  }

  /** The whole indicator set for one route. `r` carries the route's measured aggregates (see routes.js). */
  function forRoute(r) {
    var model = 'Booma estimate model ' + r.estimateModelVersion
    var out = {}

    var time = base('time', 'Walking time', 'estimate', 'Booma pace rule (4.5 km/h) applied to mapped street length')
    time.value = r.durationMin
    time.unit = 'min'
    time.better = 'lower'
    time.display = r.durationMin + ' min'
    time.detail = 'Estimated at a fixed pace of 4.5 km/h (75 m a minute). Real walking speed varies.'
    out.time = time

    var distance = base('distance', 'Distance', 'fact', 'OpenStreetMap street geometry (cached snapshot)')
    distance.value = r.distanceM
    distance.unit = 'm'
    distance.better = 'lower'
    distance.display = formatDistance(r.distanceM)
    distance.detail =
      'Length of the mapped streets on this route' +
      (r.startM + r.endM >= Constants.ACCESS_LINK_NOTE_MIN_M
        ? ', plus about ' + (r.startM + r.endM) + ' m of straight-line link from the pins to the nearest mapped street (not a mapped path).'
        : '.')
    out.distance = distance

    var main = base('mainRoad', 'Main roads', 'fact', 'OpenStreetMap highway tags (cached snapshot)')
    main.value = r.mainRoadPct
    main.unit = '%'
    main.better = 'lower'
    main.display = r.mainRoadPct + '%'
    main.detail = SENTENCES.mainRoad
    out.mainRoad = main

    out.crowd = levelIndicator({
      id: 'crowd',
      label: 'Crowds',
      index: r.crowdIndex,
      better: 'lower',
      source: model,
      detail: SENTENCES.crowdNoise,
    })
    out.noise = levelIndicator({
      id: 'noise',
      label: 'Noise',
      index: r.noiseIndex,
      better: 'lower',
      source: model,
      detail: SENTENCES.crowdNoise,
    })
    out.greenery = levelIndicator({
      id: 'greenery',
      label: 'Greenery',
      index: r.greenIndex,
      better: 'higher',
      source: model,
      detail: SENTENCES.greenery,
    })

    var shade = base('shade', 'Shade', 'unavailable', 'No data source')
    shade.display = 'Unavailable'
    shade.detail = SENTENCES.shade
    out.shade = shade

    var safety = base('safety', 'Safety', 'unknown', 'Nothing collected')
    safety.display = 'Not verified'
    safety.detail = SENTENCES.safetyAccess
    out.safety = safety

    var access = base('access', 'Step-free access', 'unknown', 'Nothing collected')
    access.display = 'Not verified'
    access.detail = SENTENCES.safetyAccess
    out.access = access

    var observed = base('observed', 'Field observations', 'unknown', 'Nothing collected')
    observed.display = 'None yet'
    observed.detail = SENTENCES.observed
    out.observed = observed

    var cov = base('coverage', 'Mapped detail', 'fact', 'OpenStreetMap tags (cached snapshot)')
    cov.display = 'Surface ' + r.coverage.surfacePct + '%, lighting ' + r.coverage.lightingPct + '%, sidewalks ' + r.coverage.sidewalkPct + '% mapped'
    cov.detail = SENTENCES.coverage
    cov.parts = [
      { id: 'surface', label: 'Surface', value: r.coverage.surfacePct, unit: '%', display: 'Surface mapped for ' + r.coverage.surfacePct + '% of the route' },
      { id: 'lighting', label: 'Lighting', value: r.coverage.lightingPct, unit: '%', display: 'Lighting mapped for ' + r.coverage.lightingPct + '% of the route' },
      { id: 'sidewalk', label: 'Sidewalks', value: r.coverage.sidewalkPct, unit: '%', display: 'Sidewalks mapped for ' + r.coverage.sidewalkPct + '% of the route' },
    ]
    out.coverage = cov

    return out
  }

  var api = {
    STATUS: STATUS,
    SENTENCES: SENTENCES,
    LEVEL_WORD: LEVEL_WORD,
    band: band,
    meterSteps: meterSteps,
    formatDistance: formatDistance,
    levelIndicator: levelIndicator,
    forRoute: forRoute,
  }
  Booma.Indicators = api
  if (isNode) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
