// Run only, never for `main`. Reads the TEXTBENCH lines of `TextViewsBenchTests` and judges them.
// The rule was written before any number existed. A change to it gets a new SHA-256 and a reason.
//
// ROW 1, FAMILY: one build, the arms in turns. "Ratio" is the median ratio to the first arm, "app-font", round by round.
// 1. Noise first: the ratio of the repeated first arm is between 0.99 and 1.01. Outside of that the row has no result,
//    whatever its other arms say. It runs again with 120 rounds, and then with 240. After that a device decides.
// 2. The ratio of "own-family" decides.
// 3. Up to 1.02 is within the limit of 3 %, and from 1.04 on it is above. Between them a device decides.
// 4. Memory has a clear step when "own-family" differs from "app-font" by more than five times what "app-font-again"
//    does, and by more than 5 %.
// 5. All raw times are kept, no round is left out, and a row that has a result does not run again for a better one.
// A text without a family is a count of views and has no time.
//
// ROW 2 has two pages, FIXED and LOW, and compares two builds.
// The value of a pair is (second / first - 1) in percent, from times of one arm. The result is the median of all pairs
// with its 95 % range: the two sorted values that hold the median with at least 95 % (binomial, no assumption about the
// shape of the times). The half width is half the length of that range. No time and no pair is left out. A missing or
// cut off launch, or one that says "SETUP", stops the reading: the whole set runs again under a new name, and the old
// set is kept and named in the report.
// A pair is one launch of the base and one of the change, straight after each other, and the order changes from pair to
// pair. The time of a launch is the median of its 20 rounds.
// 1. Base against base comes first, with 20 pairs. The needed number of pairs is 20 * (half width / 1.5)^2 * 1.2,
//    rounded up to an even number and never below 20, the largest of both pages and both arms. It is fixed before the
//    change build runs. Above 100 the answer is "cannot answer".
// 2. If more than 20 are needed, base against base runs again as a new set with that number.
// 3. The last base against base has a half width of at most 1.5 points and a median between -1 % and +1 %, in both pages
//    and both arms. If not, the answer is "cannot answer" and the change build does not run.
// 4. Base against change runs with exactly that number of pairs. "visible" decides: its whole range at or below +3 % is
//    a pass, its whole range above is a fail, a range that crosses +3 % is "cannot answer". A half width above 1.5
//    points is "cannot answer" too.
// 5. "clipped" is read in the same way beside it, with its own limit of +3 %.
// 6. The ratio of visible to clipped is printed for reading only. It decides nothing.
//
//   node text-views-bench.mjs family <log>
//   node text-views-bench.mjs control <folder> <pairs>          both launches of a pair are the base
//   node text-views-bench.mjs change <folder> <pairs>           a is the base, b is the change
// A folder holds 01-a.log, 01-b.log, 02-a.log, ... and nothing else.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const LIMIT = 3
const HALF = 1.5
const FIRST_PAIRS = 20
const MOST_PAIRS = 100
const LAUNCH_ROUNDS = 20

export const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** The median of `values` with the narrowest symmetric pair of sorted values that holds it with at least 95 %. */
export function range(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const n = sorted.length
  let chance = 0.5 ** n
  let below = chance
  if (!(n >= 6) || !values.every(Number.isFinite)) throw new Error(`${n} values give no 95 % range`)
  let k = 0
  for (;;) {
    chance *= (n - k) / (k + 1)
    if (below + chance > 0.025) break
    below += chance
    k++
  }
  const low = sorted[k]
  const high = sorted[n - 1 - k]
  return { median: median(values), low, high, half: (high - low) / 2 }
}

export const percent = (first, second) => {
  if (first.length !== second.length) throw new Error('the two sides have different numbers of times')
  return first.map((time, index) => (second[index] / time - 1) * 100)
}

export const steady = (result) => result.half <= HALF && Math.abs(result.median) <= 1
export const pairsNeeded = (half) => Math.max(FIRST_PAIRS, 2 * Math.ceil((FIRST_PAIRS * (half / HALF) ** 2 * 1.2) / 2))
export const judge = (result) => {
  if (result.half > HALF) return 'cannot answer'
  if (result.high <= LIMIT) return 'pass'
  return result.low > LIMIT ? 'fail' : 'cannot answer'
}

/** `row arm` -> its raw times and memory. */
export function read(text, rounds) {
  if (text.includes('SETUP')) throw new Error('a SETUP check failed')
  const found = new Map()
  for (const [, row, arm, kind, list] of text.matchAll(/^TEXTBENCH (\S+) (\S+) raw (ms|KB): (.*)$/gm)) {
    const values = list.trim().split(' ').map(Number)
    if (values.length !== rounds || !values.every(Number.isFinite)) throw new Error(`${row} ${arm} ${kind}: ${values.length} values`)
    const key = `${row} ${arm} ${kind}`
    if (found.has(key)) throw new Error(`${key} is there twice`)
    found.set(key, values)
  }
  return (row, arm, kind = 'ms') => {
    const values = found.get(`${row} ${arm} ${kind}`)
    if (!values) throw new Error(`${row} ${arm} ${kind} is missing`)
    return values
  }
}

const show = (r) => `median ${r.median.toFixed(2)} %, 95 % range ${r.low.toFixed(2)} to ${r.high.toFixed(2)} %, half width ${r.half.toFixed(2)}`

export function family(text) {
  const rounds = Number(/^TEXTBENCH FAMILY rounds (\d+)$/m.exec(text)?.[1])
  const times = read(text, rounds)
  const first = times('FAMILY', 'app-font')
  const ratio = (arm) => median(times('FAMILY', arm).map((time, index) => time / first[index]))
  const memory = (arm) => (median(times('FAMILY', arm, 'KB')) / median(times('FAMILY', 'app-font', 'KB')) - 1) * 100
  const [own, again] = [ratio('own-family'), ratio('app-font-again')]
  const [step, noise] = [memory('own-family'), memory('app-font-again')]
  const clear = Math.abs(step) > 5 && Math.abs(step) > 5 * Math.abs(noise)
  const quiet = again >= 0.99 && again <= 1.01
  const next = rounds < 120 ? 'again with 120 rounds' : rounds < 240 ? 'again with 240 rounds' : 'a device decides'
  const time = !quiet ? `no result, ${next}` : own <= 1.02 ? 'within the limit' : own >= 1.04 ? 'above the limit' : 'a device decides'
  return [
    `FAMILY ${rounds} rounds`, `app-font-again: ratio ${again.toFixed(4)}`, `own-family: ratio ${own.toFixed(4)}`, `time: ${time}`,
    `memory: own-family ${step.toFixed(1)} %, app-font-again ${noise.toFixed(1)} %: ${clear ? 'clear step' : 'no clear step'}`,
  ]
}

/** `launches[pair] = [text of a, text of b]` */
export function twoBuilds(kind, launches) {
  const read2 = launches.map((pair) => pair.map((text) => read(text, LAUNCH_ROUNDS)))
  const out = [`${kind}, ${launches.length} pairs`]
  let most = FIRST_PAIRS
  let allSteady = true
  for (const row of ['FIXED', 'LOW']) {
    const side = (arm, index) => read2.map((pair) => median(pair[index](row, arm)))
    for (const arm of ['visible', 'clipped']) {
      const result = range(percent(side(arm, 0), side(arm, 1)))
      most = Math.max(most, pairsNeeded(result.half))
      allSteady &&= steady(result)
      out.push(`${row} ${arm}: ${show(result)}: ${kind === 'change' ? judge(result) : steady(result) ? 'steady' : 'not steady'}`)
    }
    const ratio = [0, 1].map((index) => median(side('visible', index).map((time, i) => time / side('clipped', index)[i])))
    out.push(`${row} visible to clipped, for reading only: ${ratio.map((r) => r.toFixed(4)).join(' and ')}`)
  }
  if (kind === 'control') {
    const next = launches.length === FIRST_PAIRS && most > FIRST_PAIRS
      ? most > MOST_PAIRS ? `cannot answer: ${most} pairs needed` : `base against base again with ${most} pairs`
      : allSteady ? `the change build may run with ${launches.length} pairs` : 'cannot answer: the base is not steady'
    out.push(next)
  }
  return out
}

function folder(path, pairs) {
  if (!(pairs >= FIRST_PAIRS)) throw new Error('fewer than 20 pairs')
  const names = Array.from({ length: pairs }, (_, i) => ['a', 'b'].map((side) => `${String(i + 1).padStart(2, '0')}-${side}.log`))
  const there = readdirSync(path).sort().join()
  if (there !== names.flat().sort().join()) throw new Error(`the folder does not hold exactly ${pairs} pairs`)
  return names.map((pair) => pair.map((name) => readFileSync(join(path, name), 'utf8')))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , kind, path, pairs] = process.argv
  if (!['family', 'control', 'change'].includes(kind) || !path) throw new Error('family, control or change, and a path')
  console.log((kind === 'family' ? family(readFileSync(path, 'utf8')) : twoBuilds(kind, folder(path, Number(pairs)))).join('\n'))
}
