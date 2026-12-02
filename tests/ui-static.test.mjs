/*
 * Static checks for the Booma app UI: app/index.html, app/css/*.css and app/js/ui/**.
 * Only fs is used and nothing is rendered. These are the rules a diff can break silently: offline-only loading, no
 * network APIs, no dynamic HTML, colour from tokens, amber only where it is allowed, contrast, squared corners, no
 * decorative motion, the copy rules (docs/ARCHITECTURE.md section 7), script existence and order, and id references.
 *
 * The map component (css/map.css, js/ui/map-math.js, js/ui/map.js) is built by someone else and may not exist yet when this
 * runs. Exactly those three files are tolerated when ABSENT. When they exist they are held to the same rules as mine.
 *
 * Run with: node --test
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const APP = join(ROOT, 'app')
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')
const Copy = require('../app/js/ui/copy.js')

/* ---------------------------------------------------------------- the files under test */

const MAP_FILES = ['js/ui/map-math.js', 'js/ui/map.js', 'css/map.css'] // owned by the map component, may be absent for now
const isMapFile = (rel) => MAP_FILES.includes(rel)

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]))
const appRel = (abs) => relative(APP, abs).split(sep).join('/')

const html = read('app/index.html')
const tokensCss = read('assets/css/tokens.css')
const baseCss = read('assets/css/base.css')

/** Every UI script (mine and the map's) and every app stylesheet that exists right now. */
const jsFiles = walk(join(APP, 'js', 'ui')).filter((f) => f.endsWith('.js')).map(appRel)
const cssFiles = walk(join(APP, 'css')).filter((f) => f.endsWith('.css')).map(appRel)
const mineJs = jsFiles.filter((f) => !isMapFile(f))
const mineCss = cssFiles.filter((f) => !isMapFile(f))
const src = (rel) => readFileSync(join(APP, rel), 'utf8')

const EXPECTED_MINE = [
  'js/ui/app.js',
  'js/ui/copy.js',
  'js/ui/dom.js',
  'js/ui/feedback.js',
  'js/ui/screens/arrive.js',
  'js/ui/screens/compare.js',
  'js/ui/screens/limits.js',
  'js/ui/screens/plan.js',
  'js/ui/screens/preferences.js',
  'js/ui/screens/walk.js',
  'js/ui/screens/welcome.js',
  'js/ui/state.js',
  'js/ui/viewmodel.js',
  'js/ui/walk-model.js',
]

/* ---------------------------------------------------------------- helpers */

const stripHtmlComments = (s) => s.replace(/<!--[\s\S]*?-->/g, '')
const stripCssComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '')
/** JS comments out (good enough for these sources: no URL-like text sits in a string next to //). */
const stripJsComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1')

function decodeEntities(s) {
  return s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
}
/** Text a person reads or hears from the static page: tags, comments, scripts and styles removed. */
function visibleText(source) {
  let s = stripHtmlComments(source)
  s = s.replace(/<script\b[\s\S]*?<\/script>/gi, ' ').replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
  s = s.replace(/<[^>]+>/g, ' ')
  return decodeEntities(s).replace(/\s+/g, ' ').trim()
}
function attributeText(source) {
  return [...stripHtmlComments(source).matchAll(/\b(?:alt|aria-label|title|content)="([^"]*)"/g)].map((m) => decodeEntities(m[1])).join(' ')
}

/** Flat list of { selector, props: Map } from a stylesheet; at-rule blocks (@media, @container) are flattened. */
function parseCss(text) {
  const rules = []
  for (const m of stripCssComments(text).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = m[1].trim()
    if (selector.startsWith('@')) continue
    const props = new Map()
    for (const decl of m[2].split(';')) {
      const i = decl.indexOf(':')
      if (i < 0) continue
      props.set(decl.slice(0, i).trim().toLowerCase(), decl.slice(i + 1).trim())
    }
    rules.push({ selector, props })
  }
  return rules
}

const hexesIn = (text) => [...text.matchAll(/(?<![\w&])#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![\w-])/g)].map((m) => '#' + m[1].toLowerCase())

const tokenColours = {}
for (const m of tokensCss.matchAll(/--([\w-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) tokenColours[m[1]] = m[2].toLowerCase()
const allowedHexes = new Set(Object.values(tokenColours))

/* WCAG 2.x contrast, the same arithmetic as tests/contrast.test.mjs */
const channel = (v) => {
  const s = v / 255
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
}
const luminance = (hex) => {
  const n = parseInt(hex.slice(1), 16)
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
}
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
const tokenNameOf = (value) => (String(value || '').trim().match(/^var\(--([\w-]+)\)$/) || [])[1] || null
const colourOf = (value) => {
  const name = tokenNameOf(value)
  return name && tokenColours[name] ? tokenColours[name] : null
}

/* ---------------------------------------------------------------- inventory */

test('the files under test exist: the UI scripts and app.css, and the map files only if they exist', () => {
  for (const rel of EXPECTED_MINE) assert.ok(existsSync(join(APP, rel)), rel)
  assert.ok(existsSync(join(APP, 'css/app.css')))
  assert.ok(existsSync(join(APP, 'index.html')))
  assert.deepEqual(mineJs.sort(), [...EXPECTED_MINE].sort(), 'no unexpected UI script appeared (add it to this list on purpose)')
  assert.deepEqual(mineCss, ['css/app.css'])
  for (const rel of jsFiles.filter(isMapFile)) assert.ok(src(rel).length > 100, `${rel} is not empty`)
})

/* ---------------------------------------------------------------- the page */

test('page basics: doctype, language, charset, viewport, dark colour scheme, theme colour, favicon, one main', () => {
  assert.match(html, /^<!doctype html>/i)
  assert.match(html, /<html lang="en">/)
  assert.match(html, /<meta charset="utf-8">/i)
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1">/)
  assert.match(html, /<meta name="color-scheme" content="dark">/)
  assert.match(html, /<meta name="theme-color" content="#141414">/i)
  assert.match(html, /<link rel="icon" href="\.\.\/assets\/img\/favicon\.svg" type="image\/svg\+xml">/)
  assert.equal((html.match(/<main\b/g) || []).length, 1)
  assert.match(html, /<main id="main"/)
  assert.match(html, /<title>[^<]*Booma[^<]*<\/title>/)
})

test('stylesheets load in the order tokens, base, app, map (all relative, none from the internet)', () => {
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1])
  assert.deepEqual(links, ['../assets/css/tokens.css', '../assets/css/base.css', 'css/app.css', 'css/map.css'])
})

test('landmarks and skip link: a banner, a named nav, main; the skip link comes first and points at main', () => {
  assert.match(html, /<header\b/)
  assert.match(html, /<nav\b[^>]*aria-label="[^"]+"/)
  const firstLink = html.match(/<a\b[^>]*>/)[0]
  assert.match(firstLink, /class="skip-link"/)
  assert.match(firstLink, /href="#main"/)
  assert.match(html, /<main id="main"[^>]*tabindex="-1"/, 'main can receive focus from the skip link')
})

test('the banner: owl mark from the sprite, the BOOMA wordmark, the Arabic name in a lang="ar" dir="rtl" element, the two links', () => {
  const header = html.match(/<header[\s\S]*?<\/header>/)[0]
  assert.match(header, /<svg class="brand__mark"[^>]*aria-hidden="true"[^>]*><use href="#owl-icon"\/><\/svg>/)
  assert.match(header, /<span class="brand__word">Booma<\/span>/)
  assert.match(header, /<span class="brand__ar" lang="ar" dir="rtl">بُومَة<\/span>/)
  assert.match(header, /<a class="app-nav__item" href="\.\.\/index\.html">Identity<\/a>/)
  assert.match(header, /<button class="app-nav__item" type="button" id="open-limits">Data and limits<\/button>/)
  assert.match(header, /<a class="brand" href="#\/" aria-label="Booma, back to the start">/)
})

test('the attribution strip sits under the banner, inside the header landmark', () => {
  const header = html.match(/<header[\s\S]*?<\/header>/)[0]
  assert.match(header, /<p class="strip">Prototype · Al Malaz, Riyadh · Street data © OpenStreetMap contributors \(ODbL\)<\/p>/)
})

test('static strings in index.html are exactly the ones in copy.js (one voice, no drift)', () => {
  const text = visibleText(html)
  for (const [label, value] of [
    ['skip link', Copy.shell.skip],
    ['strip', Copy.shell.strip],
    ['identity link', Copy.shell.identity],
    ['limits button', Copy.shell.limits],
    ['error text', Copy.shell.error],
    ['reload', Copy.shell.reload],
    ['dismiss', Copy.shell.dismiss],
    ['dialog title', Copy.limits.title],
    ['dialog close', Copy.limits.close],
  ]) {
    assert.ok(text.includes(value), `${label}: "${value}"`)
  }
  assert.match(html, new RegExp(`aria-label="${Copy.shell.brandHome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`))
  // the no-script message has the link inside it, so compare the words around the link
  const noscript = visibleText(html.match(/<noscript>[\s\S]*?<\/noscript>/)[0])
  assert.equal(noscript, Copy.shell.noscript)
  assert.match(html, new RegExp(`<a href="\\.\\./index\\.html">${Copy.shell.noscriptLink}</a>`))
  assert.equal(Copy.shell.limits, Copy.compare.notice.button, 'the same words open the same dialog from the header and from the notice')
  assert.equal(Copy.shell.limits, Copy.limits.title)
})

test('JavaScript is required, and the page says so honestly in <noscript>, with a way to the identity site', () => {
  assert.equal(Copy.shell.noscript, 'Booma needs JavaScript to compare routes. The identity site works without it.')
  assert.match(html, /<noscript>[\s\S]*href="\.\.\/index\.html"[\s\S]*<\/noscript>/)
})

test('the live-update elements exist: a polite status announcer, an alert banner with Reload and Dismiss, a native dialog', () => {
  assert.match(html, /<p class="sr-only" id="announcer" role="status"><\/p>/)
  assert.match(html, /<div class="app-error" id="app-error" role="alert" hidden>/)
  assert.match(html, /<button class="btn btn--primary" type="button" id="app-error-reload">Reload<\/button>/)
  assert.match(html, /<button[^>]*id="app-error-dismiss"[^>]*>Dismiss<\/button>/)
  assert.match(html, /<dialog class="dialog" id="limits" aria-labelledby="limits-title">/)
  assert.match(html, /<h2 class="dialog__title" id="limits-title">/)
})

test('the icon sprite draws exactly the same owl paths as the logo files, and every <use> has a symbol', () => {
  const pathOf = (rel) => read(rel).match(/\bd="([^"]+)"/)[1]
  assert.equal(html.match(/<symbol id="owl-mark"[\s\S]*?\bd="([^"]+)"/)[1], pathOf('assets/img/booma-mark.svg'))
  assert.equal(html.match(/<symbol id="owl-icon"[\s\S]*?\bd="([^"]+)"/)[1], pathOf('assets/img/booma-icon.svg'))
  const symbols = new Set([...html.matchAll(/<symbol\b[^>]*\bid="([^"]+)"/g)].map((m) => m[1]))
  for (const m of html.matchAll(/<use\b[^>]*\bhref="#([^"]+)"/g)) assert.ok(symbols.has(m[1]), `symbol #${m[1]}`)
  // icons the UI code asks for by name all exist in the sprite, and the sprite holds no icon nobody uses
  const used = new Set()
  for (const rel of mineJs) {
    for (const m of src(rel).matchAll(/Dom\.icon\(\s*(?:[^'()]*\?\s*)?'([\w-]+)'(?:\s*:\s*'([\w-]+)')?/g)) {
      used.add(m[1])
      if (m[2]) used.add(m[2])
    }
  }
  for (const m of src('js/ui/viewmodel.js').matchAll(/icon:\s*'([\w-]+)'/g)) used.add(m[1])
  // the walk screen picks icons through one named table (var ICONS = { ... }), so a new icon cannot hide in a branch
  for (const m of src('js/ui/screens/walk.js').matchAll(/var ICONS = \{([^}]*)\}/g)) for (const v of m[1].matchAll(/:\s*'([\w-]+)'/g)) used.add(v[1])
  assert.deepEqual([...used].sort(), ['check', 'dash', 'flag', 'match', 'pause', 'play', 'straight', 'turn-left', 'turn-right', 'uturn', 'warn'], 'the scan found the icons in use')
  for (const name of used) assert.ok(symbols.has(`i-${name}`), `icon "${name}" needs <symbol id="i-${name}">`)
  const spriteIcons = [...symbols].filter((id) => id.startsWith('i-')).map((id) => id.slice(2))
  assert.deepEqual(spriteIcons.sort(), [...used].sort(), 'every icon in the sprite is used')
})

test('svg graphics in the page are hidden from assistive technology (the words carry the meaning)', () => {
  for (const [, attrs] of html.matchAll(/<svg\b([^>]*)>/g)) assert.ok(/aria-hidden="true"/.test(attrs), `<svg${attrs}>`)
})

test('every piece of Arabic is in an element marked lang="ar" dir="rtl"', () => {
  const stripped = stripHtmlComments(html).replace(/<(\w+)\b[^>]*\blang="ar"[^>]*>[\s\S]*?<\/\1>/g, ' ')
  assert.ok(!/[؀-ۿ]/.test(visibleText(stripped)), 'Arabic text outside a lang="ar" element')
  for (const m of stripHtmlComments(html).matchAll(/<\w+\b[^>]*\blang="ar"[^>]*>/g)) assert.match(m[0], /\bdir="rtl"/)
  // in the screens, the Arabic tagline is set on an element that carries both attributes
  assert.match(src('js/ui/screens/welcome.js'), /lang: 'ar', dir: 'rtl'\s*\}, C\.taglineAr/)
  assert.equal(Copy.welcome.taglineAr, 'للطرق أسرار.')
})

/* ---------------------------------------------------------------- scripts: they exist and load in dependency order */

const CORE_ORDER = [
  'data/graph.js',
  'js/core/constants.js',
  'js/core/geo.js',
  'js/core/places.js',
  'js/core/graph.js',
  'js/core/frontier.js',
  'js/core/indicators.js',
  'js/core/roles.js',
  'js/core/routes.js',
  'js/core/explain.js',
  'js/core/recommend.js',
  'js/core/engine.js',
]
const scriptTags = [...stripHtmlComments(html).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
const scripts = scriptTags.map((m) => (m[1].match(/\bsrc="([^"]+)"/) || [])[1])

test('no inline scripts and no modules: every <script> has a src, classic, at the end of the body', () => {
  assert.ok(scriptTags.length >= 22)
  for (const [, attrs, body] of scriptTags) {
    assert.match(attrs, /\bsrc="[^"]+"/, 'a script without src')
    assert.equal(body.trim(), '', 'an inline script body')
    assert.ok(!/type\s*=\s*["']module["']/i.test(attrs), 'type="module"')
  }
  assert.ok(html.lastIndexOf('</script>') > html.lastIndexOf('<main') && html.indexOf('<script') > html.indexOf('</main>'), 'scripts come after the content')
})

test('script order: the engine in its documented Browser load order, then the map, then the UI, app.js last', () => {
  assert.deepEqual(scripts.slice(0, CORE_ORDER.length), CORE_ORDER, 'the core load order of docs/ARCHITECTURE.md')
  const rest = scripts.slice(CORE_ORDER.length)
  assert.deepEqual(rest.slice(0, 2), ['js/ui/map-math.js', 'js/ui/map.js'], 'map-math.js, then map.js, after the core and before the UI scripts')
  assert.deepEqual(rest.slice(2, 6), ['js/ui/copy.js', 'js/ui/dom.js', 'js/ui/state.js', 'js/ui/viewmodel.js'])
  assert.deepEqual(rest.slice(6, 8), ['js/ui/walk-model.js', 'js/ui/feedback.js'], 'the pure walk and feedback modules come before the screens that use them')
  assert.equal(rest[rest.length - 1], 'js/ui/app.js', 'app.js boots last')
  const screens = rest.slice(8, -1)
  assert.ok(screens.length >= 7 && screens.every((s) => s.startsWith('js/ui/screens/')))
  // compare.js shares its row pieces with arrive.js (UI.Parts), so it must load first
  assert.ok(screens.indexOf('js/ui/screens/compare.js') < screens.indexOf('js/ui/screens/arrive.js'), 'compare.js before arrive.js')
  assert.equal(new Set(scripts).size, scripts.length, 'no script is listed twice')
})

test('every listed script exists, except the three map files, and only if they are absent', () => {
  const missing = scripts.filter((s) => !existsSync(join(APP, s)))
  const unexpected = missing.filter((s) => !isMapFile(s))
  assert.deepEqual(unexpected, [], 'a listed script that does not exist (only the map files may be absent for now)')
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]).filter((h) => !h.startsWith('..'))
  assert.deepEqual(links.filter((l) => !existsSync(join(APP, l)) && !isMapFile(l)), [])
  // the other relative files the page names (favicon, stylesheets outside app/) exist as well
  for (const m of html.matchAll(/\b(?:href|src)="(\.\.\/[^"#]+)"/g)) assert.ok(existsSync(join(APP, m[1])), m[1])
})

test('dependencies come first: every "load X before Y" a UI script promises is true in the page’s order', () => {
  const order = scripts
  let checked = 0
  for (const rel of jsFiles) {
    const code = src(rel)
    for (const m of code.matchAll(/load (js\/[\w/.-]+\.js) before ([\w/.-]+\.js)/g)) {
      const [, needs, before] = m
      const self = order.find((s) => s === rel || s.endsWith('/' + before))
      assert.ok(self, `${rel}: cannot place "${before}" in index.html`)
      assert.ok(order.includes(needs), `${rel} needs ${needs}, which index.html does not load`)
      assert.ok(order.indexOf(needs) < order.indexOf(self), `${needs} must load before ${self}`)
      checked++
    }
  }
  assert.ok(checked >= 15, `the scan found the dependency promises (${checked})`)
})

test('each UI module names the global it adds, and the screens register themselves', () => {
  const registered = []
  for (const rel of mineJs.filter((f) => f.startsWith('js/ui/screens/') && !f.endsWith('limits.js'))) {
    for (const m of src(rel).matchAll(/UI\.screens\.register\(\s*\{\s*id:\s*'(\w+)'/g)) registered.push(m[1])
  }
  assert.deepEqual(registered.sort(), ['arrive', 'compare', 'plan', 'preferences', 'walk', 'welcome'])
  for (const [rel, global] of [['js/ui/walk-model.js', 'WalkModel'], ['js/ui/feedback.js', 'Feedback']]) assert.match(src(rel), new RegExp(`UI\\.${global} = api`), `${rel} adds Booma.UI.${global}`)
})

/* ---------------------------------------------------------------- offline, classic, no network, no dynamic HTML */

/** A single XML namespace identifier is the one web-address-looking string a map may need; it is never fetched. */
const NAMESPACE = 'http://www.w3.org/2000/svg'

test('offline: no web address, @import, font or remote url() in the page, the styles or the scripts', () => {
  const noNs = (s) => s.split(NAMESPACE).join('')
  assert.ok(!/https?:\/\//i.test(html), 'index.html contains no http(s) URL at all')
  for (const rel of [...cssFiles, ...jsFiles]) {
    const text = noNs(src(rel))
    assert.ok(!/https?:\/\//i.test(text), `${rel} contains a web address`)
    assert.ok(!/(?<![:\w])\/\/[a-z0-9.-]+\.[a-z]{2,}\b/i.test(stripCssComments(text).replace(/\/\/.*$/gm, '')) || rel.endsWith('.js'), `${rel}: protocol-relative URL`)
  }
  for (const rel of mineJs) assert.ok(!src(rel).includes(NAMESPACE), `${rel} should read the namespace from the document instead of typing it`)
  const attrs = [...stripHtmlComments(html).matchAll(/\b(?:src|href|srcset|action|poster|data|formaction|xlink:href)\s*=\s*["']([^"']*)["']/gi)].map((m) => m[1])
  assert.ok(attrs.length > 20)
  for (const value of attrs) {
    assert.ok(!/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(value), `network URL: ${value}`)
    assert.ok(!/^[a-z][a-z0-9+.-]*:/i.test(value), `scheme in URL: ${value}`)
  }
  for (const rel of cssFiles) {
    const css = stripCssComments(src(rel))
    assert.ok(!/@import|@font-face/i.test(css), `${rel}: no @import and no @font-face`)
    for (const m of css.matchAll(/url\(([^)]*)\)/g)) assert.ok(/^["']?(?:#|data:image\/svg)/.test(m[1].trim()) || m[1].trim() === '', `${rel}: url(${m[1]})`)
  }
  assert.ok(!/\.(?:woff2?|ttf|otf|eot)\b/i.test(html + cssFiles.map(src).join('')), 'no font files')
})

test('browser code is classic and offline: no modules, no network APIs, no storage outside sessionStorage, no timers for decoration', () => {
  for (const rel of jsFiles) {
    const code = stripJsComments(src(rel))
    for (const [label, re] of [
      ['fetch(', /\bfetch\s*\(/],
      ['XMLHttpRequest', /XMLHttpRequest/],
      ['import(', /\bimport\s*\(/],
      ['import/export statement', /^\s*(?:import|export)\s/m],
      ['type="module"', /type\s*=\s*["']module["']/],
      ['WebSocket / EventSource / sendBeacon', /WebSocket|EventSource|sendBeacon/],
      ['service worker', /serviceWorker/],
      ['importScripts', /importScripts/],
      ['eval / Function constructor', /\beval\s*\(|new Function\s*\(/],
      ['document.write', /document\.write/],
      ['cookies', /document\.cookie/],
    ]) {
      assert.ok(!re.test(code), `${rel} must not use ${label}`)
    }
  }
  // Only the Arrive screen touches localStorage (the optional feedback, on this device only) and the clock (its timestamp).
  // Everything else keeps session state only and has no randomness and no clock.
  const FEEDBACK_SCREEN = 'js/ui/screens/arrive.js'
  for (const rel of mineJs) {
    const code = stripJsComments(src(rel))
    assert.ok(!/indexedDB/.test(code), `${rel}: no indexedDB`)
    if (rel !== FEEDBACK_SCREEN) {
      assert.ok(!/\blocalStorage\b/.test(code), `${rel}: only the Arrive screen may use localStorage (the optional feedback)`)
      assert.ok(!/\bDate\b/.test(code), `${rel}: no clock in the UI logic (only the feedback timestamp in the Arrive screen)`)
    }
    assert.ok(!/Math\.random/.test(code), `${rel}: no randomness in the UI`)
  }
  // The feedback module is storage-agnostic (it is handed a storage) and writes exactly one key.
  const feedbackCode = stripJsComments(src('js/ui/feedback.js'))
  assert.ok(!/sessionStorage|localStorage|\bDate\b/.test(feedbackCode), 'feedback.js is handed its storage and its timestamp')
  assert.match(src('js/ui/feedback.js'), /var KEY = 'booma\.feedback\.v1'/)
})

test('the UI scripts follow the UMD-lite convention: an IIFE on globalThis, attach to window.Booma, pure ASCII source', () => {
  for (const rel of mineJs) {
    const code = src(rel)
    assert.match(code, /\(typeof globalThis !== 'undefined' \? globalThis : this\)\s*$/, `${rel}: UMD-lite wrapper`)
    assert.match(code, /root\.Booma = root\.Booma \|\| \{\}/, `${rel}: attaches to window.Booma`)
    assert.ok(!/[^\x00-\x7f]/.test(code), `${rel} is pure ASCII (typographic marks and Arabic are written as escapes)`)
  }
  for (const rel of ['js/ui/copy.js', 'js/ui/state.js', 'js/ui/viewmodel.js', 'js/ui/walk-model.js', 'js/ui/feedback.js']) {
    assert.match(src(rel), /if \(isNode\) module\.exports = /, `${rel} is pure and can be required by Node tests`)
  }
})

/** dom.js lists the attributes it REFUSES (style, innerHTML, ...): that one definition is a ban, not a use. */
const withoutRefusalList = (code) => code.replace(/var REFUSED_KEYS = \{[^}]*\}/, '')

test('no dynamic HTML: my scripts never use innerHTML, outerHTML, insertAdjacentHTML or srcdoc; the map may only assign fixed literals', () => {
  for (const rel of mineJs) {
    const code = withoutRefusalList(stripJsComments(src(rel)))
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|srcdoc|DOMParser|createContextualFragment/.test(code), `${rel}: untrusted text must never be parsed as markup`)
  }
  for (const rel of jsFiles.filter(isMapFile)) {
    const code = stripJsComments(src(rel))
    for (const m of code.matchAll(/\.(?:innerHTML|outerHTML)\s*\+?=\s*/g)) {
      // the whole assignment: following lines are part of it while the current one ends with "+"
      let expr = ''
      for (const line of code.slice(m.index + m[0].length).split('\n')) {
        expr += line
        if (!/\+\s*$/.test(line)) break
      }
      // fixed markup is allowed (string literals joined with +); anything else left over is data
      const leftover = expr.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, '').replace(/[\s+;]/g, '')
      assert.equal(leftover, '', `${rel}: innerHTML may only be given fixed string literals, not: ${expr.trim().slice(0, 80)}`)
    }
    assert.ok(!/insertAdjacentHTML|srcdoc|document\.write/.test(code), `${rel}: no insertAdjacentHTML`)
  }
})

test('CSP-friendly: no inline event handlers, no inline styles in the page; my scripts never write style attributes', () => {
  const markup = stripHtmlComments(html)
  assert.ok(!/\son[a-z]+\s*=/i.test(markup), 'inline event handler attribute')
  assert.ok(!/\sstyle\s*=/i.test(markup), 'inline style attribute')
  assert.ok(!/javascript:/i.test(markup))
  for (const rel of mineJs) {
    const code = withoutRefusalList(stripJsComments(src(rel)))
    assert.ok(!/setAttribute\(\s*['"](?:on[a-z]+|style)['"]/.test(code), `${rel}: no inline handlers or styles through setAttribute`)
    assert.ok(!/[{,]\s*style\s*:/.test(code) && !/\.style\.|\.style\s*=|cssText/.test(code), `${rel}: use classes, not style`)
  }
  assert.match(src('js/ui/dom.js'), /REFUSED_KEYS = \{ style: 1, innerHTML: 1, outerHTML: 1, srcdoc: 1 \}/, 'the helper refuses them as well')
})

/* ---------------------------------------------------------------- names and words */

test('QuietMap appears nowhere in the app', () => {
  for (const [name, text] of [['index.html', html], ...cssFiles.map((r) => [r, src(r)]), ...jsFiles.map((r) => [r, src(r)])]) {
    assert.ok(!/quiet\s?map/i.test(text), `${name} mentions the old name`)
  }
})

/** Forbidden in anything a person can read (docs/ARCHITECTURE.md section 7). GPS only inside a "not GPS" disclaimer. */
const BANNED_TEXT = [
  [/real[\s-]?time|up-to-the-minute|satellite/i, 'live or positioned data'],
  [/\blive\b/i, 'live (data, tracking, updates)'],
  [/\bsafe(?:st)?\s+routes?\b|\bsafest\b|\bsafer\b|verified\s+safe|guaranteed? safe/i, 'a safety claim'],
  [/\bcomfort|\bcalm\b|peaceful|relax|soothing|serene/i, 'comfort or calm language'],
  [/decibel|\bdB\b/i, 'sound units'],
  [/anxiety|stress|healing|therap|wellness|medical|\bcure|diagnos/i, 'a medical or wellness claim'],
  [/\bAI[\s-]?powered|artificial intelligence|machine learning|\bAI\b/i, 'an AI claim'],
  [/\bscores?\b|\bscored\b|\brating\b/i, 'a score or rating'],
  [/\d\s*%\s*(?:less|fewer|lower|quieter|reduction|reduced)/i, 'a percentage of noise or crowds avoided'],
  [/(?:less|fewer|lower|quieter|reduced)\s+(?:noise|crowds?)\s+by/i, 'a percentage of noise or crowds avoided'],
  [/\b(?:walked|surveyed|interviewed|participants?)\b/i, 'fieldwork or user testing'],
  [/lorem ipsum|\bTODO\b|\bFIXME\b/i, 'placeholder text'],
]
function gpsOutsideDisclaimers(text) {
  const bad = []
  for (const m of text.matchAll(/\bGPS\b/gi)) {
    const before = text.slice(Math.max(0, m.index - 14), m.index)
    if (!/\b(?:not|no|never|without)\s+$/i.test(before)) bad.push(text.slice(Math.max(0, m.index - 30), m.index + 10))
  }
  return bad
}

test('copy rules: no string in copy.js (or the static page) is forbidden, and every one is plain', () => {
  const strings = Copy.allStrings()
  assert.ok(strings.length > 90, `scanned ${strings.length} strings`)
  const everything = [...strings, visibleText(html), attributeText(html)]
  for (const text of everything) {
    for (const [re, why] of BANNED_TEXT) assert.ok(!re.test(text), `"${text.slice(0, 90)}" contains ${why}`)
    assert.deepEqual(gpsOutsideDisclaimers(text), [], 'GPS only inside a "not GPS" disclaimer')
    const stripped = text.replace(/Not verified\./g, '').replace(/not verified/gi, '').replace(/cannot say a route is safe or step-free/g, '')
    assert.ok(!/\bverified\b/i.test(stripped), `"verified" only as "not verified": ${text.slice(0, 80)}`)
    assert.ok(!/\bsafe\b/i.test(stripped), `"safe" only inside the engine's honest negative: ${text.slice(0, 80)}`)
  }
})

test('copy rules apply to the source text too (the repository-wide scan stays clean, even in comments)', () => {
  const words = [/real-?time/i, /\blive\b/i, /decibel/i, /\bcalm\b/i, /\bcomfort\b/i, /AI-powered/i, /anxiety|healing|therapy|wellness|medical/i, /safe route|verified safe/i, /quiet\s?map/i]
  for (const rel of mineJs) {
    // aria-live is the one place the word is not copy: it is the name of an ARIA attribute (the status role is used here)
    const code = src(rel).replace(/aria-live/g, '')
    for (const w of words) assert.ok(!w.test(code), `${rel} contains ${w}`)
    assert.deepEqual(gpsOutsideDisclaimers(code), [], rel)
  }
  for (const rel of cssFiles) for (const w of words) assert.ok(!w.test(src(rel).replace(/aria-live/g, '')), `${rel} contains ${w}`)
})

test('"Three routes. Your choice." is never written in the UI: it can only come from trip.headline', () => {
  for (const rel of mineJs) assert.ok(!/Three routes/.test(stripJsComments(src(rel))), `${rel} writes the three-routes line itself`)
  assert.ok(!/Three routes/.test(visibleText(html)))
  assert.ok(!Copy.allStrings().some((s) => /Three routes|Two routes|One route found/.test(s)))
})

test('the approved voice lines and the honesty statements are in copy.js, word for word', () => {
  assert.equal(Copy.welcome.headline, 'The city has more than one path.')
  assert.equal(Copy.welcome.tagline, 'See beyond the route.')
  assert.equal(Copy.welcome.lede, 'Booma compares walking routes and explains the trade-offs. The choice is yours.')
  assert.equal(Copy.welcome.note, 'Prototype for Al Malaz, Riyadh. Crowd and noise are simulated estimates.')
  assert.equal(Copy.plan.headline, 'Where are you walking?')
  assert.equal(Copy.plan.hint, 'Choose a destination to continue.')
  assert.equal(Copy.plan.demoTag, 'Demo journey')
  assert.equal(Copy.preferences.headline, 'What matters on this walk?')
  assert.equal(Copy.preferences.lede, 'Choose any, none or all. You can change this later.')
  assert.equal(Copy.preferences.neutralHint, 'With nothing selected, Booma shows the routes without recommending one.')
  assert.equal(Copy.compare.notice.text, 'Crowd, noise and greenery are simulated estimates from road type and nearby busy places. Distance and main-road share come from OpenStreetMap. No field observations yet.')
  assert.equal(Copy.compare.chooseHint, 'Choose a route to continue.')
  assert.equal(Copy.notices['choose-destination'], 'Choose a destination first.')
  assert.equal(Copy.limits.noObservations, 'No field observations have been collected.')
  assert.equal(Copy.limits.notNavigation, 'Not for real-world turn-by-turn reliance.')
  assert.equal(Copy.limits.notGuarantee, 'Quietest is not a safety guarantee.')
  assert.equal(Copy.shell.error, 'Something went wrong. Reload to start again.')
  assert.equal(Copy.compare.error.title, 'Booma couldn’t plan this trip.')
})

test('nothing claims what has not happened: no field observation, no user testing, no live data in any string', () => {
  for (const s of Copy.allStrings()) {
    assert.ok(!/\b(?:we|our)\s+(?:measured|counted|surveyed|tested|observed)\b/i.test(s), s)
    assert.ok(!/users? (?:said|told|prefer|love)|tested with|feedback from/i.test(s), s)
  }
  assert.match(Copy.compare.notice.text, /No field observations yet\./)
  assert.match(Copy.limits.estimated, /simulated estimates, not measurements/)
})

/* ---------------------------------------------------------------- the stylesheets */

const appCss = src('css/app.css')
const appRules = parseCss(appCss)
const stylesheets = cssFiles.map((rel) => [rel, parseCss(src(rel))])

test('colour comes from tokens only: no hex, no colour functions, no gradients, no shadows, in app.css and map.css', () => {
  for (const [rel, rules] of stylesheets) {
    for (const rule of rules) {
      for (const [prop, value] of rule.props) {
        assert.deepEqual(hexesIn(value), [], `${rel} ${rule.selector} { ${prop} }: raw hex (use a token)`)
        assert.ok(!/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix)\(/i.test(value), `${rel} ${rule.selector}: colour function`)
        assert.ok(!/gradient\(/i.test(value), `${rel} ${rule.selector}: gradient`)
        assert.ok(!/shadow/i.test(prop) && !/drop-shadow/i.test(value), `${rel} ${rule.selector}: shadows and glows are not part of the language`)
      }
    }
    assert.ok(!/gradient\(/i.test(stripCssComments(src(rel))))
  }
  assert.ok(allowedHexes.size >= 11 && allowedHexes.has('#ffbc68'))
})

test('every var(--x) used resolves to tokens.css or to a custom property the stylesheets define', () => {
  const defined = new Set()
  for (const text of [tokensCss, ...cssFiles.map(src)]) for (const m of stripCssComments(text).matchAll(/--([\w-]+)\s*:/g)) defined.add(m[1])
  const unknown = []
  for (const rel of cssFiles) for (const m of stripCssComments(src(rel)).matchAll(/var\(--([\w-]+)/g)) if (!defined.has(m[1])) unknown.push(`${rel}: --${m[1]}`)
  assert.deepEqual(unknown, [])
})

/** Amber is reserved for the selected route, the primary action and the owl mark itself. */
const AMBER_OK_APP = [/\.brand__mark\b/, /\.welcome__mark\b/, /\.route-card\[data-selected='true'\]/, /\.btn--primary\b/]
const AMBER_OK_MAP = [/selected/i]

test('amber only where it is allowed: the owl mark, the selected route card, the primary action (and the map’s selected route)', () => {
  let amberRules = 0
  for (const [rel, rules] of stylesheets) {
    const allowed = isMapFile(rel) ? AMBER_OK_MAP : AMBER_OK_APP
    for (const rule of rules) {
      const usesAmber = [...rule.props.values()].some((v) => /--booma-amber/.test(v))
      if (!usesAmber) continue
      amberRules++
      for (const sel of rule.selector.split(',').map((s) => s.trim())) assert.ok(allowed.some((re) => re.test(sel)), `${rel}: amber on "${sel}" (amber is for the selected route and the primary action)`)
    }
  }
  assert.ok(amberRules >= 5, `the scan found the amber rules (${amberRules})`)
  // and amber never appears as a focus ring, a link colour or a hover colour in the app styles
  assert.ok(!/:focus[^{]*\{[^}]*amber/i.test(stripCssComments(appCss)))
  assert.ok(!/a:hover[^{]*\{[^}]*amber/i.test(stripCssComments(appCss)))
})

test('text on amber is obsidian, never white: every rule with an amber background sets obsidian text', () => {
  for (const [rel, rules] of stylesheets) {
    for (const rule of rules) {
      const bg = rule.props.get('background') ?? rule.props.get('background-color')
      if (!bg || !/--booma-amber/.test(bg)) continue
      const color = rule.props.get('color')
      if (color === undefined) continue // an icon-only fill: nothing is written on it
      assert.equal(tokenNameOf(color), 'booma-obsidian', `${rel} ${rule.selector}: text on amber must be obsidian`)
    }
  }
  assert.ok(ratio(tokenColours['booma-obsidian'], tokenColours['booma-amber']) > 11)
})

test('every rule that sets both text and background colour meets AA (4.5:1)', () => {
  const failures = []
  let checked = 0
  for (const [rel, rules] of stylesheets) {
    for (const rule of rules) {
      const fg = colourOf(rule.props.get('color'))
      const bg = colourOf(rule.props.get('background') ?? rule.props.get('background-color'))
      if (!fg || !bg) continue
      checked++
      if (ratio(fg, bg) < 4.5) failures.push(`${rel} ${rule.selector}: ${fg} on ${bg} is ${ratio(fg, bg).toFixed(2)}:1`)
    }
  }
  assert.ok(checked >= 3, `checked ${checked} pairings`)
  assert.deepEqual(failures, [])
})

/** Text colours the app styles may use, and every background each may sit on (the same discipline as contrast.test.mjs). */
const TEXT_ON = {
  'booma-white': ['obsidian', 'surface', 'surface2'],
  'booma-mist': ['obsidian', 'surface', 'surface2'],
  'booma-mist-dim': ['obsidian', 'surface', 'surface2'],
  'booma-warn': ['obsidian', 'surface', 'surface2'],
  'booma-obsidian': ['amber', 'white'],
}
/** Rules whose `color` only drives the fill of an inline svg or an icon (currentColor): graphics, no text sits in them. */
const GRAPHIC_COLOUR_RULES = [/\.brand__mark/, /\.welcome__mark/, /\.swatch\b/, /\.app-error__icon/, /\.error-panel__icon/]

test('every text colour in app.css is one of white, mist, mist-dim, warn or obsidian-on-amber, and passes AA on each ground it may sit on', () => {
  const surfaces = { obsidian: tokenColours['booma-obsidian'], surface: tokenColours['booma-surface'], surface2: tokenColours['booma-surface-2'], amber: tokenColours['booma-amber'], white: tokenColours['booma-white'] }
  const used = new Set()
  const bad = []
  for (const rule of appRules) {
    const raw = rule.props.get('color')
    if (!raw) continue
    const name = tokenNameOf(raw)
    if (!name) continue // currentColor, inherit, system colours in forced-colors mode
    if (GRAPHIC_COLOUR_RULES.some((re) => re.test(rule.selector))) continue
    used.add(name)
    if (!TEXT_ON[name]) bad.push(`${rule.selector} uses ${name} as a text colour`)
  }
  for (const name of used) {
    for (const g of TEXT_ON[name] || []) if (ratio(tokenColours[name], surfaces[g]) < 4.5) bad.push(`${name} on ${g}: ${ratio(tokenColours[name], surfaces[g]).toFixed(2)}:1`)
  }
  assert.deepEqual(bad, [])
  for (const name of ['booma-white', 'booma-mist', 'booma-mist-dim']) assert.ok(used.has(name), `${name} is used`)
})

test('Urban Grey and the hairline colours are never small text: they carry lines and graphics only', () => {
  for (const [rel, rules] of stylesheets) {
    for (const rule of rules) {
      const name = tokenNameOf(rule.props.get('color'))
      assert.ok(!['booma-grey', 'booma-line', 'booma-line-strong', 'booma-line-control', 'booma-street-major'].includes(name), `${rel} ${rule.selector}: ${name} as text`)
    }
  }
  // and the decorative hairline (2.2:1) is never the border of a control that carries state
  for (const rule of appRules) {
    if (!/choice__label|switch-row__label|route-card\b(?!__)|\.chip\b|\.note\b/.test(rule.selector)) continue
    const b = [rule.props.get('border'), rule.props.get('border-color')].join(' ')
    assert.ok(!/--booma-line\)/.test(b), `${rule.selector}: use --booma-line-control for borders that carry state`)
  }
})

test('squared corners: no radius above 4px, no round shapes made with border-radius', () => {
  for (const [rel, rules] of stylesheets) {
    for (const rule of rules) {
      const value = rule.props.get('border-radius')
      if (value === undefined) continue
      const ok = value === '0' || /^var\(--radius-[12]\)$/.test(value) || (/^([\d.]+)px$/.test(value) && parseFloat(value) <= 4)
      assert.ok(ok, `${rel} ${rule.selector}: border-radius: ${value}`)
    }
  }
  assert.match(tokensCss, /--radius-2:\s*4px/)
})

/**
 * Motion rule (the brief warns against distracting animation, so it is narrow): `animation` and `@keyframes` may exist ONLY inside
 * `@media (prefers-reduced-motion: no-preference) { ... }`, so anyone who asked for less motion gets the static final state. Inside
 * those blocks nothing loops, every sequence is over within 4 s (delay + duration), and every animation name has its keyframes.
 */
function checkMotion(css, label) {
  const blocks = []
  let rest = ''
  let last = 0
  const re = /@media\s*\(\s*prefers-reduced-motion\s*:\s*no-preference\s*\)\s*\{/g
  let m
  while ((m = re.exec(css))) {
    let depth = 1
    let j = re.lastIndex
    while (j < css.length && depth > 0) {
      if (css[j] === '{') depth++
      else if (css[j] === '}') depth--
      j++
    }
    rest += css.slice(last, m.index)
    blocks.push(css.slice(re.lastIndex, j - 1))
    last = j
    re.lastIndex = j
  }
  rest += css.slice(last)
  assert.ok(!/@keyframes|animation\s*:|animation-name/.test(rest), `${label}: animation outside a prefers-reduced-motion: no-preference block`)
  const names = new Set()
  const used = []
  for (const block of blocks) {
    assert.ok(!/infinite/.test(block), `${label}: nothing loops`)
    for (const k of block.matchAll(/@keyframes\s+([\w-]+)/g)) names.add(k[1])
    for (const a of block.matchAll(/animation\s*:\s*([^;}]+)/g)) {
      const value = a[1]
      used.push(value.trim().split(/\s+/)[0])
      const ms = [...value.matchAll(/(\d+(?:\.\d+)?)ms/g)].map((x) => parseFloat(x[1])).reduce((s, x) => s + x, 0) + (/var\(--dur-med\)/.test(value) ? 240 : 0) + (/var\(--dur-fast\)/.test(value) ? 120 : 0)
      assert.ok(ms <= 4000, `${label}: "${value.trim()}" runs ${ms} ms (delay + duration), more than 4 s`)
    }
  }
  for (const name of used) assert.ok(names.has(name), `${label}: animation "${name}" has no @keyframes`)
  return { blocks, used }
}

test('motion: only a short one-shot fade when a screen is shown, and only when allowed; transitions use the duration tokens, which are zero under reduced motion', () => {
  const screenMotion = checkMotion(stripCssComments(src('css/app.css')), 'css/app.css')
  assert.deepEqual(screenMotion.used, ['screen-in'], 'the app animates one thing: a screen appearing')
  for (const rel of cssFiles) {
    const css = stripCssComments(src(rel))
    checkMotion(css, rel)
    for (const m of css.matchAll(/transition\s*:\s*([^;}]+)/g)) assert.ok(/var\(--dur-(?:fast|med)\)/.test(m[1]), `${rel}: transition ${m[1]} must use a duration token`)
  }
  assert.match(tokensCss, /@media \(prefers-reduced-motion: reduce\)[\s\S]*--dur-fast:\s*0ms/)
  assert.match(baseCss, /prefers-reduced-motion:\s*reduce/)
  assert.match(appCss, /scroll-behavior:\s*auto/, 'no smooth page scroll on a screen change')
  // the JS honours the preference too, for the scrolling it does itself
  assert.match(src('js/ui/dom.js'), /prefers-reduced-motion: reduce/)
})

test('focus is never removed from anything a person can operate', () => {
  const css = stripCssComments(appCss)
  const removed = [...parseCss(css)].filter((r) => /^(?:none|0)\b/.test(r.props.get('outline') || ''))
  // only the two programmatic focus targets (the main landmark and the screen heading) may drop the outline
  assert.deepEqual(removed.map((r) => r.selector).sort(), ['.app-main:focus', '.screen__title:focus'])
  assert.match(css, /\.(?:choice|switch-row)__input:focus-visible \+ \.(?:choice|switch-row)__label[\s\S]*?outline:\s*var\(--focus-ring\)/)
  assert.match(css, /\.route-card__input:focus-visible \+ \.route-card__label::after[\s\S]*?outline:\s*var\(--focus-ring\)/)
  for (const rel of mineJs) assert.ok(!/outline\s*[:=]\s*['"]?(?:none|0)/.test(src(rel)), rel)
})

test('targets are at least 44px: every control class sets min-height from the target token', () => {
  for (const sel of ['.app-nav__item', '.choice__label', '.switch-row__label', '.why__summary', '.brand', '.welcome__more a']) {
    const rule = appRules.find((r) => r.selector === sel)
    assert.ok(rule, sel)
    assert.match(rule.props.get('min-height') || '', /var\(--target-min\)/, `${sel} needs min-height: var(--target-min)`)
  }
  assert.match(baseCss, /\.btn\s*\{[^}]*min-height:\s*var\(--target-min\)/)
  assert.match(tokensCss, /--target-min:\s*2\.75rem/)
})

test('layout: two columns from 960px, stacked below with a sticky action bar and a clamped map, a 28 to 34rem panel', () => {
  const css = stripCssComments(appCss)
  assert.match(css, /@media \(min-width: 60rem\)/)
  assert.match(css, /clamp\(15rem, 38svh, 26\.25rem\)/, 'map height clamp(240px, 38svh, 420px)')
  assert.match(css, /clamp\(28rem, 34vw, 34rem\)/, 'panel width 28 to 34rem')
  const bar = appRules.find((r) => r.selector === '.actionbar')
  assert.equal(bar.props.get('position'), 'sticky')
  assert.equal(bar.props.get('bottom'), '0')
  assert.match(bar.props.get('background') || '', /--booma-obsidian/)
  assert.match(bar.props.get('border-top') || '', /1px solid/)
  assert.match(css, /\[hidden\]\s*\{\s*display:\s*none !important/, 'the hidden attribute always wins')
  assert.match(css, /@media \(forced-colors: active\)/)
})

test('state is never colour alone: the selected card, the switch and the meter each have a non-colour cue in the markup and the styles', () => {
  const compare = src('js/ui/screens/compare.js')
  assert.match(compare, /badge badge--selected[\s\S]{0,80}Dom\.icon\('check'\), copy\.selectedWord/, 'check icon + the word Selected')
  assert.match(appCss, /\.route-card\[data-selected='true'\] \.badge--selected \{[^}]*display: inline-flex/)
  assert.match(src('js/ui/screens/preferences.js'), /Dom\.icon\(on \? 'check' : 'dash'\), h\('span', \{ class: 'switch-row__word' \}, word\)/, 'icon + On/Off word')
  assert.match(appCss, /\.switch-row\[data-on='true'\] \.switch::before \{[^}]*transform: translateX/, 'the knob moves')
  assert.match(compare, /meter__step--on/)
  assert.match(compare, /sr-only[\s\S]{0,60}r\.meter\.text/, 'the meter level is also written for screen readers')
  assert.match(appCss, /\.message--neutral \{[^}]*dashed/)
})

/* ---------------------------------------------------------------- ids, labels and references */

const idsIn = (text) => [...text.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1])

test('static markup: ids are unique and every aria-labelledby, aria-describedby, for and href="#..." resolves', () => {
  const markup = stripHtmlComments(html)
  const ids = idsIn(markup)
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], 'duplicate ids')
  const known = new Set(ids)
  const missing = []
  for (const m of markup.matchAll(/\baria-(?:labelledby|describedby)="([^"]+)"/g)) for (const id of m[1].split(/\s+/)) if (!known.has(id)) missing.push(`aria ref ${id}`)
  for (const m of markup.matchAll(/\bfor="([^"]+)"/g)) if (!known.has(m[1])) missing.push(`for=${m[1]}`)
  for (const m of markup.matchAll(/\bhref="#([^"]*)"/g)) if (m[1] !== '/' && !known.has(m[1])) missing.push(`href=#${m[1]}`)
  assert.deepEqual(missing, [])
})

test('script lookups and literal references: every id a script asks for exists in the page or is created by a script', () => {
  const created = new Set(idsIn(html))
  for (const rel of jsFiles) for (const m of src(rel).matchAll(/\bid:\s*'([^']+)'/g)) created.add(m[1])
  const missing = []
  for (const rel of mineJs) {
    const code = stripJsComments(src(rel))
    for (const m of code.matchAll(/getElementById\(\s*'([^']+)'\s*\)/g)) if (!created.has(m[1])) missing.push(`${rel}: getElementById('${m[1]}')`)
    for (const m of code.matchAll(/'aria-(?:labelledby|describedby)':\s*'([^']+)'/g)) for (const id of m[1].split(/\s+/)) if (!created.has(id)) missing.push(`${rel}: aria ref '${id}'`)
    for (const m of code.matchAll(/\bfor:\s*'([^']+)'/g)) if (!created.has(m[1])) missing.push(`${rel}: for '${m[1]}'`)
  }
  assert.deepEqual(missing, [])
})

test('the ids the view-models hand out are the ones the screens put on the elements they point at', () => {
  const compare = src('js/ui/screens/compare.js')
  // radio: aria-labelledby the name span, aria-describedby the hidden description; label for the input
  for (const key of ['input', 'name', 'desc']) assert.match(compare, new RegExp(`id: c\\.ids\\.${key}\\b`), `compare.js sets id: c.ids.${key}`)
  assert.match(compare, /'aria-labelledby': c\.ids\.name/)
  assert.match(compare, /'aria-describedby': c\.ids\.desc/)
  assert.match(compare, /for: c\.ids\.input/)
  const prefs = src('js/ui/screens/preferences.js')
  for (const key of ['input', 'name', 'desc']) assert.match(prefs, new RegExp(`id: row\\.ids\\.${key}\\b`), `preferences.js sets id: row.ids.${key}`)
  assert.match(prefs, /'aria-labelledby': row\.ids\.name/)
  assert.match(prefs, /'aria-describedby': row\.ids\.desc/)
  assert.match(prefs, /for: row\.ids\.input/)
  const plan = src('js/ui/screens/plan.js')
  for (const suffix of ['-name', '-meta', '-badge']) assert.match(plan, new RegExp(`id: inputId \\+ '${suffix}'`), `plan.js sets an id ending ${suffix}`)
  assert.match(plan, /'aria-labelledby': inputId \+ '-name'/)
  assert.match(plan, /for: inputId/)
})

test('headings: each screen builds exactly one h1 with an id and tabindex -1 (focus moves there on every navigation)', () => {
  for (const [rel, id] of [
    ['js/ui/screens/welcome.js', 'welcome-title'],
    ['js/ui/screens/plan.js', 'plan-title'],
    ['js/ui/screens/preferences.js', 'preferences-title'],
    ['js/ui/screens/compare.js', 'compare-title'],
  ]) {
    const code = src(rel)
    assert.ok((code.match(/h\('h1'/g) || []).length >= 1, `${rel} builds an h1`)
    for (const m of code.matchAll(/h\('h1',\s*\{([^}]*)\}/g)) {
      assert.match(m[1], /id: '[\w-]+'/, `${rel}: the h1 has an id`)
      assert.match(m[1], /tabindex: -1/, `${rel}: the h1 can take focus without joining the tab order`)
    }
    assert.ok(code.includes(`id: '${id}'`), `${rel} uses id ${id}`)
  }
  // an h1 inside the dialog or the header would break "one h1 per screen": the page markup has none, the dialog starts at h2
  assert.ok(!/<h1\b/.test(html))
  assert.ok(!/h\('h1'/.test(src('js/ui/screens/limits.js')))
})

test('the router moves focus, updates the title and announces on every navigation, and tears the last screen down', () => {
  const app = src('js/ui/app.js')
  assert.match(app, /doc\.title = def\.title \+ Copy\.shell\.titleSeparator \+ Copy\.shell\.titleSuffix/)
  assert.match(app, /Dom\.focus\(target\)/)
  assert.match(app, /announce\(message\)/)
  assert.match(app, /current\.def\.teardown\(\)/)
  assert.match(app, /addEventListener\('hashchange', route\)/)
  assert.match(app, /addEventListener\('error'/)
  assert.match(app, /addEventListener\('unhandledrejection'/)
  assert.match(app, /sessionStorage/)
  assert.match(app, /event\.preventDefault\(\)[\s\S]{0,60}Dom\.focus\(main\)/, 'the skip link must not change the hash: the hash is the router')
  assert.match(app, /State\.guard\(/)
  assert.match(app, /UI\.screens\.ids\(\)/, 'the guards read the registry, so later screens only have to register')
})

test('the Walk button exists only when a walk screen is registered: gated in the screen and in the view-model', () => {
  const compare = src('js/ui/screens/compare.js')
  assert.match(compare, /ctx\.isRegistered\('walk'\)/)
  assert.match(compare, /walk\.available\s*\?[\s\S]{0,40}h\(\s*'button'/, 'the button is only built when it is available')
  assert.ok(!/walk this route/i.test(Copy.allStrings().filter((s) => s !== Copy.compare.walk && s !== Copy.compare.chooseHint).join(' ')), 'the walk wording lives in one string')
})
