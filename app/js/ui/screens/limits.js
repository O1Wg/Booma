/*
 * Booma UI: the "Data and limits" dialog. Not a routed screen: it is opened from the header and from the notice on
 * Compare, so it lives beside the screens and is built the same way (view-model in, DOM out).
 *
 * A native <dialog>, so the browser provides what a hand-made modal gets wrong: Esc closes it, the page behind is inert,
 * and focus stays inside. This file adds the two things the browser does not promise everywhere: focus RETURNS to the
 * button that opened it, and a click on the backdrop closes it.
 *
 * Content (docs/UI-SPEC.md section 7), all of it from the engine's own data: the five evidence statuses with their tag
 * styles, the source and snapshot, how estimates are made, what is NOT known, and three plain statements.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var UI = (Booma.UI = Booma.UI || {})
  var Dom = UI.Dom
  var VM = UI.ViewModel
  if (!Dom) throw new Error('Booma.UI.Dom is missing: load js/ui/dom.js before screens/limits.js')
  if (!VM) throw new Error('Booma.UI.ViewModel is missing: load js/ui/viewmodel.js before screens/limits.js')
  var h = Dom.h
  var doc = root.document

  var dialog = null
  var title = null
  var body = null
  var opener = null
  var wired = false

  function find() {
    if (!dialog) {
      dialog = doc.getElementById('limits')
      title = doc.getElementById('limits-title')
      body = doc.getElementById('limits-body')
    }
    return !!(dialog && title && body)
  }

  /** The dialog's content, rebuilt on every opening so it always reflects the engine's current data. */
  function build(vm) {
    var closeBtn = doc.getElementById('limits-close')
    title.textContent = vm.title
    closeBtn.textContent = vm.close
    Dom.clear(body)
    body.appendChild(h('p', { class: 'dialog__lead' }, vm.lead))

    body.appendChild(
      h(
        'section',
        { class: 'limits-section' },
        h('h3', { class: 'limits-section__title' }, vm.evidence.title),
        h('p', {}, vm.evidence.lead),
        h(
          'dl',
          { class: 'limits-evidence' },
          vm.evidence.items.map(function (item) {
            return h('div', { class: 'limits-evidence__row' }, h('dt', {}, Dom.tag(item.tag)), h('dd', {}, item.blurb))
          })
        )
      )
    )

    body.appendChild(
      h(
        'section',
        { class: 'limits-section' },
        h('h3', { class: 'limits-section__title' }, vm.sources.title),
        h('p', {}, vm.sources.text),
        h('p', {}, vm.sources.counts),
        h('p', { class: 'text-muted' }, vm.sources.attribution)
      )
    )

    body.appendChild(h('section', { class: 'limits-section' }, h('h3', { class: 'limits-section__title' }, vm.estimated.title), h('p', {}, vm.estimated.text)))

    body.appendChild(
      h(
        'section',
        { class: 'limits-section' },
        h('h3', { class: 'limits-section__title' }, vm.known.title),
        h('p', {}, vm.known.lead),
        h(
          'ul',
          { class: 'limits-list' },
          vm.known.items.map(function (item) {
            return h('li', {}, item)
          })
        ),
        h('p', { class: 'text-muted' }, vm.known.safetyAccess)
      )
    )

    body.appendChild(
      h(
        'ul',
        { class: 'limits-statements' },
        vm.statements.map(function (s) {
          return h('li', {}, s)
        })
      )
    )
    body.scrollTop = 0
  }

  function onClosed() {
    var target = opener
    opener = null
    // Focus goes back to the control that opened the dialog, when it is still on the page.
    if (target && doc.body.contains(target)) Dom.focus(target)
  }

  function onBackdrop(event) {
    // The panel fills the dialog, so a click whose target is the dialog itself landed on the backdrop.
    if (event.target === dialog) close()
  }

  function wire() {
    if (wired) return
    wired = true
    doc.getElementById('limits-close').addEventListener('click', function () {
      close()
    })
    dialog.addEventListener('close', onClosed)
    dialog.addEventListener('click', onBackdrop)
  }

  /** Open the dialog. `from` is the element to return focus to (defaults to whatever has focus now). */
  function open(from) {
    if (!find()) return
    wire()
    build(VM.limits())
    opener = from || doc.activeElement
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal()
    } else {
      dialog.setAttribute('open', '') // very old browsers: shown, but without the inert page behind it
    }
  }

  /** Close it. { restoreFocus: false } is for navigation, where the new screen takes focus itself. */
  function close(options) {
    if (!find() || !isOpen()) return
    if (options && options.restoreFocus === false) opener = null
    if (typeof dialog.close === 'function') dialog.close()
    else {
      dialog.removeAttribute('open')
      onClosed()
    }
  }

  function isOpen() {
    return !!(find() && dialog.hasAttribute('open'))
  }

  UI.Limits = { open: open, close: close, isOpen: isOpen }
})(typeof globalThis !== 'undefined' ? globalThis : this)
