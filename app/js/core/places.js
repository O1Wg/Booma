/*
 * Booma core: the supported places (pure data, no DOM).
 *
 * Coordinates come from the project's earlier prototype, which took them from OpenStreetMap. The three "busy
 * places" used by the crowd and noise estimates (metro, zoo, hospital) are read from HERE by
 * scripts/build-graph.mjs, so the build and the app can never disagree about where they are.
 *
 * Descriptions are neutral KIND LABELS only. The earlier prototype's blurbs were claims nobody had checked, so they
 * are deliberately gone.
 *
 * Supported journeys: one origin (the metro station) to any of the four destinations. Nothing else is supported.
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

  // Order matters: origins first, then destinations with the demo journey first (it is the one we rehearse).
  var ALL = [
    {
      id: 'metro',
      name: 'Al Malaz Metro Station',
      kind: 'transit',
      kindLabel: 'Metro station',
      role: 'origin',
      lat: 24.66041,
      lng: 46.74455,
      labelDir: 'left',
    },
    {
      id: 'zoo',
      name: 'Malaz Zoo',
      kind: 'zoo',
      kindLabel: 'Zoo',
      role: 'destination',
      lat: 24.67677,
      lng: 46.73736,
      labelDir: 'right',
      demo: true,
    },
    {
      id: 'kap',
      name: 'King Abdullah Park',
      kind: 'park',
      kindLabel: 'Park',
      role: 'destination',
      lat: 24.66654,
      lng: 46.73685,
      labelDir: 'right',
    },
    {
      id: 'kuwait',
      name: 'Kuwait Roundabout Garden',
      kind: 'garden',
      kindLabel: 'Garden',
      role: 'destination',
      lat: 24.66621,
      lng: 46.72823,
      labelDir: 'top',
    },
    {
      id: 'hospital',
      name: 'Alam El Teb Hospital',
      kind: 'health',
      kindLabel: 'Hospital',
      role: 'destination',
      lat: 24.6713,
      lng: 46.73308,
      labelDir: 'right',
    },
  ]

  var byId = {}
  ALL.forEach(function (p) {
    byId[p.id] = p
  })

  var api = deepFreeze({
    all: ALL,
    origins: ALL.filter(function (p) {
      return p.role === 'origin'
    }),
    destinations: ALL.filter(function (p) {
      return p.role === 'destination'
    }),
    byId: byId,
    /** Where the schematic map is centred when nothing is selected (Al Malaz, Riyadh). */
    district: { name: 'Al Malaz, Riyadh', center: { lat: 24.6695, lng: 46.7365 } },
  })

  Booma.Places = api
  if (typeof module === 'object' && module.exports) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
