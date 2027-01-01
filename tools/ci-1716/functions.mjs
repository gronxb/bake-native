// Instructions of each function for one resolver build: the run with n2 builds minus the one with 1.
import { execFileSync } from 'node:child_process'
const [css] = process.argv.slice(2)
const read = (exe, n, sheet) => {
  execFileSync('valgrind', ['--tool=callgrind', '--callgrind-out-file=cg.out', exe, 'resolver', String(n), sheet], { stdio: 'ignore' })
  const out = execFileSync('callgrind_annotate', ['--threshold=100', '--auto=no', 'cg.out'], { encoding: 'utf8', maxBuffer: 1 << 28 })
  const all = new Map()
  for (const line of out.split('\n')) {
    const m = line.match(/^ *([\d,]+) +\([ \d.]+%\) +(.*)$/)
    if (!m || m[2] === 'PROGRAM TOTALS') continue
    const name = m[2].replace(/ \[.*$/, '').replace(/^[^ ]*[/]/, '')
    all.set(name, (all.get(name) ?? 0) + Number(m[1].replaceAll(',', '')))
  }
  return all
}
for (const [name, sheet, n] of [['landing.css', css, 21], ['synthetic', 'synthetic', 3]]) {
  const per = (exe) => { const a = read(exe, 1, sheet), b = read(exe, n, sheet); return new Map([...b].map(([k, v]) => [k, (v - (a.get(k) ?? 0)) / (n - 1)])) }
  const base = per('./base-load'), change = per('./change-load')
  const rows = [...new Set([...base.keys(), ...change.keys()])].map((k) => [k, base.get(k) ?? 0, change.get(k) ?? 0]).sort((x, y) => Math.abs(y[2] - y[1]) - Math.abs(x[2] - x[1]))
  for (const [k, b, c] of rows.slice(0, 14)) console.log(`FUNC | ${name} | ${Math.round(c - b).toLocaleString('en')} | ${Math.round(b).toLocaleString('en')} -> ${Math.round(c).toLocaleString('en')} | ${k.slice(0, 150)}`)
}
