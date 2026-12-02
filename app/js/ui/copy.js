/*
 * Booma UI: every string the app shows, in ONE place, so the copy rules (docs/ARCHITECTURE.md section 7) can be
 * scanned by tests/ui-static.test.mjs and a reviewer can read the whole voice at a glance.
 *
 * Voice: about 80% quiet intelligence, 20% urban confidence. Short, observant, direct. Nothing here implies
 * up-to-the-minute data, satellite positioning, a safety guarantee, a health claim, a measured level, field
 * observation or user testing. Estimates are always called estimates.
 *
 * Sentences about ROUTES (headlines, "Three routes. Your choice.", the recommendation message, bullets, compromises)
 * are NOT written here: the engine writes them from the route data (app/js/core/explain.js) and the UI only shows them.
 * That is why the phrase "Three routes" must never appear in this file: it may only come from trip.headline.
 *
 * Templates use {name} placeholders and are filled by Copy.fill(). Source stays pure ASCII: typographic marks are
 * written as escapes (\u2019 apostrophe, \u00B7 middle dot, \u00A9 copyright sign, Arabic letters) so the file loads
 * correctly whatever charset a page or server declares.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var UI = (Booma.UI = Booma.UI || {})
  var isNode = typeof module === 'object' && module.exports

  function deepFreeze(o) {
    Object.keys(o).forEach(function (k) {
      if (o[k] && typeof o[k] === 'object') deepFreeze(o[k])
    })
    return Object.freeze(o)
  }

  var COPY = {
    /* ---------------------------------------------------------------- shell (header, strip, banners) */
    shell: {
      skip: 'Skip to content',
      // Attribution and honesty, always visible under the banner: not decoration.
      strip: 'Prototype \u00B7 Al Malaz, Riyadh \u00B7 Street data \u00A9 OpenStreetMap contributors (ODbL)',
      brandHome: 'Booma, back to the start',
      identity: 'Identity',
      limits: 'Data and limits',
      noscript: 'Booma needs JavaScript to compare routes. The identity site works without it.',
      noscriptLink: 'identity site',
      error: 'Something went wrong. Reload to start again.',
      reload: 'Reload',
      dismiss: 'Dismiss',
      titleSuffix: 'Booma',
      announceScreen: '{title}.',
      screenFailed: 'This screen could not be shown.',
      backToStart: 'Back to start',
      titleSeparator: ' \u00B7 ',
    },

    /** Document titles ("Plan \u00B7 Booma") and the one line announced to assistive technology on every screen change. */
    titles: {
      welcome: 'Welcome',
      plan: 'Plan',
      preferences: 'Preferences',
      compare: 'Compare',
      walk: 'Walk',
      arrive: 'Arrive',
    },

    /** Inline notes shown after a guard sends someone to the nearest sensible screen. Never a silent bounce. */
    notices: {
      'choose-destination': 'Choose a destination first.',
      'choose-route': 'Choose a route first.',
      'walk-first': 'Walk the route first.',
    },

    /* ---------------------------------------------------------------- welcome */
    welcome: {
      headline: 'The city has more than one path.',
      lede: 'Booma compares walking routes and explains the trade-offs. The choice is yours.',
      tagline: 'See beyond the route.',
      taglineAr: '\u0644\u0644\u0637\u0631\u0642 \u0623\u0633\u0631\u0627\u0631.',
      start: 'Start',
      note: 'Prototype for Al Malaz, Riyadh. Crowd and noise are simulated estimates.',
      identity: 'View the identity site',
    },

    /* ---------------------------------------------------------------- plan */
    plan: {
      headline: 'Where are you walking?',
      fromLegend: 'From',
      toLegend: 'To',
      fromNote: 'The only station supported in this prototype',
      demoTag: 'Demo journey',
      mapLabel: 'Schematic map of Al Malaz, Riyadh',
      mapHint: 'You can also choose a destination on the map.',
      hint: 'Choose a destination to continue.',
      continue: 'Continue',
      demo: 'Use the demo journey',
      demoNote: '{from} to {to}',
      back: 'Back',
      announceDestination: '{place} selected as the destination.',
    },

    /* ---------------------------------------------------------------- preferences */
    preferences: {
      headline: 'What matters on this walk?',
      lede: 'Choose any, none or all. You can change this later.',
      groupLabel: 'Walking preferences',
      on: 'On',
      off: 'Off',
      items: {
        avoidCrowds: {
          label: 'Avoid crowds',
          evidence: 'Uses estimated crowd levels from road type and nearby busy places.',
        },
        avoidNoise: {
          label: 'Avoid noise',
          evidence: 'Uses estimated noise levels from road type and nearby busy places.',
        },
        preferGreenery: {
          label: 'Prefer greenery',
          evidence: 'Uses estimated greenery from mapped green areas and path type.',
        },
      },
      shade: {
        label: 'Prefer shade',
        evidence: 'No defensible shade data yet.',
      },
      neutralHint: 'With nothing selected, Booma shows the routes without recommending one.',
      show: 'Show routes',
      back: 'Back',
    },

    /* ---------------------------------------------------------------- compare */
    compare: {
      tripLine: '{from} to {to}',
      groupLegend: 'Choose a route',
      prefsLead: 'Preferences',
      prefsNone: 'No preferences set',
      change: 'Change preferences',
      another: 'Plan another trip',
      walk: 'Walk this route (simulation)',
      chooseHint: 'Choose a route to continue.',
      selectedWord: 'Selected',
      selectedStatus: 'Selected: {route}',
      noneSelectedStatus: 'No route selected yet',
      announceSelected: '{route} selected.',
      meterText: 'level {n} of 5',
      deltaMinutes: '+{n} min vs Fastest',
      sameTime: 'Same time as Fastest',
      lessMinutes: '{n} min less than Fastest',
      absentLead: '{label} not shown.',
      why: 'Why this route',
      howItCompares: 'How it compares',
      giveUp: 'What you give up',
      aboutNumbers: 'About these numbers',
      notKnown: 'What Booma does not know',
      safetyAccessLabel: 'Safety and access',
      observedLabel: 'Observed conditions',
      notVerified: 'Not verified',
      // The persistent notice. The first paragraph is the approved wording, word for word.
      notice: {
        text: 'Crowd, noise and greenery are simulated estimates from road type and nearby busy places. Distance and main-road share come from OpenStreetMap. No field observations yet.',
        safety: 'Safety and step-free access are not verified.',
        button: 'Data and limits',
      },
      error: {
        title: 'Booma couldn\u2019t plan this trip.',
        reasonLead: 'Reason',
        another: 'Choose another destination',
        back: 'Back to start',
      },
    },

    /** The map is supplementary. If it cannot be drawn, everything a person needs is still in the list. */
    map: {
      ariaLabel: 'Schematic map of Al Malaz, Riyadh',
      unavailable: 'The map could not be shown. Everything you need is in the list.',
    },

    /* ---------------------------------------------------------------- map layers (Compare) */
    layers: {
      summary: 'Map layers',
      summaryNow: 'Map layers: {layer}',
      lead: 'Layers colour the streets by estimated level. They are estimates from road type and nearby busy places, not measurements.',
      groupLabel: 'Map layer',
      options: {
        none: 'None (clean map)',
        crowd: 'Crowds (estimate)',
        noise: 'Noise (estimate)',
        greenery: 'Greenery (estimate)',
      },
      announceOn: '{layer} layer shown on the map.',
      announceOff: 'Map layer off. Clean map.',
    },

    /* ---------------------------------------------------------------- the simulated walk */
    walk: {
      title: 'Simulated walk',
      heading: 'Simulated walk: {route} route',
      simTag: 'Simulation',
      simNote: 'Not GPS. This walk is simulated: a marker moves along the route you chose.',
      nextLabel: 'Next',
      progressLabel: 'Walk progress',
      progressText: '{pct}% of the route',
      remainingLabel: 'Remaining',
      timeLeftLabel: 'Time left',
      timeLeft: 'about {n} min',
      timeLeftSoon: 'under 1 min',
      cuesTitle: 'Along the way',
      cuesPlaceholder: 'Notes about the streets appear here as the simulated walk passes them.',
      pause: 'Pause',
      resume: 'Resume',
      speedLegend: 'Speed',
      speedOption: '{n}x',
      skip: 'Skip to arrival',
      exit: 'Exit simulation',
      exitTitle: 'Leave the simulation?',
      exitText: 'You will go back to the routes.',
      exitKeep: 'Keep walking',
      exitConfirm: 'Leave the simulation',
      arrivedText: 'The simulated walk has reached {place}.',
      summary: 'See the journey summary',
      announceStart: 'Simulated walk started. This is not GPS.',
      announcePaused: 'Paused.',
      announceResumed: 'Resumed.',
      announceSpeed: 'Speed {n}x.',
      announceArrived: 'Arrived at {place}. The simulated walk is complete.',
      statusWalking: 'Walking (simulated)',
      statusPaused: 'Paused',
      statusDone: 'Arrived (simulated)',
      mapAriaLabel: 'Schematic map of the simulated walk',
    },

    /* ---------------------------------------------------------------- arrival and optional feedback */
    arrive: {
      title: 'Journey complete.',
      simulated: 'This was a simulated walk. Nothing here was measured on the street.',
      chosenTitle: 'The route you chose',
      mainVs: 'Main roads: {mine}% of this route, {fastest}% of the Fastest route.',
      mainSame: 'Main roads: {mine}% of this route, the same as the Fastest route.',
      gaveUpTitle: 'What you gave up',
      nothingGaveUp: 'Nothing: this is the Fastest route.',
      feedbackTitle: 'Optional feedback',
      feedbackNote: 'Your answers describe the demo and what you expected from the comparison, not how a real street feels.',
      expectation: { legend: 'Did the route meet your expectations?', yes: 'Yes', partly: 'Partly', no: 'No' },
      again: { legend: 'Would you choose this route again?', yes: 'Yes', no: 'No', unsure: 'Not sure' },
      saved: 'Saved on this device only. Nothing is sent anywhere.',
      notSaved: 'Your answers are kept for this visit only.',
      another: 'Plan another journey',
      backToRoutes: 'Back to routes',
    },

    /* ---------------------------------------------------------------- "Data and limits" dialog */
    limits: {
      title: 'Data and limits',
      close: 'Close',
      lead: 'Booma is a prototype. This is what its numbers are, where they come from and what nobody knows yet.',
      evidenceTitle: 'Five kinds of evidence',
      evidenceLead: 'Every number that can influence a choice carries one of these labels.',
      sourcesTitle: 'Where the street data comes from',
      sources: 'Street data comes from OpenStreetMap contributors under the ODbL licence, in a snapshot taken on {date}. Booma reads a saved copy of the map. It does not check anything on the ground and it does not update itself.',
      counts: 'The saved map holds {junctions} junctions and {segments} street segments, about {km} km of walkable streets in Al Malaz.',
      estimatedTitle: 'What is estimated, and how',
      estimated: 'Crowd, noise and greenery are simulated estimates, not measurements. Booma gives each street segment a rough level from its road type, the speed limit and number of lanes where OpenStreetMap records them, how close it is to a few busy places (the metro station, the zoo and the hospital) and the mapped green areas. A route gets the average of its segments, shown as Low, Moderate or High on a five-step meter. Walking time assumes a fixed pace of 4.5 km an hour.',
      knownTitle: 'What Booma does not know',
      knownLead: 'Booma has no data on:',
      known: [
        'Sidewalks and crossings',
        'Street lighting',
        'Shade',
        'Time of day',
        'Real crowds and real noise',
        'Safety',
        'Step-free access',
      ],
      noObservations: 'No field observations have been collected.',
      notNavigation: 'Not for real-world turn-by-turn reliance.',
      notGuarantee: 'Quietest is not a safety guarantee.',
    },
  }

  /** Fill {name} placeholders. A missing value stays visible as {name} so a typo is caught by tests, not hidden. */
  function fill(template, values) {
    return String(template).replace(/\{(\w+)\}/g, function (whole, name) {
      return values && Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : whole
    })
  }

  /** Every string in the dictionary, flattened, for tests that scan the copy. */
  function allStrings() {
    var out = []
    ;(function walk(node) {
      if (typeof node === 'string') out.push(node)
      else if (node && typeof node === 'object') Object.keys(node).forEach(function (k) { walk(node[k]) })
    })(COPY)
    return out
  }

  var api = deepFreeze(COPY)
  // The helpers sit beside the dictionary (not inside it) so that scanning Copy never meets a function.
  var exported = Object.freeze(Object.assign({}, api, { fill: fill, allStrings: allStrings }))
  UI.Copy = exported
  if (isNode) module.exports = exported
})(typeof globalThis !== 'undefined' ? globalThis : this)
