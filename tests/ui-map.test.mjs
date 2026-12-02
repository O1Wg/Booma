/*
 * The pure geometry behind the map (app/js/ui/map-math.js). The DOM part (map.js) is checked in a browser; this file pins
 * the invariants that keep the map usable and honest, against the REAL street graph and routes where that makes sense:
 *
 *   - projection and its inverse; path data stays short and valid;
 *   - "the district can never leave the viewport" (clamping), zoom towards the cursor, pinch, keyboard commands;
 *   - fit frames what it is asked to frame; follow only recentres near an edge;
 *   - route chips never overlap each other and avoid obstacles (a pin, the legend); a chip with no room is hidden;
 *   - unselected routes differ by PATTERN, the selected one is solid; layers differ by WIDTH, never by amber;
 *   - the text description names estimates as estimates, says the walker is simulated, and never claims live data.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const M = require('../app/js/ui/map-math.js')
const Engine = require('../app/js/core/engine.js')

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`)
const SIZE = { w: 800, h: 600 }
const graph = Engine.getGraph()
const lngs = graph.nodes.map((n) => n[0])
const lats = graph.nodes.map((n) => n[1])
const proj = M.createProjection((Math.min(...lngs) + Math.max(...lngs)) / 2, (Math.min(...lats) + Math.max(...lats)) / 2)
const world = M.inflateBounds(M.boundsOf(M.projectCoords(proj, graph.nodes)), M.DEFAULTS.worldMarginM)
const limits = M.zoomLimits(world, SIZE)

/* ---------------------------------------------------------------- projection and path data */

test('projection: the inverse is exact, north is up, and a degree is the documented number of metres', () => {
  const p = M.createProjection(46.7365, 24.6695)
  const [x, y] = p.project([46.7365, 24.6695])
  near(x, 0)
  near(y, 0)
  for (const [lng, lat] of [[46.74455, 24.66041], [46.73736, 24.67677], [46.72823, 24.66621]]) {
    const back = p.unproject(p.project([lng, lat]))
    near(back[0], lng, 1e-9)
    near(back[1], lat, 1e-9)
  }
  assert.ok(p.project([46.7365, 24.6795])[1] < 0, 'north is up: smaller y')
  near(p.project([46.7365 + 0.001, 24.6695])[0], 0.001 * Math.cos((24.6695 * Math.PI) / 180) * M.M_PER_DEG_LNG, 1e-6)
  near(-p.project([46.7365, 24.6695 + 0.001])[1], 0.001 * M.M_PER_DEG_LAT, 1e-6)
})

test('pathData: one valid subpath per polyline, short, rounded, and empty input is empty', () => {
  assert.equal(M.pathData([]), '')
  assert.equal(M.pathData(null), '')
  assert.equal(M.pathData([[1.04, 2.0]]), 'M1 2')
  assert.equal(M.pathData([[0, 0], [10.26, -3.5], [20, 0.04]]), 'M0 0L10.3 -3.5 20 0')
  assert.equal(M.pathData([[0.123456, 0]], 3), 'M0.123 0')
  // real route: starts with M, one L, only numbers, no NaN
  const route = Engine.planTrip('metro', 'zoo').routes[0]
  const d = M.pathData(M.projectCoords(proj, route.coords), 1)
  assert.match(d, /^M-?[\d.]+ -?[\d.]+L(?:-?[\d.]+ ?)+$/)
  assert.ok(!/NaN|Infinity/.test(d))
})

test('bounds helpers', () => {
  assert.equal(M.boundsOf([]), null)
  const b = M.boundsOf([[1, 5], [-2, 3], [4, -1]])
  assert.deepEqual(b, { minX: -2, minY: -1, maxX: 4, maxY: 5 })
  assert.deepEqual(M.unionBounds(b, { minX: 0, minY: -9, maxX: 9, maxY: 1 }), { minX: -2, minY: -9, maxX: 9, maxY: 5 })
  assert.deepEqual(M.unionBounds(null, b), b)
  assert.deepEqual(M.inflateBounds(b, 1), { minX: -3, minY: -2, maxX: 5, maxY: 6 })
  assert.deepEqual(M.boundsCenter(b), { x: 1, y: 2 })
  assert.deepEqual(M.boundsSize(b), { w: 6, h: 6 })
})

/* ---------------------------------------------------------------- view: limits, clamping, zoom, pinch */

test('zoom limits: the whole district just fits at the minimum, about 150 m across at the maximum, never inverted', () => {
  assert.ok(limits.kMin > 0 && limits.kMax > limits.kMin)
  const fit = M.visibleBounds({ k: limits.kMin, cx: 0, cy: 0 }, SIZE)
  assert.ok(fit.maxX - fit.minX >= world.maxX - world.minX - 1e-6 || fit.maxY - fit.minY >= world.maxY - world.minY - 1e-6, 'at kMin the world fits on at least one axis')
  near(SIZE.w / limits.kMax, M.DEFAULTS.minViewWidthM, 1e-6)
  for (const size of [{ w: 1, h: 1 }, { w: 0, h: 0 }, { w: 5000, h: 40 }, { w: 40, h: 5000 }]) {
    const l = M.zoomLimits(world, size)
    assert.ok(l.kMin > 0 && l.kMax >= l.kMin * 2, JSON.stringify(size))
  }
})

test('clampView: the district can never leave the viewport, whatever is asked (including NaN)', () => {
  const asks = [
    { k: 1e9, cx: 1e9, cy: -1e9 }, { k: 1e-9, cx: 0, cy: 0 }, { k: limits.kMax, cx: world.maxX * 4, cy: world.maxY * 4 },
    { k: NaN, cx: NaN, cy: NaN }, { k: limits.kMax, cx: -1e7, cy: 1e7 }, { k: limits.kMin * 3, cx: world.minX, cy: world.minY },
  ]
  for (const ask of asks) {
    const v = M.clampView(ask, world, SIZE, limits)
    assert.ok(Number.isFinite(v.k) && Number.isFinite(v.cx) && Number.isFinite(v.cy), JSON.stringify(ask))
    assert.ok(v.k >= limits.kMin - 1e-12 && v.k <= limits.kMax + 1e-12)
    const vis = M.visibleBounds(v, SIZE)
    // either the view lies inside the world, or the world is smaller than the view on that axis and the view is centred on it
    const okX = (vis.minX >= world.minX - 1e-6 && vis.maxX <= world.maxX + 1e-6) || Math.abs(v.cx - (world.minX + world.maxX) / 2) < 1e-6
    const okY = (vis.minY >= world.minY - 1e-6 && vis.maxY <= world.maxY + 1e-6) || Math.abs(v.cy - (world.minY + world.maxY) / 2) < 1e-6
    assert.ok(okX && okY, `kept inside the world: ${JSON.stringify(ask)} -> ${JSON.stringify(v)}`)
  }
})

test('worldToScreen and screenToWorld are inverses, and viewTransform agrees with them', () => {
  const v = { k: 0.7, cx: 120, cy: -340 }
  for (const p of [[0, 0], [500, 500], [-1200, 80]]) {
    const s = M.worldToScreen(v, SIZE, p)
    const back = M.screenToWorld(v, SIZE, s)
    near(back[0], p[0], 1e-6)
    near(back[1], p[1], 1e-6)
    const t = M.viewTransform(v, SIZE)
    near(p[0] * t.k + t.tx, s.x, 1e-6)
    near(p[1] * t.k + t.ty, s.y, 1e-6)
  }
  const centre = M.worldToScreen(v, SIZE, [v.cx, v.cy])
  assert.deepEqual(centre, { x: SIZE.w / 2, y: SIZE.h / 2 }, 'the view centre is the middle of the container')
})

test('zoomAt: the point under the cursor stays under the cursor (zoom towards the cursor), within the limits', () => {
  const start = M.clampView({ k: limits.kMin * 2, cx: 0, cy: 0 }, world, SIZE, limits)
  const anchor = { x: 600, y: 200 }
  const before = M.screenToWorld(start, SIZE, anchor)
  for (const factor of [1.5, 2, 0.8, 4]) {
    const next = M.zoomAt(start, factor, anchor, world, SIZE, limits)
    assert.ok(next.k >= limits.kMin && next.k <= limits.kMax)
    const after = M.screenToWorld(next, SIZE, anchor)
    // exact unless clamping at an edge of the world moved it: then it is at least the same side
    if (next.k > start.k && next.k < limits.kMax) {
      near(after[0], before[0], 1)
      near(after[1], before[1], 1)
    }
  }
  assert.equal(M.zoomAt(start, 1e9, anchor, world, SIZE, limits).k, limits.kMax, 'clamped at the closest zoom')
  assert.equal(M.zoomAt(start, 1e-9, anchor, world, SIZE, limits).k, limits.kMin, 'clamped at the widest zoom')
})

test('panByPixels and panByFraction: dragging moves the content, the arrow keys move the camera, both stay inside the world', () => {
  const start = M.clampView({ k: limits.kMin * 4, cx: 0, cy: 0 }, world, SIZE, limits)
  const dragged = M.panByPixels(start, 100, 0, world, SIZE, limits)
  assert.ok(dragged.cx < start.cx, 'dragging the content right moves the camera left')
  near(start.cx - dragged.cx, 100 / start.k, 1e-6)
  const right = M.panByFraction(start, 1, 0, undefined, world, SIZE, limits)
  near(right.cx - start.cx, (M.DEFAULTS.panFraction * SIZE.w) / start.k, 1e-6)
  assert.ok(M.panByFraction(start, -1, 0, 0.15, world, SIZE, limits).cx < start.cx)
  assert.ok(M.panByFraction(start, 0, 1, 0.15, world, SIZE, limits).cy > start.cy, 'ArrowDown shows what is south: larger y')
  const edge = M.panByFraction({ k: limits.kMax, cx: world.maxX, cy: 0 }, 1, 0, 5, world, SIZE, limits)
  assert.ok(M.visibleBounds(edge, SIZE).maxX <= world.maxX + 1e-6, 'cannot be pushed off the edge')
})

test('pinchView: two fingers zoom by the distance ratio and also pan with the midpoint', () => {
  const start = M.clampView({ k: limits.kMin * 3, cx: 100, cy: 100 }, world, SIZE, limits)
  const a0 = { x: 300, y: 300 }, b0 = { x: 500, y: 300 }
  const out = M.pinchView(start, a0, b0, { x: 200, y: 300 }, { x: 600, y: 300 }, world, SIZE, limits) // fingers twice as far apart
  near(out.k, start.k * 2, 1e-9)
  const same = M.pinchView(start, a0, b0, a0, b0, world, SIZE, limits)
  near(same.k, start.k, 1e-9)
  near(same.cx, start.cx, 1e-6)
  const panned = M.pinchView(start, a0, b0, { x: 350, y: 300 }, { x: 550, y: 300 }, world, SIZE, limits) // same spread, moved right
  near(panned.k, start.k, 1e-9)
  assert.ok(panned.cx < start.cx, 'the content followed the fingers to the right')
  assert.equal(M.pinchView(start, a0, a0, a0, b0, world, SIZE, limits).k, start.k, 'a zero start distance is "no zoom", not NaN')
})

test('keyboard commands and zoom factors: arrows pan, plus and minus zoom, zero resets, chords are left to the browser', () => {
  assert.deepEqual(M.keyCommand({ key: 'ArrowLeft' }), { type: 'pan', dx: -1, dy: 0 })
  assert.deepEqual(M.keyCommand({ key: 'ArrowRight' }), { type: 'pan', dx: 1, dy: 0 })
  assert.deepEqual(M.keyCommand({ key: 'ArrowUp' }), { type: 'pan', dx: 0, dy: -1 })
  assert.deepEqual(M.keyCommand({ key: 'ArrowDown' }), { type: 'pan', dx: 0, dy: 1 })
  for (const key of ['+', '=']) assert.deepEqual(M.keyCommand({ key }), { type: 'zoom', dir: 1 })
  for (const key of ['-', '_']) assert.deepEqual(M.keyCommand({ key }), { type: 'zoom', dir: -1 })
  assert.deepEqual(M.keyCommand({ key: '0' }), { type: 'reset' })
  assert.deepEqual(M.keyCommand({ key: '+', shiftKey: true }), { type: 'zoom', dir: 1 }, 'plus needs Shift on many keyboards')
  for (const e of [{ key: '+', ctrlKey: true }, { key: '-', metaKey: true }, { key: 'ArrowLeft', altKey: true }, { key: 'a' }, null, undefined]) assert.equal(M.keyCommand(e), null)
  assert.equal(M.zoomStepFactor(1), M.DEFAULTS.zoomStep)
  near(M.zoomStepFactor(-1), 1 / M.DEFAULTS.zoomStep)
  const w = M.wheelZoomFactor(-100, 0, false)
  assert.ok(w > 1 && w <= 2, 'scrolling up zooms in')
  assert.ok(M.wheelZoomFactor(100, 0, false) < 1)
  assert.equal(M.wheelZoomFactor(-1e9, 0, false), 2, 'one huge event cannot jump across the zoom range')
  assert.equal(M.wheelZoomFactor(1e9, 0, false), 0.5)
  assert.ok(M.wheelZoomFactor(-10, 0, true) > M.wheelZoomFactor(-10, 0, false), 'a trackpad pinch has more gain')
  assert.ok(Math.abs(Math.log(M.wheelZoomFactor(-3, 1, false))) > Math.abs(Math.log(M.wheelZoomFactor(-3, 0, false))), 'line-mode deltas are converted to pixels')
})

/* ---------------------------------------------------------------- fit and follow */

test('fitBoundsView: frames the bounds inside the padding, never closer than a 250 m span, never outside the limits', () => {
  const route = Engine.planTrip('metro', 'zoo').routes[1]
  const b = M.boundsOf(M.projectCoords(proj, route.coords))
  for (const padding of [undefined, 0, 40, { top: 10, right: 60, bottom: 10, left: 10 }]) {
    const v = M.fitBoundsView(b, SIZE, padding, world, limits)
    const pad = M.normalizePadding(padding, SIZE)
    // every corner of the content is on screen, inside the padded rectangle
    for (const corner of [[b.minX, b.minY], [b.maxX, b.maxY], [b.minX, b.maxY], [b.maxX, b.minY]]) {
      const s = M.worldToScreen(v, SIZE, corner)
      assert.ok(s.x >= pad.left - 1 && s.x <= SIZE.w - pad.right + 1 && s.y >= pad.top - 1 && s.y <= SIZE.h - pad.bottom + 1, `${JSON.stringify(padding)}: ${JSON.stringify(s)}`)
    }
    assert.ok(v.k >= limits.kMin && v.k <= limits.kMax)
  }
  // a single point is shown in its surroundings, not zoomed in to nothing
  const dot = M.fitBoundsView({ minX: 10, minY: 10, maxX: 10, maxY: 10 }, SIZE, 0, world, limits)
  assert.ok(SIZE.w / dot.k >= M.DEFAULTS.minFitSpanM - 1 || dot.k === limits.kMax)
  // padding can never swallow the container
  const huge = M.normalizePadding({ top: 9999, bottom: 9999, left: 9999, right: 9999 }, SIZE)
  assert.ok(huge.left + huge.right <= SIZE.w * 0.7 + 1e-6 && huge.top + huge.bottom <= SIZE.h * 0.7 + 1e-6)
})

test('follow: no move while the walker is comfortably inside the view, a full recentre once it nears an edge', () => {
  const view = { k: 1, cx: 0, cy: 0 }
  assert.equal(M.followTarget(view, SIZE, [10, 10]), null)
  assert.equal(M.followTarget(view, SIZE, [SIZE.w * 0.29, 0]), null, 'inside the 20% margin')
  const target = M.followTarget(view, SIZE, [SIZE.w * 0.45, 0])
  assert.deepEqual(target, { k: 1, cx: SIZE.w * 0.45, cy: 0 }, 'recentred on the walker, same zoom')
  assert.equal(M.followTarget(view, SIZE, [0, SIZE.h * 0.49]).cy, SIZE.h * 0.49)
  const w = M.viewForWidth(400, [50, 60], world, SIZE, limits)
  near(w.k, SIZE.w / 400, 1e-9)
  near(w.cx, 50, 1e-6)
  near(M.interpolateView({ k: 1, cx: 0, cy: 0 }, { k: 4, cx: 10, cy: 10 }, 0.5).k, 2, 1e-9)
  assert.equal(M.easeOutCubic(0), 0)
  assert.equal(M.easeOutCubic(1), 1)
  assert.equal(M.easeOutCubic(-3), 0)
  assert.equal(M.showMinorStreets(M.DEFAULTS.minorStreetsMinK), true)
  assert.equal(M.showMinorStreets(M.DEFAULTS.minorStreetsMinK / 2), false)
})

/* ---------------------------------------------------------------- route chips */

function chipItems(trip, view, size) {
  return trip.routes.map((route) => {
    const pts = M.projectCoords(proj, route.coords).map((p) => {
      const s = M.worldToScreen(view, size, p)
      return [s.x, s.y]
    })
    const others = trip.routes.filter((r) => r !== route).map((r) => M.projectCoords(proj, r.coords))
    const txt = M.routeLabelParts(route)
    return {
      id: route.id, pts, cum: M.polylineCumulative(pts), pref: M.labelFractionFor(route.role, trip.routes.length),
      w: M.estimateTextWidth(`${txt.role} ${txt.time}`, 12, true) + 34, h: M.LABEL.h,
      clear: M.sampleClearance(M.projectCoords(proj, route.coords), others, 200), k: view.k,
    }
  })
}

test('route chips: for every real trip the chips stay on screen and never overlap each other', () => {
  for (const dest of ['zoo', 'kap', 'kuwait', 'hospital']) {
    const trip = Engine.planTrip('metro', dest)
    const all = trip.routes.flatMap((r) => M.projectCoords(proj, r.coords))
    for (const size of [{ w: 375, h: 300 }, { w: 832, h: 727 }]) {
      const l = M.zoomLimits(world, size)
      const view = M.fitBoundsView(M.boundsOf(all), size, undefined, world, l)
      const items = chipItems(trip, view, size)
      const placed = M.layoutRouteLabels(items, [], size)
      const rects = []
      for (const it of items) {
        const p = placed[it.id]
        assert.ok(p, `${dest} ${it.id}`)
        if (!p.visible) continue
        const rect = M.centeredRect(p.x, p.y, it.w, it.h)
        assert.ok(rect.x >= -1 && rect.y >= -1 && rect.x + rect.w <= size.w + 1 && rect.y + rect.h <= size.h + 1, `${dest} ${it.id} on screen: ${JSON.stringify(rect)}`)
        for (const other of rects) assert.equal(M.rectOverlapArea(rect, other), 0, `${dest} ${it.id} overlaps another chip`)
        rects.push(rect)
      }
      assert.ok(rects.length >= 2, `${dest} ${size.w}px: at least two chips are visible`)
    }
  }
})

test('route chips keep clear of an obstacle (a pin, the legend) and are hidden rather than drawn off screen', () => {
  const trip = Engine.planTrip('metro', 'zoo')
  const size = { w: 832, h: 727 }
  const l = M.zoomLimits(world, size)
  const view = M.fitBoundsView(M.boundsOf(trip.routes.flatMap((r) => M.projectCoords(proj, r.coords))), size, undefined, world, l)
  const items = chipItems(trip, view, size)
  const free = M.layoutRouteLabels(items, [], size)
  const target = items[2]
  const spot = free[target.id]
  assert.ok(spot.visible)
  // put a legend-sized obstacle exactly where the chip wants to be: it must move away from it
  const block = { x: spot.x - 90, y: spot.y - 60, w: 180, h: 120, weight: 8 }
  const moved = M.layoutRouteLabels(items, [block], size)[target.id]
  if (moved.visible) assert.equal(M.rectOverlapArea(M.centeredRect(moved.x, moved.y, target.w, target.h), block), 0, 'the chip slid to a clear stretch')
  // a route that is entirely off screen is not drawn at all
  const offscreen = { ...target, pts: target.pts.map(([x, y]) => [x + 5000, y]), cum: target.cum }
  assert.equal(M.layoutRouteLabels([offscreen], [], size)[target.id].visible, false)
  // degenerate routes do not crash
  assert.equal(M.layoutRouteLabels([{ id: 'x', pts: [], cum: [], pref: 0.5, w: 100, h: 24 }], [], size).x.visible, false)
})

test('chip label parts and the role -> fraction table: Fastest early, Quietest late', () => {
  assert.deepEqual(M.routeLabelParts({ role: 'fastest', label: 'Fastest', durationMin: 38 }), { role: 'FASTEST', time: '38 min' })
  assert.deepEqual(M.routeLabelParts({ role: 'quietest', durationMin: NaN }), { role: 'QUIETEST', time: '' })
  assert.ok(M.labelFractionFor('fastest', 3) < M.labelFractionFor('balanced', 3) && M.labelFractionFor('balanced', 3) < M.labelFractionFor('quietest', 3))
  assert.match(M.routeAriaLabel({ role: 'fastest', label: 'Fastest', durationMin: 38 }, false), /^Select Fastest route, estimated 38 minutes$/)
  assert.match(M.routeAriaLabel({ role: 'fastest', label: 'Fastest', durationMin: 1 }, true), /^Fastest route, estimated 1 minute, selected$/)
  assert.equal(M.pinAriaLabel({ name: 'Malaz Zoo', kindLabel: 'Zoo' }, 'destination'), 'Malaz Zoo, Zoo, destination')
  assert.equal(M.pinAriaLabel({ name: 'Al Malaz Metro Station', kindLabel: 'Metro station' }, 'origin'), 'Al Malaz Metro Station, Metro station, start')
})

/* ---------------------------------------------------------------- styles: pattern, width, never amber */

test('route styles: unselected routes differ by PATTERN (solid, dashed, dotted); the selected route is solid and thicker', () => {
  const fastest = M.routeStyle('fastest', false)
  const balanced = M.routeStyle('balanced', false)
  const quietest = M.routeStyle('quietest', false)
  assert.deepEqual([fastest.pattern, balanced.pattern, quietest.pattern], ['solid', 'dashed', 'dotted'])
  assert.equal(fastest.dash, null)
  assert.ok(balanced.dash && quietest.dash && balanced.dash !== quietest.dash)
  for (const role of ['fastest', 'balanced', 'quietest']) {
    const sel = M.routeStyle(role, true)
    assert.equal(sel.pattern, 'solid')
    assert.equal(sel.dash, null)
    assert.ok(sel.lineW > M.routeStyle(role, false).lineW, 'selected is thicker')
    assert.ok(sel.casingW > sel.lineW, 'every line has a casing')
  }
  assert.equal(M.routeStyle('mystery', false).pattern, 'solid', 'an unknown role is drawn plainly')
  assert.equal(M.dashArray(null, 3), null)
})

test('layers: widths strictly increase with the band, an unknown band is never drawn, and the words match the layer', () => {
  const widths = M.BAND_ORDER.map((b) => M.bandStyle(b).widthPx)
  assert.deepEqual(M.BAND_ORDER, ['low', 'moderate', 'high'])
  assert.ok(widths[0] < widths[1] && widths[1] < widths[2], `widths ${widths}`)
  for (const bad of [null, undefined, '', 'extreme', 3, 'constructor', '__proto__']) assert.equal(M.bandStyle(bad), null, String(bad))
  assert.equal(M.layerInfo('crowd').title, 'Crowds (estimate)')
  assert.equal(M.layerInfo('noise').title, 'Noise (estimate)')
  assert.equal(M.layerInfo('greenery').title, 'Greenery (estimate)')
  assert.equal(M.layerInfo('greenery').field, 'green')
  assert.deepEqual(M.layerInfo('crowd').words, { low: 'Lower', moderate: 'Moderate', high: 'Higher' })
  assert.deepEqual(M.layerInfo('greenery').words, { low: 'Less green', moderate: 'Some green', high: 'More green' })
  for (const bad of [undefined, null, 'decibels', '', 'constructor', 42]) assert.equal(M.layerInfo(bad).id, 'none', `${bad} is the clean map`)
  for (const id of ['crowd', 'noise', 'greenery']) assert.match(M.layerInfo(id).source, /not measured|estimate/i, `${id} says where it comes from`)
  // a band applied to every real segment: nothing is drawn as "low" because it was unknown
  const Indicators = require('../app/js/core/indicators.js')
  assert.equal(Indicators.band(null), null)
  assert.equal(M.bandStyle(Indicators.band(null)), null)
})

/* ---------------------------------------------------------------- the text alternative */

test('describeMap: names the routes with ESTIMATED minutes, the selection, the layer and the simulated walker; never live, never GPS', () => {
  const trip = Engine.planTrip('metro', 'zoo')
  const base = {
    title: 'Schematic map of Al Malaz, Riyadh', origin: { name: 'Al Malaz Metro Station' }, destination: { name: 'Malaz Zoo' }, others: [],
    routes: trip.routes.map((r) => ({ id: r.id, role: r.role, label: r.label, durationMin: r.durationMin })), selectedId: trip.routes[2].id, layer: 'none', walker: false,
  }
  const text = M.describeMap(base)
  assert.match(text, /Start: Al Malaz Metro Station\./)
  assert.match(text, /Destination: Malaz Zoo\./)
  assert.match(text, /Three routes are drawn: Fastest, estimated 38 minutes; Balanced, estimated 40 minutes; Quietest, estimated 42 minutes\./)
  assert.match(text, /Selected route: Quietest\./)
  assert.match(text, /Map layer: none\./)
  assert.match(text, /OpenStreetMap contributors \(ODbL\)/)
  assert.ok(!/walker/i.test(text), 'no walker, no mention')
  const neutral = M.describeMap({ ...base, selectedId: null })
  assert.match(neutral, /No route is selected\./)
  const layered = M.describeMap({ ...base, layer: 'noise', walker: true })
  assert.match(layered, /Map layer: Noise \(estimate\)\. Estimated from road type and nearby busy places\. Not measured\./)
  assert.match(layered, /A simulated walker marker is shown\. This is a simulation, not GPS\./)
  assert.match(M.describeMap({ ...base, routes: [], selectedId: null }), /No routes are drawn\./)
  assert.match(M.describeMap({ ...base, routes: [base.routes[0]] }), /One route is drawn: Fastest, estimated 38 minutes\./)
  for (const t of [text, neutral, layered]) {
    assert.ok(!/real-?time|\blive\b|decibel|safe route|verified safe/i.test(t), t)
    assert.ok(!/\bGPS\b/.test(t.replace(/not GPS/g, '')), 'GPS only as a disclaimer')
  }
})

test('routesSignature: the same routes give the same signature, different routes do not', () => {
  const a = Engine.planTrip('metro', 'zoo').routes
  const b = Engine.planTrip('metro', 'kap').routes
  assert.equal(M.routesSignature(a), M.routesSignature(a))
  assert.notEqual(M.routesSignature(a), M.routesSignature(b))
  assert.equal(M.routesSignature([]), '')
  assert.equal(M.routesSignature(null), '')
})

test('the polyline helpers: cumulative length, a point at a fraction, and the distance from a point to a segment', () => {
  const pts = [[0, 0], [3, 4], [3, 14]]
  assert.deepEqual(M.polylineCumulative(pts), [0, 5, 15])
  assert.deepEqual({ x: M.pointAtFraction(pts, [0, 5, 15], 0).x, y: M.pointAtFraction(pts, [0, 5, 15], 0).y }, { x: 0, y: 0 })
  const mid = M.pointAtFraction(pts, [0, 5, 15], 1 / 3)
  near(mid.x, 3, 1e-9)
  near(mid.y, 4, 1e-9)
  const end = M.pointAtFraction(pts, [0, 5, 15], 1)
  near(end.x, 3, 1e-9)
  near(end.y, 14, 1e-9)
  near(M.pointSegmentDistance([0, 3], [0, 0], [10, 0]), 3)
  near(M.pointSegmentDistance([-4, 0], [0, 0], [10, 0]), 4, 1e-9)
  near(M.pointSegmentDistance([5, 5], [2, 2], [2, 2]), Math.hypot(3, 3), 1e-9)
  assert.equal(M.rectOverlapArea({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 }), 25)
  assert.equal(M.rectOverlapArea({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 }), 0)
})
