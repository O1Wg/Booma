/*
 * Booma UI: Compare (#/compare), the core of the product.
 *
 * What this screen promises (docs/UI-SPEC.md section 3 and the brief):
 *   - Only the routes the engine found, in the order Fastest, Balanced, Quietest. Never a placeholder or a duplicate;
 *     every route that is missing gets a quiet note with the engine's own explanation.
 *   - Every route can be chosen, whatever is recommended. The cards are a NATIVE RADIO GROUP: the input is visually hidden
 *     but focusable, the label is the card, so keyboard and screen readers get a real radio group for free.
 *   - NEUTRAL state (no preference on): nothing is pre-selected, no badge, no "match" wording, the map draws every route
 *     with equal footing. PERSONALISED: the engine's recommendation is pre-selected and carries a text badge, but a manual
 *     choice always wins and is never overridden (the rules are in state.js, the text in viewmodel.js).
 *   - Every number carries its evidence status. The "Why this route" disclosure holds the bullets, the compromises, the
 *     data note, and the rows for what Booma does not know (shade, safety and access, observed conditions, coverage).
 *
 * Choosing a route updates the page IN PLACE (card state, status line, walk button, map highlight): rebuilding the cards
 * would drop keyboard focus in the middle of an arrow-key walk through the radio group.
 *
 * "Walk this route (simulation)" exists only when a walk screen is registered. Until then there is no such button, and no
 * hint pointing at one: never a broken or dead control.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var UI = (Booma.UI = Booma.UI || {})
  var Dom = UI.Dom
  var VM = UI.ViewModel
  if (!Dom) throw new Error('Booma.UI.Dom is missing: load js/ui/dom.js before screens/compare.js')
  if (!VM) throw new Error('Booma.UI.ViewModel is missing: load js/ui/viewmodel.js before screens/compare.js')
  if (!UI.screens) throw new Error('Booma.UI.screens is missing: load js/ui/state.js before screens/compare.js')
  var h = Dom.h

  var map = null

  /* ---------------------------------------------------------------- pieces */

  /** Five squares, `steps` of them filled. The word beside it carries the meaning; the squares are for scanning. */
  function meterEl(meter) {
    var steps = []
    for (var i = 1; i <= meter.of; i++) steps.push(h('span', { class: i <= meter.steps ? 'meter__step meter__step--on' : 'meter__step' }))
    return h('span', { class: 'meter', 'data-steps': String(meter.steps), 'aria-hidden': 'true' }, steps)
  }

  /** One labelled row: label, value (word, meter), evidence tag, optional explanatory note. */
  function rowEl(r) {
    var value = []
    if (r.meter) value.push(meterEl(r.meter))
    if (r.text) {
      value.push(h('span', { class: ['row__text', r.tone ? 'row__text--' + r.tone : null] }, r.tone === 'warn' ? Dom.icon('warn') : null, r.text))
    }
    // the meter is visual: say its level in words for people who do not see it
    if (r.meter) value.push(h('span', { class: 'sr-only' }, ', ' + r.meter.text))
    // dt + up to three dd: the grid in app.css places label, value, tag and note, and folds to two lines when narrow
    return h(
      'div',
      { class: ['row', value.length ? null : 'row--bare'], 'data-row': r.id },
      h('dt', { class: 'row__label' }, r.label),
      value.length ? h('dd', { class: 'row__main' }, value) : null,
      h('dd', { class: 'row__tag' }, Dom.tag(r.tag)),
      r.note ? h('dd', { class: 'row__note' }, r.note) : null
    )
  }

  function rowsEl(rows, extraClass) {
    return h('dl', { class: ['rows', extraClass] }, rows.map(rowEl))
  }

  function whySection(title, content) {
    return h('div', { class: 'why__section' }, h('p', { class: 'why__title' }, title), content)
  }

  function itemList(items) {
    return h(
      'ul',
      { class: 'why__list' },
      items.map(function (item) {
        return h('li', { class: 'why__item' }, h('span', { class: 'why__text' }, item.text), item.tag ? Dom.tag(item.tag) : null)
      })
    )
  }

  function whyEl(c, copy) {
    return h(
      'details',
      { class: 'why' },
      h('summary', { class: 'why__summary' }, copy.why),
      h(
        'div',
        { class: 'why__body' },
        whySection(copy.howItCompares, itemList(c.why.bullets)),
        c.why.compromises.length ? whySection(copy.giveUp, itemList(c.why.compromises)) : null,
        whySection(copy.aboutNumbers, h('p', { class: 'why__note' }, c.why.dataNote)),
        whySection(copy.notKnown, rowsEl(c.why.facts, 'rows--facts'))
      )
    )
  }

  /**
   * One route card. Structure (the label is NOT the whole card, so the card can hold a disclosure and a definition list,
   * which are not allowed inside a label): radio input, a label carrying the name and the state words, then the rest of
   * the card. CSS stretches the label over the card, so a click anywhere on the card chooses the route.
   */
  function cardEl(c, copy) {
    var input = h('input', {
      type: 'radio',
      class: 'route-card__input',
      name: 'route',
      id: c.ids.input,
      value: c.id,
      checked: c.selected,
      'aria-labelledby': c.ids.name,
      'aria-describedby': c.ids.desc,
    })
    var label = h(
      'label',
      { class: 'route-card__label', for: c.ids.input },
      h('span', { class: 'route-card__title' }, Dom.swatch(c.swatch), h('span', { class: 'route-card__name', id: c.ids.name }, c.label)),
      h(
        'span',
        { class: 'route-card__marks' },
        // "Selected" is a word with a check mark, never colour alone. It is shown by CSS from data-selected.
        h('span', { class: 'badge badge--selected' }, Dom.icon('check'), copy.selectedWord),
        c.badge ? h('span', { class: 'badge badge--match' }, Dom.icon(c.badge.icon), c.badge.text) : null,
        c.fit ? h('span', { class: 'route-card__fit' }, c.fit.text) : null
      )
    )
    var summary = h(
      'div',
      { class: 'route-card__summary' },
      h(
        'div',
        { class: 'key' },
        h('p', { class: 'key__item' }, h('span', { class: 'key__num' }, c.time.text), Dom.tag(c.time.tag), c.time.delta ? h('span', { class: 'key__delta' }, c.time.delta) : null),
        h('p', { class: 'key__item' }, h('span', { class: 'key__num key__num--sm' }, c.distance.text), Dom.tag(c.distance.tag))
      ),
      h('p', { class: 'route-card__headline' }, c.headline),
      h('p', { class: 'route-card__note' }, c.roleNote),
      rowsEl(c.rows)
    )
    var el = h(
      'div',
      { class: 'route-card', 'data-role': c.role, 'data-selected': c.selected ? 'true' : 'false', 'data-recommended': c.recommended ? 'true' : 'false' },
      input,
      label,
      // The radio's description: read when it gets focus. Hidden, so browsing the card does not read the same words twice.
      h('span', { id: c.ids.desc, hidden: true }, c.aria.description),
      summary,
      whyEl(c, copy)
    )
    return { id: c.id, el: el, input: input }
  }

  /* ---------------------------------------------------------------- the error panel */

  function renderError(ctx, vm) {
    ctx.root.appendChild(
      h(
        'div',
        { class: 'form' },
        h(
          'div',
          { class: 'error-panel' },
          Dom.icon('warn', 'error-panel__icon'),
          h('h1', { class: 'screen__title', id: 'compare-title', tabindex: -1 }, vm.title),
          h('p', { class: 'error-panel__reason' }, h('strong', {}, vm.reasonLead + ': '), vm.reason),
          h(
            'div',
            { class: 'actionbar__buttons' },
            h('a', { class: 'btn btn--secondary', href: ctx.href('welcome') }, vm.back),
            h('a', { class: 'btn btn--primary', href: ctx.href('plan') }, vm.another)
          )
        )
      )
    )
    return vm.title
  }

  /* ---------------------------------------------------------------- the screen */

  function render(ctx) {
    var walkAvailable = ctx.isRegistered('walk')
    var state = ctx.getState()
    var vm = VM.compare(state, { walkAvailable: walkAvailable })
    if (vm.status === 'error') return renderError(ctx, vm)

    var trip = state.trip
    var cards = vm.cards.map(function (c) {
      return cardEl(c, vm.copy)
    })

    /* ---- the action bar: selection status, then the actions that exist ---- */
    var statusEl = h('p', { class: 'actionbar__status' }, vm.selection.statusText)
    var walk = vm.selection.walk
    var walkHint = walk.available ? h('p', { class: 'actionbar__hint', id: 'compare-walk-hint' }, walk.hint || '') : null
    if (walkHint) walkHint.hidden = !walk.hint
    // Only built when a walk screen exists: a button that goes nowhere is never shown.
    var walkBtn = walk.available
      ? h(
          'button',
          {
            class: 'btn btn--primary',
            type: 'button',
            disabled: !walk.enabled,
            'aria-describedby': 'compare-walk-hint',
            onclick: function () {
              ctx.navigate('walk')
            },
          },
          walk.label
        )
      : null

    /** Bring the page in line with the state after the choice changed: cards, status, walk button, map. */
    function paint(next) {
      var sel = VM.selection(trip, next.selectedRouteId, walkAvailable)
      cards.forEach(function (card) {
        var on = card.id === sel.selectedId
        card.input.checked = on
        card.el.setAttribute('data-selected', on ? 'true' : 'false')
      })
      statusEl.textContent = sel.statusText
      if (walkBtn) walkBtn.disabled = !sel.walk.enabled
      if (walkHint) {
        walkHint.textContent = sel.walk.hint || ''
        walkHint.hidden = !sel.walk.hint
      }
      if (map) map.setSelected(sel.selectedId)
      return sel
    }

    /** The person chooses a route (card, keyboard or map). Any route, whatever is recommended. */
    function choose(id) {
      var before = ctx.getState()
      var after = ctx.dispatch({ type: 'selectRoute', id: id })
      if (after.selectedRouteId === before.selectedRouteId) return
      var sel = paint(after)
      ctx.announce(sel.announce)
    }

    cards.forEach(function (card) {
      card.input.addEventListener('change', function () {
        if (card.input.checked) choose(card.id)
      })
      // A click on the card of the route that is ALREADY pre-selected fires no change event, but it is still the
      // person's own choice: record it, so a later change of preferences cannot move the selection away.
      card.input.addEventListener('click', function () {
        if (card.input.checked) choose(card.id)
      })
      // On a small screen the map sits above the list: after a tap or click (not a key press), make sure the highlight shows.
      card.el.addEventListener('click', function (event) {
        if (event.detail > 0 && event.target.closest && event.target.closest('.route-card__label')) keepMapInView()
      })
    })

    var mapHost = h('div', { class: 'map-host' })
    function keepMapInView() {
      if (!root.matchMedia || !root.matchMedia('(max-width: 59.99rem)').matches) return
      var r = mapHost.getBoundingClientRect()
      var visible = Math.min(r.bottom, root.innerHeight) - Math.max(r.top, 0)
      if (visible < r.height * 0.6) Dom.reveal(mapHost, 'start')
    }

    /* ---- preference summary ---- */
    var prefs = vm.preferences
    var summary = h(
      'div',
      { class: 'prefs' },
      prefs.none
        ? h('p', { class: 'prefs__none' }, prefs.noneText)
        : h(
            'ul',
            { class: 'chips', 'aria-label': prefs.lead },
            prefs.items.map(function (i) {
              return h('li', { class: 'chip' }, Dom.icon('check'), i.label)
            })
          ),
      h('a', { class: 'btn btn--secondary', href: ctx.href('preferences') }, prefs.change)
    )

    /* ---- map layers: a clean map by default; every layer is an ESTIMATE and says so (native radio group, in a disclosure) ---- */
    var layerVm = VM.layers(state)
    var layerNow = h('span', { class: 'layers__now' }, layerVm.summary)
    var layerChoices = layerVm.options.map(function (o) {
      var inputId = 'layer-' + o.id
      var input = h('input', { type: 'radio', class: 'choice__input', name: 'layer', id: inputId, value: o.id, checked: o.selected })
      var el = h(
        'div',
        { class: 'choice', 'data-checked': o.selected ? 'true' : 'false' },
        input,
        h('label', { class: 'choice__label', for: inputId }, Dom.radioGlyph(), h('span', { class: 'choice__text' }, h('span', { class: 'choice__name' }, o.label)), o.tag ? Dom.tag(o.tag) : null)
      )
      return { id: o.id, el: el, input: input }
    })
    layerChoices.forEach(function (choice) {
      choice.input.addEventListener('change', function () {
        if (!choice.input.checked) return
        var after = ctx.dispatch({ type: 'setLayer', layer: choice.id })
        if (map) map.setLayer(after.layer)
        layerChoices.forEach(function (c) {
          c.el.setAttribute('data-checked', c.id === after.layer ? 'true' : 'false')
        })
        layerNow.textContent = VM.layers(after).summary
        ctx.announce(VM.layerAnnouncement(after.layer))
      })
    })
    var layersEl = h(
      'details',
      { class: 'layers why', open: layerVm.current !== 'none' },
      h('summary', { class: 'layers__summary why__summary' }, layerNow),
      h(
        'div',
        { class: 'layers__body why__body' },
        h('p', { class: 'layers__lead' }, layerVm.lead),
        h(
          'fieldset',
          { class: 'layers__set' },
          h('legend', { class: 'sr-only' }, layerVm.groupLabel),
          layerChoices.map(function (c) {
            return c.el
          })
        )
      )
    )

    ctx.root.appendChild(
      h(
        'div',
        { class: 'split' },
        h(
          'div',
          { class: 'split__panel' },
          h(
            'div',
            { class: 'panel__scroll' },
            h('p', { class: 'eyebrow' }, vm.tripLine),
            h('h1', { class: 'screen__title', id: 'compare-title', tabindex: -1 }, vm.headline),
            // After a redirect (for example Arrive before a finished walk) the reason is shown, not only announced.
            ctx.notice ? h('p', { class: 'note' }, ctx.notice) : null,
            h('p', { class: 'message message--' + vm.state }, vm.message),
            summary,
            layersEl,
            h(
              'fieldset',
              { class: 'routes' },
              h('legend', { class: 'routes__legend' }, vm.groupLegend),
              cards.map(function (c) {
                return c.el
              })
            ),
            vm.absent.length
              ? h(
                  'div',
                  { class: 'absent' },
                  vm.absent.map(function (a) {
                    return h('p', { class: 'absent__item' }, h('strong', {}, a.lead), ' ', a.text)
                  })
                )
              : null,
            h(
              'div',
              { class: 'notice', role: 'note' },
              h('p', {}, vm.notice.text),
              h('p', {}, vm.notice.safety),
              h(
                'button',
                {
                  class: 'btn btn--secondary',
                  type: 'button',
                  onclick: function (event) {
                    ctx.openLimits(event.currentTarget)
                  },
                },
                vm.notice.button
              )
            )
          ),
          h(
            'div',
            { class: 'actionbar' },
            statusEl,
            walkHint,
            h('div', { class: 'actionbar__buttons' }, h('a', { class: 'btn btn--secondary', href: ctx.href('plan') }, vm.another), walkBtn)
          )
        ),
        h('div', { class: 'split__map' }, mapHost)
      )
    )

    // The map is built once the page is in the document, so it can measure its container.
    map = ctx.createMap(mapHost, {
      ariaLabel: UI.Copy.map.ariaLabel,
      onRouteClick: function (routeId) {
        choose(routeId)
        var card = cards.filter(function (c) { return c.id === routeId })[0]
        if (card) Dom.reveal(card.el, 'nearest')
      },
    })
    map.setPins({ originId: trip.originId, destinationId: trip.destinationId, showAll: false })
    // Neutral state: no route is selected, so the map draws every route with equal footing (selectedId null).
    map.setRoutes(trip.routes, vm.selectedId)
    map.setLayer(state.layer) // 'none' unless the person picked one earlier: the default is a clean map
    map.fit(
      trip.routes.map(function (r) {
        return r.coords
      })
    )

    return vm.tripLine
  }

  function teardown() {
    if (map) map.destroy()
    map = null
  }

  // The row and list pieces are shared with the Arrive summary, so a route is described the same way in both places.
  UI.Parts = { meterEl: meterEl, rowEl: rowEl, rowsEl: rowsEl, itemList: itemList }

  UI.screens.register({ id: 'compare', title: UI.Copy.titles.compare, render: render, teardown: teardown })
})(typeof globalThis !== 'undefined' ? globalThis : this)
