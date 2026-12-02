/*
 * Booma UI: Arrive (#/arrive). "Journey complete." and the optional feedback.
 *
 * The guard (state.js) only lets someone in after a finished simulated walk, so this title is never shown for a journey
 * that did not happen. The screen then says plainly that the walk was a simulation and that nothing here was measured on
 * the street. The summary reuses the rows, tags and sentences of the route's own Compare card, so it cannot say anything
 * Compare did not say.
 *
 * Feedback is optional and worded for a SIMULATED journey: "did it meet your expectations?", "would you choose it again?".
 * The answers are about the demo, never about how a real street feels. They are saved on this device only (feedback.js),
 * flagged as simulated, and the screen says whether saving worked.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var UI = (Booma.UI = Booma.UI || {})
  var Dom = UI.Dom
  var VM = UI.ViewModel
  var Copy = UI.Copy
  var Feedback = UI.Feedback
  if (!Dom) throw new Error('Booma.UI.Dom is missing: load js/ui/dom.js before screens/arrive.js')
  if (!VM) throw new Error('Booma.UI.ViewModel is missing: load js/ui/viewmodel.js before screens/arrive.js')
  if (!Copy) throw new Error('Booma.UI.Copy is missing: load js/ui/copy.js before screens/arrive.js')
  if (!Feedback) throw new Error('Booma.UI.Feedback is missing: load js/ui/feedback.js before screens/arrive.js')
  if (!UI.Parts) throw new Error('Booma.UI.Parts is missing: load js/ui/screens/compare.js before screens/arrive.js')
  if (!UI.screens) throw new Error('Booma.UI.screens is missing: load js/ui/state.js before screens/arrive.js')
  var h = Dom.h
  var Parts = UI.Parts

  function storageOrNull() {
    try {
      return root.localStorage || null
    } catch (e) {
      return null // blocked (private mode, some file:// setups): answers are kept for this visit only
    }
  }

  /** One question: a native radio group (fieldset + legend) of short choices. A shape and a word, never colour alone. */
  function questionEl(q, current, onPick) {
    var choices = q.options.map(function (o) {
      var id = 'fb-' + q.key + '-' + o.value
      var input = h('input', { type: 'radio', class: 'choice__input', name: 'fb-' + q.key, id: id, value: o.value, checked: current === o.value })
      var el = h(
        'div',
        { class: 'choice', 'data-checked': current === o.value ? 'true' : 'false' },
        input,
        h('label', { class: 'choice__label', for: id }, Dom.radioGlyph(), h('span', { class: 'choice__text' }, h('span', { class: 'choice__name' }, o.label)))
      )
      input.addEventListener('change', function () {
        if (!input.checked) return
        choices.forEach(function (c) {
          c.el.setAttribute('data-checked', c.value === o.value ? 'true' : 'false')
        })
        onPick(q.key, o.value)
      })
      return { value: o.value, el: el }
    })
    return h(
      'fieldset',
      { class: 'question' },
      h('legend', { class: 'question__legend' }, q.legend),
      h(
        'div',
        { class: 'question__choices' },
        choices.map(function (c) {
          return c.el
        })
      )
    )
  }

  function render(ctx) {
    var state = ctx.getState()
    var vm = VM.arrival(state)
    if (vm.status !== 'ok') {
      // The guard prevents this; if it ever happens there is still a way out, never a blank page.
      ctx.root.appendChild(
        h('div', { class: 'form' }, h('h1', { class: 'screen__title', id: 'arrive-title', tabindex: -1 }, Copy.shell.screenFailed), h('p', {}, h('a', { class: 'btn btn--secondary', href: ctx.href('plan') }, Copy.arrive.another)))
      )
      return Copy.shell.screenFailed
    }

    var storage = storageOrNull()
    var savedEl = h('p', { class: 'feedback__saved', 'aria-live': 'polite' }, '')

    function onAnswer(key, value) {
      var patch = {}
      patch[key] = value
      var after = ctx.dispatch({ type: 'patchFeedback', patch: patch })
      if (!Feedback.hasAnswer(after)) return
      var res = Feedback.save(storage, Feedback.buildRecord(after, new Date().toISOString()), after.feedback.slot)
      if (res.slot !== after.feedback.slot) ctx.dispatch({ type: 'patchFeedback', patch: { slot: res.slot } })
      savedEl.textContent = res.ok ? vm.feedback.saved : vm.feedback.notSaved
    }

    var fb = state.feedback || {}
    ctx.root.appendChild(
      h(
        'div',
        { class: 'form arrive' },
        h('p', { class: 'eyebrow' }, vm.tripLine),
        h('h1', { class: 'screen__title', id: 'arrive-title', tabindex: -1 }, vm.title),
        h('p', { class: 'note' }, vm.simulated),

        h(
          'section',
          { class: 'arrive__summary', 'aria-labelledby': 'arrive-chosen' },
          h('h2', { class: 'arrive__heading', id: 'arrive-chosen' }, vm.chosenTitle),
          h('p', { class: 'arrive__route' }, Dom.swatch(vm.swatch), h('span', { class: 'arrive__route-name' }, vm.routeLabel)),
          h(
            'div',
            { class: 'key' },
            h('p', { class: 'key__item' }, h('span', { class: 'key__num' }, vm.time.text), Dom.tag(vm.time.tag), vm.time.delta ? h('span', { class: 'key__delta' }, vm.time.delta) : null),
            h('p', { class: 'key__item' }, h('span', { class: 'key__num key__num--sm' }, vm.distance.text), Dom.tag(vm.distance.tag))
          ),
          h('p', { class: 'route-card__headline' }, vm.headline),
          Parts.rowsEl(vm.rows),
          vm.mainLine ? h('p', { class: 'arrive__line' }, h('span', {}, vm.mainLine.text), Dom.tag(vm.mainLine.tag)) : null
        ),

        h(
          'section',
          { class: 'arrive__gaveup', 'aria-labelledby': 'arrive-gaveup' },
          h('h2', { class: 'arrive__heading', id: 'arrive-gaveup' }, vm.gaveUpTitle),
          vm.compromises.length ? Parts.itemList(vm.compromises) : h('p', {}, vm.nothingGaveUp || ''),
          h('p', { class: 'why__note' }, vm.dataNote)
        ),

        h(
          'section',
          { class: 'feedback', 'aria-labelledby': 'feedback-title' },
          h('h2', { class: 'arrive__heading', id: 'feedback-title' }, vm.feedback.title),
          h('p', { class: 'feedback__note' }, vm.feedback.note),
          vm.feedback.questions.map(function (q) {
            return questionEl(q, fb[q.key] || null, onAnswer)
          }),
          savedEl
        ),

        h(
          'div',
          { class: 'actionbar__buttons arrive__actions' },
          h('a', { class: 'btn btn--secondary', href: ctx.href('compare') }, vm.backToRoutes),
          h('a', { class: 'btn btn--primary', href: ctx.href('plan') }, vm.another)
        )
      )
    )
    return vm.title
  }

  UI.screens.register({ id: 'arrive', title: Copy.titles.arrive, render: render })
})(typeof globalThis !== 'undefined' ? globalThis : this)
