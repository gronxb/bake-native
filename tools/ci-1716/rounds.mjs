// Runs the two timing programs as base, change, change, base and prints median and spread.
import { execFileSync } from 'node:child_process'
const [base, change, css, rounds] = process.argv.slice(2)
const median = (v) => { const s = [...v].sort((a, b) => a - b); return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 }
const quart = (v, q) => { const s = [...v].sort((a, b) => a - b); return s[Math.round((s.length - 1) * q)] }
const seen = new Map()
for (let round = 0; round < Number(rounds); round++) {
  for (const [slot, side] of ['base', 'change', 'change', 'base'].entries()) {
    const out = execFileSync(side === 'base' ? base : change, [css], { encoding: 'utf8' })
    for (const line of out.trim().split('\n')) {
      const [, name, parse, build] = line.split('|').map((s) => s.trim())
      const values = { parse: +parse, resolver: +build, 'parse + resolver': +parse + +build }
      for (const [what, ms] of Object.entries(values)) {
        const key = `${name} | ${what}`
        if (!seen.has(key)) seen.set(key, [])
        ;(seen.get(key)[round] ??= [])[slot] = ms
      }
      console.log(`round ${round + 1} ${side}: ${name} parse ${parse} ms, resolver ${build} ms`)
    }
  }
}
const pct = (x) => `${(x * 100).toFixed(2)} %`
console.log('\nMilliseconds are medians of one program run. Changes are per round: (c1 + c2) / (b1 + b2) - 1. Noise is b2 / b1 - 1 and c2 / c1 - 1.')
for (const [key, all] of seen) {
  const b = all.flatMap(([x, , , y]) => [x, y]), c = all.flatMap(([, x, y]) => [x, y])
  const change = all.map(([b1, c1, c2, b2]) => (c1 + c2) / (b1 + b2) - 1)
  const noise = all.flatMap(([b1, c1, c2, b2]) => [Math.abs(b2 / b1 - 1), Math.abs(c2 / c1 - 1)])
  console.log(`RESULT | ${key} | base ${median(b).toFixed(4)} (${Math.min(...b).toFixed(4)}..${Math.max(...b).toFixed(4)}) | change ${median(c).toFixed(4)} (${Math.min(...c).toFixed(4)}..${Math.max(...c).toFixed(4)}) | median change ${pct(median(change))}, quartiles ${pct(quart(change, 0.25))}..${pct(quart(change, 0.75))}, range ${pct(Math.min(...change))}..${pct(Math.max(...change))} | noise median ${pct(median(noise))}, most ${pct(Math.max(...noise))}`)
}
