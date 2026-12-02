/*
 * Booma UI: view-models. Pure functions that turn engine output + state into exactly what a screen shows, so the
 * honesty rules are enforced in code that Node tests can run against the REAL engine output (UMD-lite, docs/ARCHITECTURE.md section 8).
 *
 * The rules this file enforces:
 *   - Display ONLY what the engine provides: indicator.display / level / steps / status / detail, route.headline,
 *     route.roleNote, evaluation.perRoute[id].{fit, fitLabel, headline, bullets, compromises, dataNote}.
 *   - The raw 0-100 index behind crowd, noise and greenery (indicator.value, route.stats) is NEVER read here. People see a
 *     word (Low / Moderate / High) and a 5-step meter, never a number or a unit of sound.
 *   - EVERY number that influences a decision carries its evidence status as a `tag` (Booma.Engine.STATUS): walking time
 *     Estimate, distance Street fact, main-road share Street fact, crowds / noise / greenery Estimate, shade Unavailable,
 *     safety and access Unknown ("Not verified"), observed conditions Unknown ("No field observations yet").
 *   - An unknown estimate stays Unknown: no meter, never a zero.
 *   - NEUTRAL state: no badge, no "recommended" or "match" wording, nothing selected unless the person chose.
 *   - Routes are ONLY those in trip.routes (never a placeholder or a duplicate); each trip.absent entry becomes a quiet note.
 *
 * trip and evaluation are deeply frozen: nothing here sorts or edits them in place (arrays are copied first).
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var UI = (Booma.UI = Booma.UI || {})
  var isNode = typeof module === 'object' && module.exports
  var Engine = isNode ? require('../core/engine.js') : Booma.Engine
  var Copy = isNode ? require('./copy.js') : UI.Copy
  if (!Engine) throw new Error('Booma.Engine is missing: load js/core/engine.js before js/ui/viewmodel.js')
  if (!Copy) throw new Error('Booma.UI.Copy is missing: load js/ui/copy.js before js/ui/viewmodel.js')

  var STATUS_IDS = ['fact', 'estimate', 'observed', 'unknown', 'unavailable']
  /** Line pattern per role, the same on the card swatch and on the map: Fastest solid, Balanced dashed, Quietest dotted. */
  var SWATCH = { fastest: 'solid', balanced: 'dashed', quietest: 'dotted' }
  var METER_STEPS = 5

  /* ---------------------------------------------------------------- small helpers */

  /** "2475" -> "2,475". Written out so the output does not depend on the browser's locale. */
  function groupDigits(n) {
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  }
  /** One sentence, always ending in exactly one full stop (the engine's headlines already end with one). */
  function sentence(text) {
    return String(text).replace(/[.\s]+$/, '') + '.'
  }
  function roleIndex(role) {
    var i = Engine.ROLES.indexOf(role)
    return i < 0 ? Engine.ROLES.length : i
  }

  /** The evidence tag for a status id: label from the engine's own taxonomy, class from base.css. */
  function tagFor(status) {
    var id = STATUS_IDS.indexOf(status) >= 0 ? status : 'unknown' // a status nobody knows is shown as unknown, never as fact
    return { status: id, label: Engine.STATUS[id].label, className: 'tag tag--' + id }
  }

  /** The 5-step meter of an estimate indicator, or null (unknown stays unknown: no steps, never an empty meter that reads as zero). */
  function meterFor(indicator) {
    if (!indicator || indicator.status !== 'estimate' || typeof indicator.steps !== 'number') return null
    var steps = Math.max(1, Math.min(METER_STEPS, indicator.steps))
    return { steps: steps, of: METER_STEPS, text: Copy.fill(Copy.compare.meterText, { n: steps }) }
  }

  /* ---------------------------------------------------------------- indicator rows */

  /** A row of the card: label, value word, optional meter, evidence tag, optional note. Never a raw index. */
  function row(id, label, text, tag, extra) {
    var out = { id: id, label: label, text: text, meter: null, tag: tag, note: null, tone: null }
    if (extra) Object.keys(extra).forEach(function (k) { out[k] = extra[k] })
    return out
  }

  function levelRow(route, id) {
    var ind = route.indicators[id]
    return row(id, ind.label, ind.display, tagFor(ind.status), { meter: meterFor(ind) })
  }

  /** The four primary rows, in this order: Main roads, Crowds, Noise, Greenery. */
  function primaryRows(route) {
    var main = route.indicators.mainRoad
    return [row('mainRoad', main.label, main.display, tagFor(main.status)), levelRow(route, 'crowd'), levelRow(route, 'noise'), levelRow(route, 'greenery')]
  }

  /** The rows that say what Booma does NOT know. Shown inside "Why this route", never hidden. */
  function factRows(route) {
    var ind = route.indicators
    var rows = []
    rows.push(row('shade', ind.shade.label, null, tagFor(ind.shade.status), { note: ind.shade.detail }))
    if (ind.safety.display === ind.access.display && ind.safety.status === ind.access.status) {
      // one honest row when both say the same thing (they do: "Not verified")
      rows.push(row('safetyAccess', Copy.compare.safetyAccessLabel, ind.safety.display, tagFor(ind.safety.status), { note: ind.safety.detail, tone: 'warn' }))
    } else {
      rows.push(row('safety', ind.safety.label, ind.safety.display, tagFor(ind.safety.status), { note: ind.safety.detail, tone: 'warn' }))
      rows.push(row('access', ind.access.label, ind.access.display, tagFor(ind.access.status), { note: ind.access.detail, tone: 'warn' }))
    }
    // The detail sentence starts "No field observations yet." which is what the row says; the word "None yet" would only repeat it.
    rows.push(row('observed', Copy.compare.observedLabel, null, tagFor(ind.observed.status), { note: ind.observed.detail }))
    rows.push(row('coverage', ind.coverage.label, ind.coverage.display, tagFor(ind.coverage.status), { note: ind.coverage.detail }))
    return rows
  }

  /* ---------------------------------------------------------------- compromises */

  /**
   * The engine gives compromises as plain sentences. Each one that carries a number or an estimate gets an evidence tag.
   * Recognised by the wording the engine uses (explain.js); the tests run every real trip and preference combination and
   * fail if a sentence is not recognised, so a change of wording cannot silently drop a tag.
   */
  function classifyCompromise(text, route) {
    if (route && route.accessLinks && route.accessLinks.note && text === route.accessLinks.note) return { kind: 'link', status: 'fact' }
    if (/^Estimated (crowd level|noise level|greenery) is (higher|lower) than on the /.test(text)) return { kind: 'preference', status: 'estimate' }
    if (/ (longer|further) than the Fastest route/.test(text)) return { kind: 'time', status: 'estimate' } // minutes are estimates (metres alongside are street facts)
    if (/^More of this route is on main roads/.test(text)) return { kind: 'mainRoad', status: 'fact' }
    if (/follows service roads, footpaths or tracks/.test(text)) return { kind: 'minorPath', status: 'fact' }
    return { kind: 'other', status: /\d/.test(text) ? 'estimate' : null } // a number we cannot place is shown as the weaker claim
  }

  function compromiseItems(list, route) {
    return (list || []).map(function (text) {
      var c = classifyCompromise(text, route)
      return { text: text, kind: c.kind, tag: c.status ? tagFor(c.status) : null }
    })
  }

  /* ---------------------------------------------------------------- the card */

  function timeCell(route) {
    var ind = route.indicators.time
    var delta = null
    if (route.role !== 'fastest') {
      var extra = route.extraMin
      delta = extra > 0 ? Copy.fill(Copy.compare.deltaMinutes, { n: extra }) : extra === 0 ? Copy.compare.sameTime : Copy.fill(Copy.compare.lessMinutes, { n: -extra })
    }
    return { text: ind.display, delta: delta, tag: tagFor(ind.status) }
  }
  function distanceCell(route) {
    var ind = route.indicators.distance
    return { text: ind.display, tag: tagFor(ind.status) }
  }

  /**
   * One route card. `selected` comes from state (derived there); `recommended` and the fit text come from the evaluation.
   * The badge (text + icon) is only for the route the engine recommends. Other routes show the engine's own fit wording
   * ("Partly matches your preferences") as plain text, and only when a recommendation exists.
   */
  function card(route, evaluation, selectedId) {
    var x = (evaluation && evaluation.perRoute && evaluation.perRoute[route.id]) || {}
    var recommended = !!evaluation && evaluation.recommendedId === route.id
    var fitLabel = x.fitLabel || null
    var badge = recommended && fitLabel ? { text: fitLabel, icon: 'match' } : null
    var fit = !recommended && fitLabel ? { text: fitLabel, level: x.fit } : null
    var time = timeCell(route)
    var distance = distanceCell(route)
    var headline = x.headline || route.headline
    var domId = 'route-' + route.role
    var spoken = [
      Copy.fill('{label} {text}, {tag}', { label: route.indicators.time.label, text: time.text, tag: time.tag.label }),
      time.delta,
      Copy.fill('{label} {text}, {tag}', { label: route.indicators.distance.label, text: distance.text, tag: distance.tag.label }),
      headline,
      badge ? badge.text : fit ? fit.text : null,
    ]
      .filter(Boolean)
      .map(sentence)
      .join(' ')
    return {
      id: route.id,
      role: route.role,
      label: route.label,
      swatch: SWATCH[route.role] || 'solid',
      selected: route.id === selectedId,
      recommended: recommended,
      badge: badge,
      fit: fit,
      time: time,
      distance: distance,
      headline: headline,
      roleNote: route.roleNote,
      rows: primaryRows(route),
      why: {
        bullets: (x.bullets || []).map(function (b) {
          return { text: b.text, tag: tagFor(b.status) }
        }),
        compromises: compromiseItems(x.compromises, route),
        dataNote: x.dataNote || '',
        facts: factRows(route),
      },
      ids: { input: domId, name: domId + '-name', desc: domId + '-desc' },
      aria: { name: route.label, description: spoken },
    }
  }

  /* ---------------------------------------------------------------- selection summary (for in-place updates) */

  /**
   * What changes when the person picks a route, without rebuilding the cards (which would drop keyboard focus):
   * the status line, whether "Walk this route" can be pressed, the hint, and the sentence announced to assistive technology.
   */
  function selection(trip, selectedId, walkAvailable) {
    var route = trip && trip.ok !== false && trip.routes ? trip.routes.filter(function (r) { return r.id === selectedId })[0] || null : null
    return {
      selectedId: route ? route.id : null,
      statusText: route ? Copy.fill(Copy.compare.selectedStatus, { route: route.label }) : Copy.compare.noneSelectedStatus,
      announce: route ? Copy.fill(Copy.compare.announceSelected, { route: route.label }) : '',
      walk: {
        available: !!walkAvailable,
        enabled: !!walkAvailable && !!route,
        label: walkAvailable ? Copy.compare.walk : null,
        hint: walkAvailable && !route ? Copy.compare.chooseHint : null,
      },
    }
  }

  /* ---------------------------------------------------------------- Compare */

  function fromTo(trip) {
    return Copy.fill(Copy.compare.tripLine, { from: trip.from.name, to: trip.to.name })
  }

  /**
   * The whole Compare screen.
   *   status: 'ok' | 'error'
   *   state:  'neutral' | 'personalised' | 'insufficient'   (ok only)
   * opts: { walkAvailable } (true only once a walk screen is registered; otherwise there is no walk button at all)
   */
  function compare(state, opts) {
    var walkAvailable = !!(opts && opts.walkAvailable)
    var trip = state && state.trip
    if (!trip || trip.ok === false) {
      var failed = !!trip
      return {
        status: 'error',
        title: Copy.compare.error.title,
        reasonLead: Copy.compare.error.reasonLead,
        reason: failed ? trip.error.message : Copy.notices['choose-destination'],
        code: failed ? trip.error.code : 'no-destination',
        another: Copy.compare.error.another,
        back: Copy.compare.error.back,
      }
    }
    var ev = state.evaluation
    var routes = trip.routes.slice().sort(function (a, b) {
      return roleIndex(a.role) - roleIndex(b.role)
    })
    var selectedId = routes.some(function (r) { return r.id === state.selectedRouteId }) ? state.selectedRouteId : null
    var kind = ev.neutral ? 'neutral' : ev.insufficientEvidence || !ev.recommendedId ? 'insufficient' : 'personalised'
    var chosen = Engine.PREFERENCES.filter(function (p) {
      return state.prefs && state.prefs[p.key] === true
    })
    return {
      status: 'ok',
      state: kind,
      tripLine: fromTo(trip),
      headline: trip.headline,
      message: ev.message,
      preferences: {
        none: chosen.length === 0,
        lead: Copy.compare.prefsLead,
        noneText: Copy.compare.prefsNone,
        change: Copy.compare.change,
        items: chosen.map(function (p) {
          return { key: p.key, label: p.label }
        }),
      },
      groupLegend: Copy.compare.groupLegend,
      selectedId: selectedId,
      selectionSource: state.selectionSource,
      cards: routes.map(function (r) {
        return card(r, ev, selectedId)
      }),
      absent: trip.absent.map(function (a) {
        return { role: a.role, label: a.label, lead: Copy.fill(Copy.compare.absentLead, { label: a.label }), text: a.message }
      }),
      notice: { text: Copy.compare.notice.text, safety: Copy.compare.notice.safety, button: Copy.compare.notice.button },
      selection: selection(trip, selectedId, walkAvailable),
      another: Copy.compare.another,
      copy: {
        why: Copy.compare.why,
        howItCompares: Copy.compare.howItCompares,
        giveUp: Copy.compare.giveUp,
        aboutNumbers: Copy.compare.aboutNumbers,
        notKnown: Copy.compare.notKnown,
        selectedWord: Copy.compare.selectedWord,
      },
    }
  }

  /* ---------------------------------------------------------------- Plan */

  function plan(state) {
    var places = Engine.places
    var demo = places.destinations.filter(function (p) {
      return p.demo
    })[0]
    var origin = places.byId[state.originId] || places.origins[0]
    var canContinue = !!state.destinationId
    return {
      headline: Copy.plan.headline,
      from: {
        legend: Copy.plan.fromLegend,
        options: places.origins.map(function (p) {
          return { id: p.id, name: p.name, kindLabel: p.kindLabel, checked: p.id === state.originId, note: Copy.plan.fromNote }
        }),
      },
      to: {
        legend: Copy.plan.toLegend,
        options: places.destinations.map(function (p) {
          return { id: p.id, name: p.name, kindLabel: p.kindLabel, checked: p.id === state.destinationId, demo: !!p.demo, demoTag: p.demo ? Copy.plan.demoTag : null }
        }),
      },
      canContinue: canContinue,
      hint: canContinue ? null : Copy.plan.hint,
      mapHint: Copy.plan.mapHint,
      mapLabel: Copy.plan.mapLabel,
      demo: demo ? { id: demo.id, label: Copy.plan.demo, note: Copy.fill(Copy.plan.demoNote, { from: origin.name, to: demo.name }) } : null,
      copy: { continue: Copy.plan.continue, back: Copy.plan.back },
    }
  }

  /** The sentence announced when a destination is chosen (from the list or from a pin on the map). */
  function destinationAnnouncement(placeId) {
    var p = Engine.places.byId[placeId]
    return p ? Copy.fill(Copy.plan.announceDestination, { place: p.name }) : ''
  }

  /* ---------------------------------------------------------------- Preferences */

  function preferences(state) {
    var rows = Engine.PREFERENCES.map(function (p) {
      var text = Copy.preferences.items[p.key]
      var on = !!(state.prefs && state.prefs[p.key] === true)
      return {
        key: p.key,
        label: text.label,
        evidence: text.evidence,
        on: on,
        stateText: on ? Copy.preferences.on : Copy.preferences.off,
        tag: tagFor('estimate'),
        ids: { input: 'pref-' + p.key, name: 'pref-' + p.key + '-name', desc: 'pref-' + p.key + '-desc' },
      }
    })
    var anyOn = rows.some(function (r) {
      return r.on
    })
    return {
      headline: Copy.preferences.headline,
      lede: Copy.preferences.lede,
      groupLabel: Copy.preferences.groupLabel,
      rows: rows,
      // Shade is shown, honestly, as something Booma cannot offer: disabled, tagged Unavailable.
      shade: {
        key: 'preferShade',
        label: Copy.preferences.shade.label,
        evidence: Copy.preferences.shade.evidence,
        tag: tagFor('unavailable'),
        ids: { input: 'pref-preferShade', name: 'pref-preferShade-name', desc: 'pref-preferShade-desc' },
      },
      anyOn: anyOn,
      hint: anyOn ? null : Copy.preferences.neutralHint,
      copy: { show: Copy.preferences.show, back: Copy.preferences.back },
    }
  }

  /* ---------------------------------------------------------------- Data and limits */

  function limits() {
    var info = Engine.dataInfo()
    var L = Copy.limits
    return {
      title: L.title,
      close: L.close,
      lead: L.lead,
      evidence: {
        title: L.evidenceTitle,
        lead: L.evidenceLead,
        items: STATUS_IDS.map(function (id) {
          return { tag: tagFor(id), blurb: Engine.STATUS[id].blurb }
        }),
      },
      sources: {
        title: L.sourcesTitle,
        text: Copy.fill(L.sources, { date: info.snapshotDate }),
        counts: Copy.fill(L.counts, { junctions: groupDigits(info.counts.junctions), segments: groupDigits(info.counts.segments), km: (info.counts.totalLengthM / 1000).toFixed(1) }),
        attribution: info.attribution,
      },
      estimated: { title: L.estimatedTitle, text: L.estimated, model: info.estimateModelVersion },
      known: { title: L.knownTitle, lead: L.knownLead, items: L.known.slice(), safetyAccess: Engine.SENTENCES.safetyAccess },
      statements: [L.noObservations, L.notNavigation, L.notGuarantee],
    }
  }

  /* ---------------------------------------------------------------- Map layers (Compare) */

  var LAYER_IDS = ['none', 'crowd', 'noise', 'greenery']

  /** The layer picker: a clean map first, then the three ESTIMATED layers (each tagged Estimate). */
  function layers(state) {
    var current = state && LAYER_IDS.indexOf(state.layer) >= 0 ? state.layer : 'none'
    var L = Copy.layers
    return {
      current: current,
      summary: current === 'none' ? L.summary : Copy.fill(L.summaryNow, { layer: L.options[current] }),
      lead: L.lead,
      groupLabel: L.groupLabel,
      options: LAYER_IDS.map(function (id) {
        return { id: id, label: L.options[id], selected: id === current, tag: id === 'none' ? null : tagFor('estimate') }
      }),
    }
  }
  function layerAnnouncement(id) {
    return id === 'none' ? Copy.layers.announceOff : Copy.fill(Copy.layers.announceOn, { layer: Copy.layers.options[id] })
  }

  /* ---------------------------------------------------------------- Arrive */

  /**
   * The journey summary. The same rows, tags and sentences as the card of the route the person chose, so nothing is said
   * here that Compare did not say, plus the one comparison that matters (main roads against the Fastest route, a street
   * fact) and what the route gave up. It always says the walk was simulated.
   */
  function arrival(state) {
    var trip = state && state.trip
    var route = trip && trip.ok !== false && trip.routes ? trip.routes.filter(function (r) { return r.id === state.selectedRouteId })[0] || null : null
    if (!route) return { status: 'missing' }
    var fastest = trip.routes.filter(function (r) { return r.role === 'fastest' })[0] || null
    var c = card(route, state.evaluation, route.id)
    var A = Copy.arrive
    var mainLine = null
    if (fastest && fastest.id !== route.id) {
      mainLine = {
        text: fastest.mainRoadPct === route.mainRoadPct ? Copy.fill(A.mainSame, { mine: route.mainRoadPct }) : Copy.fill(A.mainVs, { mine: route.mainRoadPct, fastest: fastest.mainRoadPct }),
        tag: tagFor('fact'),
      }
    }
    return {
      status: 'ok',
      title: A.title,
      tripLine: fromTo(trip),
      routeLabel: route.label,
      swatch: c.swatch,
      simulated: A.simulated,
      chosenTitle: A.chosenTitle,
      time: c.time,
      distance: c.distance,
      headline: c.headline,
      rows: c.rows,
      mainLine: mainLine,
      gaveUpTitle: A.gaveUpTitle,
      compromises: c.why.compromises,
      nothingGaveUp: route.role === 'fastest' ? A.nothingGaveUp : null,
      dataNote: c.why.dataNote,
      feedback: {
        title: A.feedbackTitle,
        note: A.feedbackNote,
        questions: [
          { key: 'expectation', legend: A.expectation.legend, options: Object.keys(A.expectation).filter(function (k) { return k !== 'legend' }).map(function (k) { return { value: k, label: A.expectation[k] } }) },
          { key: 'again', legend: A.again.legend, options: Object.keys(A.again).filter(function (k) { return k !== 'legend' }).map(function (k) { return { value: k, label: A.again[k] } }) },
        ],
        saved: A.saved,
        notSaved: A.notSaved,
      },
      another: A.another,
      backToRoutes: A.backToRoutes,
    }
  }

  var api = {
    STATUS_IDS: STATUS_IDS,
    SWATCH: SWATCH,
    METER_STEPS: METER_STEPS,
    LAYER_IDS: LAYER_IDS,
    layers: layers,
    layerAnnouncement: layerAnnouncement,
    arrival: arrival,
    groupDigits: groupDigits,
    sentence: sentence,
    tagFor: tagFor,
    meterFor: meterFor,
    primaryRows: primaryRows,
    factRows: factRows,
    classifyCompromise: classifyCompromise,
    card: card,
    selection: selection,
    compare: compare,
    plan: plan,
    destinationAnnouncement: destinationAnnouncement,
    preferences: preferences,
    limits: limits,
  }
  UI.ViewModel = api
  if (isNode) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
