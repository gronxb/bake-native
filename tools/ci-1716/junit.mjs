// Prints the JUnit counts of the focused run. `red` wants failures in the new class only, `green` wants none.
import { readdirSync, readFileSync } from 'node:fs'
const [dir, want] = process.argv.slice(2)
let tests = 0, outside = 0, failures = 0, skipped = 0
for (const file of readdirSync(dir).filter((f) => f.endsWith('.xml')).sort()) {
  const xml = readFileSync(`${dir}/${file}`, 'utf8')
  const head = xml.match(/<testsuite [^>]*>/)[0]
  const get = (k) => Number(head.match(new RegExp(` ${k}="(\\d+)"`))[1])
  const name = head.match(/ name="([^"]+)"/)[1]
  tests += get('tests'); skipped += get('skipped')
  const bad = get('failures') + get('errors')
  failures += bad
  if (!name.endsWith('.BakeReparentTouchTest')) outside += bad
  console.log(`JUNIT ${want} | ${name} | tests ${get('tests')} failures ${get('failures')} errors ${get('errors')} skipped ${get('skipped')}`)
  for (const m of xml.matchAll(/<testcase name="([^"]+)"[^>]*>\s*<(?:failure|error) message="([^"]*)"/g)) console.log(`  FAILED ${m[1]}: ${m[2]}`)
}
console.log(`JUNIT ${want} | total | tests ${tests} failures ${failures} skipped ${skipped}, outside the new class ${outside}`)
const ok = tests > 0 && outside === 0 && (want === 'red' ? failures > 0 : failures === 0)
if (!ok) { console.log(`not ${want}`); process.exit(1) }
