// Probe for #711: node tests/fling-probe/run.mjs <main|branch> [--serial <id>] [--apk <file>] [--soon] [case ...]
// --apk installs that file first, so the machine with the device needs no build.
// The same touches on every build: a fling, a tap while it still moves, a tap after the rest.
// --fling <command>: a device shell command that flings the content up, in place of `input swipe`.
// --soon: a fling that ends by itself, then one tap 100 to 200 ms after the content stopped. It must press.
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { serial: { type: 'string' }, apk: { type: 'string' }, soon: { type: 'boolean' }, fling: { type: 'string' } },
});
const { serial, apk, soon } = values;
const [build, ...only] = positionals;
if (build !== 'main' && build !== 'branch') throw new Error('Say which build this is: main or branch');
const unknown = only.filter((name) => !['page', 'nested', 'list', 'host', 'octane'].includes(name));
if (unknown.length) throw new Error(`Unknown case: ${unknown.join(', ')}`);
const PKG = 'com.bakenative.examples.brownfield';
const RUNS = 5;
// onPressIn / onPressOut / onPress of the tap that stops the fling. On main a measurement, not a rule.
const STOP = '0/0/0';
const REST = '1/1/1';

const adb = (...args) => execFileSync('adb', [...(serial ? ['-s', serial] : []), ...args], { encoding: 'utf8' });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const log = () => adb('logcat', '-d', '-v', 'epoch', '-s', 'FlingProbe:*', 'bn:*');

if (apk) console.log(adb('install', '-r', apk).trim());

const size = adb('shell', 'wm', 'size').match(/(\d+)x(\d+)\s*$/);
const x = Math.round(size[1] / 2);
const y = (part) => Math.round(size[2] * part);

/** The log from each DOWN to the next: what one touch did. */
function touches(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const at = Number(line.match(/^\s*(\d+\.\d+)/)?.[1]) * 1000;
    const down = line.match(/DOWN t=(\d+) y=(-?\d+) frames=([-\d,]+) still=(\d+)/);
    if (down) {
      out.push({
        at,
        y: Number(down[2]),
        frames: down[3].split(',').map(Number),
        still: Number(down[4]),
        events: [],
        moved: [],
        lift: null,
        coast: [],
      });
      continue;
    }
    const touch = out.at(-1);
    if (!touch) continue;
    const event = line.match(/PROBE (\w+) row=(\d+)/);
    if (event) touch.events.push({ name: event[1], ms: Math.round(at - touch.at) });
    const frame = line.match(/FRAME t=\d+ y=(-?\d+)/);
    if (frame) touch.moved.push(Number(frame[1]));
    if (frame && touch.lift !== null) touch.coast.push(Number(frame[1]));
    const up = line.match(/UP t=\d+ y=(-?\d+)/);
    if (up) touch.lift = Number(up[1]);
  }
  return out;
}

const count = (touch) =>
  ['onPressIn', 'onPressOut', 'onPress'].map((n) => touch.events.filter((e) => e.name === n).length).join('/');
const times = (touch) => touch.events.map((e) => `${e.name} +${e.ms}`).join(', ') || 'nothing';

const scales = ['window_animation_scale', 'transition_animation_scale', 'animator_duration_scale'];
console.log(
  `${build}, API ${adb('shell', 'getprop', 'ro.build.version.sdk').trim()}, ` +
    scales.map((s) => `${s}=${adb('shell', 'settings', 'get', 'global', s).trim()}`).join(' '),
);

/** Starts the page and sends `input`, one shell command, so that the gaps are as short as the device can. */
async function run(name, input) {
  adb('logcat', '-c');
  adb('shell', 'am', 'start', '-W', '-S', '-n', `${PKG}/.FlingProbeActivity`, '--es', 'case', name);
  await sleep(2500);
  adb('shell', input);
  const text = log();
  if (!text.includes('LOADED')) throw new Error(`${name}: the page did not open\n${text}`);
  return touches(text);
}

const FLING = values.fling ?? `input swipe ${x} ${y(0.8)} ${x} ${y(0.3)} 100`;
const TAP = `input tap ${x} ${y(0.5)}`;

function stopped(name, [fling, stop, rest, extra]) {
  const moving = stop && new Set([...stop.frames, stop.y]).size >= 3 && stop.still < 50;
  if (!rest || extra) return { skip: 'wrong number of touches' };
  if (!moving) return { skip: `the content was at rest: ${stop.frames} y=${stop.y}` };
  // Positions after the first finger lifted: the content moves by itself, not under the finger.
  if (fling.lift === null || new Set(fling.coast).size < 2) return { skip: `no coasting after the lift: ${fling.coast}` };
  if (rest.still < 500) return { skip: `only ${rest.still} ms of rest` };
  // The touch itself may bring the scroll up to date once.
  const stops = stop.moved.length <= 1;
  return {
    ok: count(stop) === STOP && count(rest) === REST && stops,
    text:
      `fling ${count(fling)}, lift y=${fling.lift}, then ${fling.coast.join(',')} | stop: frames ${stop.frames.join(',')} touch y=${stop.y} ` +
      `moved after: ${stop.moved.join(',') || 'no'} ${count(stop)} (${times(stop)}) | ` +
      `rest: ${rest.still} ms still ${count(rest)} (${times(rest)})`,
  };
}

function soonAfter(name, [fling, tap, extra]) {
  if (!tap || extra) return { skip: 'wrong number of touches' };
  if (fling.moved.length < 10) return { skip: 'the content did not coast' };
  if (tap.still < 100 || tap.still > 200) return { skip: `the tap came ${tap.still} ms after the last move` };
  return {
    ok: count(tap) === REST,
    text: `fling to y=${tap.y} in ${fling.moved.length} frames | tap ${tap.still} ms after the last move ${count(tap)} (${times(tap)})`,
  };
}

let bad = 0;
for (const name of only.length ? only : ['page', 'nested', 'list', 'host', 'octane']) {
  let valid = 0;
  for (let tries = 0; valid < RUNS && tries < RUNS * 3; tries++) {
    // The page says REST about 65 ms after the last move.
    // Without the pause the tap comes 72 to 123 ms after the move. A window that opens late never says REST.
    const wait = `timeout 10 logcat -T 1 -m 1 -e REST -s FlingProbe:I > /dev/null; sleep 0.045`;
    const result = soon
      ? soonAfter(name, await run(name, `${FLING}; ${wait}; ${TAP}; sleep 1`))
      : stopped(name, await run(name, `${FLING}; ${TAP}; sleep 1.5; ${TAP}; sleep 1`));
    if (result.skip) {
      console.log(`${name}: not counted, ${result.skip}`);
      continue;
    }
    valid++;
    if (!result.ok) bad++;
    console.log(`${name} ${valid} ${result.ok ? 'as wanted' : 'BUG'} | ${result.text}`);
  }
  if (valid < RUNS) {
    bad++;
    console.log(`${name}: only ${valid} of ${RUNS} runs counted, so NO RESULT`);
  }
}
console.log(bad ? `${bad} runs or cases not as wanted` : 'all as wanted');
process.exitCode = bad ? 1 : 0;
