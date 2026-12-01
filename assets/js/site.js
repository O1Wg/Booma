/*
 * BOOMA identity site: progressive enhancement only.
 *
 * index.html is complete without this file. It adds three small conveniences:
 *   1. a Copy button beside every hex value,
 *   2. the current section marked in the top navigation while scrolling,
 *   3. an honest line saying whether each named font is installed on this device,
 *      because no font files are bundled and the page may be showing a fallback.
 *
 * Classic script: no modules, no network access, nothing loaded from elsewhere.
 * It works when index.html is opened straight from disk. No dates or randomness.
 */
;(function (root) {
  'use strict'

  var Booma = (root.Booma = root.Booma || {})
  var doc = root.document
  var liveRegion = null

  // ---- Announcements for assistive technology ------------------------------

  function announce(message) {
    if (!liveRegion) {
      liveRegion = doc.createElement('p')
      liveRegion.className = 'sr-only'
      liveRegion.setAttribute('role', 'status')
      doc.body.appendChild(liveRegion)
    }
    // Clear first so the same message is announced again on a repeat click.
    liveRegion.textContent = ''
    root.setTimeout(function () {
      liveRegion.textContent = message
    }, 30)
  }

  // ---- 1. Copy hex values ---------------------------------------------------

  function copyText(text) {
    var nav = root.navigator
    if (nav && nav.clipboard && root.isSecureContext) {
      return nav.clipboard.writeText(text)
    }
    // Older browsers, or a context where the clipboard API is blocked: use a hidden field.
    return new Promise(function (resolve, reject) {
      var field = doc.createElement('textarea')
      field.value = text
      field.setAttribute('readonly', '')
      field.className = 'sr-only'
      doc.body.appendChild(field)
      field.select()
      var ok = false
      try {
        ok = doc.execCommand('copy')
      } catch (err) {
        ok = false
      }
      doc.body.removeChild(field)
      if (ok) resolve()
      else reject(new Error('Copying is not available here'))
    })
  }

  function selectContents(node) {
    var selection = root.getSelection && root.getSelection()
    if (!selection) return
    var range = doc.createRange()
    range.selectNodeContents(node)
    selection.removeAllRanges()
    selection.addRange(range)
  }

  function flash(button, label, message) {
    button.textContent = label
    announce(message)
    root.setTimeout(function () {
      button.textContent = 'Copy'
    }, 1600)
  }

  function enhanceCopy() {
    var codes = doc.querySelectorAll('[data-copy]')
    Array.prototype.forEach.call(codes, function (code) {
      var value = code.getAttribute('data-copy')
      var button = doc.createElement('button')
      button.type = 'button'
      button.className = 'btn btn--secondary copy-btn'
      button.textContent = 'Copy'
      button.setAttribute('aria-label', 'Copy ' + value)
      button.addEventListener('click', function () {
        copyText(value).then(
          function () {
            flash(button, 'Copied', 'Copied ' + value)
          },
          function () {
            // Fall back to selecting the value so the person can copy it themselves.
            selectContents(code)
            flash(button, 'Selected', value + ' selected. Press Ctrl+C to copy.')
          }
        )
      })
      code.parentNode.insertBefore(button, code.nextSibling)
    })
  }

  // ---- 2. Current section in the navigation ----------------------------------

  function trackSections() {
    if (!('IntersectionObserver' in root)) return

    var links = {}
    Array.prototype.forEach.call(doc.querySelectorAll('.site-nav a[href^="#"]'), function (anchor) {
      links[anchor.getAttribute('href').slice(1)] = anchor
    })
    var ids = Object.keys(links)
    if (!ids.length) return

    function setCurrent(id) {
      ids.forEach(function (key) {
        if (key === id) links[key].setAttribute('aria-current', 'location')
        else links[key].removeAttribute('aria-current')
      })
    }

    // A thin band across the upper middle of the viewport decides which section is "current".
    var observer = new root.IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) setCurrent(entry.target.id)
        })
      },
      { rootMargin: '-35% 0px -60% 0px' }
    )
    // The start section has no link of its own; observing it clears the mark when you scroll back up.
    ;['start'].concat(ids).forEach(function (id) {
      var section = doc.getElementById(id)
      if (section) observer.observe(section)
    })
  }

  // ---- 3. Are the named fonts installed here? ---------------------------------

  // Measures the same text in the named font and in three generic faces. If the width differs from
  // a generic face, the named font was found. Returns null when canvas text is unavailable.
  function fontInstalled(family) {
    var canvas = doc.createElement('canvas')
    var ctx = canvas.getContext && canvas.getContext('2d')
    if (!ctx) return null
    var sample = 'Booma 0123 بُومَة'
    var bases = ['monospace', 'serif', 'sans-serif']
    for (var i = 0; i < bases.length; i++) {
      ctx.font = '48px ' + bases[i]
      var plain = ctx.measureText(sample).width
      ctx.font = '48px "' + family + '", ' + bases[i]
      if (ctx.measureText(sample).width !== plain) return true
    }
    return false
  }

  function reportFonts() {
    Array.prototype.forEach.call(doc.querySelectorAll('[data-font-check]'), function (note) {
      var family = note.getAttribute('data-font-check')
      var found = fontInstalled(family)
      if (found === null) return
      note.setAttribute('data-state', found ? 'found' : 'missing')
      note.textContent = found
        ? family + ' is installed on this device.'
        : family + ' is not installed on this device, so the fallback is showing.'
    })
  }

  // ---- Start -------------------------------------------------------------------

  function init() {
    doc.documentElement.classList.add('js')
    enhanceCopy()
    trackSections()
    reportFonts()
  }

  Booma.Site = { init: init }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init)
  else init()
})(typeof globalThis !== 'undefined' ? globalThis : this)
