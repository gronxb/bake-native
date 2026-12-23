// Probe for #711 on an iOS simulator, through an open agent-device session with the app installed:
//   node tests/fling-probe/run-ios.mjs <main|branch> --session <id> [--soon] [case ...]
// A fling, a tap while it still moves, a tap after the rest. --soon: a fling that ends by itself,
// then one tap 100 to 200 ms after the content stopped. It must press.
// --bounce: a drag past the top of the page, a tap while the content runs back, a tap at rest.
// --scrolls prints what every scroll view did around the first counted stopping tap.
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { session: { type: 'string' }, soon: { type: 'boolean' }, bounce: { type: 'boolean' }, scrolls: { type: 'boolean' } },
});
const [build, ...only] = positionals;
if ((build !== 'main' && build !== 'branch') || !values.session) throw new Error('Give main or branch, and --session');
const RUNS = 5;
const device = (...args) =>
  execFileSync('agent-device', [...args, '--session', values.session], { encoding: 'utf8', maxBuffer: 16 << 20 });

const FLING = { command: 'swipe', input: { from: { x: 200, y: 680 }, to: { x: 200, y: 280 } } };
const PULL = { command: 'swipe', input: { from: { x: 200, y: 280 }, to: { x: 200, y: 680 } } };
const TAP = { command: 'press', input: { x: 200, y: 450 } };
// Without fitsContent the root's own page has 16 pt to scroll and the app's view stands at -59: the
// content runs back to that edge, in pixels, wherever it was touched.
const EDGE = { hostpage: (16 - 59) * 3 };
const pause = (durationMs) => ({ command: 'wait', input: { kind: 'duration', durationMs } });

function touches(text) {
  const out = [];
  // UIKit asks the recognizers before it sends the touch, so this line comes before its DOWN.
  let asked = 'no lookup seen';
  for (const line of text.split(/\n|\\n/)) {
    const at = Number(line.match(/(\d+) (?:DOWN|PROBE)/)?.[1]);
    const down = line.match(/DOWN y=(-?\d+) frames=([-\d,]*) still=(\d+) moves=(\d+)/);
    if (down) {
      out.push({
        at,
        y: Number(down[1]),
        frames: down[2].split(',').map(Number),
        still: Number(down[3]),
        movedBefore: Number(down[4]),
        events: [],
        scrolls: [],
        match: asked,
      });
      asked = 'no lookup seen';
    }
    if (/^\s+(SCROLL|HIT)/.test(line)) out.at(-1)?.scrolls.push(line);
    const match = line.match(/MATCH ask=([\d.]+)\/(\w+) looks=(\S*)/);
    if (match) {
      const looks = match[3].split(',').filter(Boolean).map((look) => look.split('/'));
      const same = looks.filter((look) => look[0] === match[1]).length;
      asked = `${same} of ${looks.length} lookups have the touch's time, lookups ${looks.map((l) => l[1]).join(' ')}, ask ${match[2]}`;
    }
    const event = line.match(/PROBE (\w+) row=/);
    if (event) out.at(-1)?.events.push({ name: event[1], ms: at - out.at(-1).at });
  }
  return out;
}
const count = (touch) =>
  ['onPressIn', 'onPressOut', 'onPress'].map((n) => touch.events.filter((e) => e.name === n).length).join('/');
const times = (touch) => touch.events.map((e) => `${e.name} +${e.ms}`).join(', ') || 'nothing';

function run(name, steps) {
  device('open', `flingprobe://${name}`);
  device('batch', '--steps', JSON.stringify([pause(2000), ...steps, pause(1000)]));
  const text = device('get', 'attrs', 'id=log');
  if (!text.includes('LOADED')) throw new Error(`${name}: the page did not open\n${text}`);
  return touches(text);
}

let bad = 0;
for (const name of only.length ? only : ['page', 'nested', 'list', 'host', 'octane']) {
  let valid = 0;
  let wait = 2500;
  for (let tries = 0; valid < RUNS && tries < RUNS * 4; tries++) {
    let ok;
    let text;
    let skip;
    let stops;
    if (values.soon) {
      const [fling, tap, extra] = run(name, [values.bounce ? PULL : FLING, pause(wait), TAP]);
      if (!tap || extra) skip = 'wrong number of touches';
      else if (tap.movedBefore < 10) skip = 'the content did not coast';
      else if (tap.still < 100 || tap.still > 200) {
        skip = `the tap came ${tap.still} ms after the last move, waited ${wait}`;
        // Still moving: later. At rest for long: earlier by what was too much.
        wait = Math.max(0, tap.still < 50 ? wait + 300 : wait + 150 - tap.still);
      } else {
        ok = count(tap) === '1/1/1';
        text = `coasted to y=${tap.y} in ${tap.movedBefore} moves after ${count(fling)} | tap ${tap.still} ms after the last move ${count(tap)} (${times(tap)})`;
      }
    } else {
      const [fling, stop, rest, extra] = run(name, [values.bounce ? PULL : FLING, TAP, pause(1500), TAP]);
      stops = stop;
      if (!rest || extra) skip = 'wrong number of touches';
      else if (new Set([...stop.frames, stop.y]).size < 3 || stop.still > 50)
        skip = `the content was at rest: ${stop.frames} y=${stop.y} still=${stop.still}`;
      else if (rest.still < 500) skip = `only ${rest.still} ms of rest`;
      else {
        ok = count(stop) === '0/0/0' && count(rest) === '1/1/1' && (values.bounce || (name in EDGE ? rest.y === EDGE[name] : Math.abs(rest.y - stop.y) < 100));
        text =
          `fling ${count(fling)} | stop: frames ${stop.frames.join(',')} touch y=${stop.y}, later y=${rest.y} ` +
          `${count(stop)} (${times(stop)}) [${stop.match}] | rest: ${rest.still} ms still ${count(rest)} (${times(rest)}) [${rest.match}]`;
      }
    }
    if (skip) {
      console.log(`${name}: not counted, ${skip}`);
      continue;
    }
    valid++;
    if (!ok) bad++;
    if (values.scrolls && valid === 1 && !values.soon) console.log(stops.scrolls.join('\n'));
    console.log(`${name} ${valid} ${ok ? 'as wanted' : 'BUG'} | ${text}`);
  }
  if (valid < RUNS) {
    bad++;
    console.log(`${name}: only ${valid} of ${RUNS} runs counted, so NO RESULT`);
  }
}
console.log(bad ? `${bad} runs or cases not as wanted` : 'all as wanted');
process.exitCode = bad ? 1 : 0;
