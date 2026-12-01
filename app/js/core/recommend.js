/*
 * Booma core: turn the user's preferences into an explanation of the routes shown, and, only when the evidence
 * supports it, a recommendation. Booma recommends and explains; it never forces. Every route stays selectable.
 *
 * RULES (docs/ARCHITECTURE.md section 5.4 and the brief's section 4):
 *
 *   - No preferences selected  ->  neutral: true, recommendedId: null, and no "match" language anywhere.
 *   - prefs are three independent booleans: avoidCrowds, avoidNoise, preferGreenery.
 *   - For each selected preference a route's benefit is 0..1 RELATIVE TO THE ALTERNATIVES SHOWN: the best route on that
 *     estimate scores 1, the worst scores 0. If the best-to-worst spread is smaller than MEANINGFUL_DIFF, or fewer
 *     than two routes have a usable value, the preference gives no evidence and is not used to rank.
 *   - An unknown / null / non-estimate indicator contributes ZERO benefit. It can never raise a route's score.
 *   - score = mean benefit over the preferences that have evidence. Scores within TIE_BAND of the top are a tie and the
 *     SHORTER route wins. If nothing can honestly be concluded (no evidence, one route, or every route ties),
 *     insufficientEvidence is true and recommendedId is null: Booma says so instead of guessing.
 *
 * evaluate() only reads documented Route fields (id, role, label, distanceM, durationMin, mainRoadPct, indicators,
 * accessLinks, minorUnmappedPct, via), so tests can feed it hand-made trips with unknown indicators.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var isNode = typeof module === 'object' && module.exports
  var Constants = isNode ? require('./constants.js') : Booma.Constants
  var Explain = isNode ? require('./explain.js') : Booma.Explain
  if (!Constants) throw new Error('Booma.Constants is missing: load js/core/constants.js before recommend.js')
  if (!Explain) throw new Error('Booma.Explain is missing: load js/core/explain.js before recommend.js')

  function deepFreeze(o) {
    Object.keys(o).forEach(function (k) {
      if (o[k] && typeof o[k] === 'object') deepFreeze(o[k])
    })
    return Object.freeze(o)
  }

  /** The three independent preferences, each tied to the estimate indicator that evidences it. */
  var PREFERENCES = deepFreeze([
    { key: 'avoidCrowds', indicator: 'crowd', better: 'lower', label: 'Avoiding crowds' },
    { key: 'avoidNoise', indicator: 'noise', better: 'lower', label: 'Avoiding noise' },
    { key: 'preferGreenery', indicator: 'greenery', better: 'higher', label: 'Preferring greenery' },
  ])

  function normalisePrefs(prefs) {
    var out = {}
    PREFERENCES.forEach(function (p) {
      out[p.key] = !!(prefs && prefs[p.key] === true)
    })
    return out
  }

  /** The usable 0-100 index of an indicator, or null. Unknown, unavailable or non-numeric values are null, never 0. */
  function readValue(route, id) {
    var ind = route && route.indicators && route.indicators[id]
    if (!ind || typeof ind.value !== 'number' || !isFinite(ind.value)) return null
    return ind.status === 'estimate' || ind.status === 'observed' ? ind.value : null
  }

  /** Compare every route on one preference: values, best/worst, whether the spread is a meaningful difference, benefits. */
  function analyse(routes, spec) {
    var values = routes.map(function (r) {
      return readValue(r, spec.indicator)
    })
    var known = values.filter(function (v) {
      return v !== null
    })
    var lowerBetter = spec.better === 'lower'
    var best = known.length ? (lowerBetter ? Math.min.apply(null, known) : Math.max.apply(null, known)) : null
    var worst = known.length ? (lowerBetter ? Math.max.apply(null, known) : Math.min.apply(null, known)) : null
    var spread = known.length >= 2 ? Math.abs(worst - best) : 0
    var threshold = Constants.MEANINGFUL_DIFF[spec.indicator]
    var discriminates = known.length >= 2 && spread >= threshold
    var benefit = values.map(function (v) {
      if (v === null || !discriminates) return 0 // unknown contributes zero, and so does a preference with no evidence
      return (lowerBetter ? worst - v : v - worst) / spread
    })
    return { spec: spec, values: values, knownCount: known.length, best: best, worst: worst, spread: spread, threshold: threshold, discriminates: discriminates, benefit: benefit }
  }

  /** How much better (positive) route j is than route i on this preference, in index points. */
  function advantage(a, i, j) {
    return a.spec.better === 'lower' ? a.values[i] - a.values[j] : a.values[j] - a.values[i]
  }

  /**
   * Where route i stands among the routes shown on one preference, using only differences that are meaningful:
   * unknown | alone | same | best | near-best | worst | near-worst | middle.
   * "best" and "worst" are only claimed when no route is better (or worse) by ANY amount; a route within the
   * meaningful-difference band of the extreme but not on it is "near-best" / "near-worst", so the sentence stays true.
   */
  function standing(a, i) {
    if (a.values[i] === null) return 'unknown'
    if (a.knownCount < 2) return 'alone'
    var betterThan = 0
    var worseThan = 0
    for (var j = 0; j < a.values.length; j++) {
      if (j === i || a.values[j] === null) continue
      var gap = advantage(a, i, j) // > 0 means j is better than i
      if (gap >= a.threshold) worseThan++
      else if (-gap >= a.threshold) betterThan++
    }
    if (betterThan && worseThan) return 'middle'
    if (betterThan || worseThan) {
      var slightlyBetter = false
      var slightlyWorse = false
      for (var k = 0; k < a.values.length; k++) {
        if (k === i || a.values[k] === null) continue
        var diff = advantage(a, i, k) // > 0: k is better than i
        if (diff > 0) slightlyBetter = true
        if (diff < 0) slightlyWorse = true
      }
      if (betterThan) return slightlyBetter ? 'near-best' : 'best'
      return slightlyWorse ? 'near-worst' : 'worst'
    }
    return 'same'
  }

  /** The route that is best on a preference by a meaningful margin over route i, or -1. */
  function meaningfullyBetterRoute(a, i) {
    var pick = -1
    for (var j = 0; j < a.values.length; j++) {
      if (j === i || a.values[j] === null || a.values[i] === null) continue
      if (advantage(a, i, j) >= a.threshold && (pick < 0 || advantage(a, pick, j) > 0)) pick = j
    }
    return pick
  }

  function levelName(route, indicatorId) {
    var ind = route.indicators && route.indicators[indicatorId]
    return ind && ind.level ? ind.level : ''
  }

  function emptyEvaluation(prefs, message) {
    return deepFreeze({
      neutral: true,
      prefs: prefs,
      selected: [],
      recommendedId: null,
      insufficientEvidence: false,
      reason: 'no-routes',
      tied: false,
      message: message,
      perRoute: {},
    })
  }

  /**
   * evaluate(trip, prefs) -> Evaluation. Pure: no state, no clock, no randomness.
   *
   *   { neutral, prefs, selected[], recommendedId|null, insufficientEvidence, reason, tied, message,
   *     perRoute: { [routeId]: { fit, fitLabel, internalScore, headline, bullets[{text,status}], compromises[], dataNote } } }
   *
   * reason: null | 'no-preferences' | 'single-route' | 'no-evidence' | 'no-difference' | 'no-routes'.
   * internalScore (0..1) exists so the ranking can be tested; it must never be shown to people as a score.
   */
  function evaluate(trip, prefs) {
    var P = normalisePrefs(prefs)
    if (!trip || trip.ok === false || !trip.routes || !trip.routes.length) {
      return emptyEvaluation(P, 'There are no routes to evaluate.')
    }
    var routes = trip.routes
    var selected = PREFERENCES.filter(function (s) {
      return P[s.key]
    })
    var neutral = selected.length === 0
    // In the neutral state the comparisons are descriptive (all three estimates); otherwise only what was selected.
    var shown = neutral ? PREFERENCES : selected
    var analyses = shown.map(function (s) {
      return analyse(routes, s)
    })

    // ---- decide whether to recommend ----
    var scores = routes.map(function () {
      return null
    })
    var recommendedIndex = -1
    var tied = false
    var insufficient = false
    var reason = neutral ? 'no-preferences' : null
    var message = neutral ? Explain.MESSAGES.neutral : ''

    if (!neutral) {
      var evidence = analyses.filter(function (a) {
        return a.discriminates
      })
      if (routes.length < 2) {
        insufficient = true
        reason = 'single-route'
        message = Explain.MESSAGES.singleRoute
      } else if (evidence.length === 0) {
        insufficient = true
        var comparable = analyses.some(function (a) {
          return a.knownCount >= 2
        })
        reason = comparable ? 'no-difference' : 'no-evidence'
        message = comparable ? Explain.MESSAGES.noDifference : Explain.MESSAGES.noEvidence
      } else {
        scores = routes.map(function (r, i) {
          var sum = 0
          evidence.forEach(function (a) {
            sum += a.benefit[i]
          })
          return sum / evidence.length
        })
        var top = Math.max.apply(null, scores)
        var bottom = Math.min.apply(null, scores)
        if (top - bottom <= Constants.TIE_BAND) {
          // every route scores about the same: the preferences do not single anything out
          insufficient = true
          reason = 'no-difference'
          message = Explain.MESSAGES.noDifference
        } else {
          var finalists = []
          scores.forEach(function (s, i) {
            if (s >= top - Constants.TIE_BAND) finalists.push(i)
          })
          // a tie goes to the shorter route (then to the earlier role, so the choice is deterministic)
          recommendedIndex = finalists.reduce(function (best, i) {
            return routes[i].distanceM < routes[best].distanceM ? i : best
          }, finalists[0])
          tied = finalists.length > 1
          message = Explain.recommendedMessage(routes[recommendedIndex], routes, tied)
        }
      }
    }

    // ---- per-route explanation ----
    var topScore = recommendedIndex >= 0 ? scores[recommendedIndex] : null
    var perRoute = {}
    routes.forEach(function (route, i) {
      var bullets = []
      var compromises = []
      var time = Explain.timeCompromise(route, routes)
      if (time) compromises.push(time)

      analyses.forEach(function (a) {
        var id = a.spec.indicator
        var state = standing(a, i)
        bullets.push(Explain.preferenceBullet(id, state, levelName(route, id)))
        // only a preference the user chose is a compromise when the route gives ground on it
        if (!neutral && (state === 'worst' || state === 'near-worst' || state === 'middle')) {
          var betterIndex = meaningfullyBetterRoute(a, i)
          if (betterIndex >= 0) compromises.push(Explain.preferenceCompromise(id, routes[betterIndex].label))
        }
      })
      bullets.push(Explain.mainRoadBullet(route, routes))
      if (neutral || P.preferGreenery) {
        var park = Explain.parkBullet(route)
        if (park) bullets.push(park)
      }
      var more = Explain.mainRoadCompromise(route, routes)
      if (more) compromises.push(more)
      var minor = Explain.minorPathCompromise(route)
      if (minor) compromises.push(minor)
      if (route.accessLinks && route.accessLinks.note) compromises.push(route.accessLinks.note)

      var fit = null
      if (recommendedIndex >= 0) {
        if (scores[i] >= topScore - Constants.TIE_BAND) fit = 'best'
        else fit = scores[i] >= Constants.FIT_GOOD_FROM ? 'good' : 'weak'
      }
      perRoute[route.id] = {
        fit: fit,
        fitLabel: fit ? Explain.FIT_LABEL[fit] : null,
        internalScore: scores[i],
        headline: Explain.routeHeadline(route, routes),
        bullets: bullets,
        compromises: compromises,
        dataNote: Explain.dataNote(route),
      }
    })

    return deepFreeze({
      neutral: neutral,
      prefs: P,
      selected: selected.map(function (s) {
        return s.key
      }),
      recommendedId: recommendedIndex >= 0 ? routes[recommendedIndex].id : null,
      insufficientEvidence: insufficient,
      reason: reason,
      tied: tied,
      message: message,
      perRoute: perRoute,
    })
  }

  var api = { PREFERENCES: PREFERENCES, evaluate: evaluate, analyse: analyse, standing: standing, readValue: readValue, normalisePrefs: normalisePrefs }
  Booma.Recommend = api
  if (isNode) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
