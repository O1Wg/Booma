/*
 * Booma UI: Welcome (#/). The approved line, one sentence of what Booma does, the brand lines, one primary action.
 * No lengthy onboarding: the honest note about estimates is one sentence, and the identity site is a quiet link.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var UI = (Booma.UI = Booma.UI || {})
  var Copy = UI.Copy
  var Dom = UI.Dom
  if (!Copy) throw new Error('Booma.UI.Copy is missing: load js/ui/copy.js before screens/welcome.js')
  if (!Dom) throw new Error('Booma.UI.Dom is missing: load js/ui/dom.js before screens/welcome.js')
  if (!UI.screens) throw new Error('Booma.UI.screens is missing: load js/ui/state.js before screens/welcome.js')
  var h = Dom.h

  function render(ctx) {
    var C = Copy.welcome
    ctx.root.appendChild(
      h(
        'div',
        { class: 'welcome' },
        // The mark is decoration; the name is already in the banner, so it is hidden from assistive technology.
        h('div', { class: 'welcome__art', 'aria-hidden': 'true' }, Dom.svg('svg', { class: 'welcome__mark', viewBox: '0 0 64 64', focusable: 'false' }, Dom.svg('use', { href: '#owl-mark' }))),
        h(
          'div',
          { class: 'welcome__copy' },
          h('h1', { class: 'welcome__title', id: 'welcome-title', tabindex: -1 }, C.headline),
          h('p', { class: 'welcome__lede' }, C.lede),
          h('p', { class: 'welcome__tagline' }, h('span', {}, C.tagline), h('span', { class: 'welcome__tagline-ar', lang: 'ar', dir: 'rtl' }, C.taglineAr)),
          h('p', { class: 'welcome__actions' }, h('a', { class: 'btn btn--primary btn--large', href: ctx.href('plan') }, C.start)),
          h('p', { class: 'welcome__note' }, C.note),
          h('p', { class: 'welcome__more' }, h('a', { href: '../index.html' }, C.identity))
        )
      )
    )
  }

  UI.screens.register({ id: 'welcome', title: Copy.titles.welcome, render: render })
})(typeof globalThis !== 'undefined' ? globalThis : this)
