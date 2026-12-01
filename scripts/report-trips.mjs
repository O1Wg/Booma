#!/usr/bin/env node
/**
 * Booma trip report: prints the real numbers behind every supported trip so a human can review them.
 *
 *   node scripts/report-trips.mjs          readable tables for Al Malaz Metro Station to each destination
 *   node scripts/report-trips.mjs --json   the same numbers as JSON (for diffing between builds)
 *
 * It only reads what the engine computes (app/js/core/engine.js); nothing here is typed in by hand except the
 * canonical demo the brief quotes (Fastest 38 min / 83% main roads, Quietest 42 min / 37%), which is CHECKED against
 * the engine at the bottom. Exit code 1 if that check fails, so the script doubles as a guard.
 *
 * Crowd, noise and greenery are simulated estimates. The table shows the band people see plus the internal 0-100
 * index, for reviewers only: the index must never appear in the UI.
 */
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const Engine = require('../app/js/core/engine.js')

const json = process.argv.includes('--json')
const info = Engine.dataInfo()
const C = Engine.CONSTANTS

const rows = []
const pad = (v, n) => String(v).padEnd(n)
const padL = (v, n) => String(v).padStart(n)
const band = (ind) => `${ind.display} ${ind.value}`

for (const dest of Engine.places.destinations) {
  const trip = Engine.planTrip('metro', dest.id)
  if (!trip.ok) {
    rows.push({ destination: dest.id, error: trip.error })
    continue
  }
  rows.push({
    destination: dest.id,
    name: dest.name,
    demo: Boolean(dest.demo),
    headline: trip.headline,
    frontierSize: trip.model.frontierSize,
    fastestMappedM: trip.model.fastestMappedM,
    routes: trip.routes.map((r) => ({
      role: r.label,
      minutes: r.durationMin,
      extraMin: r.extraMin,
      exactMin: Math.round(r.durationMinExact * 100) / 100,
      totalM: r.distanceM,
      mappedM: r.mappedM,
      linksM: r.accessLinks.totalM,
      mainRoadPct: r.mainRoadPct,
      crowd: band(r.indicators.crowd),
      noise: band(r.indicators.noise),
      greenery: band(r.indicators.greenery),
      meanStimulation: Math.round(r.stats.stimulation * 1000) / 1000,
      overlapWithFastestPct: r.overlapWithFastestPct,
      via: r.via,
      steps: r.steps.length,
      headline: r.headline,
    })),
    absent: trip.absent.map((a) => ({ role: a.label, code: a.code, message: a.message })),
  })
}

// The brief's canonical demo, checked against the engine rather than assumed.
const demo = rows.find((r) => r.destination === 'zoo')
const fast = demo && demo.routes && demo.routes.find((r) => r.role === 'Fastest')
const quiet = demo && demo.routes && demo.routes.find((r) => r.role === 'Quietest')
const bal = demo && demo.routes && demo.routes.find((r) => r.role === 'Balanced')
const checks = [
  ['Fastest walking time is 38 min', fast && fast.minutes === 38],
  ['Fastest main-road share is 83%', fast && fast.mainRoadPct === 83],
  ['Quietest walking time is 42 min', quiet && quiet.minutes === 42],
  ['Quietest main-road share is 37%', quiet && quiet.mainRoadPct === 37],
  ['Quietest is 4 minutes longer', quiet && quiet.extraMin === 4],
  ['Quietest has 46 points less main road', fast && quiet && fast.mainRoadPct - quiet.mainRoadPct === 46],
  ['A computed Balanced route exists, strictly between the other two', Boolean(bal && fast && quiet && bal.mappedM > fast.mappedM && bal.mappedM < quiet.mappedM)],
]
const allOk = checks.every(([, ok]) => ok)

if (json) {
  console.log(JSON.stringify({ data: info, constants: { maxDetour: C.MAX_DETOUR, paceMPerMin: C.WALK_M_PER_MIN }, trips: rows, canonicalDemo: Object.fromEntries(checks) }, null, 2))
  process.exitCode = allOk ? 0 : 1
} else {
  console.log('Booma trip report')
  console.log(`  data: ${info.source}, snapshot ${info.snapshotDate}; estimate model ${info.estimateModelVersion}`)
  console.log(`  search: exact bi-criteria (length vs estimated stimulation), detour cap ${C.MAX_DETOUR}x, pace ${C.WALK_M_PER_MIN} m/min`)
  console.log('  crowd, noise and greenery are SIMULATED ESTIMATES: band shown, then the internal 0-100 index (reviewers only)')
  for (const t of rows) {
    console.log('')
    if (t.error) {
      console.log(`metro -> ${t.destination}: ${t.error.code}: ${t.error.message}`)
      continue
    }
    console.log(`metro -> ${t.destination} (${t.name})${t.demo ? ' [demo journey]' : ''}: "${t.headline}"  frontier ${t.frontierSize} routes, shortest ${t.fastestMappedM} m mapped`)
    // [heading, width, align]: numbers right-aligned, words left-aligned
    const cols = [
      ['role', 9, 'l'],
      ['min', 4, 'r'],
      ['+min', 5, 'r'],
      ['exact', 6, 'r'],
      ['total m', 8, 'r'],
      ['mapped m', 9, 'r'],
      ['links', 6, 'r'],
      ['main', 5, 'r'],
      ['crowd', 14, 'l'],
      ['noise', 14, 'l'],
      ['greenery', 14, 'l'],
      ['stim', 6, 'r'],
      ['overlap', 8, 'r'],
      ['steps', 5, 'r'],
    ]
    const line = (cells) => '  ' + cells.map((c, i) => (cols[i][2] === 'r' ? padL(c, cols[i][1]) : pad(c, cols[i][1]))).join('  ').trimEnd()
    console.log(line(cols.map(([h]) => h)))
    for (const r of t.routes) {
      console.log(
        line([r.role, r.minutes, '+' + r.extraMin, r.exactMin.toFixed(2), r.totalM, r.mappedM, r.linksM, r.mainRoadPct + '%', r.crowd, r.noise, r.greenery, r.meanStimulation.toFixed(3), r.overlapWithFastestPct + '%', r.steps]),
      )
    }
    for (const r of t.routes) console.log(`    ${pad(r.role, 9)} ${r.headline}${r.via ? `  [passes through ${r.via}]` : ''}`)
    for (const a of t.absent) console.log(`    ABSENT ${a.role} (${a.code}): ${a.message}`)
  }
  console.log('')
  console.log('Canonical demo (brief section 4), checked against the engine:')
  for (const [label, ok] of checks) console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}`)
  console.log("  note: the brief's Balanced 40 min / 58% are illustrative placeholders; Booma shows only the computed Balanced above.")
  process.exitCode = allOk ? 0 : 1
}
