/*
 * Booma UI: optional feedback after a SIMULATED walk. Pure logic with an injectable storage (UMD-lite), so Node tests can
 * run it with a fake storage.
 *
 * What the answers are, and are not: the walk was a simulation, so the two questions ("Did the route meet your
 * expectations?", "Would you choose this route again?") are about the demo and what the person expected from the
 * comparison. They say nothing about how a real street feels. Every record is written with `simulated: true` so it can
 * never be mistaken for field evidence, and it stays on this device (localStorage, key booma.feedback.v1): nothing is sent.
 *
 * Storage can fail (blocked, private mode, full): then save() says so (ok: false) and the screen says the answers are kept
 * for this visit only. It never throws.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var UI = (Booma.UI = Booma.UI || {})
  var isNode = typeof module === 'object' && module.exports

  var KEY = 'booma.feedback.v1'
  var VERSION = 1
  var MAX_RECORDS = 200
  var EXPECTATION = ['yes', 'partly', 'no']
  var AGAIN = ['yes', 'no', 'unsure']
  var PREF_KEYS = ['avoidCrowds', 'avoidNoise', 'preferGreenery']

  function oneOf(list, value) {
    return list.indexOf(value) >= 0 ? value : null
  }
  function isRecord(r) {
    return !!r && typeof r === 'object' && !Array.isArray(r) && r.v === VERSION && r.simulated === true
  }

  /** The record for the journey in `state` (a state from state.js), stamped with `nowIso` by the caller. */
  function buildRecord(state, nowIso) {
    var route = null
    var routes = state && state.trip && state.trip.ok !== false && state.trip.routes ? state.trip.routes : []
    routes.forEach(function (r) {
      if (r.id === state.selectedRouteId) route = r
    })
    var prefs = {}
    PREF_KEYS.forEach(function (k) {
      prefs[k] = !!(state && state.prefs && state.prefs[k] === true)
    })
    var fb = (state && state.feedback) || {}
    return {
      v: VERSION,
      simulated: true, // always: the walk was a simulation
      savedAt: nowIso || null,
      originId: (state && state.originId) || null,
      destinationId: (state && state.destinationId) || null,
      routeRole: route ? route.role : null,
      prefs: prefs,
      expectation: oneOf(EXPECTATION, fb.expectation),
      again: oneOf(AGAIN, fb.again),
    }
  }

  /** True when at least one question has a valid answer: nothing is saved for an empty form. */
  function hasAnswer(state) {
    var fb = (state && state.feedback) || {}
    return oneOf(EXPECTATION, fb.expectation) !== null || oneOf(AGAIN, fb.again) !== null
  }

  /** Everything saved on this device, defensively: anything that is not one of our records is ignored. */
  function readAll(storage) {
    try {
      var text = storage ? storage.getItem(KEY) : null
      var list = text ? JSON.parse(text) : []
      return Array.isArray(list) ? list.filter(isRecord) : []
    } catch (e) {
      return []
    }
  }

  /**
   * Save or update one journey's record. `slot` is where this journey's earlier answers sit (null the first time): a
   * later answer updates the same record instead of adding another. Returns { ok, slot }; never throws.
   */
  function save(storage, record, slot) {
    try {
      if (!storage || !isRecord(record)) return { ok: false, slot: slot === undefined ? null : slot }
      var all = readAll(storage)
      var at = typeof slot === 'number' && slot >= 0 && slot < all.length ? slot : -1
      if (at >= 0) all[at] = record
      else {
        all.push(record)
        at = all.length - 1
      }
      if (all.length > MAX_RECORDS) {
        all = all.slice(all.length - MAX_RECORDS)
        at = Math.max(0, at - 1)
      }
      storage.setItem(KEY, JSON.stringify(all))
      return { ok: true, slot: at }
    } catch (e) {
      return { ok: false, slot: slot === undefined ? null : slot }
    }
  }

  var api = {
    KEY: KEY,
    EXPECTATION: EXPECTATION,
    AGAIN: AGAIN,
    MAX_RECORDS: MAX_RECORDS,
    buildRecord: buildRecord,
    hasAnswer: hasAnswer,
    readAll: readAll,
    save: save,
  }
  UI.Feedback = api
  if (isNode) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
