/*
 * Booma UI: the app. Boots last. Owns the router, focus management, the status announcer, the global error banner and
 * the safe wrapper around the map. Everything about WHAT is shown lives in state.js (rules), viewmodel.js (content) and
 * the screens; this file only moves between screens.
 *
 * Routing (docs/UI-SPEC.md section 2): hash routes #/ #/plan #/preferences #/compare (and later #/walk #/arrive), with
 * guards (state.js) so there is no dead end: a screen that cannot work yet sends the person to the nearest one that can,
 * with a short note, and the address bar is corrected without adding a history entry (back and forward keep working).
 *
 * On EVERY navigation: the previous screen is torn down (its map destroyed), the new section is shown (the others are
 * hidden), the document title is updated ("Plan \u00B7 Booma"), focus moves to the screen's h1 (tabindex -1), the page
 * scrolls to the top, and the change is announced politely.
 *
 * A screen is { id, title, render(ctx), teardown?() } registered in Booma.UI.screens. render(ctx) fills ctx.root and may
 * return a short string, announced after the title ("Compare. Al Malaz Metro Station to Malaz Zoo.").
 * The context a screen gets: root, notice, getState(), dispatch(action), navigate(name), href(name), announce(text),
 * openLimits(opener), isRegistered(name), createMap(container, options).
 */
;(function (root) {
  'use strict'
  var Booma = (root.Booma = root.Booma || {})
  var UI = (Booma.UI = Booma.UI || {})
  var doc = root.document
  var Copy = UI.Copy
  var Dom = UI.Dom
  var State = UI.State
  if (!Copy) throw new Error('Booma.UI.Copy is missing: load js/ui/copy.js before js/ui/app.js')
  if (!Dom) throw new Error('Booma.UI.Dom is missing: load js/ui/dom.js before js/ui/app.js')
  if (!State) throw new Error('Booma.UI.State is missing: load js/ui/state.js before js/ui/app.js')

  var store = null
  var current = null // { id, def, section }
  var announceTimer = null

  /* ---------------------------------------------------------------- announcer (polite, for assistive technology) */

  function announce(message) {
    var el = doc.getElementById('announcer')
    if (!el || !message) return
    // Clear first, then set after a beat: the same sentence twice in a row is still announced.
    el.textContent = ''
    if (announceTimer) root.clearTimeout(announceTimer)
    announceTimer = root.setTimeout(function () {
      el.textContent = message
    }, 40)
  }

  /* ---------------------------------------------------------------- global error banner */

  function showError() {
    var banner = doc.getElementById('app-error')
    if (banner) banner.hidden = false
  }
  function hideError() {
    var banner = doc.getElementById('app-error')
    if (banner) banner.hidden = true
  }
  function installErrorHandlers() {
    // Runtime errors and promises nobody caught. (A script or style that fails to LOAD does not reach here, and does not
    // need to: the app degrades, for example to a list without a map.)
    root.addEventListener('error', function () {
      showError()
    })
    root.addEventListener('unhandledrejection', function () {
      showError()
    })
    var reload = doc.getElementById('app-error-reload')
    var dismiss = doc.getElementById('app-error-dismiss')
    if (reload) reload.addEventListener('click', function () { root.location.reload() })
    if (dismiss) dismiss.addEventListener('click', hideError)
  }

  /* ---------------------------------------------------------------- the map, behind a safety net */

  var MAP_METHODS = ['setPins', 'setRoutes', 'setSelected', 'setLayer', 'setWalker', 'fit', 'follow', 'describe', 'destroy']

  /**
   * Booma.Map.create, wrapped. The map is SUPPLEMENTARY: the cards carry everything. If it is missing or throws, the
   * screen keeps working with a plain note where the map would be, and the error goes to the console, not the banner.
   */
  function createMap(container, options) {
    var real = null
    var failed = function (err) {
      if (root.console && root.console.error) root.console.error('Booma map:', err)
    }
    try {
      if (!Booma.Map || typeof Booma.Map.create !== 'function') throw new Error('Booma.Map is not loaded')
      real = Booma.Map.create(container, Object.assign({ places: Booma.Engine.places.all, ariaLabel: Copy.map.ariaLabel }, options))
    } catch (err) {
      failed(err)
      Dom.clear(container)
      container.appendChild(Dom.h('p', { class: 'map-fallback' }, Copy.map.unavailable))
    }
    var safe = {}
    MAP_METHODS.forEach(function (name) {
      safe[name] = function () {
        if (!real || typeof real[name] !== 'function') return undefined
        try {
          return real[name].apply(real, arguments)
        } catch (err) {
          failed(err)
          return undefined
        }
      }
    })
    return safe
  }

  /* ---------------------------------------------------------------- screens */

  function sectionFor(id) {
    var main = doc.getElementById('main')
    var section = doc.getElementById('screen-' + id)
    if (!section) {
      section = Dom.h('section', { class: ['screen', 'screen--' + id], id: 'screen-' + id, hidden: true })
      main.appendChild(section)
    }
    return section
  }

  function leave() {
    if (UI.Limits) UI.Limits.close({ restoreFocus: false }) // navigating away with the dialog open: the new screen takes focus
    if (!current) return
    if (current.def.teardown) {
      try {
        current.def.teardown()
      } catch (err) {
        if (root.console && root.console.error) root.console.error('Booma teardown:', err)
      }
    }
    Dom.clear(current.section)
    current.section.removeAttribute('aria-labelledby') // its heading is gone: no dangling reference on a hidden section
    current.section.hidden = true
    current = null
  }

  function makeContext(section, notice) {
    return {
      root: section,
      notice: notice ? Copy.notices[notice] || null : null,
      getState: function () {
        return store.getState()
      },
      dispatch: function (action) {
        return store.dispatch(action)
      },
      navigate: function (name) {
        root.location.hash = State.hashFor(name)
      },
      href: State.hashFor,
      announce: announce,
      openLimits: function (opener) {
        if (UI.Limits) UI.Limits.open(opener)
      },
      isRegistered: function (name) {
        return UI.screens.has(name)
      },
      createMap: createMap,
    }
  }

  /** A short phrase as a sentence: adds a full stop unless it already ends in one (or in ? or !). */
  function endWithStop(text) {
    return /[.?!]$/.test(text) ? text : text + '.'
  }

  /** What a screen shows if it throws while being built: a sentence and a way out, never a half-built page. */
  function renderFallback(section) {
    Dom.clear(section)
    section.appendChild(
      Dom.h(
        'div',
        { class: 'form' },
        Dom.h('h1', { class: 'screen__title', id: 'screen-error-title', tabindex: -1 }, Copy.shell.screenFailed),
        Dom.h('p', {}, Dom.h('a', { class: 'btn btn--secondary', href: State.hashFor('welcome') }, Copy.shell.backToStart))
      )
    )
  }

  function show(name, notice) {
    var def = UI.screens.get(name)
    if (!def) {
      showError() // the screen's script did not load: say so rather than showing nothing
      return
    }
    leave()
    var section = sectionFor(name)
    section.hidden = false // visible before render, so a map can measure its container
    current = { id: name, def: def, section: section }

    var extra = ''
    try {
      extra = def.render(makeContext(section, notice)) || ''
    } catch (err) {
      showError()
      if (root.console && root.console.error) root.console.error('Booma render:', err)
      renderFallback(section)
    }

    doc.title = def.title + Copy.shell.titleSeparator + Copy.shell.titleSuffix
    var h1 = section.querySelector('h1')
    if (h1 && h1.id) section.setAttribute('aria-labelledby', h1.id)
    var target = h1 || section
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
    root.scrollTo(0, 0)
    Dom.focus(target)
    var message = Copy.fill(Copy.shell.announceScreen, { title: def.title }) + (extra ? ' ' + endWithStop(extra) : '') + (notice && Copy.notices[notice] ? ' ' + Copy.notices[notice] : '')
    announce(message)
  }

  function replaceHash(hash) {
    try {
      root.history.replaceState(null, '', hash)
    } catch (err) {
      root.location.replace(hash)
    }
  }

  /** Read the address, apply the guards, correct the address if it was not where the person ends up, show the screen. */
  function route() {
    var hash = root.location.hash
    var parsed = State.parseHash(hash)
    var decision = State.guard(parsed.name, store.getState(), UI.screens.ids())
    var canonical = State.hashFor(decision.name)
    var blank = decision.name === 'welcome' && (hash === '' || hash === '#')
    // Redirects replace the entry instead of adding one, so Back does not bounce the person into the same redirect again.
    if (hash !== canonical && !blank) replaceHash(canonical)
    show(decision.name, decision.notice)
  }

  /* ---------------------------------------------------------------- boot */

  function wireShell() {
    var skip = doc.getElementById('skip-link')
    var main = doc.getElementById('main')
    // The skip link must not touch the hash: the hash is the router. It moves focus straight to <main>.
    if (skip && main) {
      skip.addEventListener('click', function (event) {
        event.preventDefault()
        Dom.focus(main)
        Dom.reveal(main, 'start')
      })
    }
    var limits = doc.getElementById('open-limits')
    if (limits) {
      limits.addEventListener('click', function () {
        if (UI.Limits) UI.Limits.open(limits)
      })
    }
  }

  function start() {
    installErrorHandlers()
    wireShell()
    var storage = null
    try {
      storage = root.sessionStorage // can throw (blocked storage, some file:// setups): the app then simply forgets on reload
    } catch (err) {
      storage = null
    }
    try {
      if (root.history && 'scrollRestoration' in root.history) root.history.scrollRestoration = 'manual' // the router scrolls itself
    } catch (err) {
      /* not essential */
    }
    try {
      store = State.createStore({ engine: Booma.Engine, storage: storage })
      root.addEventListener('hashchange', route)
      route()
    } catch (err) {
      // The engine or a screen failed before anything could be shown: say so, with a way out, and keep the page usable.
      showError()
      if (root.console && root.console.error) root.console.error('Booma start:', err)
    }
  }

  UI.App = { start: start, announce: announce }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start)
  else start()
})(typeof globalThis !== 'undefined' ? globalThis : this)
