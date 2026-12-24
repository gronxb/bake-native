// For scroll.sh: the proof that two builds do the same work in react/coin-list. It measures no time.
//   work.mjs look <serial> <apk> <fling.jar> <out.json>   writes out.json, and out-start and out-after as .png and .xml
//   work.mjs again <name> <1.json> <2.json>              one build read twice: exit status 0 the same, 2 it differs from itself
//   work.mjs same <base.json> <head.json>                 exit status 0 the same work, 2 not, 3 no work times
// It also says whether this device can be read at all: the list's position, one coast, and the columns for the work times.
// Layout defaults differ between the versions, so a page with fewer or smaller rows would only look faster.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  APP,
  CODE,
  coasted,
  finger,
  liftOf,
  loadCoins,
  missingColumns,
  open,
  position,
  rowsOnScreen,
  screenOf,
  TOOL,
} from './frames.mjs';

const COINS = 5000;
/** Eight drags of half the screen. The finger rests before it leaves, so the list does not go on by itself. */
const DRAGS = 8;
/** At most so many swipes to the end of the list. */
const TO_END = 200;

/**
 * The views in the page's part of a `dumpsys activity <page>`, each { depth, x, y, w, h, shown, children }. A release build has other class names,
 * so nothing here depends on them.
 */
export function views(dump) {
  const start = dump.search(/^\s*View Hierarchy:/m);
  if (start < 0) throw new Error('no view hierarchy');
  const roots = [];
  const open = [];
  for (const line of dump.slice(start).split(/\r?\n/).slice(1)) {
    const m = /^(\s*)\S+\{[0-9a-f]+ ([VIG])\S* \S+ (-?\d+),(-?\d+)-(-?\d+),(-?\d+)/.exec(line);
    if (!m) {
      if (line.trim() && roots.length && !line.includes('{')) break;
      continue;
    }
    const [left, top, right, bottom] = m.slice(3).map(Number);
    const view = {
      depth: m[1].length,
      x: left,
      y: top,
      w: right - left,
      h: bottom - top,
      shown: m[2] === 'V',
      children: [],
    };
    while (open.length && open.at(-1).depth >= view.depth) open.pop();
    (open.at(-1)?.children ?? roots).push(view);
    open.push(view);
  }
  return roots;
}

const all = (list) => list.flatMap((view) => [view, ...all(view.children)]);

/** The list is the view with the most children of one size, each below the other. */
function listOf(roots) {
  const lists = all(roots).filter(({ children }) => {
    const rows = children.toSorted((a, b) => a.y - b.y);
    return (
      rows.length >= 4 && rows.every((row, i) => row.w === rows[0].w && row.h > 0 && (i === 0 || row.y > rows[i - 1].y))
    );
  });
  const list = lists.toSorted((a, b) => b.children.length - a.children.length)[0];
  if (!list || lists.some((other) => other !== list && other.children.length === list.children.length))
    throw new Error(`${lists.length} views look like the list`);
  return list;
}

/**
 * Whether the reader gave the whole list. Each row that is completely in the visible part of the list must have been read, and no more than touch
 * it: a row that is cut off may have its ticker outside.
 */
export function complete(roots, read) {
  const list = listOf(roots);
  const rows = list.children.filter(({ shown }) => shown);
  // What the views around the list leave of it, in its own coordinates.
  let [top, bottom, shift] = [0, list.h, 0];
  for (let view = list, up; (up = all(roots).find(({ children }) => children.includes(view))); view = up) {
    shift += view.y;
    [top, bottom] = [Math.max(top, -shift), Math.min(bottom, up.h - shift)];
  }
  const whole = rows.filter(({ y, h }) => y >= top && y + h <= bottom).length;
  const touching = rows.filter(({ y, h }) => y < bottom && y + h > top).length;
  if (read === 0 || read < whole || read > touching)
    throw new Error(
      `screen reader: ${read} rows were read, but the page shows ${whole} whole rows and ${touching} with the cut ones`,
    );
}

export function mounted(roots) {
  const list = listOf(roots);
  return {
    rows: list.children.length,
    shown: list.children.filter((row) => row.shown).length,
    views: all(list.children).length,
    width: list.w,
    height: list.h,
    rowHeights: [...new Set(list.children.map((row) => row.h))].toSorted((a, b) => a - b),
  };
}

/** Everything that must be the same, as [name, base, head]. */
export function differences(base, head) {
  const flat = (work) =>
    Object.fromEntries(
      ['start', 'after', 'end'].flatMap((when) =>
        Object.entries(work[when]).map(([k, v]) => [`${when} ${k}`, JSON.stringify(v)]),
      ),
    );
  const [a, b] = [flat(base), flat(head)];
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).map((k) => [k, a[k], b[k]]);
}

const state = (shell) => {
  const xml = screenOf(shell);
  const rows = [...rowsOnScreen(xml).keys()].toSorted((a, b) => a - b);
  return { first: rows[0], last: rows.at(-1), onScreen: rows.length, position: Math.round(position(xml)), xml };
};
const without = ({ xml: _, ...rest }) => rest;

export async function look({ shell, sleep, height }, picture) {
  const middle = (xml) => {
    const boxes = [...rowsOnScreen(xml).values()];
    return (Math.min(...boxes.map((box) => box[0])) + Math.max(...boxes.map((box) => box[2]))) >> 1;
  };
  const at = (now) => {
    const roots = views(shell(`dumpsys activity ${APP}/${CODE}.ExampleActivity`));
    complete(roots, now.onScreen);
    return { ...without(now), ...mounted(roots) };
  };
  let now = state(shell);
  if (now.first !== 0) throw new Error(`the list starts at row ${now.first}`);
  const origin = now.position;
  const start = at(now);
  picture('start', now.xml);
  const x = middle(now.xml);
  const [down, up] = [0.75, 0.25].map((part) => Math.round(height * part));
  for (let n = 0; n < DRAGS; n++) {
    const moves = Array.from({ length: 10 }, (_, i) => Math.round(down + ((up - down) * (i + 1)) / 10));
    const events = [`DOWN ${x} ${down}`, ...moves.map((y) => `MOVE ${x} ${y}`), `MOVE ${x} ${up}`];
    shell(
      `${events.map((event) => `input motionevent ${event}`).join('; ')}; sleep 0.5; input motionevent UP ${x} ${up}`,
    );
    await sleep(300);
  }
  now = state(shell);
  const after = { ...at(now), distance: now.position - origin };
  if (after.distance <= 0) throw new Error('the list did not move');
  picture('after', now.xml);
  // One swipe as in a timed run. Only that it can be read counts, so it is not compared between the builds.
  const way = finger(0, now.xml, height);
  liftOf(shell(`CLASSPATH=${TOOL} app_process / Fling ${way.x} ${way.start} ${way.end}`));
  await sleep(800);
  const missing = missingColumns(shell(`dumpsys gfxinfo ${APP} framestats`));
  await sleep(4000);
  const from = position(now.xml);
  now = state(shell);
  coasted(0, { from, to: position(now.xml), height });
  const reads = { coast: now.position - Math.round(from), missingColumns: missing };
  for (let n = 0; now.last !== COINS - 1; n++) {
    if (n === TO_END) throw new Error(`the last row was not reached in ${TO_END} swipes, only row ${now.last}`);
    shell(`input swipe ${x} ${down} ${x} ${up} 60`);
    await sleep(1500);
    if (n % 5 === 4) now = state(shell);
  }
  await sleep(3000);
  now = state(shell);
  const end = { rowsInList: now.last + 1, scrollLength: now.position - origin };
  return { start, after, end, reads };
}

async function main([action, ...args]) {
  if (action === 'again') {
    const [name, ...files] = args;
    const [first, second] = files.map((file) => JSON.parse(readFileSync(file, 'utf8')));
    const found = differences(first, second);
    for (const [what, a, b] of found) console.log(`${name} VARIES by itself in ${what}: ${a}, then ${b}`);
    return found.length ? 2 : 0;
  }
  if (action === 'same') {
    const [base, head] = args.map((file) => JSON.parse(readFileSync(file, 'utf8')));
    const found = differences(base, head);
    for (const [name, a, b] of found) console.log(`DIFFERENT ${name}: ${a} -> ${b}`);
    if (!found.length)
      console.log(
        `the same work: ${base.start.rows} rows and ${base.start.views} views mounted at the start, ${base.after.rows} and ${base.after.views} ` +
          `after ${base.after.distance} px; ${base.end.rowsInList} rows, scroll length ${base.end.scrollLength} px`,
      );
    const missing = [...new Set([base, head].flatMap(({ reads }) => reads.missingColumns))];
    console.log(
      missing.length ? `NO WORK TIMES: this device does not give ${missing.join(', ')}` : 'the work times can be read',
    );
    if (missing.length && process.env.WORK_TIMES !== 'none') return 3;
    return found.length ? 2 : 0;
  }
  const [serial, apk, jar, out] = args;
  await loadCoins();
  const phone = await open(serial, apk, jar);
  const picture = (name, xml) => {
    const file = out.replace(/\.json$/, `-${name}`);
    writeFileSync(
      `${file}.png`,
      execFileSync('adb', ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }),
    );
    writeFileSync(`${file}.xml`, xml);
  };
  writeFileSync(out, JSON.stringify(await look(phone, picture), null, 1));
  phone.shell(`am force-stop ${APP}`);
  return 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}
