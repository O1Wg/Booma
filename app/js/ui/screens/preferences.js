/*
 * Booma UI: Preferences (#/preferences). Three INDEPENDENT switches (avoid crowds, avoid noise, prefer greenery), each
 * with one line naming its evidence, and a fourth, disabled row for shade that says plainly it is Unavailable.
 *
 * A switch is a native checkbox with role="switch". It never relies on colour: the row shows the word On or Off and an
 * icon (a check, or a dash), and the track itself changes shape. Toggling updates the row in place, so keyboard focus
 * stays where it is. The state is saved by the store; Compare re-evaluates from it.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var UI = (Booma.UI = Booma.UI || {})
  var Dom = UI.Dom
  var VM = UI.ViewModel
  if (!Dom) throw new Error('Booma.UI.Dom is missing: load js/ui/dom.js before screens/preferences.js')
  if (!VM) throw new Error('Booma.UI.ViewModel is missing: load js/ui/viewmodel.js before screens/preferences.js')
  if (!UI.screens) throw new Error('Booma.UI.screens is missing: load js/ui/state.js before screens/preferences.js')
  var h = Dom.h

  /**
   * The right-hand part of a row: the track, an icon and the word. Rebuilt on toggle (it has no focusable parts).
   * The unavailable shade row has no word: it is neither On nor Off, and its Unavailable tag already says so.
   */
  function stateParts(on, word) {
    if (word === null) return [h('span', { class: 'switch', 'aria-hidden': 'true' })]
    return [h('span', { class: 'switch', 'aria-hidden': 'true' }), Dom.icon(on ? 'check' : 'dash'), h('span', { class: 'switch-row__word' }, word)]
  }

  function switchRow(row, disabled, onToggle) {
    var input = h('input', {
      type: 'checkbox',
      role: 'switch',
      class: 'switch-row__input',
      id: row.ids.input,
      checked: !disabled && row.on,
      disabled: disabled,
      'aria-labelledby': row.ids.name,
      'aria-describedby': row.ids.desc,
    })
    var state = h('span', { class: 'switch-row__state' }, stateParts(!disabled && row.on, disabled ? null : row.stateText))
    var label = h(
      'label',
      { class: 'switch-row__label', for: row.ids.input },
      h('span', { class: 'switch-row__name', id: row.ids.name }, row.label),
      h('span', { class: 'switch-row__desc', id: row.ids.desc }, row.evidence),
      h('span', { class: 'switch-row__tag' }, Dom.tag(row.tag)),
      state
    )
    var el = h('div', { class: ['switch-row', disabled ? 'switch-row--disabled' : null], 'data-on': !disabled && row.on ? 'true' : 'false' }, input, label)
    if (!disabled) {
      input.addEventListener('change', function () {
        onToggle(row.key, input.checked, el, state)
      })
    }
    return el
  }

  function render(ctx) {
    var vm = VM.preferences(ctx.getState())
    var hintEl = h('p', { class: 'hint', role: 'status' }, vm.hint || '')
    hintEl.hidden = !vm.hint

    function toggle(key, value, rowEl, stateEl) {
      var next = ctx.dispatch({ type: 'setPref', key: key, value: value })
      var now = VM.preferences(next)
      var on = !!next.prefs[key]
      var word = now.rows.filter(function (r) { return r.key === key })[0].stateText
      rowEl.setAttribute('data-on', on ? 'true' : 'false')
      Dom.clear(stateEl)
      stateParts(on, word).forEach(function (n) { stateEl.appendChild(n) })
      hintEl.textContent = now.hint || ''
      hintEl.hidden = !now.hint
    }

    ctx.root.appendChild(
      h(
        'div',
        { class: 'form' },
        h('h1', { class: 'screen__title', id: 'preferences-title', tabindex: -1 }, vm.headline),
        h('p', { class: 'lede' }, vm.lede),
        h(
          'fieldset',
          { class: 'field field--switches' },
          h('legend', { class: 'sr-only' }, vm.groupLabel),
          vm.rows.map(function (r) { return switchRow(r, false, toggle) }),
          switchRow(vm.shade, true, null)
        ),
        hintEl
      )
    )
    // The primary action stays in view (sticky at the bottom of the screen), as on Plan and Compare.
    ctx.root.appendChild(
      h(
        'div',
        { class: 'actionbar' },
        h(
          'div',
          { class: 'actionbar__inner' },
          h(
            'div',
            { class: 'actionbar__buttons' },
            h('a', { class: 'btn btn--secondary', href: ctx.href('plan') }, vm.copy.back),
            h('a', { class: 'btn btn--primary', href: ctx.href('compare') }, vm.copy.show)
          )
        )
      )
    )
    return vm.headline
  }

  UI.screens.register({ id: 'preferences', title: UI.Copy.titles.preferences, render: render })
})(typeof globalThis !== 'undefined' ? globalThis : this)
