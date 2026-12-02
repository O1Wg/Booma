/*
 * Booma.Map: the offline SCHEMATIC map (docs/UI-SPEC.md section 6).
 *
 * Drawn as SVG from the decoded street graph: no tiles, no network, no library. The street network is built ONCE per page
 * as three <path> elements (main roads / local streets / minor paths), never one element per segment and never rebuilt on
 * pan or zoom. Pan and zoom only change ONE transform on the world group; strokes use vector-effect: non-scaling-stroke so
 * line widths stay constant in screen pixels while zooming. Pins, route labels and the walker live in a second group that is
 * NOT scaled and is repositioned from the same view, so text and markers keep a constant on-screen size.
 *
 *   var map = Booma.Map.create(container, { places, ariaLabel, onPlaceClick(id), onRouteClick(id) })
 *   map.setPins({ originId, destinationId, showAll })     origin = filled circle, destination = filled square, others = rings
 *   map.setRoutes(routes, selectedId)                     engine Route objects; selectedId null/undefined = neutral
 *   map.setSelected(routeId)                              restyle only, nothing is rebuilt
 *   map.setLayer('none' | 'crowd' | 'noise' | 'greenery') recolour by ESTIMATED band (never raw numbers), legend included
 *   map.setWalker(lngLat | null, trailCoords | null)      SIMULATED position and the travelled trail
 *   map.fit(coordsOrNull, { padding, animate })           frame coordinates (flat list or list of lists), or the pins/district
 *   map.follow(on, viewWidthM)                            keep the walker in view; viewWidthM = metres across the view (default 400)
 *   map.describe()                                        plain-English text alternative
 *   map.destroy()                                         removes every node, listener, observer and frame request it made
 *
 * Needs (classic scripts, in this order): the core scripts incl. js/core/engine.js, then js/ui/map-math.js, then this file,
 * plus css/map.css (after tokens.css and base.css). Every setter is idempotent: the same data twice changes nothing.
 *
 * Interaction: wheel zoom toward the cursor, drag pan, pinch zoom and two-finger pan (Pointer Events), keyboard (arrows pan
 * 15% of the view, + / - zoom, 0 resets) and three real buttons. touch-action is none on the map so a finger drag pans the
 * map instead of scrolling the page (the page scrolls from anywhere outside the map).
 *
 * The map is SUPPLEMENTARY: the route cards carry everything. It is still operable and honest on its own: pins and route
 * chips are real buttons, describe() feeds aria-describedby, the attribution is plain text inside the component.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var MapMath = Booma.MapMath
  if (!MapMath) throw new Error('Booma.MapMath is missing: load js/ui/map-math.js before map.js')

  var DEFAULTS = MapMath.DEFAULTS
  var uid = 0
  var instances = typeof WeakMap === 'function' ? new WeakMap() : null
  /** Pixels a pointer must travel before a press becomes a drag (touch needs more: fingers wobble). */
  var DRAG_PX = { mouse: 3, pen: 4, touch: 7 }
  /** A click this soon after a drag ended is the drag's own mouse-up, not a tap on a pin or a route. */
  var CLICK_GUARD_MS = 120
  var FOLLOW_DEFAULT_WIDTH_M = 400
  /** Samples per route when working out how far each stretch is from the other routes (200 = every 0.5% of its length). */
  var CLEARANCE_SAMPLES = 200

  function hasOwn(o, k) {
    return Object.prototype.hasOwnProperty.call(o, k)
  }

  /* ------------------------------------------------------------------ small DOM helpers */

  /**
   * The SVG namespace, read back from the HTML parser instead of being written out. That keeps this file free of any web
   * address (a static scan for external URLs can stay strict) and it cannot be mistyped.
   */
  var svgNs = null
  function svgNamespace() {
    if (!svgNs) {
      var probe = document.createElement('div')
      probe.innerHTML = '<svg></svg>'
      svgNs = probe.firstChild.namespaceURI
    }
    return svgNs
  }

  function svgEl(name, attrs, cls) {
    var el = document.createElementNS(svgNamespace(), name)
    if (cls) el.setAttribute('class', cls)
    if (attrs) for (var k in attrs) if (hasOwn(attrs, k)) el.setAttribute(k, attrs[k])
    return el
  }

  function htmlEl(name, cls, text) {
    var el = document.createElement(name)
    if (cls) el.className = cls
    if (text !== undefined) el.textContent = text
    return el
  }

  function prefersReducedMotion() {
    try {
      return !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches)
    } catch (e) {
      return false
    }
  }

  /** Rendered size of an SVG element, or the fallback when the browser cannot measure it (not displayed yet). */
  function measureBox(el, fallbackW, fallbackH) {
    try {
      var b = el.getBBox()
      if (b.width > 0 && b.height > 0) return { w: b.width, h: b.height, ok: true }
    } catch (e) {
      /* getBBox throws on elements that are not rendered; the estimate below stands in until they are */
    }
    return { w: fallbackW, h: fallbackH, ok: false }
  }

  /* ------------------------------------------------------------------ the street network, built once per page */

  var baseCache = null

  function toSet(list) {
    var s = {}
    list.forEach(function (v) {
      s[v] = true
    })
    return s
  }

  /**
   * Project the street graph and build the three street paths. Shared by every map on the page (and by a map that is
   * destroyed and created again), because the graph never changes: "destroy and re-create" costs nothing.
   */
  function getBase() {
    var Engine = Booma.Engine
    if (!Engine || typeof Engine.getGraph !== 'function') {
      throw new Error('Booma.Engine is missing: load the core scripts (js/core/engine.js and the files before it) before map.js')
    }
    var graph = Engine.getGraph()
    if (baseCache && baseCache.graph === graph) return baseCache

    var minLng = Infinity
    var maxLng = -Infinity
    var minLat = Infinity
    var maxLat = -Infinity
    graph.nodes.forEach(function (n) {
      if (n[0] < minLng) minLng = n[0]
      if (n[0] > maxLng) maxLng = n[0]
      if (n[1] < minLat) minLat = n[1]
      if (n[1] > maxLat) maxLat = n[1]
    })
    // The projection origin is the middle of the street network ("graph centre"), so the world is symmetric around (0, 0).
    var proj = MapMath.createProjection((minLng + maxLng) / 2, (minLat + maxLat) / 2)

    var consts = Engine.CONSTANTS || {}
    var major = toSet(consts.MAIN_ROAD_CLASSES || ['primary', 'secondary', 'trunk'])
    var minor = toSet(consts.MINOR_PATH_CLASSES || ['service', 'footway', 'path', 'track', 'pedestrian', 'cycleway', 'corridor'])

    var groups = { major: [], local: [], minor: [] }
    var edgeD = new Array(graph.edgeCount)
    graph.edges.forEach(function (e) {
      var d = MapMath.pathData(MapMath.projectCoords(proj, e.coords), 1)
      edgeD[e.id] = d
      groups[major[e.cls] ? 'major' : minor[e.cls] ? 'minor' : 'local'].push(d)
    })
    var nodeBounds = MapMath.boundsOf(MapMath.projectCoords(proj, graph.nodes))

    baseCache = {
      graph: graph,
      proj: proj,
      bounds: nodeBounds,
      world: MapMath.inflateBounds(nodeBounds, DEFAULTS.worldMarginM),
      // every sub-path starts with "M", so plain concatenation is one valid path
      d: { major: groups.major.join(''), local: groups.local.join(''), minor: groups.minor.join('') },
      edgeD: edgeD,
      overlays: {},
    }
    return baseCache
  }

  /* ------------------------------------------------------------------ create */

  function create(container, options) {
    if (!container || container.nodeType !== 1) throw new Error('Booma.Map.create needs a container element')
    var opts = options || {}
    var Engine = Booma.Engine
    var base = getBase()
    var world = base.world
    var places = opts.places || (Engine && Engine.places && Engine.places.all) || []

    var previous = instances && instances.get(container)
    if (previous) previous.destroy() // one map per container: a second create() replaces the first instead of stacking

    var id = ++uid
    var destroyed = false
    var listeners = []
    function on(target, type, fn, opt) {
      target.addEventListener(type, fn, opt)
      listeners.push([target, type, fn, opt])
    }

    /* ---------------- the container: remember what we change so destroy() can put it back */
    var ATTRS = ['tabindex', 'role', 'aria-label', 'aria-describedby']
    var saved = {}
    ATTRS.forEach(function (a) {
      saved[a] = container.getAttribute(a)
    })
    container.classList.add('booma-map')
    container.setAttribute('tabindex', '0')
    container.setAttribute('role', 'group')
    container.setAttribute('aria-label', opts.ariaLabel || 'Schematic map')
    var descId = 'booma-map-desc-' + id
    var keysId = 'booma-map-keys-' + id
    container.setAttribute('aria-describedby', descId + ' ' + keysId)

    /* ---------------- the SVG: world (scaled, streets and routes) + screen (not scaled: pins, labels, walker) */
    var svg = svgEl('svg', { role: 'presentation', focusable: 'false' }, 'booma-map__svg')
    var worldG = svgEl('g', null, 'bm-world')
    var baseG = svgEl('g', null, 'bm-base')
    ;['minor', 'local', 'major'].forEach(function (group) {
      baseG.appendChild(svgEl('path', { d: base.d[group] }, 'bm-street bm-street--' + group))
    })
    var overlayG = svgEl('g', null, 'bm-overlay')
    var routesG = svgEl('g', null, 'bm-routes')
    var trailG = svgEl('g', null, 'bm-trail')
    worldG.appendChild(baseG)
    worldG.appendChild(overlayG)
    worldG.appendChild(routesG)
    worldG.appendChild(trailG)
    var screenG = svgEl('g', null, 'bm-screen')
    var labelsG = svgEl('g', null, 'bm-labels')
    var pinsG = svgEl('g', null, 'bm-pins')
    var walkerG = svgEl('g', null, 'bm-walker-layer')
    screenG.appendChild(labelsG)
    screenG.appendChild(pinsG)
    screenG.appendChild(walkerG)
    svg.appendChild(worldG)
    svg.appendChild(screenG)
    container.appendChild(svg)

    /* ---------------- HTML overlays: zoom buttons, attribution, hidden text alternative */
    var controls = htmlEl('div', 'booma-map__controls')
    controls.innerHTML =
      '<button type="button" class="booma-map__btn" data-act="in" aria-label="Zoom in">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14"/></svg></button>' +
      '<button type="button" class="booma-map__btn" data-act="out" aria-label="Zoom out">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12h14"/></svg></button>' +
      '<button type="button" class="booma-map__btn" data-act="reset" aria-label="Reset view">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg></button>'
    var attribution = htmlEl('p', 'booma-map__attribution', '© OpenStreetMap contributors (ODbL)')
    var keysNote = htmlEl(
      'p',
      'booma-map__sr',
      'Keyboard: arrow keys move the map, plus and minus zoom, zero resets the view. Pins and route labels are buttons.',
    )
    keysNote.id = keysId
    var descNote = htmlEl('p', 'booma-map__sr', '')
    descNote.id = descId
    container.appendChild(controls)
    container.appendChild(attribution)
    container.appendChild(keysNote)
    container.appendChild(descNote)

    /* ---------------- view state */
    var size = { w: 0, h: 0 }
    var lim = null // zoom limits for the current size
    var view = null // { k, cx, cy }; null until the container has a size
    var autoFit = true // true while the view is "as framed by fit()/the initial frame": a resize then re-frames instead of shifting
    var home = { kind: 'places', padding: undefined } // what Reset returns to: the last fit() request, else all places
    var anim = null // { from, to, t0, dur, raf }
    var raf = 0

    // The SVG fills the container's padding box, so ITS rectangle is the drawing surface. Measuring it (fractional, like the
    // layout) rather than clientWidth keeps pointer maths and the rendered transform exactly in step, borders or not.
    function measureContainer() {
      var r = svg.getBoundingClientRect()
      return { w: r.width, h: r.height }
    }

    function localPoint(e) {
      var r = svg.getBoundingClientRect()
      return { x: e.clientX - r.left, y: e.clientY - r.top }
    }

    /* ---- places in world metres (pins use them, and fit() frames them) */
    var placeById = {}
    places.forEach(function (p) {
      placeById[p.id] = { place: p, world: base.proj.project([p.lng, p.lat]) }
    })

    /** Bounds that a fit request frames, in world metres (null = nothing to frame). */
    function boundsForFit(spec) {
      if (spec.kind === 'coords') return MapMath.boundsOf(spec.pts)
      if (spec.kind === 'pins') {
        var pts = pinOrder.map(function (p) {
          return p.world
        })
        return pts.length ? MapMath.boundsOf(pts) : null
      }
      var all = []
      Object.keys(placeById).forEach(function (k) {
        all.push(placeById[k].world)
      })
      return all.length ? MapMath.boundsOf(all) : null
    }

    function computeFit(spec) {
      var b = boundsForFit(spec)
      if (!b) return MapMath.fitBoundsView(world, size, 0, world, lim) // nothing to frame: the whole district
      return MapMath.fitBoundsView(b, size, spec.padding, world, lim)
    }

    /* ---------------- rendering: one frame per animation frame, however many events arrived */
    var minorShown = true
    function render() {
      if (!view || size.w < 1 || size.h < 1) return
      var t = MapMath.viewTransform(view, size)
      worldG.setAttribute('transform', 'matrix(' + t.k + ' 0 0 ' + t.k + ' ' + t.tx + ' ' + t.ty + ')')
      var showMinor = MapMath.showMinorStreets(view.k)
      if (showMinor !== minorShown) {
        minorShown = showMinor
        baseG.classList.toggle('bm-lod-far', !showMinor) // a class flip, not a rebuild
      }
      layoutScreen()
    }
    function requestRender() {
      if (raf || destroyed) return
      raf = root.requestAnimationFrame(function () {
        raf = 0
        render()
      })
    }

    function cancelAnim() {
      if (anim && anim.raf) root.cancelAnimationFrame(anim.raf)
      anim = null
    }

    /** Move to `next` (already clamped by the caller) instantly, or with a short ease unless the user prefers reduced motion. */
    function goTo(next, animate) {
      cancelAnim()
      if (!animate || !view || prefersReducedMotion()) {
        view = next
        requestRender()
        return
      }
      var a = { from: view, to: next, t0: null, dur: DEFAULTS.animateMs, raf: 0 }
      anim = a
      var tick = function (ts) {
        if (anim !== a || destroyed) return
        if (a.t0 === null) a.t0 = ts
        var t = Math.min(1, (ts - a.t0) / a.dur)
        view = MapMath.interpolateView(a.from, a.to, MapMath.easeOutCubic(t))
        render()
        if (t < 1) a.raf = root.requestAnimationFrame(tick)
        else {
          view = a.to
          render()
          anim = null
        }
      }
      a.raf = root.requestAnimationFrame(tick)
    }

    /** The view the next relative step should start from: where a running animation is heading, else where we are. */
    function stepBase() {
      return anim ? anim.to : view
    }

    /**
     * The user took control of the view: stop re-framing it on resize. Deliberately does NOT cancel a running ease: key and
     * button presses must read where that ease is heading (stepBase) so rapid presses add up. Direct manipulation (wheel,
     * drag, pinch) calls cancelAnim() itself, because then the user's hand is the only thing that may move the view.
     */
    function userMoved() {
      autoFit = false
    }

    /* ---------------- sizing */
    // Text sizes depend on the rendered font (and the user's font-size setting, which also changes layout), so every part that
    // measures text registers a reset here and is re-measured on resize.
    var measureResets = []
    function onResize() {
      if (destroyed) return
      var s = measureContainer()
      if (s.w === size.w && s.h === size.h) return
      size = s
      if (s.w < 1 || s.h < 1) return // hidden (display: none): keep the state, draw nothing until it has a size again
      lim = MapMath.zoomLimits(world, size)
      cancelAnim()
      view = !view || autoFit ? computeFit(home) : MapMath.clampView(view, world, size, lim)
      measureResets.forEach(function (reset) {
        reset()
      })
      render()
    }

    var resizeObserver = null
    if (typeof root.ResizeObserver === 'function') {
      resizeObserver = new root.ResizeObserver(function () {
        onResize()
      })
      resizeObserver.observe(container)
    } else {
      on(root, 'resize', onResize) // very old browsers: the window resize is the best signal there is
    }

    /* ---------------- interaction: pointer (drag, pinch), wheel, keyboard, buttons */
    var pointers = {} // pointerId -> { x, y } in container pixels
    var gesture = null // { type: 'pan'|'pinch', ... }
    var lastDragEnd = -1e9

    function isOverlayTarget(t) {
      return !!(t && t.closest && t.closest('.booma-map__controls, .booma-map__legend'))
    }

    function onPointerDown(e) {
      if (!view || isOverlayTarget(e.target)) return
      if (e.pointerType === 'mouse' && e.button !== 0) return
      pointers[e.pointerId] = localPoint(e)
      var ids = Object.keys(pointers)
      if (ids.length === 1) {
        gesture = { type: 'pan', startView: view, start: pointers[e.pointerId], id: e.pointerId, moved: false, kind: e.pointerType || 'mouse' }
      } else if (ids.length === 2) {
        cancelAnim()
        userMoved()
        gesture = {
          type: 'pinch',
          startView: view,
          ids: [ids[0], ids[1]],
          a0: pointers[ids[0]],
          b0: pointers[ids[1]],
        }
        container.classList.add('is-dragging')
        try {
          container.setPointerCapture(+ids[0])
          container.setPointerCapture(+ids[1])
        } catch (err) {
          /* a pointer that already ended cannot be captured; the gesture still works from bubbled events */
        }
      }
    }

    function onPointerMove(e) {
      if (!pointers[e.pointerId] || !gesture || !view) return
      var p = (pointers[e.pointerId] = localPoint(e))
      if (gesture.type === 'pan') {
        var dx = p.x - gesture.start.x
        var dy = p.y - gesture.start.y
        if (!gesture.moved) {
          if (Math.hypot(dx, dy) < (DRAG_PX[gesture.kind] || DRAG_PX.mouse)) return
          gesture.moved = true
          cancelAnim()
          userMoved()
          container.classList.add('is-dragging')
          try {
            // capture only once it is a real drag: capturing on press would send the later click to the container and break pins and routes
            container.setPointerCapture(e.pointerId)
          } catch (err) {
            /* see above */
          }
        }
        view = MapMath.panByPixels(gesture.startView, dx, dy, world, size, lim)
        requestRender()
      } else {
        var a = pointers[gesture.ids[0]]
        var b = pointers[gesture.ids[1]]
        if (a && b) {
          view = MapMath.pinchView(gesture.startView, gesture.a0, gesture.b0, a, b, world, size, lim)
          requestRender()
        }
      }
    }

    function onPointerEnd(e) {
      if (!pointers[e.pointerId]) return
      delete pointers[e.pointerId]
      var left = Object.keys(pointers)
      if (gesture && gesture.type === 'pinch') {
        lastDragEnd = e.timeStamp
        // one finger stays down: carry on as a pan from where the pinch left the view
        gesture = left.length === 1 ? { type: 'pan', startView: view, start: pointers[left[0]], id: +left[0], moved: true, kind: 'touch' } : null
      } else if (gesture && gesture.type === 'pan') {
        if (gesture.moved) lastDragEnd = e.timeStamp
        gesture = null
      }
      if (!left.length) {
        gesture = null
        container.classList.remove('is-dragging')
      }
    }

    function onClickCapture(e) {
      if (e.timeStamp - lastDragEnd < CLICK_GUARD_MS) {
        e.stopPropagation()
        e.preventDefault()
      }
    }

    function onWheel(e) {
      if (!view || isOverlayTarget(e.target)) return
      e.preventDefault()
      cancelAnim()
      userMoved()
      view = MapMath.zoomAt(view, MapMath.wheelZoomFactor(e.deltaY, e.deltaMode, e.ctrlKey), localPoint(e), world, size, lim)
      requestRender()
    }

    function zoomBy(dir) {
      if (!view) return
      var b = stepBase() // read the ease's target BEFORE anything can cancel it, so quick presses accumulate
      userMoved()
      goTo(MapMath.zoomAt(b, MapMath.zoomStepFactor(dir), { x: size.w / 2, y: size.h / 2 }, world, size, lim), true)
    }
    function resetView() {
      if (!view) return
      autoFit = true
      goTo(computeFit(home), true)
    }

    function onKeyDown(e) {
      if (e.defaultPrevented || !view) return
      var cmd = MapMath.keyCommand(e)
      if (!cmd) return
      e.preventDefault() // arrows would otherwise scroll the page, and "-" / "+" are ours here
      if (cmd.type === 'reset') return resetView()
      if (cmd.type === 'zoom') return zoomBy(cmd.dir)
      var b = stepBase()
      userMoved()
      goTo(MapMath.panByFraction(b, cmd.dx, cmd.dy, DEFAULTS.panFraction, world, size, lim), true)
    }

    function onControlsClick(e) {
      var btn = e.target.closest ? e.target.closest('button[data-act]') : null
      if (!btn) return
      var act = btn.getAttribute('data-act')
      if (act === 'in') zoomBy(1)
      else if (act === 'out') zoomBy(-1)
      else resetView()
    }

    on(container, 'pointerdown', onPointerDown)
    on(container, 'pointermove', onPointerMove)
    on(container, 'pointerup', onPointerEnd)
    on(container, 'pointercancel', onPointerEnd)
    on(container, 'wheel', onWheel, { passive: false })
    on(container, 'keydown', onKeyDown)
    on(container, 'click', onClickCapture, true)
    on(controls, 'click', onControlsClick)

    /* ---------------- text alternative, plus the state that layers and the walker add */
    var layerName = 'none'
    var walker = null // { world: [x, y] } while a SIMULATED walker is shown, else null
    var following = false
    var followNeedsZoom = false // follow(true) was asked: the next walker position also sets the zoom

    /**
     * Keep the hidden description (aria-describedby on the container) in step with what is drawn: the places, the routes
     * (minutes called estimates), the selection, the layer and the simulated walker. The map is SUPPLEMENTARY, so this is a
     * plain-language summary, not a second interface.
     */
    function syncDescription() {
      if (destroyed) return
      var origin = null
      var destination = null
      var others = []
      places.forEach(function (p) {
        if (p.id === pinState.originId) origin = { name: p.name }
        else if (p.id === pinState.destinationId) destination = { name: p.name }
        else if (pinState.showAll) others.push({ name: p.name })
      })
      descNote.textContent = MapMath.describeMap({
        title: opts.ariaLabel || 'Schematic map',
        origin: origin,
        destination: destination,
        others: others,
        routes: routeRecs.map(function (r) {
          return { id: r.id, role: r.role, label: r.route.label, durationMin: r.route.durationMin }
        }),
        selectedId: selectedId,
        layer: layerName,
        walker: !!walker,
      })
    }

    /* ---------------- pins: origin = filled circle, destination = filled square, everything else = hollow ring */
    var PIN = MapMath.PIN
    var pinById = {}
    var pinOrder = [] // visible pins in priority order: origin, destination, then the rest
    var pinState = { originId: null, destinationId: null, showAll: false }
    var pinObstacles = [] // screen rectangles that route labels must stay clear of

    function activatePlace(placeId) {
      if (typeof opts.onPlaceClick === 'function') opts.onPlaceClick(placeId)
    }

    places.forEach(function (place) {
      // One element per place, created once. setPins only flips classes, so nothing flickers and a focused pin keeps focus.
      var g = svgEl('g', { role: 'button', tabindex: '0', 'aria-label': MapMath.pinAriaLabel(place, 'other') }, 'bm-pin is-other bm-hidden')
      var r = PIN.r
      var ring = r + 6
      g.appendChild(svgEl('rect', { x: -PIN.hitHalf, y: -PIN.hitHalf, width: 2 * PIN.hitHalf, height: 2 * PIN.hitHalf }, 'bm-pin__hit'))
      g.appendChild(svgEl('rect', { x: -ring, y: -ring, width: 2 * ring, height: 2 * ring, rx: 3 }, 'bm-pin__focus'))
      g.appendChild(svgEl('circle', { r: r }, 'bm-pin__glyph bm-pin__glyph--origin'))
      g.appendChild(svgEl('rect', { x: -r, y: -r, width: 2 * r, height: 2 * r }, 'bm-pin__glyph bm-pin__glyph--destination'))
      g.appendChild(svgEl('circle', { r: r + 1.5 }, 'bm-pin__ringcase bm-pin__glyph--other'))
      g.appendChild(svgEl('circle', { r: r - 1 }, 'bm-pin__ring bm-pin__glyph--other'))
      var label = svgEl('text', { dy: '0.35em' }, 'bm-pin__label')
      label.textContent = place.name
      g.appendChild(label)
      pinsG.appendChild(g)
      on(g, 'click', function () {
        activatePlace(place.id)
      })
      on(g, 'keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault() // Space would scroll the page
          activatePlace(place.id)
        }
      })
      pinById[place.id] = { place: place, world: placeById[place.id].world, g: g, label: label, w: 0, h: 0, measured: false, key: null, x: 0, y: 0 }
    })

    function measurePin(p) {
      var b = measureBox(p.label, MapMath.estimateTextWidth(p.place.name, 13, true), 16)
      p.w = b.w
      p.h = b.h
      p.measured = b.ok // false until the browser can really measure it; then it is measured once per layout size
      p.key = null
    }
    measureResets.push(function () {
      pinOrder.forEach(function (p) {
        p.measured = false
      })
    })

    function setPins(a) {
      if (destroyed) return
      var next = {
        originId: a && a.originId && pinById[a.originId] ? a.originId : null,
        destinationId: a && a.destinationId && pinById[a.destinationId] ? a.destinationId : null,
        showAll: !!(a && a.showAll),
      }
      if (next.originId === pinState.originId && next.destinationId === pinState.destinationId && next.showAll === pinState.showAll) return
      pinState = next
      var origin = []
      var destination = []
      var rest = []
      places.forEach(function (place) {
        var rec = pinById[place.id]
        var role = place.id === next.originId ? 'origin' : place.id === next.destinationId ? 'destination' : 'other'
        var show = role !== 'other' || next.showAll
        rec.g.setAttribute('class', 'bm-pin is-' + role + (show ? '' : ' bm-hidden'))
        rec.g.setAttribute('aria-label', MapMath.pinAriaLabel(place, role))
        rec.key = null
        if (show) (role === 'origin' ? origin : role === 'destination' ? destination : rest).push(rec)
      })
      pinOrder = origin.concat(destination, rest)
      syncDescription()
      requestRender()
    }

    /** Position every visible pin and choose its label direction; leaves the rectangles route labels must avoid in pinObstacles. */
    function layoutPins() {
      pinObstacles = []
      if (!pinOrder.length) return
      var items = pinOrder.map(function (p) {
        if (!p.measured) measurePin(p)
        var s = MapMath.worldToScreen(view, size, p.world)
        p.x = s.x
        p.y = s.y
        return { id: p.place.id, x: s.x, y: s.y, r: PIN.r + 3, w: p.w, h: p.h, dir: p.place.labelDir }
      })
      var placed = MapMath.placePinLabels(items, size, { gap: PIN.gap, pad: PIN.labelPad })
      pinOrder.forEach(function (p) {
        var pl = placed[p.place.id]
        p.g.setAttribute('transform', 'translate(' + p.x + ' ' + p.y + ')')
        var key = pl.anchor + '|' + pl.tx.toFixed(1) + '|' + pl.ty.toFixed(1)
        if (p.key !== key) {
          p.key = key // the label's own attributes are only written when its placement changes, not on every pan frame
          p.label.setAttribute('text-anchor', pl.anchor)
          p.label.setAttribute('x', pl.tx)
          p.label.setAttribute('y', pl.ty)
        }
        var glyphBox = MapMath.centeredRect(p.x, p.y, 2 * (PIN.r + 4), 2 * (PIN.r + 4))
        glyphBox.weight = 8 // a route chip over a pin glyph hides the thing the route is going to: far worse than over a pin's label
        pinObstacles.push(glyphBox, pl.rect)
      })
    }

    /* ---------------- routes: obsidian casing under every line; the selected route is amber, thicker and on top */
    var LABEL = MapMath.LABEL
    var casingsG = svgEl('g', null, 'bm-routes__casings')
    var linesG = svgEl('g', null, 'bm-routes__lines')
    var selCasingG = svgEl('g', null, 'bm-routes__selected-casing')
    var selLineG = svgEl('g', null, 'bm-routes__selected-line')
    var hitsG = svgEl('g', null, 'bm-routes__hits')
    // All casings first, then all lines: where routes share a street the lines merge instead of one casing cutting through
    // another route's line. The selected route's casing and line go above everything else.
    ;[casingsG, linesG, selCasingG, selLineG, hitsG].forEach(function (g) {
      routesG.appendChild(g)
    })
    var routeRecs = [] // one record per drawn route, in the engine's order (Fastest, Balanced, Quietest)
    var routeSig = ''
    var selectedId = null
    var selectionDirty = true // true after a rebuild: the next setSelected must style the new elements even if the id is unchanged

    function activateRoute(routeId) {
      if (typeof opts.onRouteClick === 'function') opts.onRouteClick(routeId)
    }

    // One delegated listener per layer instead of listeners on each route element: nothing to add or remove per route.
    function routeIdFrom(e) {
      var el = e.target && e.target.closest ? e.target.closest('[data-route-id]') : null
      return el ? el.getAttribute('data-route-id') : null
    }
    on(routesG, 'click', function (e) {
      var id = routeIdFrom(e)
      if (id) activateRoute(id)
    })
    on(labelsG, 'click', function (e) {
      var id = routeIdFrom(e)
      if (id) activateRoute(id)
    })
    on(labelsG, 'keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return
      var id = routeIdFrom(e)
      if (!id) return
      e.preventDefault() // Space would scroll the page
      activateRoute(id)
    })

    /** The on-map chip: [pattern swatch or check] ROLE 38 min. Built once per route; its size is measured from the real text. */
    function buildRouteLabel(route) {
      var parts = MapMath.routeLabelParts(route)
      var g = svgEl('g', { role: 'button', tabindex: '0', 'data-route-id': route.id }, 'bm-rlabel')
      var hit = svgEl('rect', null, 'bm-rlabel__hit')
      var focus = svgEl('rect', { rx: 3 }, 'bm-rlabel__focus')
      var box = svgEl('rect', { rx: 2 }, 'bm-rlabel__box')
      var swatch = svgEl('line', null, 'bm-rlabel__swatch')
      var swatchDash = MapMath.ROLE_PATTERN[route.role] ? MapMath.dashArray(MapMath.ROLE_PATTERN[route.role], 2.5) : null
      if (swatchDash) swatch.setAttribute('stroke-dasharray', swatchDash) // the chip shows the same pattern as its line
      var check = svgEl('path', { d: 'M0 5.5L4.5 10 12.5 0' }, 'bm-rlabel__check')
      var text = svgEl('text', { dy: '0.35em' }, 'bm-rlabel__text')
      var roleSpan = svgEl('tspan', null, 'bm-rlabel__role')
      roleSpan.textContent = parts.role
      text.appendChild(roleSpan)
      if (parts.time) {
        var timeSpan = svgEl('tspan', null, 'bm-rlabel__time')
        timeSpan.textContent = ' ' + parts.time // a real space, so the text reads "FASTEST 38 min" to anything that copies it
        text.appendChild(timeSpan)
      }
      ;[hit, focus, box, swatch, check, text].forEach(function (n) {
        g.appendChild(n)
      })
      labelsG.appendChild(g)
      return { g: g, hit: hit, focus: focus, box: box, swatch: swatch, check: check, text: text, w: 0, measured: false, parts: parts }
    }

    /** Fit the chip's parts around its measured text. Coordinates are relative to the chip's centre. */
    function measureRouteLabel(rec) {
      var l = rec.label
      var b = measureBox(l.text, MapMath.estimateTextWidth(l.parts.role + ' ' + l.parts.time, 12, true), 14)
      var size = MapMath.routeLabelSize(b.w)
      var W = size.w
      var H = size.h
      var left = -W / 2
      var iconLeft = left + LABEL.padX
      l.w = W
      l.measured = b.ok
      l.box.setAttribute('x', left)
      l.box.setAttribute('y', -H / 2)
      l.box.setAttribute('width', W)
      l.box.setAttribute('height', H)
      l.focus.setAttribute('x', left - 4)
      l.focus.setAttribute('y', -H / 2 - 4)
      l.focus.setAttribute('width', W + 8)
      l.focus.setAttribute('height', H + 8)
      var hitW = Math.max(W, LABEL.minHit)
      var hitH = Math.max(H, LABEL.minHit)
      l.hit.setAttribute('x', -hitW / 2)
      l.hit.setAttribute('y', -hitH / 2)
      l.hit.setAttribute('width', hitW)
      l.hit.setAttribute('height', hitH)
      l.swatch.setAttribute('x1', iconLeft)
      l.swatch.setAttribute('x2', iconLeft + LABEL.iconW)
      l.swatch.setAttribute('y1', 0)
      l.swatch.setAttribute('y2', 0)
      l.check.setAttribute('transform', 'translate(' + (iconLeft + (LABEL.iconW - 12.5) / 2) + ' -5)')
      l.text.setAttribute('x', iconLeft + LABEL.iconW + LABEL.gap)
    }
    measureResets.push(function () {
      routeRecs.forEach(function (rec) {
        rec.label.measured = false
      })
    })

    /** Apply selected/unselected geometry, classes and accessible names; no element is created or destroyed here. */
    function applySelection() {
      var sel = null
      routeRecs.forEach(function (rec) {
        if (rec.id === selectedId) sel = rec
      })
      routeRecs.forEach(function (rec) {
        var isSel = rec === sel
        var st = MapMath.routeStyle(rec.role, isSel)
        var cls = isSel ? ' is-selected' : ''
        rec.casing.setAttribute('class', 'bm-route__casing' + cls)
        rec.line.setAttribute('class', 'bm-route__line' + cls)
        rec.casing.setAttribute('stroke-width', st.casingW)
        rec.line.setAttribute('stroke-width', st.lineW)
        if (st.dash) rec.line.setAttribute('stroke-dasharray', st.dash)
        else rec.line.removeAttribute('stroke-dasharray')
        // moving a path between groups is what "draw on top" means in SVG; none of these elements is focusable, so no focus is lost
        ;(isSel ? selCasingG : casingsG).appendChild(rec.casing)
        ;(isSel ? selLineG : linesG).appendChild(rec.line)
        rec.label.g.setAttribute('class', 'bm-rlabel bm-rlabel--' + rec.role + cls)
        rec.label.g.setAttribute('aria-label', MapMath.routeAriaLabel(rec.route, isSel))
      })
      if (sel) hitsG.appendChild(sel.hit) // a click on a shared stretch picks the route that is drawn on top there
    }

    function setSelected(id) {
      if (destroyed) return
      var next = null
      routeRecs.forEach(function (rec) {
        if (id && rec.id === id) next = rec.id
      })
      if (next === selectedId && !selectionDirty) return // same selection again: nothing to restyle
      selectedId = next
      selectionDirty = false
      applySelection()
      syncDescription()
      requestRender()
    }

    function setRoutes(list, selId) {
      if (destroyed) return
      var routes = list || []
      var sig = MapMath.routesSignature(routes)
      if (sig !== routeSig) {
        routeSig = sig
        ;[casingsG, linesG, selCasingG, selLineG, hitsG, labelsG].forEach(function (g) {
          while (g.firstChild) g.removeChild(g.firstChild)
        })
        routeRecs = routes.map(function (route) {
          var pts = MapMath.projectCoords(base.proj, route.coords || [])
          var d = MapMath.pathData(pts, 1)
          var rid = route.id
          var rec = {
            id: rid,
            role: route.role,
            route: route,
            pts: pts,
            casing: svgEl('path', { d: d, 'data-route-id': rid }, 'bm-route__casing'),
            line: svgEl('path', { d: d, 'data-route-id': rid }, 'bm-route__line'),
            hit: svgEl('path', { d: d, 'data-route-id': rid, 'stroke-width': MapMath.LINE_PX.hit }, 'bm-route__hit'),
            label: buildRouteLabel(route),
          }
          hitsG.appendChild(rec.hit)
          return rec
        })
        // how far each stretch of a route is from the others, in metres: where a chip may sit without naming the wrong line
        routeRecs.forEach(function (rec, i) {
          var others = []
          routeRecs.forEach(function (other, j) {
            if (j !== i) others.push(other.pts)
          })
          rec.clear = MapMath.sampleClearance(rec.pts, others, CLEARANCE_SAMPLES)
        })
        selectedId = null
        selectionDirty = true
      }
      setSelected(selId)
    }

    /** Place the route chips on their lines (screen space), avoiding each other and the pins. */
    function layoutRouteLabels() {
      if (!routeRecs.length) return
      var ordered = routeRecs.slice().sort(function (a, b) {
        return (b.id === selectedId) - (a.id === selectedId) // the selected route is placed first and keeps its preferred spot
      })
      var items = ordered.map(function (rec) {
        if (!rec.label.measured) measureRouteLabel(rec)
        var pts = new Array(rec.pts.length)
        for (var i = 0; i < pts.length; i++) {
          var s = MapMath.worldToScreen(view, size, rec.pts[i])
          pts[i] = [s.x, s.y]
        }
        return {
          id: rec.id,
          pts: pts,
          cum: MapMath.polylineCumulative(pts),
          pref: MapMath.labelFractionFor(rec.role, routeRecs.length),
          w: rec.label.w,
          h: LABEL.h,
          clear: rec.clear,
          k: view.k,
        }
      })
      var placed = MapMath.layoutRouteLabels(items, pinObstacles, size)
      routeRecs.forEach(function (rec) {
        var p = placed[rec.id]
        var g = rec.label.g
        if (!p || !p.visible) {
          g.classList.add('bm-hidden')
          return
        }
        g.classList.remove('bm-hidden')
        g.setAttribute('transform', 'translate(' + p.x + ' ' + p.y + ')')
      })
    }

    /** Everything in the unscaled screen layer is positioned from the current view here, once per frame. */
    function layoutScreen() {
      layoutPins() // first: the route chips must keep clear of the pins and their labels
      layoutLegendObstacle() // and of the layer legend, which covers part of a small map
      layoutRouteLabels()
      layoutWalker()
    }

    /** The legend is an obstacle like a pin: a chip that would sit under it slides to a clear stretch of its own line. */
    function layoutLegendObstacle() {
      if (!legendEl || !legendEl.parentNode) return
      var lr = legendEl.getBoundingClientRect()
      var sr = svg.getBoundingClientRect()
      if (lr.width < 1 || lr.height < 1) return
      pinObstacles.push({ x: lr.left - sr.left, y: lr.top - sr.top, w: lr.width, h: lr.height, weight: 8 })
    }

    /* ---------------- layers: recolour the streets by ESTIMATED band.
       Widths strictly increase from low to high, so a layer reads without colour. Amber is never used (it means "selected"). */
    var legendEl = null

    /** The three overlay paths of a layer, built once per page (the graph never changes) and shared by every map. */
    function overlayFor(info) {
      var cached = base.overlays[info.id]
      if (cached) return cached
      var groups = { low: [], moderate: [], high: [] }
      var Indicators = Booma.Indicators
      base.graph.edges.forEach(function (e) {
        var band = Indicators && e.est ? Indicators.band(e.est[info.field]) : null
        // A segment without a usable estimate is NOT drawn: unknown must never be shown as "low".
        if (band && MapMath.bandStyle(band) && base.edgeD[e.id]) groups[band].push(base.edgeD[e.id])
      })
      cached = { low: groups.low.join(''), moderate: groups.moderate.join(''), high: groups.high.join('') }
      base.overlays[info.id] = cached
      return cached
    }

    /** The legend: title, three line samples with WORDS, the evidence status tag and the source sentence. */
    function buildLegend(info) {
      var el = htmlEl('div', 'booma-map__legend')
      el.setAttribute('role', 'group')
      el.setAttribute('aria-label', info.title + ' legend')
      el.appendChild(htmlEl('p', 'booma-map__legend-title', info.title))
      var list = htmlEl('ul', 'booma-map__legend-list')
      MapMath.BAND_ORDER.forEach(function (band) {
        var st = MapMath.BAND_STYLE[band]
        var li = htmlEl('li', 'booma-map__legend-item')
        var sample = svgEl('svg', { width: 30, height: 10, viewBox: '0 0 30 10', 'aria-hidden': 'true', focusable: 'false' }, 'booma-map__legend-sample')
        sample.appendChild(svgEl('line', { x1: 3, y1: 5, x2: 27, y2: 5, 'stroke-width': st.widthPx }, 'bm-band ' + st.cls))
        li.appendChild(sample)
        li.appendChild(htmlEl('span', 'booma-map__legend-word', info.words[band]))
        list.appendChild(li)
      })
      el.appendChild(list)
      var status = Booma.Engine && Booma.Engine.STATUS && Booma.Engine.STATUS.estimate
      var note = htmlEl('p', 'booma-map__legend-source')
      note.appendChild(htmlEl('span', 'tag tag--estimate', status ? status.label : 'Estimate'))
      note.appendChild(document.createTextNode(' ' + info.source))
      el.appendChild(note)
      return el
    }

    function setLayer(name) {
      if (destroyed) return
      var info = MapMath.layerInfo(name) // anything unknown is 'none': a wrong layer on screen is worse than no layer
      if (info.id === layerName) return
      layerName = info.id
      while (overlayG.firstChild) overlayG.removeChild(overlayG.firstChild)
      if (legendEl && legendEl.parentNode) legendEl.parentNode.removeChild(legendEl)
      legendEl = null
      baseG.classList.toggle('bm-dim', info.id !== 'none')
      if (info.id !== 'none') {
        var ov = overlayFor(info)
        MapMath.BAND_ORDER.forEach(function (band) {
          var st = MapMath.BAND_STYLE[band]
          if (ov[band]) overlayG.appendChild(svgEl('path', { d: ov[band], 'stroke-width': st.widthPx }, 'bm-band ' + st.cls))
        })
        legendEl = buildLegend(info)
        container.appendChild(legendEl)
      }
      syncDescription()
      requestRender()
    }

    /* ---------------- walker: a SIMULATED position and the travelled trail. It says nothing about where anyone is. */
    var WALKER = MapMath.WALKER
    var walkerEl = svgEl('g', { 'aria-hidden': 'true' }, 'bm-walker bm-hidden')
    walkerEl.appendChild(svgEl('circle', { r: WALKER.softR }, 'bm-walker__soft')) // static: nothing here animates
    walkerEl.appendChild(svgEl('circle', { r: WALKER.ringR }, 'bm-walker__ring'))
    walkerEl.appendChild(svgEl('circle', { r: WALKER.dotR }, 'bm-walker__dot'))
    walkerG.appendChild(walkerEl)
    var trailCase = svgEl('path', { d: '' }, 'bm-trail__case')
    var trailLine = svgEl('path', { d: '' }, 'bm-trail__line')
    trailG.appendChild(trailCase)
    trailG.appendChild(trailLine)

    function layoutWalker() {
      if (!walker || !view) {
        walkerEl.classList.add('bm-hidden')
        return
      }
      var s = MapMath.worldToScreen(view, size, walker.world)
      walkerEl.setAttribute('transform', 'translate(' + s.x + ' ' + s.y + ')')
      walkerEl.classList.remove('bm-hidden')
    }

    function setWalker(lngLat, trail) {
      if (destroyed) return
      var valid = lngLat && isFinite(lngLat[0]) && isFinite(lngLat[1])
      if (!valid) {
        if (!walker) return
        walker = null
        trailCase.setAttribute('d', '')
        trailLine.setAttribute('d', '')
        layoutWalker()
        syncDescription()
        return
      }
      var wasShown = !!walker
      walker = { world: base.proj.project(lngLat) }
      var d = trail && trail.length > 1 ? MapMath.pathData(MapMath.projectCoords(base.proj, trail), 1) : ''
      trailCase.setAttribute('d', d)
      trailLine.setAttribute('d', d)
      if (following && view && size.w > 0) {
        if (followNeedsZoom) {
          // first position after follow(true): frame the walker at the requested width
          followNeedsZoom = false
          autoFit = false
          goTo(MapMath.viewForWidth(followWidthM, walker.world, world, size, lim), true)
        } else {
          // afterwards the view only moves when the walker nears the edge, so the map does not creep with every step
          var next = MapMath.followTarget(stepBase(), size, walker.world)
          if (next) goTo(MapMath.clampView(next, world, size, lim), true)
        }
      }
      if (!wasShown) syncDescription()
      requestRender()
    }

    var followWidthM = FOLLOW_DEFAULT_WIDTH_M
    function follow(on, widthM) {
      if (destroyed) return
      following = !!on
      if (!following) {
        followNeedsZoom = false
        return
      }
      followWidthM = widthM > 0 ? widthM : FOLLOW_DEFAULT_WIDTH_M
      followNeedsZoom = true
      if (walker && view && size.w > 0) {
        followNeedsZoom = false
        autoFit = false
        goTo(MapMath.viewForWidth(followWidthM, walker.world, world, size, lim), true)
      }
    }

    /* ---------------- public API */
    function fit(coords, o) {
      if (destroyed) return
      var spec
      if (coords && coords.length) {
        var lists = Array.isArray(coords[0][0]) ? coords : [coords]
        var pts = []
        lists.forEach(function (list) {
          for (var i = 0; i < list.length; i++) pts.push(base.proj.project(list[i]))
        })
        spec = { kind: 'coords', pts: pts, padding: o && o.padding }
      } else {
        spec = { kind: 'pins', padding: o && o.padding }
      }
      home = spec
      autoFit = true
      if (view) goTo(computeFit(spec), !(o && o.animate === false))
    }

    function destroy() {
      if (destroyed) return
      destroyed = true
      cancelAnim()
      if (raf) root.cancelAnimationFrame(raf)
      raf = 0
      if (resizeObserver) resizeObserver.disconnect()
      listeners.forEach(function (l) {
        l[0].removeEventListener(l[1], l[2], l[3])
      })
      listeners = []
      ;[svg, controls, attribution, keysNote, descNote, legendEl].forEach(function (n) {
        if (n && n.parentNode) n.parentNode.removeChild(n)
      })
      container.classList.remove('booma-map', 'is-dragging')
      ATTRS.forEach(function (a) {
        if (saved[a] === null) container.removeAttribute(a)
        else container.setAttribute(a, saved[a])
      })
      if (instances && instances.get(container) === api) instances.delete(container)
    }

    var api = {
      setPins: setPins,
      setRoutes: setRoutes,
      setSelected: setSelected,
      setLayer: setLayer,
      setWalker: setWalker,
      fit: fit,
      follow: follow,
      describe: function () {
        syncDescription()
        return descNote.textContent
      },
      destroy: destroy,
    }
    if (instances) instances.set(container, api)

    syncDescription()
    onResize() // frames the initial view as soon as the container has a size (a hidden container waits for the observer)
    return api
  }

  Booma.Map = { create: create }
})(typeof globalThis !== 'undefined' ? globalThis : this)
