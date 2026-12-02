/*
 * Static checks for the Booma identity site: index.html, assets/css/site.css, assets/js/site.js and the logo files.
 * Only fs is used. Nothing is rendered; the rules checked here are the ones a diff can break silently:
 * section order, palette discipline, offline-only loading, copy rules, honesty statements, and consistency between
 * what the page says about the owl mark and what the SVG files actually contain.
 *
 * Run with: node --test
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')

const html = read('index.html')
const siteCss = read('assets/css/site.css')
const siteJs = read('assets/js/site.js')
const tokensCss = read('assets/css/tokens.css')
const baseCss = read('assets/css/base.css')
const imgDir = join(ROOT, 'assets', 'img')
const svgFiles = readdirSync(imgDir).filter((f) => f.endsWith('.svg'))

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const stripComments = (s) => s.replace(/<!--[\s\S]*?-->/g, '')

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

/** Text a person reads or hears: tags, comments, scripts and styles removed. */
function visibleText(source) {
  let s = stripComments(source)
  s = s.replace(/<script\b[\s\S]*?<\/script>/gi, ' ').replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
  s = s.replace(/<[^>]+>/g, ' ')
  return decodeEntities(s).replace(/\s+/g, ' ').trim()
}

/** Text that lives in attributes but is still read out or shown: alt, aria-label, title, meta content. */
function attributeText(source) {
  return [...stripComments(source).matchAll(/\b(?:alt|aria-label|title|content)="([^"]*)"/g)]
    .map((m) => decodeEntities(m[1]))
    .join(' ')
}

const allText = `${visibleText(html)} ${attributeText(html)}`

function sectionRange(id) {
  const open = html.search(new RegExp(`<section\\b[^>]*\\bid="${id}"`))
  assert.ok(open >= 0, `section #${id} exists`)
  const close = html.indexOf('</section>', open)
  assert.ok(close > open, `section #${id} is closed`)
  return [open, close + '</section>'.length]
}

const sectionHtml = (id) => html.slice(...sectionRange(id))

const SECTION_IDS = ['start', 'story', 'logo', 'colour', 'type', 'voice', 'rules']

// ---------------------------------------------------------------------------
// Structure
// ---------------------------------------------------------------------------

test('the seven sections exist, in order: start, story, logo, colour, type, voice, rules', () => {
  const ids = [...html.matchAll(/<section\b[^>]*\bid="([^"]+)"/g)].map((m) => m[1])
  assert.deepEqual(ids, SECTION_IDS)
  const main = html.indexOf('<main')
  const footer = html.indexOf('<footer')
  assert.ok(main > 0 && footer > main, 'a footer follows <main>')
  for (const id of ids) {
    const [a] = sectionRange(id)
    assert.ok(a > main && a < footer, `#${id} sits inside <main>`)
  }
})

test('exactly one h1, and it lives in the start section', () => {
  assert.equal((html.match(/<h1\b/g) || []).length, 1)
  const [a, b] = sectionRange('start')
  const at = html.search(/<h1\b/)
  assert.ok(at > a && at < b)
})

test('page basics: lang, charset, viewport, dark colour scheme, theme colour, favicon, one main', () => {
  assert.match(html, /^<!doctype html>/i)
  assert.match(html, /<html lang="en">/)
  assert.match(html, /<meta charset="utf-8">/i)
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1">/)
  assert.match(html, /<meta name="color-scheme" content="dark">/)
  assert.match(html, /<meta name="theme-color" content="#141414">/i)
  assert.match(html, /<link rel="icon" href="assets\/img\/favicon\.svg" type="image\/svg\+xml">/)
  assert.equal((html.match(/<main\b/g) || []).length, 1)
  assert.match(html, /<title>[^<]*Booma[^<]*<\/title>/)
})

test('landmarks and skip link: header, labelled navs, main, footer; skip link comes first and points at main', () => {
  assert.match(html, /<header\b/)
  assert.match(html, /<footer\b/)
  const navs = [...html.matchAll(/<nav\b([^>]*)>/g)]
  assert.ok(navs.length >= 2)
  for (const [, attrs] of navs) assert.match(attrs, /aria-label="[^"]+"/, 'every nav has a name')
  const firstLink = html.match(/<a\b[^>]*>/)[0]
  assert.match(firstLink, /class="skip-link"/)
  assert.match(firstLink, /href="#main"/)
  assert.match(html, /<main id="main"/)
})

test('ids are unique, and every in-page reference resolves', () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1])
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i)
  assert.deepEqual(dupes, [], 'duplicate ids')

  const known = new Set(ids)
  const missing = []
  for (const m of html.matchAll(/\bhref="#([^"]*)"/g)) if (!known.has(m[1])) missing.push(`href="#${m[1]}"`)
  for (const m of html.matchAll(/url\(#([^)]+)\)/g)) if (!known.has(m[1])) missing.push(`url(#${m[1]})`)
  for (const m of html.matchAll(/\baria-labelledby="([^"]+)"/g)) {
    for (const id of m[1].split(/\s+/)) if (!known.has(id)) missing.push(`aria-labelledby="${id}"`)
  }
  assert.deepEqual(missing, [])
})

test('top navigation links to every section after the start, plus the app', () => {
  const nav = html.match(/<nav class="site-nav"[\s\S]*?<\/nav>/)[0]
  const hrefs = [...nav.matchAll(/href="([^"]+)"/g)].map((m) => m[1])
  for (const id of SECTION_IDS.slice(1)) assert.ok(hrefs.includes(`#${id}`), `nav links to #${id}`)
  assert.ok(hrefs.includes('app/index.html'), 'nav links to the app')
  assert.match(nav, /Open the app/)
  assert.ok(html.indexOf('class="site-header"') < html.indexOf('<main'), 'header precedes main')
  // Brand link and footer navigation also resolve to the start and the sections.
  const footer = html.slice(html.indexOf('<footer'))
  for (const id of SECTION_IDS) assert.ok(footer.includes(`href="#${id}"`), `footer links to #${id}`)
  assert.ok(footer.includes('href="app/index.html"'), 'footer links to the app')
})

test('two calls to action in the start section: primary "Open the app", secondary "Read the identity"', () => {
  const start = sectionHtml('start')
  assert.match(start, /<a class="btn btn--primary" href="app\/index\.html">Open the app<\/a>/)
  assert.match(start, /<a class="btn btn--secondary" href="#story">Read the identity<\/a>/)
})

test('every <use> points at a symbol that exists, and every <img> has alt, width and height', () => {
  const symbols = new Set([...html.matchAll(/<symbol\b[^>]*\bid="([^"]+)"/g)].map((m) => m[1]))
  for (const m of html.matchAll(/<use\b[^>]*\bhref="#([^"]+)"/g)) assert.ok(symbols.has(m[1]), `symbol #${m[1]}`)
  const imgs = [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0])
  assert.ok(imgs.length >= 19, 'logo files are shown as images: 12 in the colourways, 6 sizes, the favicon')
  for (const tag of imgs) {
    assert.match(tag, /\balt="[^"]*"/, `alt on ${tag}`)
    assert.match(tag, /\bwidth="\d+"/, `width on ${tag}`)
    assert.match(tag, /\bheight="\d+"/, `height on ${tag}`)
  }
})

test('svg graphics are either named or hidden from assistive technology', () => {
  const svgs = [...html.matchAll(/<svg\b([^>]*)>/g)].map((m) => m[1])
  assert.ok(svgs.length > 15)
  for (const attrs of svgs) {
    const named = /role="img"/.test(attrs) && /(aria-label|aria-labelledby)=/.test(attrs)
    const hidden = /aria-hidden="true"/.test(attrs)
    assert.ok(named || hidden, `svg needs a name or aria-hidden: <svg${attrs}>`)
  }
})

test('tables have captions and header cells', () => {
  const tables = [...html.matchAll(/<table\b[\s\S]*?<\/table>/g)].map((m) => m[0])
  assert.ok(tables.length >= 2, 'the previous-identity table and the contrast table')
  for (const t of tables) {
    assert.match(t, /<caption\b/)
    assert.match(t, /<th\b[^>]*scope="col"/)
    assert.match(t, /<th\b[^>]*scope="row"/)
  }
})

// ---------------------------------------------------------------------------
// Content that must be exact
// ---------------------------------------------------------------------------

test('tagline strings are exact, in both languages, inside the start section', () => {
  const start = sectionHtml('start')
  assert.ok(start.includes('See beyond the route.'))
  assert.ok(start.includes('للطرق أسرار.'))
  assert.match(start, /<span class="tagline__ar" lang="ar" dir="rtl">للطرق أسرار\.<\/span>/)
  assert.match(start, /<span class="wordmark__ar" lang="ar" dir="rtl">بُومَة<\/span>/)
})

test('the one-line description matches the brief (section 7)', () => {
  const line =
    'Booma is a pedestrian navigation application that explains environmental differences between routes, giving people the freedom to choose how they experience their city.'
  assert.ok(sectionHtml('start').includes(line))
  const briefPath = join(ROOT, 'docs', 'BOOMA_MASTER_BRIEF.md')
  if (existsSync(briefPath)) assert.ok(readFileSync(briefPath, 'utf8').includes(line), 'brief still says the same')
})

test('every piece of Arabic is in an element marked lang="ar" dir="rtl"', () => {
  const stripped = stripComments(html).replace(/<(\w+)\b[^>]*\blang="ar"[^>]*>[\s\S]*?<\/\1>/g, ' ')
  assert.ok(!/[؀-ۿ]/.test(visibleText(stripped)), 'Arabic text outside a lang="ar" element')
  for (const m of stripComments(html).matchAll(/<\w+\b[^>]*\blang="ar"[^>]*>/g)) {
    assert.match(m[0], /\bdir="rtl"/, `dir="rtl" missing on ${m[0]}`)
  }
})

test('the five approved voice lines appear exactly', () => {
  for (const line of [
    'The city has more than one path.',
    'Three routes. Your choice.',
    'Four extra minutes. Less main-road exposure.',
    'Journey complete.',
    'Did the route meet your expectations?',
  ]) {
    assert.ok(sectionHtml('voice').includes(line), line)
  }
})

test('"Three routes. Your choice." is always tied to three routes actually existing', () => {
  const voice = sectionHtml('voice')
  assert.match(voice, /Only when three routes are actually available/)
  assert.match(voice, /Two routes\. Your choice\./)
})

test('story: philosophy, what Booma is not, locally rooted, and why the identity changed', () => {
  const story = sectionHtml('story')
  assert.ok(story.includes('The Silent Observer'))
  assert.ok(story.includes('The fastest route is not necessarily the right route.'))
  assert.ok(story.includes('Recommend, explain, never force.'))
  for (const phrase of ['Not a meditation app.', 'Not mental-health treatment.', 'Not a proven replacement for conventional maps.']) {
    assert.ok(story.includes(phrase), phrase)
  }
  assert.match(story, /locally rooted and globally adaptable/)
  assert.match(story, /Riyadh/)
  assert.match(story, /felt generic/)
  assert.match(story, /wellness, not urban mobility/)
  assert.match(story, /intelligent map, not a relaxation product/)
})

test('honesty: unvalidated demand and comfort, no legal clearance, no user testing, direction asset', () => {
  const story = sectionHtml('story')
  assert.match(story, /Demand/)
  assert.match(story, /Comfort benefit/)
  assert.match(story, /Unvalidated/)
  assert.match(story, /not legally cleared and not user-tested/i)
  assert.match(story, /Validation is pending/)
  assert.match(sectionHtml('logo'), /direction asset, not the final owl/i)
  assert.ok(
    html.includes('Booma is a hackathon prototype. Name, tagline and logo are not legally cleared or user-tested.'),
    'footer statement is exact'
  )
})

test('type section says plainly that no font files are bundled or fetched', () => {
  const type = sectionHtml('type')
  assert.match(type, /No font files are bundled or fetched/)
  assert.match(type, /installed on the device/)
  assert.match(type, /fallback/)
})

test('type section prints the exact stacks and scale values from tokens.css', () => {
  const type = sectionHtml('type')
  const tokens = {}
  for (const m of tokensCss.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) tokens[m[1]] = m[2].trim()
  for (const name of ['font-display', 'font-body', 'font-arabic', 'font-mono']) {
    assert.ok(type.includes(tokens[name]), `--${name} stack is printed exactly`)
  }
  for (const name of ['text-xs', 'text-sm', 'text-md', 'text-lg', 'text-xl', 'text-2xl', 'text-3xl', 'text-display']) {
    assert.ok(type.includes(`--${name}`), `--${name} is listed`)
    assert.ok(type.includes(tokens[name]), `--${name} value ${tokens[name]} is printed exactly`)
  }
})

test('the evidence statuses and markers are shown with their classes and words', () => {
  const colour = sectionHtml('colour')
  for (const [cls, label] of [
    ['tag--fact', 'Street fact'],
    ['tag--estimate', 'Estimate'],
    ['tag--observed', 'Observed'],
    ['tag--unknown', 'Unknown'],
    ['tag--unavailable', 'Unavailable'],
    ['tag--sim', 'Simulation'],
    ['tag--warn', 'Not verified'],
  ]) {
    assert.match(colour, new RegExp(`class="tag ${cls}">${label}</span>`), `${label} tag`)
  }
})

test('palette cards print the exact hex and role for the four brand colours', () => {
  const colour = sectionHtml('colour')
  for (const [name, hex, role] of [
    ['Obsidian', '#141414', 'Background'],
    ['Streetlight Amber', '#FFBC68', 'Accent'],
    ['White', '#FFFFFF', 'Primary text'],
    ['Urban Grey', '#696D71', 'Secondary map elements'],
  ]) {
    assert.ok(colour.includes(name), name)
    assert.ok(colour.includes(`>${hex}<`), `${hex} printed exactly`)
    assert.ok(colour.includes(`>${role}<`), role)
  }
  assert.match(colour, /Large text and graphics only, never small text/)
})

test('numbers from the unverified demo journey are not shown on the identity site', () => {
  for (const claim of [/\b38\s*min/i, /\b42\s*min/i, /\b83\s?%/, /\b37\s?%/, /\b58\s?%/, /Malaz Zoo/i, /Al Malaz Metro/i]) {
    assert.ok(!claim.test(allText), `identity site should not state ${claim}`)
  }
})

test('percentage claims about noise or crowds appear only as "not this" examples', () => {
  const withoutNotThis = html.replace(/<p class="pair__not">[\s\S]*?<\/p>/g, ' ')
  assert.ok(!/\b\d+\s?%\s+(less|fewer|quieter|calmer)/i.test(visibleText(withoutNotThis)))
})

// ---------------------------------------------------------------------------
// Names and wording
// ---------------------------------------------------------------------------

test('QuietMap appears only inside #story (and at least once there)', () => {
  const [a, b] = sectionRange('story')
  const hits = [...html.matchAll(/quiet\s?map/gi)].map((m) => m.index)
  assert.ok(hits.length >= 1, 'the story explains why the name changed')
  for (const at of hits) assert.ok(at > a && at < b, `QuietMap outside #story at offset ${at}`)
  for (const [name, text] of [['site.css', siteCss], ['site.js', siteJs]]) {
    assert.ok(!/quiet\s?map/i.test(text), `${name} must not mention the old name`)
  }
  for (const f of svgFiles) assert.ok(!/quiet\s?map/i.test(readFileSync(join(imgDir, f), 'utf8')), f)
})

const BANNED = [
  ['real-time', /real[\s-]?time/i],
  ['live (data, tracking, updates)', /\blive\b/i],
  ['verified safe / verified safety', /verified\s+safe/i],
  ['safe route', /\bsafe(?:st)?\s+routes?\b/i],
  ['decibel', /decibel/i],
  ['dB', /\bdB\b/],
  ['AI-powered', /\bAI[\s-]?powered/i],
  ['placeholder text', /lorem ipsum|\bTODO\b|\bFIXME\b/i],
]

/** Every GPS must sit in a "not GPS" style disclaimer: preceded by not / no / never / without. */
function gpsOutsideDisclaimers(text) {
  const bad = []
  for (const m of text.matchAll(/\bGPS\b/gi)) {
    const before = text.slice(Math.max(0, m.index - 14), m.index)
    if (!/\b(?:not|no|never|without)\s+$/i.test(before)) bad.push(text.slice(Math.max(0, m.index - 30), m.index + 10))
  }
  return bad
}

test('banned phrases are absent from everything a person reads or hears on the page', () => {
  for (const [label, re] of BANNED) {
    const m = allText.match(re)
    assert.ok(!m, `"${label}" found near: ${m && allText.slice(Math.max(0, m.index - 40), m.index + 40)}`)
  }
  assert.deepEqual(gpsOutsideDisclaimers(allText), [], 'GPS is only allowed in a "not GPS" disclaimer')
  assert.ok(/not GPS/i.test(allText), 'the simulation disclaimer is present')
})

test('banned phrases are also absent from site.js strings', () => {
  for (const [label, re] of BANNED) assert.ok(!re.test(siteJs), `"${label}" in site.js`)
  assert.deepEqual(gpsOutsideDisclaimers(siteJs), [])
})

test('copy rules: no comfort scores offered, no medical claims made as statements', () => {
  // These words may only appear in rules that forbid them (inside the Rules or Voice sections), never in the story.
  const outside = visibleText(sectionHtml('story'))
  for (const word of [/anxiety/i, /\bstress\b/i, /healing/i, /therapy/i, /\bcalm score/i, /comfort score/i]) {
    assert.ok(!word.test(outside), `${word} in the story`)
  }
})

// ---------------------------------------------------------------------------
// Palette discipline and the offline rule
// ---------------------------------------------------------------------------

const HEX = /(?<![\w&])#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![\w-])/g
const expandHex = (h) => '#' + (h.length === 3 ? [...h].map((c) => c + c).join('') : h).toLowerCase()
const hexesIn = (text) => [...text.matchAll(HEX)].map((m) => expandHex(m[1]))

const allowedHexes = new Set([...tokensCss.matchAll(/#([0-9a-fA-F]{6})\b/g)].map((m) => '#' + m[1].toLowerCase()))

test('the four brand hex values appear on the page, exactly', () => {
  const found = new Set(hexesIn(html))
  for (const hex of ['#141414', '#ffbc68', '#ffffff', '#696d71']) assert.ok(found.has(hex), `${hex} appears in index.html`)
})

test('palette discipline: every hex in index.html, site.css and the logo files comes from tokens.css', (t) => {
  const offenders = []
  const files = {
    'index.html': html,
    'assets/css/site.css': siteCss,
    ...Object.fromEntries(svgFiles.map((f) => [`assets/img/${f}`, readFileSync(join(imgDir, f), 'utf8')])),
  }
  for (const [name, text] of Object.entries(files)) {
    for (const hex of hexesIn(text)) if (!allowedHexes.has(hex)) offenders.push(`${name}: ${hex}`)
  }
  assert.deepEqual(offenders, [])

  // Informational only: base.css is not owned by the identity site, but it is worth knowing about.
  const outsideBase = [...new Set(hexesIn(baseCss).filter((h) => !allowedHexes.has(h)))]
  if (outsideBase.length) t.diagnostic(`base.css uses hex values that are not tokens: ${outsideBase.join(', ')}`)
})

test('every colour defined in tokens.css is documented on the page, so the palette section cannot fall behind', () => {
  const printed = new Set(hexesIn(visibleText(html)))
  const undocumented = [...allowedHexes].filter((hex) => !printed.has(hex))
  assert.deepEqual(undocumented, [], 'add these to the Colour section')
  assert.ok(allowedHexes.size >= 11, 'tokens.css has the four brand colours, the neutrals and the warning colour')
})

test('colours come from tokens only: no raw hex or colour functions in site.css, no gradients, no shadows', () => {
  assert.deepEqual(hexesIn(siteCss), [], 'site.css should reference tokens, not hex')
  for (const text of [siteCss, stripComments(html)]) {
    assert.ok(!/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix)\(/i.test(text), 'colour functions')
    assert.ok(!/gradient\(/i.test(text), 'gradients')
  }
  assert.ok(!/box-shadow|text-shadow|drop-shadow/i.test(siteCss), 'shadows and glows')
})

test('every var(--x) used resolves to tokens.css, site.css, or an inline custom property', () => {
  const defined = new Set()
  for (const m of tokensCss.matchAll(/--([\w-]+)\s*:/g)) defined.add(m[1])
  for (const m of siteCss.matchAll(/--([\w-]+)\s*:/g)) defined.add(m[1])
  for (const m of html.matchAll(/style="([^"]*)"/g)) for (const d of m[1].matchAll(/--([\w-]+)\s*:/g)) defined.add(d[1])
  const unknown = []
  for (const [name, text] of [['index.html', html], ['site.css', siteCss]]) {
    for (const m of text.matchAll(/var\(--([\w-]+)/g)) if (!defined.has(m[1])) unknown.push(`${name}: --${m[1]}`)
  }
  assert.deepEqual(unknown, [])
})

test('offline: nothing in the page, styles or script points at the internet', () => {
  assert.ok(!/https?:\/\//i.test(html), 'index.html contains no http(s) URL at all (inline svg needs no xmlns)')
  assert.ok(!/https?:\/\//i.test(siteCss), 'site.css')
  assert.ok(!/https?:\/\//i.test(siteJs), 'site.js')

  const attrs = [...stripComments(html).matchAll(/\b(?:src|href|srcset|action|poster|data|formaction|xlink:href)\s*=\s*["']([^"']*)["']/gi)].map((m) => m[1])
  assert.ok(attrs.length > 20)
  for (const value of attrs) {
    assert.ok(!/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(value), `network URL: ${value}`)
    assert.ok(!/^[a-z][a-z0-9+.-]*:/i.test(value), `scheme in URL: ${value}`)
  }
  for (const m of siteCss.matchAll(/url\(([^)]*)\)/g)) assert.ok(!/^["']?(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(m[1].trim()), `css url(${m[1]})`)
  assert.ok(!/@import|@font-face/i.test(siteCss), 'no @import and no @font-face')
  assert.ok(!/\.(?:woff2?|ttf|otf|eot)\b/i.test(html + siteCss), 'no font files')

  for (const f of svgFiles) {
    const svg = readFileSync(join(imgDir, f), 'utf8').replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, '')
    assert.ok(!/https?:\/\/|\bhref=|\bsrc=|url\(/i.test(svg), `${f} references nothing external`)
  }
})

test('browser code stays classic and offline: no modules, no network APIs, no randomness or clock', () => {
  assert.ok(!/type\s*=\s*["']module["']/i.test(html), 'type="module" in index.html')
  const scripts = [...html.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1])
  assert.deepEqual(scripts.map((s) => s.trim()), ['src="assets/js/site.js" defer'], 'one classic, deferred script')
  for (const [label, re] of [
    ['fetch(', /\bfetch\s*\(/],
    ['XMLHttpRequest', /XMLHttpRequest/],
    ['import(', /\bimport\s*\(/],
    ['import/export statement', /^\s*(?:import|export)\s/m],
    ['type="module"', /type\s*=\s*["']module["']/],
    ['WebSocket / EventSource / sendBeacon', /WebSocket|EventSource|sendBeacon/],
    ['service worker', /serviceWorker/],
    ['Math.random', /Math\.random/],
    ['Date', /\bDate\b/],
  ]) {
    assert.ok(!re.test(siteJs), `site.js must not use ${label}`)
  }
  assert.match(siteJs, /root\.Booma = root\.Booma \|\| \{\}|Booma = \(root\.Booma = root\.Booma \|\| \{\}\)/, 'attaches to window.Booma')
  assert.match(siteJs, /\(typeof globalThis !== 'undefined' \? globalThis : this\)/, 'UMD-lite wrapper')
})

test('relative references resolve to files that exist (the app is built elsewhere and only linked)', () => {
  const refs = new Set()
  for (const m of stripComments(html).matchAll(/\b(?:src|href)="([^"#][^"]*)"/g)) refs.add(m[1].split('#')[0].split('?')[0])
  assert.ok(refs.size >= 10)
  const missing = []
  for (const ref of refs) {
    if (ref === 'app/index.html') continue // owned by the app, linked from here
    assert.ok(!ref.startsWith('/') && !ref.includes('..'), `relative path only: ${ref}`)
    if (!existsSync(join(ROOT, normalize(ref)))) missing.push(ref)
  }
  assert.deepEqual(missing, [])
  // Every logo file the page names in text exists too.
  for (const m of html.matchAll(/<code>((?:assets\/img\/)?[\w-]+\.svg)<\/code>/g)) {
    const rel = m[1].includes('/') ? m[1] : `assets/img/${m[1]}`
    assert.ok(existsSync(join(ROOT, rel)), `${rel} named on the page`)
  }
})

// ---------------------------------------------------------------------------
// The stylesheet's own rules
// ---------------------------------------------------------------------------

test('squared corners: no border radius above 4px in site.css', () => {
  // [^;}] so a last declaration without a closing semicolon is still read.
  const radii = [...siteCss.matchAll(/border-radius\s*:\s*([^;}]+)/g)].map((m) => m[1].trim())
  assert.ok(radii.length >= 5, 'the stylesheet sets radii through tokens; the parser found them')
  for (const value of radii) {
    const ok = value === '0' || /^var\(--radius-[12]\)$/.test(value) || (/^([\d.]+)px$/.test(value) && parseFloat(value) <= 4)
    assert.ok(ok, `border-radius: ${value}`)
  }
  assert.match(tokensCss, /--radius-2:\s*4px/, 'the largest radius token is 4px')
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
test('motion and focus: animation only for visitors who allow it, one-shot, focus is never removed, reduced motion is honoured by the kernel', () => {
  const { used } = checkMotion(siteCss, 'site.css')
  assert.ok(used.length >= 3, 'the hero map sequence exists (alternatives, route, pin)')
  assert.ok(!/outline\s*:\s*(?:none|0)\b/.test(siteCss), 'site.css must not remove the focus outline')
  assert.match(baseCss, /prefers-reduced-motion:\s*reduce/)
  assert.match(baseCss, /:focus-visible\s*\{[^}]*outline:\s*var\(--focus-ring\)/)
})

test('type: site.css uses the font tokens, never a hard-coded family', () => {
  const declarations = [...siteCss.matchAll(/(?:^|[;{\s])font(?:-family)?\s*:\s*([^;}]+)/g)]
  assert.ok(declarations.length >= 40, 'the parser found the font declarations')
  for (const m of declarations) {
    assert.ok(/var\(--font-/.test(m[1]), `font declaration should use a --font-* token: ${m[0].trim()}`)
  }
})

test('layout: a 12 column grid, a container with a max width, and breakpoints for tablet and desktop', () => {
  assert.match(siteCss, /repeat\(12,\s*minmax\(0,\s*1fr\)\)/)
  assert.match(siteCss, /width:\s*min\(100%\s*-\s*2\s*\*\s*var\(--gutter\),\s*var\(--page-max\)\)/)
  assert.match(siteCss, /@media \(min-width: 48rem\)/)
  assert.match(siteCss, /@media \(min-width: 56rem\)/)
  assert.match(siteCss, /--target-min/, 'uses the 44px target token')
})

// ---------------------------------------------------------------------------
// The logo files, and the page's claims about them
// ---------------------------------------------------------------------------

const pathOf = (rel) => read(rel).match(/\bd="([^"]+)"/)[1]
const MARK_PATH = pathOf('assets/img/booma-mark.svg')
const ICON_PATH = pathOf('assets/img/booma-icon.svg')

test('logo files: every cut shares one geometry and differs only by fill', () => {
  for (const [file, fill] of [
    ['booma-mark.svg', '#ffbc68'],
    ['booma-mark-white.svg', '#ffffff'],
    ['booma-mark-obsidian.svg', '#141414'],
  ]) {
    const svg = read(`assets/img/${file}`)
    assert.equal(pathOf(`assets/img/${file}`), MARK_PATH, `${file} geometry`)
    assert.ok(svg.includes(`fill="${fill}"`), `${file} fill ${fill}`)
    assert.ok(svg.includes('fill-rule="evenodd"'), `${file} uses true cut-outs`)
    assert.match(svg, /viewBox="0 0 64 64"/)
  }
  for (const [file, fill] of [
    ['booma-icon.svg', '#ffbc68'],
    ['booma-icon-white.svg', '#ffffff'],
    ['booma-icon-obsidian.svg', '#141414'],
  ]) {
    const svg = read(`assets/img/${file}`)
    assert.equal(pathOf(`assets/img/${file}`), ICON_PATH, `${file} geometry`)
    assert.ok(svg.includes(`fill="${fill}"`), `${file} fill ${fill}`)
  }
  // The icon cut keeps the silhouette and every shape of the full mark (eye rings, pupils, beak) but draws the rings
  // heavier. An earlier cut dropped the pupils and read as a skull at 16-32 px, so the pupils must stay.
  assert.equal(ICON_PATH.split('Z')[0], MARK_PATH.split('Z')[0], 'same silhouette')
  assert.equal(ICON_PATH.split('Z').length, MARK_PATH.split('Z').length, 'same shapes: silhouette, 2 rings, 2 pupils, beak')
  // A circle subpath starts "M x y a r r 0 1 0 ..." (its second arc has no M), so this counts circles, not arcs.
  const radii = (path) => [...path.matchAll(/M[\d.]+ [\d.]+a([\d.]+) \1 0 1 0/g)].map((m) => +m[1])
  assert.ok(Math.max(...radii(ICON_PATH)) > Math.max(...radii(MARK_PATH)), 'heavier eye rings than the full mark')
  assert.equal(radii(ICON_PATH).length, 4, 'two rings and two pupils')
})

test('the favicon still uses the icon cut on an obsidian tile', () => {
  const fav = read('assets/img/favicon.svg')
  assert.ok(fav.includes('fill="#141414"') && fav.includes('fill="#ffbc68"'))
  assert.ok(fav.includes(ICON_PATH), 'favicon draws the icon cut')
})

test('the inline sprite draws exactly the same paths as the logo files', () => {
  const mark = html.match(/<symbol id="owl-mark"[\s\S]*?\bd="([^"]+)"/)[1]
  const icon = html.match(/<symbol id="owl-icon"[\s\S]*?\bd="([^"]+)"/)[1]
  assert.equal(mark, MARK_PATH)
  assert.equal(icon, ICON_PATH)
})

test('the construction drawing and its legend are read from the real geometry', () => {
  const silhouette = MARK_PATH.split('Z')[0] + 'Z'
  assert.ok(html.includes(`d="${silhouette}"`), 'construction draws the real silhouette')

  // Eye rings and pupils: "M14.2 28a7.8 7.8 0 1 0 15.6 0..." is a circle of radius 7.8 centred at x = 14.2 + 7.8.
  const circles = [...MARK_PATH.matchAll(/M([\d.]+) ([\d.]+)a([\d.]+) \3 0 1 0 [\d.]+ 0/g)].map((m) => ({
    cx: +(+m[1] + +m[3]).toFixed(2),
    cy: +m[2],
    r: +m[3],
  }))
  const rings = circles.filter((c) => c.r > 5)
  const pupils = circles.filter((c) => c.r < 5)
  assert.equal(rings.length, 2)
  assert.equal(pupils.length, 2)
  for (const c of circles) assert.ok(html.includes(`cx="${c.cx}" cy="${c.cy}" r="${c.r}"`), `circle ${JSON.stringify(c)} is drawn`)

  const beak = 'M32 31L34.7 35.8L32 41L29.3 35.8Z'
  assert.ok(MARK_PATH.includes(beak) && html.includes(beak), 'beak diamond')

  // Silhouette extents from the path numbers.
  const nums = silhouette.match(/-?\d+(?:\.\d+)?/g).map(Number)
  const xs = nums.filter((_, i) => i % 2 === 0)
  const ys = nums.filter((_, i) => i % 2 === 1)
  const width = Math.max(...xs) - Math.min(...xs)
  const height = Math.max(...ys) - Math.min(...ys)

  const legend = sectionHtml('logo')
  const text = {
    silhouette: `${width} wide by ${height} tall`,
    rings: `${+(rings[0].r * 2).toFixed(2)} across, centres ${rings[1].cx - rings[0].cx} apart`,
    pupils: `${+(pupils[0].r * 2).toFixed(2)} across`,
    beak: `${+(34.7 - 29.3).toFixed(2)} wide by ${41 - 31} tall`,
  }
  for (const [what, sentence] of Object.entries(text)) assert.ok(legend.includes(sentence), `legend says ${what}: "${sentence}"`)
  assert.ok(legend.includes('x is the diameter of one eye ring'), 'clear space is one eye diameter')
})

test('logo section covers colourways, sizes, lockups, clear space, symbolism and misuse', () => {
  const logo = sectionHtml('logo')
  for (const phrase of [
    'Amber on obsidian',
    'White on obsidian',
    'Obsidian on amber',
    'Obsidian on white',
    'Horizontal lockup',
    'Stacked lockup',
    'Clear space',
    'Full mark',
    'Icon cut',
    'No ears',
    'No bat wings',
    'No angled, aggressive brows',
    'No stretching',
    'No tilting',
    'No white on amber',
    'No cat-like features',
    'No cute-mascot treatment',
    'No gradients',
    'No recolouring outside the palette',
  ]) {
    assert.ok(logo.toLowerCase().includes(phrase.toLowerCase()), phrase)
  }
  for (const size of [16, 24, 32, 48, 64, 128]) {
    assert.match(logo, new RegExp(`<img src="assets/img/booma-(?:icon|mark)\\.svg" width="${size}" height="${size}"`), `${size}px render`)
  }
  // Icon cut from 16 to 32, full mark from 48.
  for (const size of [16, 24, 32]) assert.match(logo, new RegExp(`booma-icon\\.svg" width="${size}"`))
  for (const size of [48, 64, 128]) assert.match(logo, new RegExp(`booma-mark\\.svg" width="${size}"`))
})

test('rules section: Visual, Product and Content, each with a Do list and a Don’t list', () => {
  const rules = sectionHtml('rules')
  for (const group of ['Visual', 'Product', 'Content']) assert.ok(rules.includes(`>${group}</span>`), group)
  assert.equal((rules.match(/rules__head--do"/g) || []).length, 3)
  assert.equal((rules.match(/rules__head--dont"/g) || []).length, 3)
  assert.equal((rules.match(/<ul class="rule-list"/g) || []).length, 6)
  assert.match(rules, /Use amber only for the selected route and the primary action, with dark text on it/)
  assert.match(rules, /Use leaf motifs, gradients, rounded wellness cards or distracting animation/)
  assert.match(rules, /Treat unknown as unknown/)
  assert.match(rules, /Say “Three routes” only when three distinct routes exist/)
})

// ---------------------------------------------------------------------------
// Progressive enhancement
// ---------------------------------------------------------------------------

test('JavaScript only enhances: copy buttons, current-section mark, font note; the markup stands alone', () => {
  assert.match(siteJs, /data-copy/)
  assert.match(siteJs, /IntersectionObserver/)
  assert.match(siteJs, /aria-current/)
  assert.match(siteJs, /data-font-check/)
  // The copy buttons are created by the script, so no dead button exists when JavaScript is off.
  assert.ok(!/<button\b/.test(html), 'index.html has no static buttons')
  // Every hex a script would copy is also printed as text.
  for (const m of html.matchAll(/data-copy="(#[0-9A-Fa-f]{6})"[^>]*>([^<]*)</g)) assert.equal(m[2], m[1], 'copied value is the visible value')
  // One copy value per distinct colour in tokens.css: the 4 brand colours, 6 neutrals, the amber hover tint and the
  // warning colour (--booma-line-strong repeats Urban Grey and --booma-line-control repeats Street major, so they add none).
  const copyValues = new Set([...html.matchAll(/data-copy="(#[0-9A-Fa-f]{6})"/g)].map((m) => m[1].toLowerCase()))
  assert.deepEqual([...copyValues].sort(), [...allowedHexes].sort(), 'a copy value for every distinct token colour')
})
