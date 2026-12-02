#!/usr/bin/env node
/**
 * Records the README demo GIFs by driving the REAL pages in a headless Chrome and encoding the screenshots with
 * scripts/lib/gif.mjs (no dependencies, no network, nothing leaves this machine).
 *
 *   node scripts/make-demo-gif.mjs            -> docs/demo.gif (the app) and docs/identity.gif (the identity site)
 *   node scripts/make-demo-gif.mjs app        -> only docs/demo.gif
 *   node scripts/make-demo-gif.mjs identity   -> only docs/identity.gif
 *
 * Needs Chrome or Edge. If it is not in a standard place: $env:CHROME = "C:\path\to\chrome.exe".
 *
 * What the app GIF shows is a real run of the real app: the demo journey, two preferences, the three routes, choosing a route that is
 * NOT the recommended one, a map layer (an estimate), the simulated walk at 4x (the marker is simulated, not GPS), the arrival and
 * the optional feedback. Nothing is mocked. It uses a fresh browser profile, so no feedback or session from your own browser is involved.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildPalette, decodePng, encodeGif, quantize, toFrames } from './lib/gif.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 5801
const VIEW = { width: 1120, height: 700 } // CSS pixels: wide enough for the two-column layout
const SCALE = 0.7 // screenshot pixels per CSS pixel: 784 x 490, small enough for a README, big enough to read
const BRAND = [[20, 20, 20], [255, 188, 104], [255, 255, 255], [105, 109, 113]] // obsidian, amber, white, grey: kept exact in the palette

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function findChrome() {
  const candidates = [
    process.env.CHROME,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean)
  const found = candidates.find((c) => existsSync(c))
  if (!found) throw new Error('Chrome or Edge not found. Set CHROME to its path.')
  return found
}

function killTree(child) {
  if (!child || child.killed) return
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  else child.kill('SIGKILL')
}

/* ---------------------------------------------------------------- a minimal DevTools protocol client */

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    let id = 0
    const pending = new Map()
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data)
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id)
        pending.delete(msg.id)
        if (msg.error) rej(new Error(`${msg.error.message}`))
        else res(msg.result)
      }
    }
    ws.onerror = () => reject(new Error('could not connect to the browser'))
    ws.onopen = () =>
      resolve({
        send: (method, params = {}) =>
          new Promise((res, rej) => {
            const n = ++id
            pending.set(n, { res, rej })
            ws.send(JSON.stringify({ id: n, method, params }))
          }),
        close: () => ws.close(),
      })
  })
}

async function waitFor(fn, what, ms = 20000) {
  const t0 = Date.now()
  for (;;) {
    try {
      const v = await fn()
      if (v) return v
    } catch {
      /* not ready yet */
    }
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`)
    await sleep(150)
  }
}

/* ---------------------------------------------------------------- the recorder */

function makeRecorder(cdp) {
  const shots = []
  const evalJs = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(`page script failed: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`)
    return r.result.value
  }
  return {
    shots,
    evalJs,
    async goto(url, selector) {
      await cdp.send('Page.navigate', { url })
      await waitFor(() => evalJs(`!!document.querySelector(${JSON.stringify(selector)})`), selector)
      await sleep(450) // the screen's short fade-in
    },
    /** Click with JS (the page's own handlers run exactly as for a real click). */
    async click(selector) {
      const ok = await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true })()`)
      if (!ok) throw new Error(`nothing to click: ${selector}`)
    },
    async clickText(selector, text) {
      const ok = await evalJs(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.trim().startsWith(${JSON.stringify(text)})); if (!el) return false; el.click(); return true })()`)
      if (!ok) throw new Error(`nothing to click: ${selector} "${text}"`)
    },
    /** One frame. holdMs is how long a viewer sees it (the real time spent is not part of the GIF). */
    async shot(holdMs) {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
      shots.push({ png: decodePng(Buffer.from(data, 'base64')), delayMs: holdMs, t: performance.now() })
    },
    /** Film in real time until `done()` is true (or `maxMs`), so motion in the page plays back at its real speed. */
    async film(done, maxMs, endHoldMs) {
      const start = performance.now()
      let prev = null
      for (;;) {
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
        const t = performance.now()
        if (prev) prev.delayMs = Math.min(400, Math.max(40, t - prev.t))
        prev = { png: decodePng(Buffer.from(data, 'base64')), delayMs: 120, t }
        shots.push(prev)
        if ((await done()) || t - start > maxMs) break
        await sleep(45)
      }
      prev.delayMs = endHoldMs
    },
  }
}

/* ---------------------------------------------------------------- scenes */

async function sceneApp(r, base) {
  await r.goto(`${base}/app/`, 'h1') // Welcome
  await r.shot(1200)
  await r.click('a[href="#/plan"]') // Plan: the five places on the offline map
  await sleep(550)
  await r.shot(1100)
  await r.clickText('button', 'Use the demo journey') // Al Malaz Metro Station to Malaz Zoo
  await sleep(550)
  await r.shot(700) // Preferences, nothing on
  await r.evalJs(`document.querySelectorAll('input[role=switch]')[0].click()`)
  await sleep(250)
  await r.shot(450)
  await r.evalJs(`document.querySelectorAll('input[role=switch]')[1].click()`)
  await sleep(250)
  await r.shot(800)
  await r.click('a[href="#/compare"]') // Compare: three routes, Quietest recommended and pre-selected
  await sleep(900)
  await r.shot(2000)
  await r.click('.route-card[data-role="fastest"] .route-card__label') // the person chooses a different route
  await sleep(450)
  await r.shot(1300)
  await r.evalJs(`document.querySelector('details.layers').open = true`) // a layer: an ESTIMATE, with its legend
  await sleep(250)
  await r.click('input[name="layer"][value="noise"]')
  await sleep(700)
  await r.shot(1500)
  await r.click('input[name="layer"][value="none"]')
  await r.click('.route-card[data-role="quietest"] .route-card__label')
  await sleep(500)
  await r.shot(700)
  await r.clickText('button', 'Walk this route') // the simulated walk
  await sleep(700)
  await r.shot(700)
  await r.click('button.speed__btn[data-speed="4"]')
  await r.film(() => r.evalJs(`!document.querySelector('.walkbar__arrived').hidden`), 25000, 1000)
  await r.click('#walk-summary')
  await sleep(550)
  await r.shot(1500) // Journey complete.
  await r.evalJs(`document.querySelector('.screen:not([hidden])').scrollTo(0, 99999)`)
  await sleep(350)
  await r.shot(900)
  await r.evalJs(`document.querySelector('input[name="fb-expectation"][value="partly"]').click()`)
  await r.evalJs(`document.querySelector('input[name="fb-again"][value="unsure"]').click()`)
  await sleep(350)
  await r.shot(2000) // the optional feedback, saved on this device only
}

async function sceneIdentity(r, base) {
  await r.goto(`${base}/`, 'h1')
  // the hero map draws itself: film it in real time while it plays (about 3 s)
  const t0 = performance.now()
  await r.film(async () => performance.now() - t0 > 3400, 5000, 1400)
  for (const id of ['logo', 'colour', 'type', 'voice']) {
    await r.evalJs(`document.querySelector('#${id}').scrollIntoView({ behavior: 'instant', block: 'start' })`)
    await sleep(350)
    await r.shot(1800)
  }
}

/* ---------------------------------------------------------------- encode and write */

function writeGif(shots, outPath) {
  const { width, height } = shots[0].png
  for (const s of shots) if (s.png.width !== width || s.png.height !== height) throw new Error('frames differ in size')
  const palette = buildPalette(shots.map((s) => s.png.rgba), { fixed: BRAND })
  const cache = new Map()
  const indexed = shots.map((s) => ({ indices: quantize(s.png.rgba, palette, cache), delay: Math.max(2, Math.round(s.delayMs / 10)) }))
  const frames = toFrames(indexed, width, height)
  const gif = encodeGif({ width, height, palette, frames, loop: 0 })
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, gif)
  const seconds = frames.reduce((s, f) => s + f.delay, 0) / 100
  console.log(`${outPath}: ${width}x${height}, ${shots.length} screenshots -> ${frames.length} frames, ${seconds.toFixed(1)} s, ${(gif.length / 1024).toFixed(0)} KB`)
}

async function main() {
  const wanted = process.argv.slice(2)
  const scenes = { app: ['docs/demo.gif', sceneApp], identity: ['docs/identity.gif', sceneIdentity] }
  const names = wanted.length ? wanted : Object.keys(scenes)
  for (const n of names) if (!scenes[n]) throw new Error(`unknown scene "${n}" (app, identity)`)

  const server = spawn(process.execPath, [join(ROOT, 'scripts', 'serve.mjs')], { env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' }, stdio: 'ignore' })
  const profile = mkdtempSync(join(tmpdir(), 'booma-gif-'))
  const chrome = spawn(
    findChrome(),
    // port 0: Chrome picks a free port itself (a fixed one can fall in a range Windows reserves) and writes it to DevToolsActivePort
    ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
    { stdio: 'ignore' },
  )
  let cdp = null
  try {
    await waitFor(async () => (await fetch(`http://127.0.0.1:${PORT}/`)).ok, 'the local server')
    const debugPort = await waitFor(() => {
      const file = join(profile, 'DevToolsActivePort')
      return existsSync(file) ? Number(readFileSync(file, 'utf8').split(/\r?\n/)[0]) : 0
    }, 'the browser (DevToolsActivePort)')
    await waitFor(async () => (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok, 'the browser')
    const page = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find((t) => t.type === 'page'), 'a browser tab')
    cdp = await connect(page.webSocketDebuggerUrl)
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: VIEW.width, height: VIEW.height, deviceScaleFactor: SCALE, mobile: false })
    for (const name of names) {
      // a clean slate for every scene: nothing carries over between recordings
      await cdp.send('Page.navigate', { url: 'about:blank' })
      const [out, scene] = scenes[name]
      const recorder = makeRecorder(cdp)
      await scene(recorder, `http://127.0.0.1:${PORT}`)
      writeGif(recorder.shots, join(ROOT, out))
    }
  } finally {
    if (cdp) cdp.close()
    killTree(chrome)
    killTree(server)
    await sleep(400)
    try {
      rmSync(profile, { recursive: true, force: true })
    } catch {
      /* Windows may still hold a lock for a moment: the profile is in the temp folder anyway */
    }
  }
}

main().catch((err) => {
  console.error(err.message)
  process.exit(1)
})
