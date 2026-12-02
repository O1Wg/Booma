/*
 * Booma UI: Walk (#/walk), the SIMULATED walk. Registers itself; Compare shows "Walk this route (simulation)" only because
 * this screen exists.
 *
 * What it is and what it is not (docs/UI-SPEC.md section 3):
 *   - A marker moves along the route the person chose, at a fixed sped-up pace (about 40 s at 1x). Nothing here knows where
 *     anyone is. A "Simulation, not GPS" marker is always on screen (it sits above the map and the panel, and stays in view).
 *   - Turn instructions come from the route's own steps. The occasional environmental note comes from the route's own
 *     segments, with the evidence status of every part (walk-model.js): never invented, at most one per ~500 m.
 *   - The person is in control: pause and resume, speed (1x, 2x, 4x), skip to the arrival, and a way out that asks first.
 *   - Arrival does not jump away: the screen says the simulated walk is complete and offers the summary, so a screen-reader
 *     user is not carried to another page unannounced.
 *
 * The loop is a plain timer (100 ms, or once a second under prefers-reduced-motion: the marker then moves in visible steps
 * instead of smoothly). Pure logic lives in walk-model.js and is tested in Node.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var UI = (Booma.UI = Booma.UI || {})
  var Dom = UI.Dom
  var VM = UI.ViewModel
  var Copy = UI.Copy
  var Walk = UI.WalkModel
  if (!Dom) throw new Error('Booma.UI.Dom is missing: load js/ui/dom.js before screens/walk.js')
  if (!VM) throw new Error('Booma.UI.ViewModel is missing: load js/ui/viewmodel.js before screens/walk.js')
  if (!Copy) throw new Error('Booma.UI.Copy is missing: load js/ui/copy.js before screens/walk.js')
  if (!Walk) throw new Error('Booma.UI.WalkModel is missing: load js/ui/walk-model.js before screens/walk.js')
  if (!UI.screens) throw new Error('Booma.UI.screens is missing: load js/ui/state.js before screens/walk.js')
  var h = Dom.h
  var W = Copy.walk

  var map = null
  var timer = null

  /** The icons this screen asks the sprite in index.html for, by name. Words always sit beside them. */
  var ICONS = { straight: 'straight', left: 'turn-left', right: 'turn-right', uturn: 'uturn', arrived: 'flag', pause: 'pause', play: 'play' }

  /** Which icon goes with an instruction. */
  function iconFor(ins) {
    if (ins.kind === 'arrived') return ICONS.arrived
    if (ins.kind === 'continue') return ICONS.straight
    if (ins.type === 'uturn') return ICONS.uturn
    if (/left/.test(ins.type || '')) return ICONS.left
    if (/right/.test(ins.type || '')) return ICONS.right
    return ICONS.straight
  }
  function setIcon(el, name) {
    var use = el.firstChild
    if (use && use.getAttribute('href') !== '#i-' + name) use.setAttribute('href', '#i-' + name)
  }

  function stopTimer() {
    if (timer) root.clearInterval(timer)
    timer = null
  }

  function render(ctx) {
    var state = ctx.getState()
    var trip = state.trip
    var route = trip.routes.filter(function (r) {
      return r.id === state.selectedRouteId
    })[0]
    var destName = trip.to.name
    var total = Walk.totalOf(route)
    var cues = Walk.buildCues(route)
    var reduced = Dom.prefersReducedMotion()
    var TICK_MS = reduced ? 1000 : 100
    var run = { d: 0, status: 'walking', speed: 1, cueIdx: -1, lastInstruction: null, last: 0 }

    // A new simulated walk always starts at the beginning: the state holds the milestones (start, pause, arrival).
    ctx.dispatch({ type: 'patchWalk', patch: { status: 'walking', progressM: 0, speed: 1 } })
    // ...and its feedback starts afresh, so walking the same route twice never overwrites the first journey's answers.
    ctx.dispatch({ type: 'patchFeedback', patch: { expectation: null, again: null, slot: null } })

    /* ---------------------------------------------------------------- the pieces */

    var simbar = h('div', { class: 'simbar', role: 'note' }, h('span', { class: 'tag tag--sim' }, W.simTag), h('span', { class: 'simbar__text' }, W.simNote))

    var instrIcon = Dom.icon(ICONS.straight, 'instr__icon')
    var instrText = h('p', { class: 'instr__text' }, '')
    var instrDist = h('p', { class: 'instr__dist' }, '')
    var instr = h('section', { class: 'instr', 'aria-label': W.nextLabel }, instrIcon, h('div', { class: 'instr__main' }, h('p', { class: 'eyebrow' }, W.nextLabel), instrText, instrDist))

    // A native <progress>: it is a progress bar for assistive technology by itself, and its fill is set through the value
    // property (no inline style needed).
    var progress = h('progress', { class: 'progress', max: 100, value: 0, 'aria-label': W.progressLabel })
    var progressText = h('p', { class: 'progress__text' }, Copy.fill(W.progressText, { pct: 0 }))
    var remainValue = h('dd', { class: 'stat__value' }, '')
    var timeValue = h('span', { class: 'stat__value' }, '')
    var stats = h(
      'dl',
      { class: 'stats' },
      h('div', { class: 'stat' }, h('dt', { class: 'stat__label' }, W.remainingLabel), remainValue),
      h('div', { class: 'stat' }, h('dt', { class: 'stat__label' }, W.timeLeftLabel), h('dd', { class: 'stat__value' }, timeValue, Dom.tag(VM.tagFor('estimate'))))
    )

    var cueBody = h('p', { class: 'cues__placeholder' }, W.cuesPlaceholder)
    var cuesEl = h(
      'section',
      { class: 'cues', 'aria-labelledby': 'cues-title' },
      h('h2', { class: 'cues__title', id: 'cues-title' }, W.cuesTitle),
      h('div', { class: 'cues__live', 'aria-live': 'polite', 'aria-atomic': 'true' }, cueBody)
    )

    var statusEl = h('p', { class: 'actionbar__status' }, W.statusWalking)
    var pauseBtn = h('button', { class: 'btn btn--secondary', type: 'button', onclick: togglePause }, Dom.icon(ICONS.pause), h('span', {}, W.pause))
    var skipBtn = h('button', { class: 'btn btn--secondary', type: 'button', onclick: skip }, W.skip)
    var exitBtn = h('button', { class: 'btn btn--secondary', type: 'button', onclick: askExit }, W.exit)
    var speedButtons = Walk.SPEEDS.map(function (n) {
      return h('button', { class: 'btn btn--secondary speed__btn', type: 'button', 'aria-pressed': n === 1 ? 'true' : 'false', 'data-speed': String(n), onclick: function () { setSpeed(n) } }, Copy.fill(W.speedOption, { n: n }))
    })
    var speedGroup = h('div', { class: 'speed', role: 'group', 'aria-label': W.speedLegend }, h('span', { class: 'speed__label', 'aria-hidden': 'true' }, W.speedLegend), speedButtons)
    // status and speed share one row (a phone has no room for a third row of controls); the buttons sit below
    var topRow = h('div', { class: 'walkbar__top' }, statusEl, speedGroup)
    var controls = h('div', { class: 'walkbar__controls' }, h('div', { class: 'actionbar__buttons' }, pauseBtn, skipBtn, exitBtn))

    // the exit question and the arrival buttons take the place of the controls
    var confirmEl = h(
      'div',
      { class: 'walkbar__confirm', role: 'alertdialog', 'aria-labelledby': 'walk-exit-title', 'aria-describedby': 'walk-exit-text', hidden: true },
      h('p', { class: 'actionbar__status', id: 'walk-exit-title' }, W.exitTitle),
      h('p', { class: 'actionbar__hint', id: 'walk-exit-text' }, W.exitText),
      h('div', { class: 'actionbar__buttons' }, h('button', { class: 'btn btn--secondary', type: 'button', id: 'walk-keep', onclick: keepWalking }, W.exitKeep), h('button', { class: 'btn btn--primary', type: 'button', onclick: leave }, W.exitConfirm))
    )
    var arrivedEl = h(
      'div',
      { class: 'walkbar__arrived', hidden: true },
      h('p', { class: 'actionbar__status' }, Copy.fill(W.arrivedText, { place: destName })),
      h('div', { class: 'actionbar__buttons' }, h('a', { class: 'btn btn--secondary', href: ctx.href('compare') }, Copy.arrive.backToRoutes), h('a', { class: 'btn btn--primary', id: 'walk-summary', href: ctx.href('arrive') }, W.summary))
    )

    var mapHost = h('div', { class: 'map-host' })

    ctx.root.appendChild(
      h(
        'div',
        { class: 'walk' },
        simbar,
        h(
          'div',
          { class: 'split' },
          h(
            'div',
            { class: 'split__panel' },
            h(
              'div',
              { class: 'panel__scroll' },
              h('p', { class: 'eyebrow' }, trip.from.name + ' \u00B7 ' + trip.to.name),
              h('h1', { class: 'screen__title', id: 'walk-title', tabindex: -1 }, Copy.fill(W.heading, { route: route.label })),
              instr,
              h('div', { class: 'progress-wrap' }, progress, progressText),
              stats,
              cuesEl
            ),
            h('div', { class: 'actionbar walkbar' }, topRow, controls, confirmEl, arrivedEl)
          ),
          h('div', { class: 'split__map' }, mapHost)
        )
      )
    )

    /* ---------------------------------------------------------------- the map */

    map = ctx.createMap(mapHost, { ariaLabel: W.mapAriaLabel })
    map.setPins({ originId: trip.originId, destinationId: trip.destinationId, showAll: false })
    map.setRoutes([route], route.id)
    map.setLayer('none') // the walk keeps the map clean
    map.fit(route.coords, { animate: false })
    map.follow(true, 420)

    /* ---------------------------------------------------------------- painting */

    function paintCue() {
      var idx = Walk.cueIndexAt(cues, run.d)
      if (idx === run.cueIdx) return
      run.cueIdx = idx
      Dom.clear(cueBody)
      if (idx < 0) {
        cueBody.appendChild(h('span', { class: 'cues__placeholder' }, W.cuesPlaceholder))
        return
      }
      cues[idx].parts.forEach(function (part) {
        cueBody.appendChild(h('span', { class: 'cue__part' }, h('span', { class: 'cue__text' }, part.text), Dom.tag(VM.tagFor(part.status))))
      })
    }

    function paint() {
      var ins = Walk.instruction(route, run.d, destName)
      var key = ins.kind + '|' + ins.text
      if (key !== run.lastInstruction) {
        run.lastInstruction = key
        instrText.textContent = ins.text
        setIcon(instrIcon, iconFor(ins))
      }
      instrDist.textContent = ins.distanceText
      var pct = Walk.progressPct(route, run.d)
      progress.value = pct
      var pctText = Copy.fill(W.progressText, { pct: pct })
      progress.setAttribute('aria-valuetext', pctText)
      progressText.textContent = pctText
      var left = Walk.remaining(route, run.d)
      remainValue.textContent = Walk.formatDistance(left.m)
      timeValue.textContent = left.minutes >= 1 ? Copy.fill(W.timeLeft, { n: left.minutes }) : W.timeLeftSoon
      if (map) map.setWalker(Walk.positionAt(route, run.d), Walk.trailTo(route, run.d))
      paintCue()
    }

    /* ---------------------------------------------------------------- the loop and its controls */

    function tick() {
      var now = root.performance.now()
      var dt = (now - run.last) / 1000
      run.last = now
      run.d = Walk.advance(run.d, dt, total, run.speed)
      paint()
      if (run.d >= total) finish()
    }
    function startTimer() {
      stopTimer()
      run.last = root.performance.now()
      timer = root.setInterval(tick, TICK_MS)
    }

    function finish() {
      stopTimer()
      run.status = 'done'
      run.d = total
      paint()
      ctx.dispatch({ type: 'patchWalk', patch: { status: 'done', progressM: Math.round(total) } })
      statusEl.textContent = W.statusDone
      topRow.hidden = true
      controls.hidden = true
      confirmEl.hidden = true
      arrivedEl.hidden = false
      ctx.announce(Copy.fill(W.announceArrived, { place: destName }))
      Dom.focus(root.document.getElementById('walk-summary'))
    }

    function togglePause() {
      if (run.status === 'done') return
      if (run.status === 'walking') {
        run.status = 'paused'
        stopTimer()
        ctx.dispatch({ type: 'patchWalk', patch: { status: 'paused', progressM: Math.round(run.d) } })
        statusEl.textContent = W.statusPaused
        setPauseLabel(true)
        ctx.announce(W.announcePaused)
      } else {
        run.status = 'walking'
        ctx.dispatch({ type: 'patchWalk', patch: { status: 'walking' } })
        statusEl.textContent = W.statusWalking
        setPauseLabel(false)
        startTimer()
        ctx.announce(W.announceResumed)
      }
    }
    function setPauseLabel(paused) {
      setIcon(pauseBtn.firstChild, paused ? ICONS.play : ICONS.pause)
      pauseBtn.lastChild.textContent = paused ? W.resume : W.pause
    }

    function setSpeed(n) {
      run.speed = n
      speedButtons.forEach(function (b) {
        b.setAttribute('aria-pressed', b.getAttribute('data-speed') === String(n) ? 'true' : 'false')
      })
      ctx.dispatch({ type: 'patchWalk', patch: { speed: n } })
      ctx.announce(Copy.fill(W.announceSpeed, { n: n }))
    }

    function skip() {
      if (run.status === 'done') return
      run.d = total
      finish()
    }

    // leaving: ask first, so a stray tap does not throw the walk away
    function askExit() {
      topRow.hidden = true
      controls.hidden = true
      confirmEl.hidden = false
      Dom.focus(root.document.getElementById('walk-keep'))
      stopTimer() // the simulation waits while the question is open
    }
    function keepWalking() {
      confirmEl.hidden = true
      topRow.hidden = false
      controls.hidden = false
      Dom.focus(exitBtn)
      if (run.status === 'walking') startTimer()
    }
    function leave() {
      stopTimer()
      ctx.dispatch({ type: 'patchWalk', patch: { status: 'idle', progressM: 0, speed: 1 } })
      ctx.navigate('compare')
    }

    paint()
    startTimer()
    return W.announceStart
  }

  function teardown() {
    stopTimer()
    if (map) map.destroy()
    map = null
  }

  UI.screens.register({ id: 'walk', title: Copy.titles.walk, render: render, teardown: teardown })
})(typeof globalThis !== 'undefined' ? globalThis : this)
