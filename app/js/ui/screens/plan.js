/*
 * Booma UI: Plan (#/plan). Two native radio groups (From, To) and a schematic map preview with every pin.
 * Clicking a destination pin chooses it, exactly like choosing it in the list: the list is the real control, the map a
 * convenience. Continue stays disabled until a destination is chosen, with a visible hint saying why.
 *
 * Choosing a destination updates the page IN PLACE (radios, button, hint, map pins) instead of rebuilding it, so keyboard
 * focus is never lost while arrowing through the list.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var UI = (Booma.UI = Booma.UI || {})
  var Dom = UI.Dom
  var VM = UI.ViewModel
  if (!Dom) throw new Error('Booma.UI.Dom is missing: load js/ui/dom.js before screens/plan.js')
  if (!VM) throw new Error('Booma.UI.ViewModel is missing: load js/ui/viewmodel.js before screens/plan.js')
  if (!UI.screens) throw new Error('Booma.UI.screens is missing: load js/ui/state.js before screens/plan.js')
  var h = Dom.h

  var map = null

  /** One radio choice: input + label as a row. The glyph and the check state come from CSS, off the input's own state. */
  function choice(group, option, onPick) {
    var inputId = group + '-' + option.id
    var noteId = option.note ? inputId + '-note' : null
    var describedBy = [inputId + '-meta', option.demoTag ? inputId + '-badge' : null, noteId].filter(Boolean).join(' ')
    // The name is the place alone; its kind, the demo tag and the note are the description.
    var input = h('input', {
      type: 'radio',
      class: 'choice__input',
      name: group,
      id: inputId,
      value: option.id,
      checked: option.checked,
      'aria-labelledby': inputId + '-name',
      'aria-describedby': describedBy,
    })
    var label = h(
      'label',
      { class: 'choice__label', for: inputId },
      Dom.radioGlyph(),
      h(
        'span',
        { class: 'choice__text' },
        h('span', { class: 'choice__name', id: inputId + '-name' }, option.name),
        h('span', { class: 'choice__meta', id: inputId + '-meta' }, option.kindLabel)
      ),
      option.demoTag ? h('span', { class: 'badge', id: inputId + '-badge' }, option.demoTag) : null
    )
    var el = h('div', { class: 'choice', 'data-checked': option.checked ? 'true' : 'false' }, input, label, option.note ? h('p', { class: 'choice__note', id: noteId }, option.note) : null)
    if (onPick) {
      input.addEventListener('change', function () {
        if (input.checked) onPick(option.id)
      })
    }
    return { id: option.id, el: el, input: input }
  }

  function render(ctx) {
    var state = ctx.getState()
    var vm = VM.plan(state)

    var hintEl = h('p', { class: 'actionbar__hint', id: 'plan-hint' }, vm.hint || '')
    hintEl.hidden = !vm.hint
    var continueBtn = h(
      'button',
      {
        class: 'btn btn--primary',
        type: 'button',
        disabled: !vm.canContinue,
        'aria-describedby': 'plan-hint',
        onclick: function () {
          ctx.navigate('preferences')
        },
      },
      vm.copy.continue
    )

    var fromRows = vm.from.options.map(function (o) {
      return choice('origin', o, null)
    })

    var toRows = []
    /** Apply a destination choice from anywhere (list, map pin, demo shortcut) and bring the page in line with the state. */
    function choose(id) {
      var before = ctx.getState()
      var after = ctx.dispatch({ type: 'selectDestination', id: id })
      if (after === before) return after
      paint(after)
      ctx.announce(VM.destinationAnnouncement(id))
      return after
    }
    toRows = vm.to.options.map(function (o) {
      return choice('destination', o, choose)
    })

    function paint(next) {
      var now = VM.plan(next)
      toRows.forEach(function (row) {
        var on = row.id === next.destinationId
        row.input.checked = on
        row.el.setAttribute('data-checked', on ? 'true' : 'false')
      })
      continueBtn.disabled = !now.canContinue
      hintEl.textContent = now.hint || ''
      hintEl.hidden = !now.hint
      if (map) map.setPins({ originId: next.originId, destinationId: next.destinationId, showAll: true })
    }

    var demoBlock = vm.demo
      ? h(
          'div',
          { class: 'demo' },
          h(
            'button',
            {
              class: 'btn btn--secondary',
              type: 'button',
              onclick: function () {
                choose(vm.demo.id)
                ctx.navigate('preferences')
              },
            },
            vm.demo.label
          ),
          h('p', { class: 'demo__note' }, vm.demo.note)
        )
      : null

    var mapHost = h('div', { class: 'map-host' })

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
            h('h1', { class: 'screen__title', id: 'plan-title', tabindex: -1 }, vm.headline),
            ctx.notice ? h('p', { class: 'note' }, ctx.notice) : null,
            h('fieldset', { class: 'field' }, h('legend', { class: 'field__legend' }, vm.from.legend), fromRows.map(function (r) { return r.el })),
            h('fieldset', { class: 'field' }, h('legend', { class: 'field__legend' }, vm.to.legend), toRows.map(function (r) { return r.el })),
            h('p', { class: 'map-hint' }, vm.mapHint),
            demoBlock
          ),
          h(
            'div',
            { class: 'actionbar' },
            hintEl,
            h('div', { class: 'actionbar__buttons' }, h('a', { class: 'btn btn--secondary', href: ctx.href('welcome') }, vm.copy.back), continueBtn)
          )
        ),
        h('div', { class: 'split__map' }, mapHost)
      )
    )

    // The map is built after the page is in the document, so it can measure its container.
    map = ctx.createMap(mapHost, {
      ariaLabel: vm.mapLabel,
      onPlaceClick: function (placeId) {
        var place = Booma.Engine.places.byId[placeId]
        if (!place || place.role !== 'destination') return // the only supported origin is already chosen
        choose(placeId)
        var row = toRows.filter(function (r) { return r.id === placeId })[0]
        if (row) Dom.reveal(row.el, 'nearest')
      },
    })
    map.setPins({ originId: state.originId, destinationId: state.destinationId, showAll: true })
    map.setRoutes([], null)
    map.fit(null)

    return vm.headline
  }

  function teardown() {
    if (map) map.destroy()
    map = null
  }

  UI.screens.register({ id: 'plan', title: UI.Copy.titles.plan, render: render, teardown: teardown })
})(typeof globalThis !== 'undefined' ? globalThis : this)
