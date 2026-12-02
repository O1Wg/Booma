/*
 * Booma UI: a tiny DOM helper. Classic script, browser only.
 *
 * h('button', { class: 'btn', type: 'button', onclick: fn }, 'Label')  builds an element, always through createElement
 * and text nodes. There is no innerHTML anywhere in the UI: untrusted text (street names, engine sentences) can never
 * become markup, because it is never parsed as markup.
 *
 * Attribute rules (so a mistake is loud, not silent):
 *   - null, undefined and false are skipped; true becomes an empty attribute (hidden, disabled)
 *   - on<event> functions become listeners (no inline handler attributes: keeps the page CSP-friendly)
 *   - checked / value / selected are set as properties, the rest as attributes
 *   - style, innerHTML, outerHTML and srcdoc are refused: use a class, or a text child
 *
 * Icons come from the inline <symbol> sprite in app/index.html (<use href="#i-check">), drawn in currentColor, so they
 * follow the text colour and carry no meaning on their own: a word always sits beside them.
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var UI = (Booma.UI = Booma.UI || {})
  var doc = root.document
  if (!doc) throw new Error('Booma.UI.Dom needs a browser document')

  var PROPERTY_KEYS = { checked: 1, value: 1, selected: 1, indeterminate: 1 }
  var REFUSED_KEYS = { style: 1, innerHTML: 1, outerHTML: 1, srcdoc: 1 }

  /**
   * The SVG namespace, read from the sprite in the page rather than typed here. SVG elements have to be created in it,
   * and reading it from the document keeps every web address out of the UI sources (the offline rule is checked by
   * scanning for them).
   */
  var svgNs = null
  function svgNamespace() {
    if (!svgNs) {
      var sprite = doc.querySelector('svg')
      if (!sprite) throw new Error('Booma.UI.Dom: the icon sprite <svg> is missing from index.html')
      svgNs = sprite.namespaceURI
    }
    return svgNs
  }

  function applyAttrs(el, attrs) {
    if (!attrs) return
    Object.keys(attrs).forEach(function (key) {
      var value = attrs[key]
      if (value === null || value === undefined || value === false) return
      if (REFUSED_KEYS[key]) throw new Error('Booma.UI.Dom: "' + key + '" is not allowed. Use a class or a text child.')
      if (key === 'class') {
        // setAttribute works for HTML and SVG alike (className is read-only on SVG elements)
        el.setAttribute('class', Array.isArray(value) ? value.filter(Boolean).join(' ') : String(value))
      } else if (key === 'text') {
        el.textContent = String(value)
      } else if (PROPERTY_KEYS[key]) {
        el[key] = value
      } else if (/^on[a-z]+$/.test(key)) {
        if (typeof value !== 'function') throw new Error('Booma.UI.Dom: ' + key + ' needs a function')
        el.addEventListener(key.slice(2), value)
      } else {
        el.setAttribute(key, value === true ? '' : String(value))
      }
    })
  }

  function append(parent, child) {
    if (child === null || child === undefined || child === false || child === true) return
    if (Array.isArray(child)) {
      child.forEach(function (c) {
        append(parent, c)
      })
    } else if (typeof child === 'string' || typeof child === 'number') {
      parent.appendChild(doc.createTextNode(String(child)))
    } else {
      parent.appendChild(child)
    }
  }

  function build(el, attrs, children) {
    applyAttrs(el, attrs)
    for (var i = 0; i < children.length; i++) append(el, children[i])
    return el
  }

  /** An HTML element: h(tag, attrs?, ...children). */
  function h(tag, attrs) {
    return build(doc.createElement(tag), attrs, Array.prototype.slice.call(arguments, 2))
  }
  /** An SVG element (in the SVG namespace): svg(tag, attrs?, ...children). */
  function svg(tag, attrs) {
    return build(doc.createElementNS(svgNamespace(), tag), attrs, Array.prototype.slice.call(arguments, 2))
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild)
    return node
  }

  /* ---------------------------------------------------------------- shared pieces */

  /** A decorative icon from the sprite. aria-hidden: the word beside it carries the meaning. */
  function icon(name, extraClass) {
    return svg(
      'svg',
      { class: ['icon', 'icon--' + name, extraClass], viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' },
      svg('use', { href: '#i-' + name })
    )
  }

  /** The line-pattern swatch of a route role, matching the map: solid, dashed or dotted. */
  function swatch(kind) {
    return svg(
      'svg',
      { class: ['swatch', 'swatch--' + kind], viewBox: '0 0 48 10', 'aria-hidden': 'true', focusable: 'false' },
      svg('line', { class: 'swatch__line', x1: 3, y1: 5, x2: 45, y2: 5 })
    )
  }

  /** The glyph of a radio choice: a ring, with a dot when checked (the dot is shown by CSS from the input's state). */
  function radioGlyph() {
    return svg(
      'svg',
      { class: 'glyph', viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' },
      svg('circle', { class: 'glyph__ring', cx: 12, cy: 12, r: 9 }),
      svg('circle', { class: 'glyph__dot', cx: 12, cy: 12, r: 4.5 })
    )
  }

  /** An evidence tag built from a view-model tag { className, label }. Shape, border style and words, never colour alone. */
  function tag(vmTag) {
    return h('span', { class: vmTag.className }, vmTag.label)
  }

  /* ---------------------------------------------------------------- behaviour helpers */

  function prefersReducedMotion() {
    try {
      return !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches)
    } catch (e) {
      return false
    }
  }

  /** Scroll an element into view, without animation when the person asked for reduced motion. */
  function reveal(el, block) {
    if (!el || typeof el.scrollIntoView !== 'function') return
    el.scrollIntoView({ block: block || 'nearest', inline: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  }

  /** Focus without letting the browser scroll the element to the middle of the screen. */
  function focus(el) {
    if (el && typeof el.focus === 'function') el.focus({ preventScroll: true })
  }

  var api = {
    h: h,
    svg: svg,
    clear: clear,
    icon: icon,
    swatch: swatch,
    radioGlyph: radioGlyph,
    tag: tag,
    prefersReducedMotion: prefersReducedMotion,
    reveal: reveal,
    focus: focus,
  }
  UI.Dom = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
