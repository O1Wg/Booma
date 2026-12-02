/*
 * Booma map maths: the PURE half of the schematic map (docs/UI-SPEC.md section 6).
 *
 * No DOM, no clock, no randomness, no timers, no network, no storage. Every function takes numbers, arrays or plain
 * objects and returns the same, so tests/ui-map.test.mjs can pin each rule under Node. app/js/ui/map.js owns the DOM and
 * only calls into this file.
 *
 * Load order (classic scripts): ... js/ui/map-math.js, then js/ui/map.js. In Node: require('./map-math.js').
 *
 * Vocabulary used throughout
 *   lngLat  [lng, lat] in degrees (the engine's order).
 *   world   [x, y] in METRES around the projection origin. x grows east, y grows SOUTH (so y already points "down the
 *           screen" and no axis flip is needed anywhere else).
 *   screen  [x, y] in CSS pixels, origin at the top-left of the map container.
 *   view    { k, cx, cy }: k = pixels per metre, (cx, cy) = the world point shown at the centre of the container.
 *           Everything about pan and zoom is a pure function of (view, size, world); the DOM just applies the result.
 *   size    { w, h } of the container in CSS pixels.
 *   bounds  { minX, minY, maxX, maxY } in world metres.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var isNode = typeof module === 'object' && module.exports

  /* ------------------------------------------------------------------ constants */

  /** Metres per degree. Longitude is scaled by cos(latitude of the origin); both figures are the brief's. */
  var M_PER_DEG_LNG = 111320
  var M_PER_DEG_LAT = 110574

  var DEFAULTS = {
    /** The closest zoom: the container shows about this many metres across (spec: "about a 150 m wide view"). */
    minViewWidthM: 150,
    /** Breathing room added around the street network, so the district never touches the container edge at minimum zoom. */
    worldMarginM: 120,
    /** fit() never frames less than this many metres, so one pin or one short route is still shown in its surroundings. */
    minFitSpanM: 250,
    /** One zoom button / key press. 2 = one "level": district to street level in about five presses. */
    zoomStep: 2,
    /** Arrow keys pan this share of the view per press. */
    panFraction: 0.15,
    /** follow() recentres only when the walker is closer than this share of the view to an edge. */
    followMargin: 0.2,
    /** Short ease for programmatic moves (the DOM layer makes it instant under prefers-reduced-motion). */
    animateMs: 240,
    /**
     * Service roads, footpaths and tracks are only drawn from this zoom (px per metre) upwards. Zoomed further out they are a
     * few pixels long and only add clutter, and they are a quarter of all segments: dropping them there roughly halves the
     * cost of a frame at whole-district zoom (measured). Routes are drawn at every zoom regardless.
     */
    minorStreetsMinK: 0.18,
    /**
     * Default room fit() leaves round the content, in px. Modest on purpose: on a phone-sized map every pixel of padding is
     * pin spacing lost. The right side is larger because the zoom buttons sit there, and the bottom clears the attribution.
     */
    fitPadding: { top: 32, right: 72, bottom: 40, left: 32 },
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v))
  }
  function isNum(v) {
    return typeof v === 'number' && isFinite(v)
  }
  function hasOwn(o, k) {
    return Object.prototype.hasOwnProperty.call(o, k)
  }

  /** Number to text with at most `d` decimals and no trailing zeros ("12.50" -> "12.5", "-0.0" -> "0"). Keeps path data short. */
  function fmt(n, d) {
    var s = n.toFixed(d)
    if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '')
    return s === '-0' ? '0' : s
  }

  /* ------------------------------------------------------------------ projection */

  /**
   * Equirectangular projection around (lng0, lat0): x = (lng - lng0) * cos(lat0) * 111320, y = -(lat - lat0) * 110574.
   * Over a district a few kilometres across the error against a true projection is far below a pixel, and it keeps the
   * schematic map trivially invertible (unproject is the exact inverse, so a tap can be turned back into a place).
   */
  function createProjection(lng0, lat0) {
    var kx = Math.cos((lat0 * Math.PI) / 180) * M_PER_DEG_LNG
    return {
      lng0: lng0,
      lat0: lat0,
      kx: kx,
      ky: M_PER_DEG_LAT,
      project: function (lngLat) {
        return [(lngLat[0] - lng0) * kx, -(lngLat[1] - lat0) * M_PER_DEG_LAT]
      },
      unproject: function (xy) {
        return [lng0 + xy[0] / kx, lat0 - xy[1] / M_PER_DEG_LAT]
      },
    }
  }

  /** [[lng,lat]...] -> [[x,y]...] */
  function projectCoords(proj, coords) {
    var out = new Array(coords.length)
    for (var i = 0; i < coords.length; i++) out[i] = proj.project(coords[i])
    return out
  }

  /**
   * SVG path data for one polyline: "M x y L x y x y ..." (implicit line-to after the first L). Positions are rounded to
   * `decimals` (default 1 = 10 cm), far finer than a pixel even at the closest zoom.
   */
  function pathData(points, decimals) {
    var d = decimals === undefined ? 1 : decimals
    if (!points || !points.length) return ''
    var out = 'M' + fmt(points[0][0], d) + ' ' + fmt(points[0][1], d)
    if (points.length > 1) {
      out += 'L'
      for (var i = 1; i < points.length; i++) out += (i > 1 ? ' ' : '') + fmt(points[i][0], d) + ' ' + fmt(points[i][1], d)
    }
    return out
  }

  /* ------------------------------------------------------------------ bounds */

  function boundsOf(points) {
    if (!points || !points.length) return null
    var b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
    for (var i = 0; i < points.length; i++) {
      var p = points[i]
      if (p[0] < b.minX) b.minX = p[0]
      if (p[0] > b.maxX) b.maxX = p[0]
      if (p[1] < b.minY) b.minY = p[1]
      if (p[1] > b.maxY) b.maxY = p[1]
    }
    return b
  }
  function unionBounds(a, b) {
    if (!a) return b || null
    if (!b) return a
    return { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) }
  }
  function inflateBounds(b, m) {
    return { minX: b.minX - m, minY: b.minY - m, maxX: b.maxX + m, maxY: b.maxY + m }
  }
  function boundsCenter(b) {
    return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 }
  }
  function boundsSize(b) {
    return { w: b.maxX - b.minX, h: b.maxY - b.minY }
  }

  /* ------------------------------------------------------------------ view: limits, clamping, pan, zoom, pinch, fit */

  /**
   * Zoom bounds for a container of `size`. kMin = the whole world just fits (spec: "min = whole district fits");
   * kMax = the container shows `minViewWidthM` metres across. Never inverted, even for absurd sizes.
   */
  function zoomLimits(world, size, opts) {
    var o = opts || {}
    var w = Math.max(1, size.w)
    var h = Math.max(1, size.h)
    var worldW = Math.max(1, world.maxX - world.minX)
    var worldH = Math.max(1, world.maxY - world.minY)
    var kMin = Math.min(w / worldW, h / worldH)
    var kMax = w / (o.minViewWidthM || DEFAULTS.minViewWidthM)
    if (kMax < kMin * 2) kMax = kMin * 2
    return { kMin: kMin, kMax: kMax }
  }

  /** Keep a coordinate inside [lo, hi] given the half-extent of the view along that axis; a world smaller than the view is centred. */
  function clampAxis(c, lo, hi, half) {
    if (hi - lo <= 2 * half) return (lo + hi) / 2
    return Math.min(hi - half, Math.max(lo + half, c))
  }

  /**
   * The one rule that makes "the district can never leave the viewport" true: zoom is clamped to the limits, then the
   * visible rectangle is kept inside the world rectangle (centred along an axis where the world is smaller than the view).
   * Non-finite input falls back to the world centre at minimum zoom rather than poisoning the DOM with NaN.
   */
  function clampView(view, world, size, limits) {
    var k = isNum(view.k) ? clamp(view.k, limits.kMin, limits.kMax) : limits.kMin
    var cx = isNum(view.cx) ? view.cx : (world.minX + world.maxX) / 2
    var cy = isNum(view.cy) ? view.cy : (world.minY + world.maxY) / 2
    var halfW = size.w / (2 * k)
    var halfH = size.h / (2 * k)
    return { k: k, cx: clampAxis(cx, world.minX, world.maxX, halfW), cy: clampAxis(cy, world.minY, world.maxY, halfH) }
  }

  function worldToScreen(view, size, p) {
    return { x: (p[0] - view.cx) * view.k + size.w / 2, y: (p[1] - view.cy) * view.k + size.h / 2 }
  }
  function screenToWorld(view, size, s) {
    return [view.cx + (s.x - size.w / 2) / view.k, view.cy + (s.y - size.h / 2) / view.k]
  }

  /** The matrix(k 0 0 k tx ty) that maps world metres to screen pixels for a view. */
  function viewTransform(view, size) {
    return { k: view.k, tx: size.w / 2 - view.cx * view.k, ty: size.h / 2 - view.cy * view.k }
  }

  /** The world rectangle currently visible. */
  function visibleBounds(view, size) {
    var hw = size.w / (2 * view.k)
    var hh = size.h / (2 * view.k)
    return { minX: view.cx - hw, minY: view.cy - hh, maxX: view.cx + hw, maxY: view.cy + hh }
  }

  /** Dragging the content by (dx, dy) screen pixels moves the camera the other way. */
  function panByPixels(view, dx, dy, world, size, limits) {
    return clampView({ k: view.k, cx: view.cx - dx / view.k, cy: view.cy - dy / view.k }, world, size, limits)
  }

  /** Keyboard pan: move the camera by dirX/dirY (-1, 0 or 1) times `frac` of the view. ArrowRight shows what is to the east. */
  function panByFraction(view, dirX, dirY, frac, world, size, limits) {
    var f = frac === undefined ? DEFAULTS.panFraction : frac
    return clampView({ k: view.k, cx: view.cx + (dirX * f * size.w) / view.k, cy: view.cy + (dirY * f * size.h) / view.k }, world, size, limits)
  }

  /** Zoom by `factor` keeping the world point under `anchor` (screen px) where it is: zoom towards the cursor or pinch centre. */
  function zoomAt(view, factor, anchor, world, size, limits) {
    var k2 = clamp(view.k * factor, limits.kMin, limits.kMax)
    var ax = anchor.x - size.w / 2
    var ay = anchor.y - size.h / 2
    var wx = view.cx + ax / view.k
    var wy = view.cy + ay / view.k
    return clampView({ k: k2, cx: wx - ax / k2, cy: wy - ay / k2 }, world, size, limits)
  }

  /**
   * Two-pointer gesture. `start` is the view when the second pointer went down, a0/b0 the two pointers then, a1/b1 now
   * (all screen px). The distance ratio sets the zoom; the world point that was under the old midpoint follows the new
   * midpoint, so a pinch also pans (two-finger pan) with no extra case.
   */
  function pinchView(start, a0, b0, a1, b1, world, size, limits) {
    var d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y)
    var d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y)
    var scale = d0 > 0 ? d1 / d0 : 1
    var k2 = clamp(start.k * scale, limits.kMin, limits.kMax)
    var m0x = (a0.x + b0.x) / 2 - size.w / 2
    var m0y = (a0.y + b0.y) / 2 - size.h / 2
    var m1x = (a1.x + b1.x) / 2 - size.w / 2
    var m1y = (a1.y + b1.y) / 2 - size.h / 2
    var wx = start.cx + m0x / start.k
    var wy = start.cy + m0y / start.k
    return clampView({ k: k2, cx: wx - m1x / k2, cy: wy - m1y / k2 }, world, size, limits)
  }

  /** Padding as { top, right, bottom, left } from a number or a partial object, never leaving less than 30% of the container. */
  function normalizePadding(p, size) {
    var base = DEFAULTS.fitPadding
    var o
    if (p === undefined || p === null) o = { top: base.top, right: base.right, bottom: base.bottom, left: base.left }
    else if (isNum(p)) o = { top: p, right: p, bottom: p, left: p }
    else
      o = {
        top: isNum(p.top) ? p.top : 0,
        right: isNum(p.right) ? p.right : 0,
        bottom: isNum(p.bottom) ? p.bottom : 0,
        left: isNum(p.left) ? p.left : 0,
      }
    var maxW = size.w * 0.7
    var maxH = size.h * 0.7
    var sw = o.left + o.right > maxW ? maxW / (o.left + o.right) : 1
    var sh = o.top + o.bottom > maxH ? maxH / (o.top + o.bottom) : 1
    return { top: Math.max(0, o.top * sh), bottom: Math.max(0, o.bottom * sh), left: Math.max(0, o.left * sw), right: Math.max(0, o.right * sw) }
  }

  /**
   * The view that frames `bounds` inside the container minus `padding` (px), centred in what is left. The zoom is clamped to
   * the limits and the span is never taken as smaller than minFitSpanM, so a single point is shown in context.
   */
  function fitBoundsView(bounds, size, padding, world, limits, opts) {
    var pad = normalizePadding(padding, size)
    var availW = Math.max(1, size.w - pad.left - pad.right)
    var availH = Math.max(1, size.h - pad.top - pad.bottom)
    var minSpan = (opts && opts.minSpanM) || DEFAULTS.minFitSpanM
    var spanW = Math.max(bounds.maxX - bounds.minX, minSpan)
    var spanH = Math.max(bounds.maxY - bounds.minY, minSpan)
    var k = clamp(Math.min(availW / spanW, availH / spanH), limits.kMin, limits.kMax)
    var c = boundsCenter(bounds)
    var px = pad.left + availW / 2 // where the middle of the content should appear, in px
    var py = pad.top + availH / 2
    return clampView({ k: k, cx: c.x - (px - size.w / 2) / k, cy: c.y - (py - size.h / 2) / k }, world, size, limits)
  }

  /** Level of detail: are the minor paths (service roads, footpaths, tracks) drawn at this zoom? */
  function showMinorStreets(k) {
    return k >= DEFAULTS.minorStreetsMinK
  }

  /** The view that shows `widthM` metres across, centred on a world point (used by follow()). */
  function viewForWidth(widthM, center, world, size, limits) {
    return clampView({ k: size.w / Math.max(1, widthM), cx: center[0], cy: center[1] }, world, size, limits)
  }

  /**
   * Mouse wheel / trackpad delta to a zoom factor. deltaMode 1 (lines, Firefox) and 2 (pages) are converted to pixels so
   * every browser feels the same; a pinch gesture on a trackpad arrives as a wheel with ctrlKey and much smaller deltas, so
   * it gets a higher gain. The factor is capped so one huge event cannot jump across the whole zoom range.
   */
  function wheelZoomFactor(deltaY, deltaMode, ctrlKey) {
    var px = deltaMode === 1 ? deltaY * 33 : deltaMode === 2 ? deltaY * 400 : deltaY
    var gain = ctrlKey ? 0.01 : 0.0018
    return clamp(Math.exp(-px * gain), 0.5, 2)
  }

  /** Factor for one zoom button or key press: dir +1 zooms in, -1 out. */
  function zoomStepFactor(dir, step) {
    return Math.pow(step || DEFAULTS.zoomStep, dir)
  }

  /**
   * Keyboard command for a keydown event ({ key, ctrlKey, metaKey, altKey }), or null. Ctrl/Meta/Alt chords are left to the
   * browser (Ctrl +/- is browser zoom); Shift is allowed because "+" needs it on many keyboards.
   */
  function keyCommand(e) {
    if (!e || e.ctrlKey || e.metaKey || e.altKey) return null
    switch (e.key) {
      case 'ArrowLeft':
        return { type: 'pan', dx: -1, dy: 0 }
      case 'ArrowRight':
        return { type: 'pan', dx: 1, dy: 0 }
      case 'ArrowUp':
        return { type: 'pan', dx: 0, dy: -1 }
      case 'ArrowDown':
        return { type: 'pan', dx: 0, dy: 1 }
      case '+':
      case '=':
        return { type: 'zoom', dir: 1 }
      case '-':
      case '_':
        return { type: 'zoom', dir: -1 }
      case '0':
        return { type: 'reset' }
      default:
        return null
    }
  }

  function easeOutCubic(t) {
    var u = 1 - clamp(t, 0, 1)
    return 1 - u * u * u
  }

  /** Blend two views; zoom blends in log space so a 10x zoom spends equal time on every doubling. */
  function interpolateView(a, b, t) {
    return {
      k: Math.exp(Math.log(a.k) + (Math.log(b.k) - Math.log(a.k)) * t),
      cx: a.cx + (b.cx - a.cx) * t,
      cy: a.cy + (b.cy - a.cy) * t,
    }
  }

  /**
   * Follow mode: null while the walker is comfortably inside the view, otherwise the view recentred on the walker.
   * Recentring fully (rather than nudging it back to the edge) means the next recentre is a long walk away, so the map
   * does not creep along with every step.
   */
  function followTarget(view, size, worldPt, margin) {
    var m = margin === undefined ? DEFAULTS.followMargin : margin
    var s = worldToScreen(view, size, worldPt)
    if (s.x >= size.w * m && s.x <= size.w * (1 - m) && s.y >= size.h * m && s.y <= size.h * (1 - m)) return null
    return { k: view.k, cx: worldPt[0], cy: worldPt[1] }
  }

  /* ------------------------------------------------------------------ rectangles and polylines (label layout) */

  function rectOverlapArea(a, b) {
    var w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
    var h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
    return w > 0 && h > 0 ? w * h : 0
  }
  function inflateRect(r, m) {
    return { x: r.x - m, y: r.y - m, w: r.w + 2 * m, h: r.h + 2 * m }
  }
  function centeredRect(cx, cy, w, h) {
    return { x: cx - w / 2, y: cy - h / 2, w: w, h: h }
  }

  /** Cumulative length at every vertex of a [[x,y]...] polyline (cum[0] = 0). */
  function polylineCumulative(pts) {
    var cum = [0]
    for (var i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
    return cum
  }

  /** The point at fraction f (0..1) of the polyline's length: { x, y, i } with i the segment it lies on. */
  function pointAtFraction(pts, cum, f) {
    if (pts.length < 2) return pts.length ? { x: pts[0][0], y: pts[0][1], i: 0 } : { x: 0, y: 0, i: 0 }
    var total = cum[cum.length - 1]
    var d = clamp(f, 0, 1) * total
    var lo = 1
    var hi = pts.length - 1
    while (lo < hi) {
      var mid = (lo + hi) >> 1
      if (cum[mid] < d) lo = mid + 1
      else hi = mid
    }
    var segLen = cum[lo] - cum[lo - 1]
    var t = segLen > 0 ? (d - cum[lo - 1]) / segLen : 0
    return { x: pts[lo - 1][0] + (pts[lo][0] - pts[lo - 1][0]) * t, y: pts[lo - 1][1] + (pts[lo][1] - pts[lo - 1][1]) * t, i: lo - 1 }
  }

  /** Distance from point p to the segment a-b (all [x, y]). */
  function pointSegmentDistance(p, a, b) {
    var dx = b[0] - a[0]
    var dy = b[1] - a[1]
    var len2 = dx * dx + dy * dy
    var t = len2 > 0 ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2, 0, 1) : 0
    return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t))
  }

  /**
   * How far each stretch of a route is from the OTHER routes. Returns n + 1 distances (metres), one per evenly spaced
   * fraction i / n of the route's length: the distance from that point to the nearest other polyline, or Infinity when there
   * are none. Routes share their start and end and often a long corridor in between; a chip placed on a shared stretch could
   * be read as naming any of the lines drawn there, so placement prefers stretches where this number is large.
   * Computed once per set of routes (it is in world metres, so zooming does not change it).
   */
  function sampleClearance(pts, others, n) {
    var cum = polylineCumulative(pts)
    var out = new Array(n + 1)
    if (pts.length < 2) {
      for (var z = 0; z <= n; z++) out[z] = Infinity
      return out
    }
    for (var i = 0; i <= n; i++) {
      var p = pointAtFraction(pts, cum, i / n)
      var q = [p.x, p.y]
      var best = Infinity
      for (var o = 0; o < others.length; o++) {
        var line = others[o]
        for (var s = 1; s < line.length; s++) {
          var d = pointSegmentDistance(q, line[s - 1], line[s])
          if (d < best) best = d
        }
      }
      out[i] = best
    }
    return out
  }

  /* ------------------------------------------------------------------ route label anchors and collisions */

  var ROLE_ORDER = ['fastest', 'balanced', 'quietest']

  /**
   * Where along its route each role's label prefers to sit. Different fractions on purpose: the three routes share their
   * first and last stretches, and labels at the same fraction would stack on the shared corridor.
   */
  var ROLE_LABEL_FRACTION = { fastest: 0.3, balanced: 0.5, quietest: 0.7 }

  function labelFractionFor(role, routeCount) {
    if (routeCount === 1) return 0.5
    return hasOwn(ROLE_LABEL_FRACTION, role) ? ROLE_LABEL_FRACTION[role] : 0.5
  }

  /**
   * Place route labels on their lines in screen space.
   *
   *   items      [{ id, pts, cum, pref, w, h, clear?, k? }] in PRIORITY order (the selected route first, so it keeps its
   *              preferred spot). pts is the route polyline in screen px, cum its cumulative length, pref the preferred
   *              fraction. Optional clear = sampleClearance() (metres) and k = px per metre: a stretch closer than
   *              `opts.reach` px to another route is penalised, so a chip lands where its own line is the only one.
   *   obstacles  [{ x, y, w, h }] screen rectangles to keep clear (pin glyphs and their labels).
   *   viewport   { w, h }
   *
   * Every fraction along the route (1% steps) is a candidate, each in three places: centred ON the line, or just BESIDE it on
   * either side (used when the line itself is crowded: a short route on a phone-sized map has no room for three chips in a
   * row). The cheapest wins. Costs, heaviest first: overlapping a pin, its label or an already placed chip (obstacles may carry
   * a `weight`: covering a pin glyph is far worse than covering its label); hanging off screen; sharing a stretch with another
   * route (a graded penalty, so a little clearance is better than none); sitting beside the line instead of on it; and distance
   * from the preferred fraction. That last term keeps the chips SPREAD along the route (Fastest early, Quietest late) instead
   * of piling up where the routes happen to part: the routes usually run side by side for most of their length, so "alone"
   * stretches are short and only worth a small detour. A label that finds nothing on screen is hidden.
   *
   * Returns { [id]: { visible, x, y, frac } } with (x, y) the centre of the label.
   */
  function layoutRouteLabels(items, obstacles, viewport, opts) {
    var o = opts || {}
    var steps = o.steps || 100
    var fMin = o.fracMin === undefined ? 0.05 : o.fracMin
    var fMax = o.fracMax === undefined ? 0.95 : o.fracMax
    var margin = o.margin === undefined ? 6 : o.margin
    var gap = o.gap === undefined ? 5 : o.gap
    var obstacleGap = o.obstacleGap === undefined ? 8 : o.obstacleGap
    var reach = o.reach === undefined ? 22 : o.reach
    var sides = o.sides === false ? [0] : [0, 1, -1] // on the line, then beside it
    var sideGap = o.sideGap === undefined ? 9 : o.sideGap // clear of the line's casing and a little air
    var sideCost = o.sideCost === undefined ? 40 : o.sideCost // beside the line costs about as much as moving a dozen percent along it
    var inside = { x: margin, y: margin, w: Math.max(0, viewport.w - 2 * margin), h: Math.max(0, viewport.h - 2 * margin) }
    var placed = []
    var result = {}

    items.forEach(function (it) {
      var total = it.cum && it.cum.length ? it.cum[it.cum.length - 1] : 0
      if (!it.pts || it.pts.length < 2 || !(total > 0)) {
        result[it.id] = { visible: false, x: 0, y: 0, frac: it.pref }
        return
      }
      var pref = clamp(it.pref, fMin, fMax)
      var area = it.w * it.h
      var tangentStep = Math.min(0.25, 14 / total) // look about 14 px along the route either way: a steady direction, not one jagged segment
      var best = null
      for (var j = 0; j <= 2 * steps; j++) {
        var n = j === 0 ? 0 : j % 2 === 1 ? (j + 1) / 2 : -j / 2
        var f = pref + n / steps
        if (f < fMin || f > fMax) continue
        var p = pointAtFraction(it.pts, it.cum, f)
        var shared = 0 // how far (px) another route comes inside the reach: 0 = this stretch is this route's alone
        if (it.clear && it.k) {
          var near = it.clear[Math.round(f * (it.clear.length - 1))] * it.k
          if (near < reach) shared = reach - near
        }
        var t0 = pointAtFraction(it.pts, it.cum, f - tangentStep)
        var t1 = pointAtFraction(it.pts, it.cum, f + tangentStep)
        var tl = Math.hypot(t1.x - t0.x, t1.y - t0.y) || 1
        var nx = -(t1.y - t0.y) / tl // unit normal to the route here
        var ny = (t1.x - t0.x) / tl
        var beside = Math.abs(nx) * it.w / 2 + Math.abs(ny) * it.h / 2 + sideGap // how far to move so the chip clears the line
        for (var si = 0; si < sides.length; si++) {
          var s = sides[si]
          var cx = p.x + s * nx * beside
          var cy = p.y + s * ny * beside
          var rect = centeredRect(cx, cy, it.w, it.h)
          var outside = area - rectOverlapArea(rect, inside)
          var overlap = 0
          var padded = inflateRect(rect, gap)
          for (var a = 0; a < placed.length; a++) overlap += rectOverlapArea(padded, placed[a])
          // pins get clearance too: a chip's invisible 44px hit area must not sit on top of a pin's glyph and steal its clicks
          var clearRect = inflateRect(rect, obstacleGap)
          for (var b = 0; b < obstacles.length; b++) overlap += rectOverlapArea(clearRect, obstacles[b]) * (obstacles[b].weight || 1)
          // 3 per px of shortfall against 3.3 per percent of route moved: removing a full reach (22 px) of sharing is worth ~20%
          var cost = overlap * 10 + outside * 50 + shared * 3 + Math.abs(n) * 3.3 + (s !== 0 ? sideCost : 0)
          if (!best || cost < best.cost) best = { cost: cost, x: cx, y: cy, frac: f, rect: rect, outside: outside }
          if (n === 0 && s === 0 && overlap === 0 && outside < 0.5 && shared === 0) break // the preferred spot is perfectly clean: nothing can beat it
        }
        if (best && best.cost === 0) break
      }
      if (!best || best.outside > area * 0.5) {
        result[it.id] = { visible: false, x: 0, y: 0, frac: it.pref }
        return
      }
      placed.push(best.rect)
      result[it.id] = { visible: true, x: best.x, y: best.y, frac: best.frac }
    })
    return result
  }

  /* ------------------------------------------------------------------ pin labels */

  /** Eight label positions round a pin: the four sides, then the four corners (the extra room that small screens need). */
  var PIN_DIRS = ['right', 'left', 'top', 'bottom', 'top-right', 'bottom-right', 'top-left', 'bottom-left']
  var OPPOSITE = {
    left: 'right',
    right: 'left',
    top: 'bottom',
    bottom: 'top',
    'top-right': 'bottom-left',
    'bottom-left': 'top-right',
    'top-left': 'bottom-right',
    'bottom-right': 'top-left',
  }
  var DIR_ANCHOR = {
    right: 'start',
    'top-right': 'start',
    'bottom-right': 'start',
    left: 'end',
    'top-left': 'end',
    'bottom-left': 'end',
    top: 'middle',
    bottom: 'middle',
  }

  /**
   * The text rectangle for a pin's label in direction `dir`, in screen px. pin = { x, y, r, w, h } (w/h = the box to fit);
   * gap = space between glyph and text. Corner positions sit r + gap/2 off the centre on both axes.
   */
  function pinLabelRect(pin, dir, gap) {
    var off = pin.r + gap
    var d = pin.r + gap / 2
    switch (dir) {
      case 'left':
        return { x: pin.x - off - pin.w, y: pin.y - pin.h / 2, w: pin.w, h: pin.h }
      case 'top':
        return { x: pin.x - pin.w / 2, y: pin.y - off - pin.h, w: pin.w, h: pin.h }
      case 'bottom':
        return { x: pin.x - pin.w / 2, y: pin.y + off, w: pin.w, h: pin.h }
      case 'top-right':
        return { x: pin.x + d, y: pin.y - d - pin.h, w: pin.w, h: pin.h }
      case 'top-left':
        return { x: pin.x - d - pin.w, y: pin.y - d - pin.h, w: pin.w, h: pin.h }
      case 'bottom-right':
        return { x: pin.x + d, y: pin.y + d, w: pin.w, h: pin.h }
      case 'bottom-left':
        return { x: pin.x - d - pin.w, y: pin.y + d, w: pin.w, h: pin.h }
      default:
        return { x: pin.x + off, y: pin.y - pin.h / 2, w: pin.w, h: pin.h }
    }
  }

  /** Candidate directions in the order they are tried: the place's own labelDir, its opposite, then the remaining sides and corners. */
  function pinDirOrder(pref) {
    var first = hasOwn(OPPOSITE, pref) ? pref : 'right'
    var order = [first, OPPOSITE[first]]
    PIN_DIRS.forEach(function (d) {
      if (order.indexOf(d) < 0) order.push(d)
    })
    return order
  }

  /**
   * Slide a side label along its pin so it stays inside the viewport, but never so far that the pin leaves the label's extent:
   * a label that drifts away from its pin would point at nothing. Corner labels do not slide.
   */
  function slideIntoView(rect, dir, pin, inside) {
    var r = { x: rect.x, y: rect.y, w: rect.w, h: rect.h }
    if (dir === 'top' || dir === 'bottom') {
      var maxX = Math.max(0, r.w / 2 - pin.r)
      var wantX = Math.min(Math.max(r.x, inside.x), inside.x + inside.w - r.w) - r.x
      r.x += Math.max(-maxX, Math.min(maxX, wantX))
    } else if (dir === 'left' || dir === 'right') {
      var maxY = Math.max(0, r.h / 2 - pin.r)
      var wantY = Math.min(Math.max(r.y, inside.y), inside.y + inside.h - r.h) - r.y
      r.y += Math.max(-maxY, Math.min(maxY, wantY))
    }
    return r
  }

  /**
   * Choose a label position for every visible pin so labels do not sit on each other or on other pins, and stay inside the
   * viewport. pins = [{ id, x, y, r, w, h, dir }] in PRIORITY order (origin and destination first); w/h are the TEXT size and
   * `opts.pad` the halo room added on every side for collisions. Each pin tries its preferred direction first, so a layout
   * only changes when something is in the way.
   *
   * Returns { [id]: { dir, anchor, tx, ty, rect } } where (tx, ty) is the text anchor point RELATIVE to the pin centre (ty is
   * the vertical middle of the text; the DOM layer adds dy="0.35em"), anchor is the SVG text-anchor, and rect is the padded
   * box in screen px (for keeping route labels clear of it).
   */
  function placePinLabels(pins, viewport, opts) {
    var o = opts || {}
    var gap = o.gap === undefined ? 6 : o.gap
    var pad = o.pad === undefined ? 0 : o.pad
    var margin = o.margin === undefined ? 4 : o.margin
    var inside = { x: margin, y: margin, w: Math.max(0, viewport.w - 2 * margin), h: Math.max(0, viewport.h - 2 * margin) }
    var glyphs = pins.map(function (p) {
      return { x: p.x - p.r - 2, y: p.y - p.r - 2, w: 2 * p.r + 4, h: 2 * p.r + 4 }
    })
    var placed = []
    var result = {}
    pins.forEach(function (pin, idx) {
      var padded = { x: pin.x, y: pin.y, r: pin.r, w: pin.w + 2 * pad, h: pin.h + 2 * pad }
      var best = null
      var order = pinDirOrder(pin.dir)
      for (var d = 0; d < order.length; d++) {
        var rect = slideIntoView(pinLabelRect(padded, order[d], gap), order[d], padded, inside)
        var cost = (rect.w * rect.h - rectOverlapArea(rect, inside)) * 4 // off-screen area counts four times: staying visible matters most
        for (var a = 0; a < placed.length; a++) cost += rectOverlapArea(rect, placed[a])
        for (var g = 0; g < glyphs.length; g++) if (g !== idx) cost += rectOverlapArea(rect, glyphs[g])
        if (!best || cost < best.cost) best = { cost: cost, dir: order[d], rect: rect }
        if (cost === 0) break
      }
      placed.push(inflateRect(best.rect, 1))
      var anchor = DIR_ANCHOR[best.dir]
      var edgeX = anchor === 'start' ? best.rect.x + pad : anchor === 'end' ? best.rect.x + best.rect.w - pad : best.rect.x + best.rect.w / 2
      result[pin.id] = {
        dir: best.dir,
        anchor: anchor,
        tx: edgeX - pin.x,
        ty: best.rect.y + best.rect.h / 2 - pin.y,
        rect: best.rect,
      }
    })
    return result
  }

  /** Rough text width for when the browser cannot measure (not rendered yet): average glyph width times length. */
  function estimateTextWidth(text, fontPx, bold) {
    return Math.ceil(String(text).length * fontPx * (bold ? 0.6 : 0.54))
  }

  /* ------------------------------------------------------------------ style tables (paint lives in CSS, geometry here) */

  /**
   * Role -> line pattern. The numbers are multiples of the line width { dash, gap }; with round caps the visible dash is
   * dash + width and the visible gap is gap - width, so the dotted pattern is a near-zero dash that the cap turns into a dot.
   * Pattern is the second cue (after the on-map label) that separates the routes without colour.
   */
  var ROLE_PATTERN = {
    fastest: { id: 'solid', dash: null },
    balanced: { id: 'dashed', dash: [2.6, 2.4] },
    quietest: { id: 'dotted', dash: [0.01, 2.2] },
  }

  /** Line geometry in screen px (the strokes are non-scaling, so these stay constant while zooming). */
  var LINE_PX = { unselected: 3.5, selected: 6, casingExtra: 4, hit: 16 }

  /** SVG stroke-dasharray for a pattern at a given line width, or null for a solid line. */
  function dashArray(pattern, widthPx) {
    if (!pattern || !pattern.dash) return null
    return fmt(pattern.dash[0] * widthPx, 2) + ' ' + fmt(pattern.dash[1] * widthPx, 2)
  }

  /**
   * Geometry for one route line. The selected route is always solid and thicker (amber is applied by CSS): a thick amber
   * line reads better than a thick dotted one, and the on-map label still names the role.
   */
  function routeStyle(role, selected) {
    var width = selected ? LINE_PX.selected : LINE_PX.unselected
    var pattern = selected ? ROLE_PATTERN.fastest : hasOwn(ROLE_PATTERN, role) ? ROLE_PATTERN[role] : ROLE_PATTERN.fastest
    return { lineW: width, casingW: width + LINE_PX.casingExtra, hitW: LINE_PX.hit, pattern: pattern.id, dash: dashArray(pattern, width) }
  }

  /** Estimate band -> overlay stroke. Widths strictly increase, so the layer reads without colour. */
  var BAND_ORDER = ['low', 'moderate', 'high']
  var BAND_STYLE = {
    low: { id: 'low', widthPx: 1, cls: 'bm-band--low' },
    moderate: { id: 'moderate', widthPx: 2.25, cls: 'bm-band--moderate' },
    high: { id: 'high', widthPx: 3.75, cls: 'bm-band--high' },
  }
  /** The style for a band, or null for anything else: an unknown band is never drawn as "low". */
  function bandStyle(band) {
    return typeof band === 'string' && hasOwn(BAND_STYLE, band) ? BAND_STYLE[band] : null
  }

  var CROWD_NOISE_SOURCE = 'Estimated from road type and nearby busy places. Not measured.'
  var LAYERS = {
    none: { id: 'none', title: null, field: null, words: null, source: null },
    crowd: {
      id: 'crowd',
      title: 'Crowds (estimate)',
      field: 'crowd',
      words: { low: 'Lower', moderate: 'Moderate', high: 'Higher' },
      source: CROWD_NOISE_SOURCE,
    },
    noise: {
      id: 'noise',
      title: 'Noise (estimate)',
      field: 'noise',
      words: { low: 'Lower', moderate: 'Moderate', high: 'Higher' },
      source: CROWD_NOISE_SOURCE,
    },
    greenery: {
      id: 'greenery',
      title: 'Greenery (estimate)',
      field: 'green',
      words: { low: 'Less green', moderate: 'Some green', high: 'More green' },
      source: 'Mapped parks and trees (OpenStreetMap) plus an estimate.',
    },
  }
  /** Layer info for a name; anything unknown is 'none' (a wrong layer on screen is worse than no layer). */
  function layerInfo(name) {
    return typeof name === 'string' && hasOwn(LAYERS, name) ? LAYERS[name] : LAYERS.none
  }

  /** Pin glyphs and the simulated walker, in screen px. */
  var PIN = { r: 7, hitHalf: 22, gap: 6, labelPad: 3 }
  var WALKER = { dotR: 6, ringR: 9, softR: 18 }
  /** Route label chip: height, side padding, and the room for the pattern swatch / selected check. */
  var LABEL = { h: 24, padX: 8, iconW: 18, gap: 6, minHit: 44 }

  function routeLabelSize(textW) {
    return { w: LABEL.padX + LABEL.iconW + LABEL.gap + textW + LABEL.padX, h: LABEL.h }
  }

  /* ------------------------------------------------------------------ words */

  var COUNT_WORD = ['No', 'One', 'Two', 'Three']
  function plural(n, one, many) {
    return n === 1 ? one : many
  }
  function capitalise(s) {
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : s
  }
  function routeName(route) {
    return route.label || capitalise(route.role || 'route')
  }

  /** "FASTEST" and "38 min" for the on-map chip. */
  function routeLabelParts(route) {
    var role = String(routeName(route)).toUpperCase()
    var time = isNum(route.durationMin) ? route.durationMin + ' min' : ''
    return { role: role, time: time }
  }

  /**
   * Accessible name of a route chip. The minutes are an estimate, so the name says so (the chips on screen follow the
   * approved "FASTEST 38 min" format, but a screen-reader user should not hear an estimate as a fact).
   */
  function routeAriaLabel(route, selected) {
    var name = routeName(route)
    var time = isNum(route.durationMin) ? ', estimated ' + route.durationMin + ' ' + plural(route.durationMin, 'minute', 'minutes') : ''
    return selected ? name + ' route' + time + ', selected' : 'Select ' + name + ' route' + time
  }

  /** Accessible name of a place pin: name and kind, plus its role on this trip. */
  function pinAriaLabel(place, pinRole) {
    var s = place.name + (place.kindLabel ? ', ' + place.kindLabel : '')
    if (pinRole === 'origin') s += ', start'
    else if (pinRole === 'destination') s += ', destination'
    return s
  }

  /**
   * The text alternative for the whole map (what is drawn, what is selected, which layer). State in:
   *   { title, origin:{name}|null, destination:{name}|null, others:[{name}], routes:[{id,label,durationMin}],
   *     selectedId, layer, walker:boolean }
   * It never states a number without saying it is an estimate, never calls anything live, and says the walker is simulated.
   */
  function describeMap(s) {
    var parts = []
    parts.push((s.title || 'Schematic map') + '.')
    if (s.origin) parts.push('Start: ' + s.origin.name + '.')
    if (s.destination) parts.push('Destination: ' + s.destination.name + '.')
    if (s.others && s.others.length) parts.push('Other places shown: ' + s.others.map(function (p) { return p.name }).join(', ') + '.')

    var routes = s.routes || []
    if (!routes.length) {
      parts.push('No routes are drawn.')
    } else {
      var drawn = routes.map(function (r) {
        var mins = isNum(r.durationMin) ? ', estimated ' + r.durationMin + ' ' + plural(r.durationMin, 'minute', 'minutes') : ''
        return routeName(r) + mins
      })
      var n = routes.length
      var count = n < COUNT_WORD.length ? COUNT_WORD[n] : String(n)
      parts.push(count + plural(n, ' route is drawn: ', ' routes are drawn: ') + drawn.join('; ') + '.')
      var chosen = null
      routes.forEach(function (r) {
        if (s.selectedId && r.id === s.selectedId) chosen = r
      })
      parts.push(chosen ? 'Selected route: ' + routeName(chosen) + '.' : 'No route is selected.')
    }

    var layer = layerInfo(s.layer)
    if (layer.id === 'none') {
      parts.push('Map layer: none.')
    } else {
      parts.push('Map layer: ' + layer.title + '. ' + layer.source)
      parts.push('Streets are drawn thicker and whiter where the estimated level is higher.')
    }
    if (s.walker) parts.push('A simulated walker marker is shown. This is a simulation, not GPS.')
    parts.push('Street data from OpenStreetMap contributors (ODbL).')
    return parts.join(' ')
  }

  /** A cheap identity for a set of routes, so setRoutes can tell "same routes again" from "different routes". */
  function routesSignature(routes) {
    if (!routes || !routes.length) return ''
    return routes
      .map(function (r) {
        var c = r.coords || []
        var first = c.length ? c[0][0] + ',' + c[0][1] : ''
        var last = c.length ? c[c.length - 1][0] + ',' + c[c.length - 1][1] : ''
        return [r.id, r.role, r.label, r.durationMin, c.length, first, last].join(':')
      })
      .join('|')
  }

  var api = {
    M_PER_DEG_LNG: M_PER_DEG_LNG,
    M_PER_DEG_LAT: M_PER_DEG_LAT,
    DEFAULTS: DEFAULTS,
    createProjection: createProjection,
    projectCoords: projectCoords,
    pathData: pathData,
    boundsOf: boundsOf,
    unionBounds: unionBounds,
    inflateBounds: inflateBounds,
    boundsCenter: boundsCenter,
    boundsSize: boundsSize,
    zoomLimits: zoomLimits,
    clampView: clampView,
    worldToScreen: worldToScreen,
    screenToWorld: screenToWorld,
    viewTransform: viewTransform,
    visibleBounds: visibleBounds,
    panByPixels: panByPixels,
    panByFraction: panByFraction,
    zoomAt: zoomAt,
    pinchView: pinchView,
    normalizePadding: normalizePadding,
    fitBoundsView: fitBoundsView,
    viewForWidth: viewForWidth,
    showMinorStreets: showMinorStreets,
    wheelZoomFactor: wheelZoomFactor,
    zoomStepFactor: zoomStepFactor,
    keyCommand: keyCommand,
    easeOutCubic: easeOutCubic,
    interpolateView: interpolateView,
    followTarget: followTarget,
    rectOverlapArea: rectOverlapArea,
    inflateRect: inflateRect,
    centeredRect: centeredRect,
    polylineCumulative: polylineCumulative,
    pointAtFraction: pointAtFraction,
    pointSegmentDistance: pointSegmentDistance,
    sampleClearance: sampleClearance,
    ROLE_ORDER: ROLE_ORDER,
    ROLE_LABEL_FRACTION: ROLE_LABEL_FRACTION,
    labelFractionFor: labelFractionFor,
    layoutRouteLabels: layoutRouteLabels,
    PIN_DIRS: PIN_DIRS,
    pinLabelRect: pinLabelRect,
    pinDirOrder: pinDirOrder,
    placePinLabels: placePinLabels,
    estimateTextWidth: estimateTextWidth,
    ROLE_PATTERN: ROLE_PATTERN,
    LINE_PX: LINE_PX,
    dashArray: dashArray,
    routeStyle: routeStyle,
    BAND_ORDER: BAND_ORDER,
    BAND_STYLE: BAND_STYLE,
    bandStyle: bandStyle,
    LAYERS: LAYERS,
    layerInfo: layerInfo,
    PIN: PIN,
    WALKER: WALKER,
    LABEL: LABEL,
    routeLabelSize: routeLabelSize,
    routeLabelParts: routeLabelParts,
    routeAriaLabel: routeAriaLabel,
    pinAriaLabel: pinAriaLabel,
    describeMap: describeMap,
    routesSignature: routesSignature,
  }

  Booma.MapMath = api
  if (isNode) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
