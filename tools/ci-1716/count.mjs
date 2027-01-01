// Instructions per operation: (I(n2) - I(n1)) / (n2 - n1), so start-up does not count. Each count runs twice.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const run = promisify(execFile)
const css = process.argv[2]
const jobs = []
for (const [sheet, path, n1, n2] of [['landing.css', css, 5, 205], ['synthetic 10000 rules', 'synthetic', 1, 9]])
  for (const mode of ['parse', 'resolver', 'resolver+keys']) jobs.push({ name: `${sheet}: ${mode}`, exe: 'load', args: (n) => [mode, n, path], n1, n2, only: mode === 'resolver+keys' ? 'change' : undefined })
for (const mode of ['hover-opacity', 'hover-background']) jobs.push({ name: `${mode} and leave, 2 commits`, exe: 'hover', args: (n) => [mode, n], n1: 100, n2: 1100 })
const count = async (exe, args) => {
  const { stderr } = await run('valgrind', ['--tool=cachegrind', '--cache-sim=no', '--cachegrind-out-file=/dev/null', exe, ...args.map(String)], { maxBuffer: 1 << 26 })
  return Number(stderr.match(/I\s+refs:\s+([\d,]+)/)[1].replaceAll(',', ''))
}
const tasks = jobs.flatMap((job) => ['base', 'change'].filter((s) => !job.only || job.only === s).flatMap((side) => (job.name.endsWith('resolver') && side ? [0, 1, 2, 3, 4, 5] : [0, 1]).map((turn) => ({ job, side, turn }))))
const results = new Map()
const worker = async () => {
  for (let t; (t = tasks.shift()); ) {
    const exe = `./${t.side}-${t.job.exe}`
    const a = await count(exe, t.job.args(t.job.n1)), b = await count(exe, t.job.args(t.job.n2))
    ;(results.get(t.job.name) ?? results.set(t.job.name, {}).get(t.job.name))[`${t.side}${t.turn}`] = (b - a) / (t.job.n2 - t.job.n1)
  }
}
await Promise.all([1, 2, 3, 4].map(worker))
const f = (x) => (x === undefined ? '-' : Math.round(x).toLocaleString('en'))
for (const { name } of jobs) {
  const r = results.get(name), all = (s) => Object.entries(r).filter(([k]) => k.startsWith(s)).map(([, v]) => v).sort((a, b) => a - b), mid = (v) => (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2, show = (v) => v.length ? `${f(mid(v))} (${f(v[0])}..${f(v.at(-1))}, n=${v.length})` : '-', base = mid(all('base')), change = mid(all('change'))
  console.log(`INSTR | ${name} | base ${show(all('base'))} | change ${show(all('change'))} | ${r.base0 ? ((change / base - 1) * 100).toFixed(3) + ' %' : 'change only'}`)
}
