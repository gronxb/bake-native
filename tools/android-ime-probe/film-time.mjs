// For film.mjs: the times in Android's trace, and a slow film put back to normal speed.

/** How long the system's own keyboard animation takes on Android 9 and 10 (input_method_enter.xml, input_method_exit.xml). */
const KEYBOARD = { open: 200, close: 150 };
/** An animation starts between two frames and ends with one. */
const FRAMES = 60;

/** The text that atrace prints with the tags view and gfx. All results in ms. */
export function readTrace(text, way, run, scale, oursMs, systemPid, appPid) {
  const running = new Map();
  const animators = [];
  const stacks = new Map();
  let frame = 0;
  const drawn = new Map();
  const pictures = [];
  for (const line of text.split('\n')) {
    const found =
      /-(\d+)\s.*?\s([\d.]+): (?:tracing_mark_write|0): ([SFBE])(?:\|(\d+))?(?:\|([^|]*))?(?:\|(\S+))?/.exec(line);
    if (!found) continue;
    const [, thread, seconds, type, pid, name, cookie] = found;
    const time = Number(seconds) * 1000;
    if (type === 'S' && name === 'animator') running.set(`${pid} ${cookie}`, time);
    else if (type === 'F' && name === 'animator') {
      const from = running.get(`${pid} ${cookie}`);
      if (from !== undefined) animators.push({ pid, from, ms: time - from });
      running.delete(`${pid} ${cookie}`);
    } else if (type === 'B') {
      if (!stacks.has(thread)) stacks.set(thread, []);
      stacks.get(thread).push({ pid, name });
      if (pid === appPid && thread === appPid && name.startsWith('Choreographer#doFrame')) frame = time;
      // The app waits while this begins, so the picture is that of the frame before it.
      if (pid === appPid && name.startsWith('DrawFrame')) drawn.set(thread, frame);
    } else if (type === 'E') {
      const done = stacks.get(thread)?.pop();
      if (done?.pid === appPid && done.name.startsWith('queueBuffer') && drawn.has(thread)) {
        pictures.push({ from: drawn.get(thread), ms: time - drawn.get(thread) });
        drawn.delete(thread);
      }
    }
  }
  const only = (who, pid, ms) => {
    const fits = animators.filter((a) => a.pid === pid && a.ms > ms * scale - 5 && a.ms < ms * scale + FRAMES);
    if (fits.length === 1) return fits[0];
    const all = animators.map(
      (a) => `${a.pid === systemPid ? 'system' : a.pid === appPid ? 'app' : a.pid} ${Math.round(a.ms)} ms`,
    );
    throw new Error(
      `CANNOT ANSWER: ${way} ${run}, scale ${scale}: ${fits.length} animations in the trace fit ${who} (${ms * scale} ms). All: ${all.join(', ') || 'none'}`,
    );
  };
  const keyboard = only('the keyboard', systemPid, KEYBOARD[way]);
  const ours = only('our movement', appPid, Number(oursMs));
  const draws = pictures
    .filter(({ from }) => from >= ours.from && from <= ours.from + ours.ms)
    .map(({ ms }) => ms)
    .toSorted((a, b) => a - b);
  if (!draws.length)
    throw new Error(
      `CANNOT ANSWER: ${way} ${run}, scale ${scale}: the trace has no picture of the app during our movement`,
    );
  return {
    kind: 'trace',
    way,
    run: Number(run),
    scale: Number(scale),
    keyboard: keyboard.ms,
    ours: ours.ms,
    delay: ours.from - keyboard.from,
    draw: draws[draws.length >> 1],
  };
}

/** The log lines "<window|told|moved> <µs>". In ms after the keyboard's window; null for what the app does not log. */
export function readLog(text, way, run, scale) {
  const lines = [...text.matchAll(/^(window|told|moved) (\d+)$/gm)].map(([, what, time]) => ({
    what,
    ms: Number(time) / 1000,
  }));
  const window = lines.find(({ what }) => what === 'window');
  if (!window) throw new Error(`CANNOT ANSWER: ${way} ${run}, scale ${scale}: the keyboard logged nothing`);
  const moved = lines.find(({ what }) => what === 'moved');
  // The window is told more than once. The one that counts is the last before our movement.
  const told = moved && lines.findLast(({ what, ms }) => what === 'told' && ms <= moved.ms);
  const after = (line) => (line ? line.ms - window.ms : null);
  return { kind: 'log', way, run: Number(run), scale: Number(scale), told: after(told), moved: after(moved) };
}

const FRAME_MS = 1000 / 60;
const STILL_MS = 50;
const changed = (a, b) => a.field !== b.field || a.keyboard !== b.keyboard;

/** `samples` with a value for `key`, as a function of time: straight from one to the next. What is not there has no way in between. */
function line(samples, key) {
  let at = 0;
  return (time) => {
    if (samples[at].time > time) at = 0;
    while (at + 1 < samples.length && samples[at + 1].time <= time) at++;
    const [from, to] = [samples[at], samples[at + 1] ?? samples[at]];
    if (from[key] === null || to[key] === null || to === from || time <= from.time) return from[key];
    return from[key] + ((to[key] - from[key]) * (time - from.time)) / (to.time - from.time);
  };
}

/**
 * A film that is `scale` times slower, back at normal speed. The field comes `later` ms later than dividing gives: the part of its delay
 * after the keyboard that the scale did not make longer. `later` is 0 for a film at normal speed. `belowLabel` is from the label's lower
 * edge to the field's.
 */
export function atNormalSpeed({ samples: film, belowLabel }, scale, later) {
  const samples = film.slice();
  // A recorder may leave out pictures that do not change. The still time before the movement is not a slow part of it.
  const start = film.findIndex((s, i) => i > 0 && changed(s, film[i - 1]));
  if (start > 0 && film[start].time - film[start - 1].time > STILL_MS) {
    samples.splice(start, 0, { ...film[start - 1], time: film[start].time - STILL_MS });
  }
  const keyboard = line(samples, 'keyboard');
  // Where the label is behind the keyboard, the field is on its way between the places before and after.
  const field = line(
    samples.filter((s) => s.field !== null),
    'field',
  );
  const [first, last] = [samples[0].time / scale, samples.at(-1).time / scale];
  const fieldAt = (ms) => field((ms - later) * scale);
  let covered = 0;
  let worst = 0;
  for (let ms = first; ms <= last + Math.abs(later); ms++) {
    const top = keyboard(ms * scale);
    const hidden = top === null ? 0 : fieldAt(ms) - top;
    // One pixel is the edge's blur.
    if (hidden > 1) covered++;
    worst = Math.max(worst, hidden);
  }
  // Closing: the keyboard is gone, but the page is not down yet, so there is empty space where the keyboard was.
  const gone = samples.findLastIndex((s) => s.keyboard !== null) + 1;
  const rest = samples.findLast((s) => s.field !== null).field;
  let empty = 0;
  let emptyPx = 0;
  if (gone > 0 && gone < samples.length) {
    for (let ms = samples[gone].time / scale; ms <= last + Math.abs(later); ms++) {
      const away = rest - fieldAt(ms);
      if (away > 1) empty++;
      emptyPx = Math.max(emptyPx, away);
    }
  }
  // A step is only what a user can see: the label is above the keyboard before and after it.
  const seenAt = (ms) => {
    const top = keyboard(ms * scale);
    const sample = samples.findLast((s) => s.time <= (ms - later) * scale) ?? samples[0];
    return sample.field !== null && (top === null || fieldAt(ms) - belowLabel <= top) ? fieldAt(ms) : null;
  };
  let step = 0;
  for (let phase = 0; phase < FRAME_MS; phase++) {
    let before = seenAt(first + phase);
    for (let ms = first + phase + FRAME_MS; ms <= last + Math.abs(later) + FRAME_MS; ms += FRAME_MS) {
      const now = seenAt(ms);
      if (now !== null && before !== null) step = Math.max(step, Math.abs(now - before));
      before = now;
    }
  }
  let moves = 0;
  let gap = 0;
  samples.forEach((now, i) => {
    const before = samples[i - 1];
    if (!before || !changed(now, before)) return;
    moves++;
    gap = Math.max(gap, (now.time - before.time) / scale);
  });
  return { covered, worst, empty, emptyPx, step, moves, gap };
}
