// fnames.mjs PARENT HEAD DIVISOR TITLE: what each function takes, and the largest differences (callgrind_annotate files)
import { readFileSync } from 'node:fs'
const [, , a, b, by, title] = process.argv
// A name without its file, its generic arguments and its hash, so both trees give the same one.
const clean = (s) => {
  let name = s.replace(/ \[[^\]]*\]$/, '').replace(/^.*?\.(rs|c|S|h|cc|cpp):/, '').replace(/^\?\?\?:/, '').replace(/'\d+$/, '').replace(/::h[0-9a-f]{16}/, ''), out = '', deep = 0, i = 0
  for (; i < name.length; i++) { if (name.startsWith('::<', i)) { let d = 0; i += 2; do { if (name[i] === '<') d++; else if (name[i] === '>' && name[i - 1] !== '-') d--; i++ } while (d && i < name.length); i-- } else out += name[i] }
  return out.replace(/TaffyView<.*>>/, 'TaffyView>')
}
const read = (file) => { const out = new Map(); let total = 0
  for (const l of readFileSync(file, 'utf8').split('\n')) { const m = l.match(/^\s*([\d,]+) \(\s*[\d.]+%\)\s+(.*)$/); if (!m) continue; const n = Number(m[1].replaceAll(',', '')); if (m[2].includes('PROGRAM TOTALS')) { total = n; continue }
    if (/^(=>|[*<] )/.test(m[2])) continue
    const name = clean(m[2]); out.set(name, (out.get(name) ?? 0) + n) }
  return [total, out] }
const [ta, x] = read(a), [tb, y] = read(b)
console.log(`== ${title}: parent ${Math.round(ta / by)}, head ${Math.round(tb / by)}, ${((tb / ta - 1) * 100).toFixed(1)} %`)
const names = [...new Set([...x.keys(), ...y.keys()])].map((n) => [n, x.get(n) ?? 0, y.get(n) ?? 0]).sort((p, q) => Math.abs(q[2] - q[1]) - Math.abs(p[2] - p[1]))
for (const [n, p, q] of names.slice(0, 28)) console.log(`${String(Math.round((q - p) / by)).padStart(10)}  ${String(Math.round(p / by)).padStart(10)} -> ${String(Math.round(q / by)).padStart(10)}  ${n.slice(0, 120)}`)
