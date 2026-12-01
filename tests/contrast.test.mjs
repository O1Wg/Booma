/*
 * Colour and contrast tests for the Booma identity (palette #252, Urban Brutalism 02).
 *
 * What is proven here:
 *   1. tokens.css holds the four exact brand hex values from the brief.
 *   2. The WCAG 2.x ratios quoted on the identity site and in tokens.css are the real, computed ones.
 *   3. Every text-bearing colour pairing that base.css and site.css use meets AA (4.5:1), with ONE documented
 *      exception family: Urban Grey is not suitable for small text on obsidian (it only reaches 3.53:1) and the CSS
 *      must keep it to large type and graphics.
 *   4. The contrast table printed in index.html matches the computed values, row by row.
 *
 * Node built-ins only. Run with: node --test
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')

// ---------------------------------------------------------------------------
// WCAG 2.x relative luminance and contrast ratio
// ---------------------------------------------------------------------------

function expandHex(hex) {
  const h = hex.trim().toLowerCase()
  if (/^#[0-9a-f]{3}$/.test(h)) return '#' + [...h.slice(1)].map((c) => c + c).join('')
  if (/^#[0-9a-f]{6}$/.test(h)) return h
  throw new Error(`Not a 3 or 6 digit hex colour: ${hex}`)
}

function channel(value) {
  const s = value / 255
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
}

function luminance(hex) {
  const n = parseInt(expandHex(hex).slice(1), 16)
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
}

function ratio(a, b) {
  const la = luminance(a)
  const lb = luminance(b)
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la]
  return (hi + 0.05) / (lo + 0.05)
}

const round2 = (n) => n.toFixed(2)

/** WCAG level for a ratio, as the identity site prints it. */
function levelOf(r) {
  if (r >= 7) return 'aaa'
  if (r >= 4.5) return 'aa'
  if (r >= 3) return 'large'
  return 'fail'
}

// ---------------------------------------------------------------------------
// tokens.css and CSS parsing (just enough for these checks)
// ---------------------------------------------------------------------------

const tokensCss = read('assets/css/tokens.css')

/** { 'booma-obsidian': '#141414', ... } for every custom property whose value is a 6 digit hex. */
const colours = {}
for (const m of tokensCss.matchAll(/--([\w-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) colours[m[1]] = m[2].toLowerCase()
const tokenValues = {}
for (const m of tokensCss.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) tokenValues[m[1]] = m[2].trim()

const C = {
  obsidian: colours['booma-obsidian'],
  amber: colours['booma-amber'],
  white: colours['booma-white'],
  grey: colours['booma-grey'],
  surface: colours['booma-surface'],
  surface2: colours['booma-surface-2'],
  mist: colours['booma-mist'],
  mistDim: colours['booma-mist-dim'],
  line: colours['booma-line'],
  lineStrong: colours['booma-line-strong'],
  street: colours['booma-street-major'],
  warn: colours['booma-warn'],
}

/** Flat list of { selector, props: Map } from a stylesheet. @media blocks are flattened. */
function parseCss(text) {
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = []
  for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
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

/** A colour value as a lower-case hex, or null when it is not a plain token or hex (transparent, var(--sw), ...). */
function resolveColour(value) {
  if (!value) return null
  const v = value.trim()
  const m = v.match(/^var\(--([\w-]+)\)$/)
  if (m) return colours[m[1]] ?? null
  if (/^#[0-9a-fA-F]{6}$/.test(v)) return v.toLowerCase()
  return null
}

/** The colour-token name behind a var(--x), or null for anything else (var(--ink), var(--sw) are per-element). */
const tokenNameOf = (value) => {
  const name = (value.trim().match(/^var\(--([\w-]+)\)$/) || [])[1]
  return name && name in colours ? name : null
}

const baseRules = parseCss(read('assets/css/base.css'))
const siteRules = parseCss(read('assets/css/site.css'))
const allRules = [...baseRules, ...siteRules]

// ---------------------------------------------------------------------------
// 1. The brand hex values
// ---------------------------------------------------------------------------

test('tokens.css holds the four exact brand hex values from the brief', () => {
  assert.equal(C.obsidian, '#141414', 'Obsidian background')
  assert.equal(C.amber, '#ffbc68', 'Streetlight Amber accent')
  assert.equal(C.white, '#ffffff', 'Primary text')
  assert.equal(C.grey, '#696d71', 'Urban Grey secondary map elements')
})

test('the master brief lists the same four hex values (source of truth)', (t) => {
  const briefPath = join(ROOT, 'docs', 'BOOMA_MASTER_BRIEF.md')
  if (!existsSync(briefPath)) return t.skip('brief not present')
  const brief = readFileSync(briefPath, 'utf8').toLowerCase()
  for (const hex of ['#141414', '#ffbc68', '#ffffff', '#696d71']) {
    assert.ok(brief.includes(hex), `brief should list ${hex}`)
  }
})

// ---------------------------------------------------------------------------
// 2. The WCAG implementation and the documented ratios
// ---------------------------------------------------------------------------

test('contrast implementation matches known WCAG values', () => {
  assert.equal(round2(ratio('#000000', '#ffffff')), '21.00')
  assert.equal(round2(ratio('#777777', '#777777')), '1.00')
  assert.equal(round2(ratio('#fff', '#000')), '21.00', '3 digit shorthand is expanded')
  assert.equal(ratio(C.white, C.obsidian), ratio(C.obsidian, C.white), 'order does not matter')
})

const DOCUMENTED = [
  // [foreground, background, expected ratio to 2 dp, label]
  [C.white, C.obsidian, '18.42', 'white on obsidian'],
  [C.amber, C.obsidian, '11.09', 'amber on obsidian'],
  [C.obsidian, C.amber, '11.09', 'obsidian on amber (dark text on amber)'],
  [C.grey, C.obsidian, '3.53', 'grey on obsidian'],
  [C.white, C.grey, '5.22', 'white on grey'],
  [C.amber, C.grey, '3.14', 'amber on grey'],
  [C.white, C.amber, '1.66', 'white on amber'],
  [C.mist, C.obsidian, '9.23', 'mist on obsidian'],
  [C.mistDim, C.obsidian, '6.83', 'mist-dim on obsidian'],
  [C.warn, C.obsidian, '7.25', 'warning coral on obsidian'],
]

for (const [fg, bg, expected, label] of DOCUMENTED) {
  test(`documented ratio: ${label} is ${expected}:1`, () => {
    assert.equal(round2(ratio(fg, bg)), expected)
  })
}

test('ratios quoted in tokens.css comments are the computed ones', () => {
  const quoted = [
    [C.mist, C.surface2, '7.78'],
    [C.mistDim, C.surface2, '5.76'],
    [C.street, C.obsidian, '5.58'],
    [C.mist, C.obsidian, '9.23'],
    [C.mistDim, C.obsidian, '6.83'],
    [C.warn, C.obsidian, '7.25'],
    [C.line, C.obsidian, '2.20'],
  ]
  for (const [fg, bg, expected] of quoted) {
    assert.equal(round2(ratio(fg, bg)), expected)
    // tokens.css writes 2.2:1 for the line colour and two decimals everywhere else.
    const printed = expected === '2.20' ? '2.2:1' : `${expected}:1`
    assert.ok(tokensCss.includes(printed), `tokens.css should mention ${printed}`)
  }
})

test('grey on obsidian is NOT suitable for small text (3:1 <= ratio < 4.5:1)', () => {
  const r = ratio(C.grey, C.obsidian)
  assert.ok(r >= 3 && r < 4.5, `expected 3 <= ${r} < 4.5`)
  assert.equal(levelOf(r), 'large', 'large text and graphics only')
})

test('white on amber fails every threshold: it must never be used', () => {
  assert.ok(ratio(C.white, C.amber) < 3)
})

test('amber on grey reaches 3:1 for graphics only, not for small text', () => {
  const r = ratio(C.amber, C.grey)
  assert.ok(r >= 3 && r < 4.5)
})

test('graphics and meaningful borders reach 3:1 on the backgrounds they sit on', () => {
  const graphics = [
    [C.grey, C.obsidian, 'map streets and rules on obsidian'],
    [C.lineStrong, C.obsidian, 'borders that carry meaning on obsidian'],
    [C.grey, C.surface, 'borders on raised panels'],
    [C.street, C.obsidian, 'main roads on the map'],
    [C.amber, C.obsidian, 'selected route on obsidian'],
    [C.amber, C.grey, 'selected route over grey streets'],
    [C.white, C.obsidian, 'unselected route lines on obsidian'],
    [C.warn, C.obsidian, 'warning icon on obsidian'],
  ]
  for (const [fg, bg, label] of graphics) {
    assert.ok(ratio(fg, bg) >= 3, `${label}: ${round2(ratio(fg, bg))}:1 should reach 3:1`)
  }
})

test('decorative hairlines stay decorative: --booma-line is below 3:1, so it is never the only cue', () => {
  assert.ok(ratio(C.line, C.obsidian) < 3)
  // The one place a grey border would drop below 3:1 is on surface-2 (2.98:1). Keep meaningful borders off it.
  assert.ok(ratio(C.grey, C.surface2) < 3)
})

// ---------------------------------------------------------------------------
// 3. Every text-bearing pairing the CSS uses
// ---------------------------------------------------------------------------

/**
 * Text colours the stylesheets may use, and every background each one is allowed to sit on. A new text colour, or a
 * new background for an existing one, has to be declared here, which is what puts it under this test.
 */
const TEXT_ON = {
  'booma-white': ['obsidian', 'surface', 'surface2', 'grey'],
  'booma-mist': ['obsidian', 'surface', 'surface2'],
  'booma-mist-dim': ['obsidian', 'surface', 'surface2'],
  'booma-amber': ['obsidian', 'surface', 'surface2'],
  'booma-warn': ['obsidian', 'surface', 'surface2'],
  'booma-obsidian': ['amber', 'white'],
}

/**
 * Rules whose `color` only drives the fill of an inline svg (currentColor) or an icon, not text. They are graphics:
 * no text sits in them. Listed so that nothing else slips through unaudited.
 */
const GRAPHIC_COLOUR_RULES = new Set([
  '.brand__mark',
  '.mark-panel__mark',
  '.lockup__mark',
  '.cs-mark',
  '.dg-fill', // decorative drawing fill; its outline is drawn in white
  '.map__pin-owl',
  '.misuse__art',
  '.misuse__art--amber', // the forbidden pairing, shown on purpose as a graphic, aria-hidden, no text inside
  '.ico--check',
  '.ico--cross',
  '.ico--cross-plain',
])

/** Large type that is allowed to use Urban Grey: selector -> the size token it must use. */
const GREY_TEXT_ALLOWED = { '.section__no': ['text-3xl', 'text-display'] }

/** A rule counts as a graphic when every selector in its list is in GRAPHIC_COLOUR_RULES. */
const isGraphicRule = (rule) =>
  rule.selector
    .split(',')
    .map((s) => s.trim())
    .every((s) => GRAPHIC_COLOUR_RULES.has(s))

function pxOf(value) {
  const first = value.startsWith('clamp(') ? value.slice(6).split(',')[0].trim() : value.trim()
  const rem = first.match(/^([\d.]+)rem$/)
  if (rem) return parseFloat(rem[1]) * 16
  const px = first.match(/^([\d.]+)px$/)
  return px ? parseFloat(px[1]) : NaN
}

test('the CSS parser finds the rules it is meant to audit (not vacuous)', () => {
  const withBoth = allRules.filter((r) => r.props.has('color') && (r.props.has('background') || r.props.has('background-color')))
  assert.ok(withBoth.length >= 8, `expected several rules that set colour and background, found ${withBoth.length}`)
  assert.ok(allRules.some((r) => r.selector === '.btn--primary'), 'base.css .btn--primary is parsed')
  assert.ok(allRules.some((r) => r.selector === '.section__no'), 'site.css .section__no is parsed')
})

test('every rule that sets both text and background colour meets AA (4.5:1)', () => {
  const failures = []
  let checked = 0
  for (const rule of allRules) {
    if (isGraphicRule(rule)) continue
    const fg = resolveColour(rule.props.get('color'))
    const bg = resolveColour(rule.props.get('background') ?? rule.props.get('background-color'))
    if (!fg || !bg) continue
    checked++
    const r = ratio(fg, bg)
    if (r < 4.5) failures.push(`${rule.selector}: ${fg} on ${bg} is ${round2(r)}:1`)
  }
  assert.ok(checked >= 8, `expected to check several pairings, checked ${checked}`)
  assert.deepEqual(failures, [])
})

test('the primary button keeps dark text on amber in rest and hover states', () => {
  const rest = allRules.find((r) => r.selector === '.btn--primary')
  const hover = allRules.find((r) => r.selector === '.btn--primary:hover')
  for (const rule of [rest, hover]) {
    assert.ok(rule, 'rule exists')
    assert.equal(resolveColour(rule.props.get('color')), C.obsidian, `${rule.selector} text is obsidian`)
    const bg = resolveColour(rule.props.get('background'))
    assert.ok(ratio(C.obsidian, bg) >= 4.5, `${rule.selector}: ${round2(ratio(C.obsidian, bg))}:1`)
  }
})

test('every text colour in base.css and site.css is declared, and passes AA on each background it may sit on', () => {
  const undeclared = []
  const failures = []
  const seen = new Set()
  for (const rule of allRules) {
    if (isGraphicRule(rule)) continue
    const raw = rule.props.get('color')
    if (!raw) continue
    const name = tokenNameOf(raw)
    if (!name) continue // transparent, currentColor, var(--ink) ...
    if (name === 'booma-grey') continue // audited separately, below
    seen.add(name)
    if (!TEXT_ON[name]) undeclared.push(`${rule.selector} uses ${name}: add it to TEXT_ON so its pairings are tested`)
  }
  for (const name of seen) {
    for (const bgName of TEXT_ON[name] || []) {
      const r = ratio(colours[name], C[bgName])
      if (r < 4.5) failures.push(`${name} on ${bgName}: ${round2(r)}:1`)
    }
  }
  assert.deepEqual(undeclared, [])
  assert.deepEqual(failures, [])
  assert.ok(seen.size >= 5, `expected several text colours in use, found ${[...seen].join(', ')}`)
})

test('Urban Grey is used as a text colour only for large type', () => {
  const offenders = []
  for (const rule of allRules) {
    const name = tokenNameOf(rule.props.get('color') ?? '')
    if (name !== 'booma-grey' || isGraphicRule(rule)) continue
    const allowedSizes = GREY_TEXT_ALLOWED[rule.selector]
    if (!allowedSizes) {
      offenders.push(`${rule.selector}: grey text is not allowed here (3.53:1 is for large type only)`)
      continue
    }
    const font = rule.props.get('font') || ''
    const size = allowedSizes.find((s) => font.includes(`--${s}`))
    if (!size) {
      offenders.push(`${rule.selector}: grey text must use ${allowedSizes.join(' or ')}`)
      continue
    }
    const px = pxOf(tokenValues[size])
    if (!(px >= 24)) offenders.push(`${rule.selector}: ${size} starts at ${px}px, large text needs 24px or more`)
  }
  assert.deepEqual(offenders, [])
})

test('Urban Grey is never a text colour in the identity markup either (no inline colour styles)', () => {
  const html = read('index.html')
  assert.ok(!/style="[^"]*\bcolor\s*:/i.test(html), 'inline style attributes must not set text colour')
})

// ---------------------------------------------------------------------------
// 4. The contrast table printed on the identity site
// ---------------------------------------------------------------------------

test('index.html contrast table: every row matches the computed ratio and level', () => {
  const html = read('index.html')
  const rows = [
    ...html.matchAll(
      /<tr\b[^>]*data-fg="(#[0-9a-f]{6})"[^>]*data-bg="(#[0-9a-f]{6})"[^>]*data-ratio="([\d.]+)"[^>]*data-level="(\w+)"[^>]*>([\s\S]*?)<\/tr>/g
    ),
  ]
  assert.equal(rows.length, 10, 'ten pairings are listed')

  const words = { aaa: 'AAA', aa: 'AA', large: 'Large text and graphics only', fail: 'Fails' }
  const listed = new Set()
  for (const [, fg, bg, printedRatio, level, body] of rows) {
    const r = ratio(fg, bg)
    assert.equal(round2(r), printedRatio, `${fg} on ${bg}`)
    assert.equal(levelOf(r), level, `level of ${fg} on ${bg}`)
    const text = body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    assert.ok(text.includes(`${printedRatio}:1`), `row text shows ${printedRatio}:1`)
    assert.ok(text.includes(words[level]), `row text shows "${words[level]}"`)
    listed.add(`${fg}|${bg}|${printedRatio}`)
  }
  for (const [fg, bg, expected] of DOCUMENTED) {
    assert.ok(listed.has(`${fg}|${bg}|${expected}`), `table lists ${fg} on ${bg} at ${expected}:1`)
  }
})

test('index.html prints RGB values that match each brand hex', () => {
  const html = read('index.html')
  for (const hex of [C.obsidian, C.amber, C.white, C.grey]) {
    const n = parseInt(hex.slice(1), 16)
    const rgb = `RGB ${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`
    assert.ok(html.includes(rgb), `index.html should print "${rgb}" for ${hex}`)
  }
})
