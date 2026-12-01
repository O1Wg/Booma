/*
 * Booma core: the words. Every sentence the engine writes about a route lives here so the copy rules in
 * docs/ARCHITECTURE.md section 7 can be checked in one place (and are, by tests/engine-text.test.mjs).
 *
 * Voice: about 80% quiet intelligence, 20% urban confidence. Short, observant, direct. Numbers up to ten are spelled
 * out ("Four extra minutes."). Estimates are always called estimates. Nothing here ever puts a percentage on noise or
 * crowds, claims a route is safe, or implies up-to-the-minute data, satellite positioning, field observation or user
 * testing. tests/engine-text.test.mjs holds the exact list of banned words and checks every generated sentence.
 *
 * Functions are pure: the same route data gives the same sentence.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var isNode = typeof module === 'object' && module.exports
  var Constants = isNode ? require('./constants.js') : Booma.Constants
  var Indicators = isNode ? require('./indicators.js') : Booma.Indicators
  if (!Constants) throw new Error('Booma.Constants is missing: load js/core/constants.js before explain.js')
  if (!Indicators) throw new Error('Booma.Indicators is missing: load js/core/indicators.js before explain.js')

  var WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']

  /** Numbers up to ten in words, larger ones as digits. */
  function count(n) {
    return n >= 0 && n <= 10 && Math.floor(n) === n ? WORDS[n] : String(n)
  }
  function cap(s) {
    return s.charAt(0).toUpperCase() + s.slice(1)
  }
  function minutesWord(n) {
    return count(n) + (n === 1 ? ' minute' : ' minutes')
  }
  function pctOfDetour() {
    return Math.round((Constants.MAX_DETOUR - 1) * 100)
  }

  /** How each estimate indicator is named in a sentence, and which direction is "more". */
  var NOUN = {
    crowd: { noun: 'crowd level', plural: 'crowd levels', cap: 'Crowd level', lowerIsBetter: true },
    noise: { noun: 'noise level', plural: 'noise levels', cap: 'Noise level', lowerIsBetter: true },
    greenery: { noun: 'greenery', plural: 'greenery', cap: 'Greenery', lowerIsBetter: false },
  }

  function valueOf(route, id) {
    var ind = route && route.indicators && route.indicators[id]
    return ind && ind.status === 'estimate' && typeof ind.value === 'number' && isFinite(ind.value) ? ind.value : null
  }

  /** "Three routes. Your choice." only when three exist; never promise more than were found. */
  function tripHeadline(n) {
    if (n >= 3) return 'Three routes. Your choice.'
    if (n === 2) return 'Two routes. Your choice.'
    return 'One route found.'
  }

  /** Plain-language reason a role is missing. Never suggests a hidden or padded alternative. */
  function absentMessage(entry) {
    if (entry.role === 'quietest') {
      return (
        'No route within a ' +
        pctOfDetour() +
        '% detour is meaningfully quieter than the Fastest one, by Booma\u2019s estimates. Booma shows no Quietest route rather than a near-copy.'
      )
    }
    if (entry.because === 'no-quietest') {
      return 'With no meaningfully quieter route there is no middle route either, so Booma shows no Balanced route.'
    }
    return 'No distinct Balanced route found in the map data. Booma found no middle route that follows clearly different streets from both the Fastest and the Quietest, so it shows none rather than a near-copy.'
  }

  /** The one-line description of what a role means. Quietest carries the mandatory "not a guarantee" sentence. */
  function roleNote(route, routes) {
    if (route.role === 'fastest') return routes.length > 1 ? 'The shortest of the routes shown.' : 'The only route found.'
    if (route.role === 'quietest') return Indicators.SENTENCES.quietest
    return 'Between the Fastest and Quietest routes on distance and on estimated stimulation.'
  }

  function fastestOf(routes) {
    for (var i = 0; i < routes.length; i++) if (routes[i].role === 'fastest') return routes[i]
    return routes[0]
  }

  /** Route-level headline in the brief's voice, relative to the Fastest route. */
  function routeHeadline(route, routes) {
    var M = Constants.MEANINGFUL_MAIN_ROAD_POINTS
    var fastest = fastestOf(routes)
    if (route === fastest || route.role === 'fastest') {
      if (routes.length < 2) return 'The only route found.'
      var most = routes.every(function (o) {
        return o === route || route.mainRoadPct - o.mainRoadPct >= M
      })
      return most ? 'The shortest walk. The most main-road exposure.' : 'The shortest walk.'
    }
    var extra = route.durationMin - fastest.durationMin
    var first = extra <= 0 ? 'Same time.' : cap(count(extra)) + ' extra ' + (extra === 1 ? 'minute' : 'minutes') + '.'
    var delta = route.mainRoadPct - fastest.mainRoadPct
    var second = ''
    if (delta <= -M) second = 'Less main-road exposure.'
    else if (delta >= M) second = 'More main-road exposure.'
    else {
      // the main-road share barely moved: say what the estimates do show, if anything, and call them estimates
      var dc = valueOf(fastest, 'crowd') !== null && valueOf(route, 'crowd') !== null ? valueOf(fastest, 'crowd') - valueOf(route, 'crowd') : 0
      var dn = valueOf(fastest, 'noise') !== null && valueOf(route, 'noise') !== null ? valueOf(fastest, 'noise') - valueOf(route, 'noise') : 0
      var crowdLower = dc >= Constants.MEANINGFUL_DIFF.crowd
      var noiseLower = dn >= Constants.MEANINGFUL_DIFF.noise
      if (crowdLower && noiseLower) second = 'Lower estimated crowds and noise.'
      else if (crowdLower) second = 'Lower estimated crowds.'
      else if (noiseLower) second = 'Lower estimated noise.'
    }
    return second ? first + ' ' + second : first
  }

  /** One bullet about a selected (or, in the neutral state, any) estimate indicator, relative to the routes shown. */
  function preferenceBullet(indicatorId, state, levelName) {
    var n = NOUN[indicatorId]
    var level = levelName ? ' (' + levelName + ')' : ''
    if (state === 'unknown') return { text: n.cap + ' is unknown for this route.', status: 'unknown' }
    if (state === 'alone') {
      // known for this route only: there is nothing to compare it with, and we say so instead of calling it "the same"
      return { text: 'Estimated ' + n.noun + ' is known only for this route' + level + ', so it cannot be compared.', status: 'estimate' }
    }
    if (state === 'same') return { text: 'Estimated ' + n.noun + ' is about the same on the routes shown' + level + '.', status: 'estimate' }
    if (state === 'middle') return { text: 'Estimated ' + n.noun + ' sits in the middle of the routes shown' + level + '.', status: 'estimate' }
    // 'best' / 'worst' are about the preference's own direction, so spell out which end of the scale the route holds;
    // 'near-' means within the meaningful-difference band of that end without being on it, so say "among the"
    var near = state === 'near-best' || state === 'near-worst'
    var holdsLowEnd = (state === 'best' || state === 'near-best') === n.lowerIsBetter
    var end = holdsLowEnd ? 'lowest' : 'highest'
    var text = near ? 'Among the ' + end + ' estimated ' + n.plural + ' of the routes shown' : cap(end) + ' estimated ' + n.noun + ' of the routes shown'
    return { text: text + level + '.', status: 'estimate' }
  }

  /** What a route gives up against the best route for a preference ("Estimated crowd level is higher than on the Quietest route."). */
  function preferenceCompromise(indicatorId, betterRouteLabel) {
    var n = NOUN[indicatorId]
    return 'Estimated ' + n.noun + ' is ' + (n.lowerIsBetter ? 'higher' : 'lower') + ' than on the ' + betterRouteLabel + ' route.'
  }

  /** Main-road share is a street fact, so it is always stated as one. */
  function mainRoadBullet(route, routes) {
    var fastest = fastestOf(routes)
    var text = route.mainRoadPct + '% of this route is on main roads'
    if (route !== fastest && route.role !== 'fastest') text += ', against ' + fastest.mainRoadPct + '% on the Fastest route'
    return { text: text + '.', status: 'fact' }
  }

  function parkBullet(route) {
    return route.via ? { text: 'Passes through ' + route.via + ' (a mapped park area).', status: 'fact' } : null
  }

  /** Costs of choosing this route: time, then what the estimates give up, then what the map cannot tell us. */
  function timeCompromise(route, routes) {
    var fastest = fastestOf(routes)
    if (route === fastest || route.role === 'fastest') return null
    var extraMin = route.durationMin - fastest.durationMin
    var extraM = route.distanceM - fastest.distanceM
    if (extraMin >= 1) return cap(minutesWord(extraMin)) + ' longer than the Fastest route (about ' + extraM + ' m further).'
    if (extraM >= 10) return 'About ' + extraM + ' m further than the Fastest route, under a minute more.'
    return null
  }

  function minorPathCompromise(route) {
    if (!(route.minorUnmappedPct >= Constants.MINOR_PATH_NOTE_MIN_PCT)) return null
    return 'About ' + route.minorUnmappedPct + '% of this route follows service roads, footpaths or tracks where surface and lighting are not mapped.'
  }

  function mainRoadCompromise(route, routes) {
    var fastest = fastestOf(routes)
    if (route === fastest || route.role === 'fastest') return null
    if (route.mainRoadPct - fastest.mainRoadPct < Constants.MEANINGFUL_MAIN_ROAD_POINTS) return null
    return 'More of this route is on main roads than on the Fastest route (' + route.mainRoadPct + '% against ' + fastest.mainRoadPct + '%).'
  }

  /** Always the same honest footing; says what is unknown for this route when something is. */
  function dataNote(route) {
    var s =
      'Crowd and noise are simulated estimates from road type and nearby busy places, not measurements. Greenery is estimated from mapped green areas. Distance and main-road share come from OpenStreetMap.'
    var unknown = ['crowd', 'noise', 'greenery'].filter(function (id) {
      return valueOf(route, id) === null
    })
    if (unknown.length) {
      s += ' ' + unknown.map(function (id) { return NOUN[id].cap }).join(', ') + (unknown.length === 1 ? ' is' : ' are') + ' unknown for this route.'
    }
    return s
  }

  var MESSAGES = {
    neutral: 'No preferences selected, so Booma isn\u2019t recommending a route. Compare them below, or set preferences.',
    singleRoute: 'Only one route was found, so there is nothing to compare and nothing to recommend. You can still walk it.',
    noEvidence: 'Booma has no usable estimate for what you selected on these routes, so it is not recommending one. You can still choose any route.',
    noDifference: 'The routes shown differ too little on what you selected for Booma to recommend one. You can still choose any route.',
    tieSuffix: ' Another route fits about as well; Booma suggests the shorter one.',
    chooseAny: ' You can choose any route.',
  }

  /** The sentence at the top of the personalised state: the route, then why (its headline). */
  function recommendedMessage(route, routes, tied) {
    return route.label + ' \u2014 ' + routeHeadline(route, routes) + (tied ? MESSAGES.tieSuffix : '') + MESSAGES.chooseAny
  }

  var FIT_LABEL = {
    best: 'Matches your preferences',
    good: 'Partly matches your preferences',
    weak: 'Matches your preferences less',
  }

  var api = {
    count: count,
    cap: cap,
    minutesWord: minutesWord,
    NOUN: NOUN,
    MESSAGES: MESSAGES,
    FIT_LABEL: FIT_LABEL,
    tripHeadline: tripHeadline,
    absentMessage: absentMessage,
    roleNote: roleNote,
    routeHeadline: routeHeadline,
    preferenceBullet: preferenceBullet,
    preferenceCompromise: preferenceCompromise,
    mainRoadBullet: mainRoadBullet,
    parkBullet: parkBullet,
    timeCompromise: timeCompromise,
    minorPathCompromise: minorPathCompromise,
    mainRoadCompromise: mainRoadCompromise,
    dataNote: dataNote,
    recommendedMessage: recommendedMessage,
  }
  Booma.Explain = api
  if (isNode) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
