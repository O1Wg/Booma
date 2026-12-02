/*
 * Booma UI: application state. Pure logic, no DOM, so Node tests can require() it (UMD-lite, docs/ARCHITECTURE.md section 8).
 *
 * What lives here
 *   - the state shape and its reducers (every transition is a pure function: old state in, new state out)
 *   - the selection rules (who is "selected" on Compare, and why)
 *   - hash routes and their guards (no dead ends)
 *   - sessionStorage (de)serialisation with an INJECTABLE storage, so tests can pass a fake one
 *   - the screens registry that later screens (walk, arrive) simply register themselves into
 *
 * State shape (docs/UI-SPEC.md section 2)
 *   { originId, destinationId, prefs, trip, evaluation, selectedRouteId, layer, walk, feedback }
 *   plus two fields that make the selection rules explicit: manualRouteId (the route the person chose, persisted) and
 *   selectionSource ('manual' | 'recommended' | 'none'). selectedRouteId is DERIVED from them, never set directly.
 *
 * Selection rules (the product's "recommend, explain, never force")
 *   - NEUTRAL (no preference on): nothing is pre-selected. Pre-selecting Fastest would quietly act as a recommendation.
 *   - PERSONALISED: the recommended route is pre-selected until the person chooses another route.
 *   - A manual choice is kept when preferences change (unless that route no longer exists) and is never overridden by
 *     the recommendation. Changing the destination clears it, because the routes are different routes.
 *   - If the evaluation says there is not enough evidence to recommend, nothing is pre-selected either.
 *
 * trip and evaluation are recomputed on EVERY change of destination or preferences, so a stale evaluation cannot exist.
 * The engine memoises trips, so this is cheap, and both objects are deeply frozen: copy before sorting.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var UI = (Booma.UI = Booma.UI || {})
  var isNode = typeof module === 'object' && module.exports
  var Engine = isNode ? require('../core/engine.js') : Booma.Engine
  if (!Engine) throw new Error('Booma.Engine is missing: load js/core/engine.js before js/ui/state.js')

  var hasOwn = function (o, k) {
    return Object.prototype.hasOwnProperty.call(o, k)
  }

  /** Hash routes. welcome is "#/", the others are "#/<name>". walk and arrive exist only once their screens register. */
  var ROUTES = ['welcome', 'plan', 'preferences', 'compare', 'walk', 'arrive']
  var PREF_KEYS = Engine.PREFERENCES.map(function (p) {
    return p.key
  })
  var LAYERS = ['none', 'crowd', 'noise', 'greenery']
  var STORAGE_KEY = 'booma.session.v1'
  var STORAGE_VERSION = 1

  /* ---------------------------------------------------------------- small builders */

  function emptyPrefs() {
    var out = {}
    PREF_KEYS.forEach(function (k) {
      out[k] = false
    })
    return out
  }
  /** Only an actual `true` selects a preference (the engine reads them the same way). */
  function normalisePrefs(input) {
    var out = emptyPrefs()
    if (input && typeof input === 'object') {
      PREF_KEYS.forEach(function (k) {
        out[k] = input[k] === true
      })
    }
    return out
  }
  // The walk and arrive screens' state: plain, resettable objects. status: idle | walking | paused | done.
  // progressM is written at the milestones only (start, pause, arrival), not on every step of the simulation.
  function freshWalk() {
    return { status: 'idle', progressM: 0, speed: 1 }
  }
  // slot: where this journey's answers sit in the saved list on this device (null until something is saved).
  function freshFeedback() {
    return { expectation: null, again: null, slot: null }
  }

  function placeById(engine, id) {
    return typeof id === 'string' && hasOwn(engine.places.byId, id) ? engine.places.byId[id] : null
  }
  function isDestination(engine, id) {
    var p = placeById(engine, id)
    return !!p && p.role === 'destination'
  }
  function isOrigin(engine, id) {
    var p = placeById(engine, id)
    return !!p && p.role === 'origin'
  }
  function hasRoute(trip, id) {
    return !!(trip && trip.ok !== false && trip.routes) && trip.routes.some(function (r) {
      return r.id === id
    })
  }

  function initialState(engine) {
    engine = engine || Engine
    var origin = engine.places.origins[0]
    return {
      originId: origin ? origin.id : null,
      destinationId: null,
      prefs: emptyPrefs(),
      trip: null,
      evaluation: null,
      manualRouteId: null,
      selectedRouteId: null,
      selectionSource: 'none',
      layer: 'none',
      walk: freshWalk(),
      feedback: freshFeedback(),
    }
  }

  /* ---------------------------------------------------------------- selection */

  /**
   * Who is selected, and why.
   * Returns { id, source, manual }: manual is the manual choice if it still exists in this trip, else null.
   */
  function resolveSelection(trip, evaluation, manualRouteId) {
    if (!trip || trip.ok === false || !trip.routes) return { id: null, source: 'none', manual: null }
    if (typeof manualRouteId === 'string' && hasRoute(trip, manualRouteId)) {
      return { id: manualRouteId, source: 'manual', manual: manualRouteId }
    }
    var rec = evaluation && evaluation.recommendedId
    if (typeof rec === 'string' && hasRoute(trip, rec)) return { id: rec, source: 'recommended', manual: null }
    return { id: null, source: 'none', manual: null }
  }

  /**
   * Recompute everything that is derived: the trip, the evaluation and the selection. Called by every reducer that
   * touches the destination, the preferences or the manual choice, so no evaluation is ever stale.
   */
  function settle(state, engine) {
    var trip = state.destinationId ? engine.planTrip(state.originId, state.destinationId) : null
    var evaluation = trip ? engine.evaluate(trip, state.prefs) : null
    var sel = resolveSelection(trip, evaluation, state.manualRouteId)
    var routeChanged = sel.id !== state.selectedRouteId
    return Object.assign({}, state, {
      trip: trip,
      evaluation: evaluation,
      manualRouteId: sel.manual,
      selectedRouteId: sel.id,
      selectionSource: sel.source,
      // a walk or a piece of feedback belongs to one route: a different route starts them afresh
      walk: routeChanged ? freshWalk() : state.walk,
      feedback: routeChanged ? freshFeedback() : state.feedback,
    })
  }

  /* ---------------------------------------------------------------- reducers */

  function isPlainObject(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v)
  }

  /**
   * reduce(state, action, engine?) -> state. Invalid input returns the SAME state object (no change, no notification).
   *
   *   { type: 'selectDestination', id }     a supported destination; changing it clears the manual route choice
   *   { type: 'clearDestination' }
   *   { type: 'setPref', key, value }       one preference (value must be a boolean)
   *   { type: 'setPrefs', prefs }           all three at once (anything but `true` means off)
   *   { type: 'selectRoute', id }           the person's own choice, any route of the current trip
   *   { type: 'clearRoute' }                forget the manual choice
   *   { type: 'setLayer', layer }           the map layer picked on Compare (none | crowd | noise | greenery)
   *   { type: 'patchWalk', patch } / { type: 'patchFeedback', patch }   the simulated walk and the optional feedback
   *   { type: 'reset' }
   */
  function reduce(state, action, engine) {
    engine = engine || Engine
    if (!action || typeof action !== 'object') return state
    switch (action.type) {
      case 'selectDestination': {
        if (!isDestination(engine, action.id) || state.destinationId === action.id) return state
        return settle(Object.assign({}, state, { destinationId: action.id, manualRouteId: null }), engine)
      }
      case 'clearDestination': {
        if (state.destinationId === null) return state
        return settle(Object.assign({}, state, { destinationId: null, manualRouteId: null }), engine)
      }
      case 'setPref': {
        if (PREF_KEYS.indexOf(action.key) < 0 || typeof action.value !== 'boolean') return state
        if (state.prefs[action.key] === action.value) return state
        var prefs = Object.assign({}, state.prefs)
        prefs[action.key] = action.value
        return settle(Object.assign({}, state, { prefs: prefs }), engine)
      }
      case 'setPrefs': {
        var next = normalisePrefs(action.prefs)
        var same = PREF_KEYS.every(function (k) {
          return next[k] === state.prefs[k]
        })
        return same ? state : settle(Object.assign({}, state, { prefs: next }), engine)
      }
      case 'selectRoute': {
        if (!hasRoute(state.trip, action.id)) return state
        // Choosing the route that is already pre-selected still turns it into the person's own choice, so a later
        // change of preferences cannot move the selection away from it.
        if (state.manualRouteId === action.id) return state
        return settle(Object.assign({}, state, { manualRouteId: action.id }), engine)
      }
      case 'clearRoute': {
        if (state.manualRouteId === null) return state
        return settle(Object.assign({}, state, { manualRouteId: null }), engine)
      }
      case 'setLayer': {
        if (LAYERS.indexOf(action.layer) < 0 || state.layer === action.layer) return state
        return Object.assign({}, state, { layer: action.layer })
      }
      case 'patchWalk': {
        if (!isPlainObject(action.patch)) return state
        return Object.assign({}, state, { walk: Object.assign({}, state.walk, action.patch) })
      }
      case 'patchFeedback': {
        if (!isPlainObject(action.patch)) return state
        return Object.assign({}, state, { feedback: Object.assign({}, state.feedback, action.patch) })
      }
      case 'reset':
        return initialState(engine)
      default:
        return state
    }
  }

  /* ---------------------------------------------------------------- routes and guards */

  /** "#/plan" -> { name: 'plan', known: true }. Anything unrecognised is { name: 'welcome', known: false }. */
  function parseHash(hash) {
    if (hash === undefined || hash === null) return { name: 'welcome', known: true } // no hash at all is just the start
    if (typeof hash !== 'string') return { name: 'welcome', known: false }
    var h = hash.toLowerCase()
    if (h === '' || h === '#' || h === '#/') return { name: 'welcome', known: true }
    var m = /^#\/([a-z]+)\/?$/.exec(h)
    if (m && m[1] !== 'welcome' && ROUTES.indexOf(m[1]) >= 0) return { name: m[1], known: true }
    return { name: 'welcome', known: false }
  }
  function hashFor(name) {
    return name === 'welcome' || ROUTES.indexOf(name) < 0 ? '#/' : '#/' + name
  }

  /**
   * Where should this route really go? No dead ends: a screen that cannot work yet sends the person to the nearest one
   * that can, with a short note saying why.
   *
   *   guard('compare', state, available) -> { name, redirected, notice, reason }
   *
   * walk needs a trip and a selected route; arrive also needs a finished simulated walk (walk.status === 'done').
   * available: names of the registered screens (a screen that has not registered is not a route).
   * notice: a key of Copy.notices, or null.
   */
  function guard(name, state, available) {
    var wanted = ROUTES.indexOf(name) >= 0 ? name : 'welcome'
    if (Array.isArray(available) && available.indexOf(wanted) < 0) {
      return { name: 'welcome', redirected: true, notice: null, reason: 'unavailable' }
    }
    var hasDestination = !!(state && state.destinationId)
    if ((wanted === 'preferences' || wanted === 'compare') && !hasDestination) {
      return { name: 'plan', redirected: true, notice: 'choose-destination', reason: 'no-destination' }
    }
    if (wanted === 'walk' || wanted === 'arrive') {
      if (!state || !state.trip) return { name: 'plan', redirected: true, notice: 'choose-destination', reason: 'no-trip' }
      if (!state.selectedRouteId) return { name: 'compare', redirected: true, notice: 'choose-route', reason: 'no-route' }
    }
    // "Journey complete." must never be shown for a journey that was not completed: Arrive needs a finished simulated walk.
    if (wanted === 'arrive' && !(state.walk && state.walk.status === 'done')) {
      return { name: 'compare', redirected: true, notice: 'walk-first', reason: 'not-walked' }
    }
    return { name: wanted, redirected: wanted !== name, notice: null, reason: null }
  }

  /* ---------------------------------------------------------------- persistence (sessionStorage) */

  /** What is kept for a reload: the destination, the preferences and the person's own route choice. Nothing derived. */
  function serialise(state) {
    return JSON.stringify({
      v: STORAGE_VERSION,
      originId: state.originId,
      destinationId: state.destinationId,
      prefs: state.prefs,
      manualRouteId: state.manualRouteId,
    })
  }

  /**
   * Read saved text defensively. Corrupt, foreign or outdated data is ignored, never trusted: every id is checked
   * against the places the engine really supports. Returns null when there is nothing usable.
   */
  function parseSaved(text, engine) {
    engine = engine || Engine
    var data
    try {
      data = JSON.parse(text)
    } catch (e) {
      return null
    }
    if (!isPlainObject(data) || data.v !== STORAGE_VERSION) return null
    return {
      originId: isOrigin(engine, data.originId) ? data.originId : null,
      destinationId: isDestination(engine, data.destinationId) ? data.destinationId : null,
      prefs: normalisePrefs(data.prefs),
      manualRouteId: typeof data.manualRouteId === 'string' ? data.manualRouteId : null,
    }
  }

  function readStorage(storage) {
    try {
      return storage ? storage.getItem(STORAGE_KEY) : null
    } catch (e) {
      return null // blocked, private mode, quota: the app simply starts fresh
    }
  }
  /** Returns true when the state was saved. Never throws. */
  function saveState(storage, state) {
    try {
      if (!storage) return false
      storage.setItem(STORAGE_KEY, serialise(state))
      return true
    } catch (e) {
      return false
    }
  }
  function clearSaved(storage) {
    try {
      if (storage) storage.removeItem(STORAGE_KEY)
    } catch (e) {
      /* nothing to do */
    }
  }

  /** A fresh state, then whatever was saved, replayed through the same reducers so the rules cannot be bypassed. */
  function loadState(storage, engine) {
    engine = engine || Engine
    var state = initialState(engine)
    var text = readStorage(storage)
    var saved = text ? parseSaved(text, engine) : null
    if (!saved) return state
    if (saved.originId) state = Object.assign({}, state, { originId: saved.originId })
    if (saved.destinationId) state = reduce(state, { type: 'selectDestination', id: saved.destinationId }, engine)
    state = reduce(state, { type: 'setPrefs', prefs: saved.prefs }, engine)
    if (saved.manualRouteId) state = reduce(state, { type: 'selectRoute', id: saved.manualRouteId }, engine)
    return state
  }

  /* ---------------------------------------------------------------- store */

  /**
   * A tiny store: getState(), dispatch(action), subscribe(listener) -> unsubscribe.
   * options: { engine?, storage? }. dispatch saves to storage and notifies listeners only when the state changed.
   */
  function createStore(options) {
    var engine = (options && options.engine) || Engine
    var storage = options && options.storage ? options.storage : null
    var state = loadState(storage, engine)
    var listeners = []
    return {
      getState: function () {
        return state
      },
      dispatch: function (action) {
        var next = reduce(state, action, engine)
        if (next === state) return state
        state = next
        saveState(storage, state)
        listeners.slice().forEach(function (fn) {
          fn(state, action)
        })
        return state
      },
      subscribe: function (fn) {
        listeners.push(fn)
        return function () {
          var i = listeners.indexOf(fn)
          if (i >= 0) listeners.splice(i, 1)
        }
      },
    }
  }

  /* ---------------------------------------------------------------- screens registry */

  /**
   * Screens register themselves: Booma.UI.screens.register({ id, title, render(ctx), teardown?(), announce?(ctx) }).
   * A later screens/walk.js and screens/arrive.js only have to be loaded (a script tag in app/index.html) and call
   * register(). Nothing else in the app has to change: the router and the guards read this registry.
   */
  function createRegistry() {
    var screens = {}
    var registry = {
      register: function (def) {
        if (!def || ROUTES.indexOf(def.id) < 0) throw new Error('Booma.UI.screens.register: unknown screen id "' + (def && def.id) + '"')
        if (typeof def.render !== 'function') throw new Error('Booma.UI.screens.register: "' + def.id + '" needs a render(ctx) function')
        if (typeof def.title !== 'string' || !def.title) throw new Error('Booma.UI.screens.register: "' + def.id + '" needs a title')
        if (hasOwn(screens, def.id)) throw new Error('Booma.UI.screens.register: "' + def.id + '" is already registered')
        screens[def.id] = Object.freeze(Object.assign({}, def))
        return screens[def.id]
      },
      has: function (id) {
        return hasOwn(screens, id)
      },
      get: function (id) {
        return hasOwn(screens, id) ? screens[id] : null
      },
      ids: function () {
        return Object.keys(screens)
      },
    }
    return registry
  }

  var api = {
    ROUTES: ROUTES,
    PREF_KEYS: PREF_KEYS,
    LAYERS: LAYERS,
    STORAGE_KEY: STORAGE_KEY,
    initialState: initialState,
    reduce: reduce,
    resolveSelection: resolveSelection,
    parseHash: parseHash,
    hashFor: hashFor,
    guard: guard,
    serialise: serialise,
    parseSaved: parseSaved,
    loadState: loadState,
    saveState: saveState,
    clearSaved: clearSaved,
    createStore: createStore,
    createRegistry: createRegistry,
    screens: createRegistry(),
  }
  UI.State = api
  UI.screens = api.screens
  if (isNode) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
