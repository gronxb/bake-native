// For film.sh.
//   places <name>    stdin: a uiautomator dump. "left top right bottom" of the label, then of the text field with that name
//   measure <film> <title> <keyboard's bottom> <label before> <field before> <label after> <field after>
//                    one line for each picture, then a line of JSON with the results
//   table <label> <file>   the results of all runs
//   follow <film> <left top right bottom>   where something was before it came to this place, picture by picture
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const [mode, ...rest] = process.argv.slice(2);

function places(name) {
  const attribute = (node, key) => new RegExp(` ${key}="([^"]*)"`).exec(node)?.[1] ?? '';
  const named = (readFileSync(0, 'utf8').match(/<node [^>]*>/g) ?? []).filter(
    (node) =>
      ['text', 'content-desc', 'hint'].some((key) => attribute(node, key) === name) ||
      attribute(node, 'resource-id').endsWith(`field-${name.toLowerCase()}`),
  );
  const isField = (node) => attribute(node, 'class') === 'android.widget.EditText';
  const found = [named.find((node) => !isField(node)), named.find(isField)];
  if (found.every(Boolean)) {
    console.log(found.map((node) => attribute(node, 'bounds').match(/\d+/g).join(' ')).join(' '));
  }
}

/** The pictures of the film as gray pixels: a strip at the left edge, where the page is empty, then the column with the label. */
function pictures(film, left, width) {
  const filter = `format=gray,split[a][b];[a]crop=${STRIP}:ih:4:0[strip];[b]crop=${width}:ih:${left}:0[label];[strip][label]hstack,showinfo`;
  const { stdout, stderr, status } = spawnSync(
    'ffmpeg',
    [
      '-nostdin',
      '-i',
      film,
      '-filter_complex',
      filter,
      '-fps_mode',
      'passthrough',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'gray',
      '-',
    ],
    { maxBuffer: 1 << 30 },
  );
  if (status !== 0) throw new Error(`ffmpeg: ${String(stderr).slice(-500)}`);
  const times = [...String(stderr).matchAll(/ pts_time:\s*([0-9.]+)/g)].map((m) => Number(m[1]) * 1000);
  return { times, bytes: stdout, size: stdout.length / times.length };
}

const STRIP = 8;
/** The page and its toolbar are lighter, the keyboard is darker even when it is half faded in. */
const DARK = 215;

function measure(film, title, bottomOfKeyboard, ...boxes) {
  const [left, top, right, bottom, , fieldTop, , fieldBottom, , endTop] = boxes.map(Number);
  const width = Math.min(right - left, 200);
  const height = bottom - top;
  const { times, bytes, size } = pictures(film, left, width);
  const row = STRIP + width;
  const rows = size / row;
  if (!Number.isInteger(rows) || times.length < 3)
    throw new Error(`${film}: ${times.length} pictures of ${size} bytes`);

  // The label's letters and what is around them: letters alone would also be found inside the dark keyboard.
  const letters = [];
  const around = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x += 2) {
      const at = (top + y) * row + STRIP + x;
      (bytes[at] < 170 ? letters : around).push(at);
    }
  }
  if (letters.length < 30) throw new Error(`${film}: the label is not at ${left},${top} in the first picture`);
  const difference = (points, offset) => {
    let sum = 0;
    for (const at of points) sum += Math.abs(bytes[at + offset] - bytes[at]);
    return sum / points.length;
  };
  const from = Math.max(0, Math.min(top, endTop) - 12);
  const to = Math.min(rows - height, Math.max(top, endTop) + 12);
  const labelIn = (picture) => {
    let best = 50;
    let found = null;
    for (let y = from; y <= to; y++) {
      const offset = picture * size + (y - top) * row;
      const error = Math.max(difference(letters, offset), difference(around, offset));
      if (error < best) [best, found] = [error, y];
    }
    return found;
  };
  /** The keyboard's top edge, or null when it is not there. */
  const keyboardIn = (picture) => {
    let edge = null;
    for (let y = Number(bottomOfKeyboard) - 6; y >= 0; y--) {
      let sum = 0;
      for (let x = 0; x < STRIP; x++) sum += bytes[picture * size + y * row + x];
      if (sum / STRIP >= DARK) break;
      edge = y;
    }
    return edge;
  };

  const seen = times.map((time, i) => ({ time, label: labelIn(i), keyboard: keyboardIn(i) }));
  const travel = Math.abs(endTop - top);
  const result = { title, travel, covered: 0, worst: 0, step: 0, stepMs: 0, unseen: 0, behind: 0, moves: 0, after: 0 };
  let last = seen[0];
  let lastIndex = 0;
  let restAt = 0;
  let goneAt = 0;
  console.log(`== ${title}`);
  seen.forEach((now, i) => {
    const fieldEnd = now.label === null ? null : now.label + fieldBottom - top;
    // A label that is not found is behind the keyboard, and so is the field below it.
    if (now.label === null && now.keyboard === null)
      throw new Error(`${film}: picture ${i + 1} has no label and no keyboard`);
    const hidden =
      now.keyboard === null ? 0 : fieldEnd === null ? fieldBottom - fieldTop : Math.max(0, fieldEnd - now.keyboard);
    // A picture stays on the screen until the next one. One pixel is the edge's blur.
    if (hidden > 1) result.covered += (times[i + 1] ?? now.time) - now.time;
    if (hidden > 1) result.worst = Math.max(result.worst, Math.min(hidden, fieldBottom - fieldTop));
    if (now.label === null) result.unseen++;
    else {
      const step = Math.abs(now.label - last.label);
      if (step > 0) {
        result.moves++;
        restAt = now.time;
      }
      // Only from one picture to the next. What it moves while the keyboard hides the label is not a step anybody sees.
      if (i - lastIndex > 1) result.behind = Math.max(result.behind, step);
      else if (step > result.step) Object.assign(result, { step, stepMs: now.time - last.time });
      [last, lastIndex] = [now, i];
    }
    if (i && now.keyboard === null && seen[i - 1].keyboard !== null) goneAt = now.time;
    console.log(
      `${Math.round(now.time)} ms: field ${fieldEnd === null ? 'not seen' : `ends at ${fieldEnd}`}, keyboard ${now.keyboard === null ? 'not there' : `from ${now.keyboard}`}${hidden > 1 ? `, covers ${hidden} px` : ''}`,
    );
  });
  if (goneAt) result.after = Math.max(0, restAt - goneAt);
  // The film has to agree with what the accessibility tree says before and after it, and it has to show the keyboard.
  const isOpen = seen.map(({ keyboard }) => keyboard !== null);
  if (Math.abs(last.label - endTop) > 2) throw new Error(`${film}: the label ends at ${last.label}, not at ${endTop}`);
  if (isOpen[0] === isOpen.at(-1))
    throw new Error(`${film}: the keyboard does not ${isOpen[0] ? 'close' : 'open'} in it`);
  console.log(JSON.stringify(result));
}

/** Backwards from the last picture, where the place is known: a page that starts has nothing to begin from. */
function follow(film, ...box) {
  const [left, top, right, bottom] = box.map(Number);
  const width = Math.min(right - left, 200);
  const { times, bytes, size } = pictures(film, left, width);
  const row = STRIP + width;
  const height = bottom - top;
  const points = [];
  for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) points.push((top + y) * row + STRIP + x);
  const base = (times.length - 1) * size;
  const mean = points.reduce((sum, at) => sum + bytes[base + at], 0) / points.length;
  const contrast = points.reduce((sum, at) => sum + Math.abs(bytes[base + at] - mean), 0) / points.length;
  if (contrast < 5) throw new Error(`${film}: nothing to follow at ${box.join(' ')}`);
  const seen = times.map((time, picture) => {
    let best = contrast / 2;
    let found = null;
    for (let y = Math.max(0, top - 200); y <= Math.min(size / row - height, top + 200); y++) {
      let sum = 0;
      for (const at of points) sum += Math.abs(bytes[picture * size + at + (y - top) * row] - bytes[base + at]);
      if (sum / points.length < best) [best, found] = [sum / points.length, y];
    }
    return { time, y: found };
  });
  const first = seen.findIndex(({ y }) => y !== null);
  const places = seen.slice(first).filter(({ y }, i, all) => i === 0 || y !== all[i - 1].y);
  console.log(
    `${film}: first seen ${Math.round(seen[first].time)} ms into the film. ${places.map(({ time, y }) => `${y === null ? 'not found' : `${y - top} px from its place`} at ${Math.round(time - seen[first].time)} ms`).join(', ')}`,
  );
}

function table(label, file) {
  const runs = readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line));
  console.log(
    '| Movement | Run | Field covered | At most covered | Largest step | Pictures of the movement | Field moves on after the keyboard is gone |\n| --- | --- | --- | --- | --- | --- | --- |',
  );
  const middle = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];
  const percent = (r) => (r.travel ? Math.round((r.step / r.travel) * 100) : 0);
  for (const way of ['open', 'close']) {
    const own = runs.filter((r) => r.title.startsWith(way));
    for (const r of own) {
      console.log(
        `| ${label}, ${r.title.replace(' ', ' | ')} | ${Math.round(r.covered)} ms | ${r.worst} px | ${r.step} of ${r.travel} px (${percent(r)} %), ${Math.round(r.stepMs)} ms after the picture before | ${r.moves}${r.unseen ? `, ${r.unseen} with the label behind the keyboard (${r.behind} px)` : ''} | ${Math.round(r.after)} ms |`,
      );
    }
    const covered = own.map((r) => Math.round(r.covered));
    const steps = own.map(percent);
    console.log(
      `| **${label}, ${way}** | median (all) | **${middle(covered)} ms** (${Math.min(...covered)} to ${Math.max(...covered)}) | | **${middle(steps)} %** (${Math.min(...steps)} to ${Math.max(...steps)}) | | |`,
    );
  }
  if (runs.some((r) => r.travel < 20)) {
    console.log('FAIL: the field did not have to move in one of the runs. The table proves nothing.');
    process.exitCode = 1;
  }
}

if (mode === 'places') places(rest[0]);
else if (mode === 'measure') measure(...rest);
else if (mode === 'follow') follow(...rest);
else table(...rest);
