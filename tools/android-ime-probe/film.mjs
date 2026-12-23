// For film.sh. What does not get slower with the animation scale is added in film-time.mjs.
//   places <name>    stdin: a uiautomator dump. "left top right bottom" of the label, then of the text field with that name
//   trace <atrace text> <open|close> <run> <scale> <ms of our movement> <pid of system_server> <pid of the app>
//   log <log lines of ImeTimes> <open|close> <run> <scale>
//   measure <film> <open|close> <run> <scale> <screen, WxH> <keyboard's bottom> <label before> <field before> <label after> <field after>
//                    one line for each picture. All three end with a line of JSON
//   table <label> <file>   the results of all runs
//   follow <film> <WxH of the screen> <left top right bottom>   where something was before it came to this place, picture by picture
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { atNormalSpeed, readLog, readTrace } from './film-time.mjs';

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
function pictures(film, left, width, screen) {
  const size = screen ? `scale=${screen.replace('x', ':')},` : '';
  const filter = `${size}format=gray,split[a][b];[a]crop=${STRIP}:ih:4:0[strip];[b]crop=${width}:ih:${left}:0[label];[strip][label]hstack,showinfo`;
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

function measure(film, way, run, scale, screen, bottomOfKeyboard, ...boxes) {
  const [left, top, right, bottom, , fieldTop, , fieldBottom, , endTop] = boxes.map(Number);
  const width = Math.min(right - left, 200);
  const height = bottom - top;
  const { times, bytes, size } = pictures(film, left, width, screen);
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
  console.log(`== ${way} ${run}, scale ${scale}`);
  const samples = seen.map(({ time, label, keyboard }) => {
    const field = label === null ? null : label + fieldBottom - top;
    // A label that is not found is behind the keyboard, and so is the field below it.
    if (field === null && keyboard === null)
      throw new Error(`${film}: at ${time} ms there is no label and no keyboard`);
    console.log(
      `${Math.round(time)} ms: field ${field === null ? 'not seen' : `ends at ${field}`}, keyboard ${keyboard === null ? 'not there' : `from ${keyboard}`}`,
    );
    return { time, field, keyboard };
  });
  const last = seen.findLast(({ label }) => label !== null);
  // The film has to agree with what the accessibility tree says before and after it, and it has to show the keyboard.
  const isOpen = seen.map(({ keyboard }) => keyboard !== null);
  if (Math.abs(last.label - endTop) > 2) throw new Error(`${film}: the label ends at ${last.label}, not at ${endTop}`);
  if (isOpen[0] === isOpen.at(-1))
    throw new Error(`${film}: the keyboard does not ${isOpen[0] ? 'close' : 'open'} in it`);
  const result = {
    kind: 'film',
    way,
    run: Number(run),
    scale: Number(scale),
    travel: Math.abs(endTop - top),
    belowLabel: fieldBottom - bottom,
    samples,
  };
  console.log(JSON.stringify(result));
}

/**
 * Where something was before it came to its place, which is known from the last picture. A window that opens also fades in, so what is
 * compared is the pattern (normalized cross-correlation): paler or darker, it stays the same.
 */
function follow(film, screen, ...box) {
  const [left, top, right, bottom] = box.map(Number);
  const width = Math.min(right - left, 200);
  const { times, bytes, size } = pictures(film, left, width, screen);
  const row = STRIP + width;
  const height = bottom - top;
  const points = [];
  for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) points.push((top + y) * row + STRIP + x);
  const base = (times.length - 1) * size;
  const mean = points.reduce((sum, at) => sum + bytes[base + at], 0) / points.length;
  const pattern = points.map((at) => bytes[base + at] - mean);
  const strength = Math.sqrt(pattern.reduce((sum, v) => sum + v * v, 0));
  if (strength / Math.sqrt(points.length) < 5) throw new Error(`${film}: nothing to follow at ${box.join(' ')}`);
  const seen = times.map((time, picture) => {
    let best = 0.8;
    let found = null;
    for (let y = Math.max(0, top - 200); y <= Math.min(size / row - height, top + 200); y++) {
      const from = picture * size + (y - top) * row;
      let sum = 0;
      let squares = 0;
      let product = 0;
      for (let i = 0; i < points.length; i++) {
        const v = bytes[from + points[i]];
        sum += v;
        squares += v * v;
        product += v * pattern[i];
      }
      const spread = Math.sqrt(Math.max(0, squares - (sum * sum) / points.length));
      // Under one level of gray it is noise of the film.
      if (spread / Math.sqrt(points.length) < 1) continue;
      const alike = product / (spread * strength);
      if (alike > best) [best, found] = [alike, y];
    }
    return { time, y: found };
  });
  const first = seen.findIndex(({ y }) => y !== null);
  const places = seen.slice(first).filter(({ y }, i, all) => i === 0 || y !== all[i - 1].y);
  const moves = places.some(({ y }) => y !== null && Math.abs(y - top) > 1);
  console.log(
    `${film}: ${moves ? 'MOVES' : 'does not move'}. ${places.map(({ time, y }) => `${y === null ? 'not found' : `${y - top} px from its place`} at ${Math.round(time - seen[first].time)} ms`).join(', ')}`,
  );
}

const middle = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];
const range = (list, unit) =>
  `**${Math.round(middle(list))} ${unit}** (${Math.round(Math.min(...list))} to ${Math.round(Math.max(...list))})`;

function table(label, file) {
  const all = readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line));
  const pick = (kind, way, scale) => all.filter((r) => r.kind === kind && r.way === way && r.scale === scale);
  const failures = [];
  console.log('From the trace, median (all runs):\n');
  console.log(
    '| Movement | Speed | Keyboard moves for | Ours moves for | Ours starts later by | From our frame to its picture |\n| --- | --- | --- | --- | --- | --- |',
  );
  for (const way of ['open', 'close']) {
    for (const scale of [1, 10]) {
      const runs = pick('trace', way, scale);
      console.log(
        `| ${label}, ${way} | ${scale === 1 ? 'normal' : '10 times slower'} | ${['keyboard', 'ours', 'delay', 'draw']
          .map((key) =>
            range(
              runs.map((r) => r[key]),
              'ms',
            ),
          )
          .join(' | ')} |`,
      );
    }
    for (const key of ['keyboard', 'ours']) {
      const [normal, slow] = [1, 10].map((scale) => middle(pick('trace', way, scale).map((r) => r[key])));
      // Both end with a frame, so a movement can take up to one frame longer than its time.
      if (Math.abs(slow / 10 - normal) > 20) {
        failures.push(
          `${way}: ${key} takes ${Math.round(normal)} ms and ${Math.round(slow)} ms, not ten times as long`,
        );
      }
    }
  }
  console.log('\nFrom the log lines at normal speed, after the keyboard said its window is shown or hidden:\n');
  console.log(
    '| Movement | Our helper window was told | Our first moved frame | From told to moved | Runs |\n| --- | --- | --- | --- | --- |',
  );
  for (const way of ['open', 'close']) {
    const runs = pick('log', way, 1);
    const whole = runs.filter((r) => r.told !== null && r.moved !== null);
    const cells = [(r) => r.told, (r) => r.moved, (r) => r.moved - r.told].map((of) =>
      whole.length ? range(whole.map(of), 'ms') : '-',
    );
    console.log(
      `| ${label}, ${way} | ${cells.join(' | ')} | ${whole.length} of ${runs.length}${whole.length ? '' : ', this app has no such log lines'} |`,
    );
  }
  console.log('\nWhat a user sees at 60 Hz, from the slow films with the delays of normal speed:\n');
  console.log(
    '| Movement | Run | Field covered, median delay | Field covered, worst delay | At most covered | Largest visible step | Pictures of the movement | Check: covered in the film at normal speed |\n| --- | --- | --- | --- | --- | --- | --- | --- |',
  );
  for (const way of ['open', 'close']) {
    const lag = (r) => r.delay + r.draw;
    const lags = pick('trace', way, 1).map(lag);
    // Opening, the field is covered until it moves away. Closing, it is covered when it comes down too early.
    const worstLag = way === 'open' ? Math.max(...lags) : Math.min(...lags);
    const rows = pick('film', way, 10).map((film) => {
      const own = pick('trace', way, 10).find((r) => r.run === film.run);
      const check = pick('film', way, 1).find((r) => r.run === film.run);
      if (film.travel < 20) failures.push(`${way} ${film.run}: the field did not have to move`);
      const percent = (px) => (film.travel ? (px / film.travel) * 100 : 0);
      const seen = atNormalSpeed(film, 10, middle(lags) - lag(own) / 10);
      const late = atNormalSpeed(film, 10, worstLag - lag(own) / 10);
      const raw = atNormalSpeed(check, 1, 0);
      return {
        ...seen,
        run: film.run,
        late: late.covered,
        step: percent(seen.step),
        check: raw.covered,
        checkGap: raw.gap,
      };
    });
    for (const r of rows) {
      console.log(
        `| ${label}, ${way} | ${r.run} | ${r.covered} ms | ${r.late} ms | ${Math.round(r.worst)} px | ${way === 'open' ? 'about ' : ''}${Math.round(r.step)} % | ${r.moves}, at most ${Math.round(r.gap)} ms apart | ${r.check} ms, pictures up to ${Math.round(r.checkGap)} ms apart |`,
      );
      if (r.gap > 17)
        failures.push(`${way} ${r.run}: pictures ${Math.round(r.gap)} ms apart are too few, also in the slow film`);
    }
    console.log(
      `| **${label}, ${way}** | median (all) | ${range(
        rows.map((r) => r.covered),
        'ms',
      )} | ${range(
        rows.map((r) => r.late),
        'ms',
      )} | | ${range(
        rows.map((r) => r.step),
        '%',
      )} | | ${range(
        rows.map((r) => r.check),
        'ms',
      )} |`,
    );
  }
  console.log(
    '\nThe covered time is exact to about the distance between two pictures plus 3 ms. The step is that of the least lucky 60 Hz picture. While opening it depends on the moment the label goes behind the keyboard, so take it from the curve and not from here.',
  );
  console.log('\nClosing, how long there is empty space of 2 px or more after the keyboard is gone:\n');
  console.log(
    '| Movement | Run | Empty space, median delay | Empty space, worst delay | At most empty |\n| --- | --- | --- | --- | --- |',
  );
  const lags = (scale) => pick('trace', 'close', scale).map((r) => ({ run: r.run, ms: r.delay + r.draw }));
  const normal = lags(1).map((r) => r.ms);
  const gaps = pick('film', 'close', 10).map((film) => {
    const own = lags(10).find((r) => r.run === film.run).ms / 10;
    const usual = atNormalSpeed(film, 10, middle(normal) - own);
    const late = atNormalSpeed(film, 10, Math.max(...normal) - own);
    console.log(
      `| ${label}, close | ${film.run} | ${usual.empty} ms | ${late.empty} ms | ${Math.round(usual.emptyPx)} of ${film.travel} px |`,
    );
    return [usual.empty, late.empty];
  });
  const [usual, late] = [0, 1].map((i) =>
    range(
      gaps.map((g) => g[i]),
      'ms',
    ),
  );
  console.log(`| **${label}, close** | median (all) | ${usual} | ${late} | |`);
  console.log('\nFor the choice: opening counts the covered time, closing counts the empty space.');
  for (const failure of failures) console.log(`FAIL: ${failure}. The table proves nothing.`);
  if (failures.length) process.exitCode = 1;
}

if (mode === 'places') places(rest[0]);
else if (mode === 'trace') console.log(JSON.stringify(readTrace(readFileSync(rest[0], 'utf8'), ...rest.slice(1))));
else if (mode === 'log') console.log(JSON.stringify(readLog(readFileSync(rest[0], 'utf8'), ...rest.slice(1))));
else if (mode === 'measure') measure(...rest);
else if (mode === 'follow') follow(...rest);
else table(...rest);
