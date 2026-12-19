import { useState, useEffect } from 'octane';
import { signal$, createScope } from 'octane/signals';
import { exposeState } from '@bake-native/octane/devtools';
import { Pressable, Text, View, transform } from '@bake-native/octane';
import { endTouch, moveTouch, resetTouch, startTouch, touch, touchHint } from './touch.js';
import { INITIAL_COUNT, revealTiles, tileGroups } from './tiles.js';

// Native view stress. COUNTS[k] rounded tiles, each a real native view (one node per tile, no
// canvas), laid out on a grid whose colors draw a pixel-art octopus. A plain requestAnimationFrame
// loop moves them by writing each tile's `transform` through a signal bound to its style, so a
// frame touches exactly the views that moved and no component renders.
//
// Two motions:
// - touch (default): tiles fly in from a scatter, then rest. A finger pushes the tiles around it
//   out of a round hole (each one springs toward a radially displaced target), and they spring
//   back home after it passes. A double tap sends a shockwave ring over the grid. Tiles at rest
//   are skipped: no transform is written, so views/frame drops to 0 when nothing moves.
//   Shockwaves (`shockwaves`) is the double tap made repeatable for measurements: from the tiles
//   at home, a shockwave from the stage center every SHOCK_LIFE seconds until pressed again.
// - auto: PER_FRAME tiles a frame cycle through three formations (a wave over the grid, a
//   vortex, the octopus) and blend between them. measure-*.mjs switch to it (`mode-auto`): it is
//   the one measured (the touch motion writes only what a finger moves).
//
// HUD: the native Perf Monitor publishes the same render cadence it displays in its capsule.
// The browser and production cores fall back to explicitly labeled rAF throughput. The raw
// content, vsync and rAF rates remain separate in benchmark stats. JS ms/frame = the loop's own work
// (performance.now() around it), views/frame = transforms written per frame (averaged over 500 ms;
// `peakViewsPerFrame` is the window's largest frame). `bake inspect state stress` returns the same
// numbers, and `bake inspect perf` the core's commit / layout / JS costs.
const W = 360;
const H = 520;
const MAX = 4800;
const PER_FRAME = 400;
const COUNTS = [600, 1200, 2400, 4800];
/** Seconds per formation, and the share of it spent blending into the next (auto mode). */
const PHASE = 5;
const BLEND = 0.3;

// Touch physics (px, seconds).
/** Radius a finger affects, and the radius of the hole it opens. */
const R_OUT = 0.165 * W;
const R_IN = 0.12 * W;
/** Hole profile: a tile at distance d from the finger is pushed out to d + R_IN * (1 - d / R_OUT)^P.
 * The map stays monotonic in d (no tile lands inside the hole, rows keep their order) while
 * P * R_IN / R_OUT < 1; its slope at the rim is 0.05 for P = 1.3, so the rows bunch there like a
 * lens and bend less with distance. */
const PROFILE = 1.3;
/** Spring toward the (displaced) target: stiffness 1/s², damping ratio. */
const STIFFNESS = 170;
const DAMPING = 2 * 0.62 * Math.sqrt(STIFFNESS);
/** Longest physics step; a slower frame is split. */
const STEP = 1 / 60;
/** A tile sleeps once it is this close to home (px) and this slow (px/s). */
const REST_POS = 0.05;
const REST_VEL = 2;
/** Shockwave: ring speed, ring half-width, life, and peak push (px/s²). */
const SHOCK_SPEED = 700;
const SHOCK_WIDTH = 28;
const SHOCK_LIFE = 1.1;
const SHOCK_PUSH = 9000;
/** Scatter → formation at start: seconds per tile, and the largest start delay. */
const INTRO_FLY = 1.4;
const INTRO_STAGGER = 0.6;

// Our own pixel art: 15 x 11 ('#' body, 'o' eye).
const GLYPH = [
  '....#######....',
  '..###########..',
  '.#############.',
  '.###oo###oo###.',
  '.###oo###oo###.',
  '.#############.',
  '.#############.',
  '..###########..',
  '.##.##.#.##.##.',
  '##..#..#..#..##',
  '#..##..#..##..#',
];

// One keyless signal per tile, in a scope this module owns: the loop writes them from
// requestAnimationFrame, outside any component.
const squares = createScope({ scopeKey: 'stress-views' });
const cells = Array.from({ length: MAX }, (_, i) => ({ id: i, t$: squares.signal$(null, transform().translate(0, 0)) }));
const touchAt$ = signal$('translate(0px, 0px)');
const touchShown$ = signal$('0');
const hint$ = signal$('');

const commas = (v) => String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const hex = (v) => {
  const s = Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16);
  return s.length < 2 ? '0' + s : s;
};
function hsl(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return '#' + hex(f(0)) + hex(f(8)) + hex(f(4));
}

/** Everything that depends only on the tile count. */
function geometry(n) {
  const cols = Math.ceil(Math.sqrt((n * W) / H));
  const rows = Math.ceil(n / cols);
  const pitch = Math.min(W / cols, H / rows);
  const size = Math.max(2, Math.floor(pitch * 0.78));
  const ox = (W - cols * pitch) / 2;
  const oy = (H - rows * pitch) / 2;
  const hx = new Float32Array(n);
  const hy = new Float32Array(n);
  const inGlyph = new Uint8Array(n);
  const color = new Array(n);
  const gw = W * 0.92;
  const gpx = gw / GLYPH[0].length;
  const gx0 = (W - gw) / 2;
  const gy0 = (H - gpx * GLYPH.length) / 2;
  for (let i = 0; i < n; i++) {
    const c = i % cols;
    const r = Math.floor(i / cols);
    hx[i] = ox + c * pitch;
    hy[i] = oy + r * pitch;
    const gc = Math.floor((hx[i] + size / 2 - gx0) / gpx);
    const gr = Math.floor((hy[i] + size / 2 - gy0) / gpx);
    const ch = gr >= 0 && gr < GLYPH.length && gc >= 0 && gc < GLYPH[0].length ? GLYPH[gr][gc] : '.';
    inGlyph[i] = ch === '.' ? 0 : 1;
    // Body: violet to pink across, lighter at the top; eyes near white; the rest a dim grid.
    color[i] =
      ch === '#' ? hsl(268 + (c / cols) * 60, 0.8, 0.62 - (r / rows) * 0.16)
      : ch === 'o' ? '#f4f1ff'
      : hsl(230 + (r / rows) * 30, 0.25, 0.13 + ((c * 7 + r * 13) % 5) * 0.008);
  }
  return { n, size, hx, hy, inGlyph, color, groups: tileGroups(cells, n) };
}

const loop = { n: INITIAL_COUNT, g: geometry(INITIAL_COUNT), mode: 'touch', speed: 1, t: 0, cursor: 0, raf: 0 };
const stats = { fps: 0, contentFps: null, vsyncFps: null, dropped: null, jsMs: 0, jsMaxMs: 0, viewsPerFrame: 0, n: loop.n, frames: 0, mode: loop.mode, peakViewsPerFrame: 0, writes: 0 };
const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;
exposeState('stress', () => stats);
globalThis.__stress = stats;

// Touch mode state, per tile: offset from home (px), velocity (px/s), the offset last written,
// awake flag; the scatter start for the intro.
const ox = new Float32Array(MAX);
const oy = new Float32Array(MAX);
const vx = new Float32Array(MAX);
const vy = new Float32Array(MAX);
const wx = new Float32Array(MAX);
const wy = new Float32Array(MAX);
const awake = new Uint8Array(MAX);
const sx = new Float32Array(MAX);
const sy = new Float32Array(MAX);
const delay = new Float32Array(MAX);
/** Active shockwaves: center and age (s). */
const shocks = [];
/** Repeating shockwaves (the Shockwaves button, a fixed scenario for measurements): one from the
 *  stage center every SHOCK_LIFE seconds, the tiles at home before the first. */
const shockLoop = { on: false, t: 0 };
const intro = { on: false, t: 0 };
let awakeCount = 0;
/** Transforms written this frame (both modes). */
let written = 0;

function write(i, x, y) {
  cells[i].t$.set(transform().translate(r1(x), r1(y)));
  written += 1;
}

/** Every tile at home, at rest (touch mode's resting state), written once. */
function placeHome() {
  const g = loop.g;
  squares.batch(() => {
    for (let i = 0; i < g.n; i++) {
      ox[i] = oy[i] = vx[i] = vy[i] = wx[i] = wy[i] = 0;
      awake[i] = 0;
      write(i, g.hx[i], g.hy[i]);
    }
  });
  awakeCount = 0;
}

/** Scatter every tile over the stage; they fly home over about two seconds. */
function startIntro() {
  const g = loop.g;
  // A fixed seed: the same scatter every run (and in a baked first frame).
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < g.n; i++) {
    sx[i] = rnd() * (W - g.size) - g.hx[i];
    sy[i] = rnd() * (H - g.size) - g.hy[i];
    delay[i] = rnd() * INTRO_STAGGER;
    ox[i] = sx[i];
    oy[i] = sy[i];
    vx[i] = vy[i] = 0;
    awake[i] = 1;
  }
  awakeCount = g.n;
  shocks.length = 0;
  intro.on = true;
  intro.t = 0;
  squares.batch(() => {
    for (let i = 0; i < g.n; i++) {
      wx[i] = ox[i];
      wy[i] = oy[i];
      write(i, g.hx[i] + ox[i], g.hy[i] + oy[i]);
    }
  });
}

function stepIntro(dt) {
  const g = loop.g;
  intro.t += dt;
  const t = intro.t;
  for (let i = 0; i < g.n; i++) {
    const u = Math.max(0, Math.min(1, (t - delay[i]) / INTRO_FLY));
    const e = 1 - (1 - u) * (1 - u) * (1 - u);
    ox[i] = sx[i] * (1 - e);
    oy[i] = sy[i] * (1 - e);
  }
  if (t >= INTRO_FLY + INTRO_STAGGER) intro.on = false;
}

/** One physics step of dt seconds over the tiles that are awake or pushed. */
function stepPhysics(dt) {
  const g = loop.g;
  const n = g.n;
  const half = g.size / 2;
  const tx = touch.x;
  const ty = touch.y;
  const pushing = touch.down;
  for (let s = shocks.length - 1; s >= 0; s--) {
    shocks[s].age += dt;
    if (shocks[s].age > SHOCK_LIFE) shocks.splice(s, 1);
  }
  const shocking = shocks.length > 0;
  for (let i = 0; i < n; i++) {
    const cx = g.hx[i] + half;
    const cy = g.hy[i] + half;
    let targetX = 0;
    let targetY = 0;
    let ax = 0;
    let ay = 0;
    let pushed = false;
    if (pushing) {
      const dx = cx - tx;
      const dy = cy - ty;
      if (dx < R_OUT && dx > -R_OUT && dy < R_OUT && dy > -R_OUT) {
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < R_OUT) {
          const push = R_IN * Math.pow(1 - d / R_OUT, PROFILE);
          if (d > 0.01) {
            targetX = (dx / d) * push;
            targetY = (dy / d) * push;
          } else {
            const a = i * 2.39996;
            targetX = Math.cos(a) * push;
            targetY = Math.sin(a) * push;
          }
          pushed = true;
        }
      }
    }
    if (shocking) {
      for (let s = 0; s < shocks.length; s++) {
        const k = shocks[s];
        const dx = cx - k.x;
        const dy = cy - k.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        const off = (d - k.age * SHOCK_SPEED) / SHOCK_WIDTH;
        if (off > -3 && off < 3 && d > 0.01) {
          const f = SHOCK_PUSH * (1 - k.age / SHOCK_LIFE) * Math.exp(-off * off);
          ax += (dx / d) * f;
          ay += (dy / d) * f;
          pushed = true;
        }
      }
    }
    if (!pushed && !awake[i]) continue;
    if (awake[i] !== 1) {
      if (!awake[i]) awakeCount += 1;
      awake[i] = 1;
    }
    // Semi-implicit Euler: the spring toward the target, damping, the shockwave.
    vx[i] += (ax + STIFFNESS * (targetX - ox[i]) - DAMPING * vx[i]) * dt;
    vy[i] += (ay + STIFFNESS * (targetY - oy[i]) - DAMPING * vy[i]) * dt;
    ox[i] += vx[i] * dt;
    oy[i] += vy[i] * dt;
    if (!pushed && Math.abs(ox[i]) < REST_POS && Math.abs(oy[i]) < REST_POS && Math.abs(vx[i]) < REST_VEL && Math.abs(vy[i]) < REST_VEL) {
      ox[i] = oy[i] = vx[i] = vy[i] = 0;
      awake[i] = 2; // written home once more below, then asleep
    }
  }
}

/** Writes the transforms of the tiles that moved at least 0.1 px since their last write. */
// BAKE_PHASE_TIMINGS=1 builds log the frame's parts by the wall clock (the
// driven clock stands still within a frame): `physics`, `writes` (the transforms built and set
// inside the batch) and `flush` (from the batch callback's end until the batch returns: Octane's
// render, diff and the batch encode).
const phaseNow = globalThis.__bakeWallNow ?? (() => performance.now());
let writesEnd = 0;

function flush() {
  const g = loop.g;
  if (awakeCount === 0) return;
  const t0 = __BAKE_PHASE_TIMINGS__ ? phaseNow() : 0;
  squares.batch(() => {
    for (let i = 0; i < g.n; i++) {
      if (!awake[i]) continue;
      const x = ox[i];
      const y = oy[i];
      if (awake[i] === 2) {
        awake[i] = 0;
        awakeCount -= 1;
        if (wx[i] === 0 && wy[i] === 0) continue;
      } else if (Math.abs(x - wx[i]) < 0.1 && Math.abs(y - wy[i]) < 0.1) continue;
      wx[i] = x;
      wy[i] = y;
      write(i, g.hx[i] + x, g.hy[i] + y);
    }
    if (__BAKE_PHASE_TIMINGS__) writesEnd = phaseNow();
  });
  if (__BAKE_PHASE_TIMINGS__) {
    console.log('\u0001bake:phase writes ' + (writesEnd - t0));
    console.log('\u0001bake:phase flush ' + (phaseNow() - writesEnd));
  }
}

/** VITE_STRESS_TRACE=1: one console line per frame that moved tiles (physics / flush ms, writes),
 *  for the Android shockwave measurement (the host's frame log has the rest). */
const TRACE = import.meta.env.VITE_STRESS_TRACE === '1';
let physMs = 0;

function tickTouch(dt) {
  if (shockLoop.on) {
    shockLoop.t += dt;
    if (shockLoop.t >= SHOCK_LIFE) {
      shockLoop.t -= SHOCK_LIFE;
      shocks.push({ x: W / 2, y: H / 2, age: 0 });
    }
  }
  if (!intro.on && awakeCount === 0 && !touch.down && shocks.length === 0) return;
  const p0 = TRACE ? performance.now() : 0;
  if (intro.on) {
    stepIntro(dt);
    if (!intro.on) {
      // Landed: everything sits exactly at home; let flush write it and put it to sleep.
      for (let i = 0; i < loop.g.n; i++) awake[i] = 2;
    }
  } else {
    const t0 = phaseNow();
    const steps = Math.ceil(dt / STEP);
    for (let s = 0; s < steps; s++) stepPhysics(dt / steps);
    if (__BAKE_PHASE_TIMINGS__) console.log('\u0001bake:phase physics ' + (phaseNow() - t0));
  }
  const p1 = TRACE ? performance.now() : 0;
  physMs = p1 - p0;
  flush();
  if (TRACE) console.log('stress frame t=' + p0.toFixed(2) + ' phys=' + physMs.toFixed(2) + ' flush=' + (performance.now() - p1).toFixed(2) + ' writes=' + written + ' shocks=' + shocks.length);
}

const out = { x: 0, y: 0, r: 0, s: 1 };
/** Formation k for tile i at time t, into `out` (auto mode). */
function formation(k, i, t, g) {
  const x0 = g.hx[i];
  const y0 = g.hy[i];
  if (k === 0) {
    out.x = x0;
    out.y = y0 + 14 * Math.sin(x0 * 0.03 + t * 2.2) + 8 * Math.sin(y0 * 0.05 - t * 1.3);
    out.r = 45 * Math.sin(x0 * 0.02 + y0 * 0.015 + t * 1.8);
    out.s = 1;
  } else if (k === 1) {
    const rr = Math.sqrt((i + 0.5) / g.n) * 0.47 * W;
    const a = i * 2.39996 + t * (1.1 - rr / 300);
    out.x = W / 2 + rr * Math.cos(a) - g.size / 2;
    out.y = H / 2 + rr * Math.sin(a) - g.size / 2;
    out.r = (a * 57.29578) % 360;
    out.s = 0.6 + rr / W;
  } else if (g.inGlyph[i]) {
    const d = Math.hypot(x0 - W / 2, y0 - H / 2);
    out.x = x0;
    out.y = y0;
    out.r = 0;
    out.s = 1 + 0.18 * Math.sin(d * 0.05 - t * 4);
  } else {
    out.x = x0;
    out.y = y0;
    out.r = t * 90 + i;
    out.s = 0.3;
  }
}

/** Writes tile i's transform for the loop's current time (auto mode). */
function place(i, g, t) {
  const p = t / PHASE;
  const a = Math.floor(p) % 3;
  const frac = p - Math.floor(p);
  const u = Math.max(0, (frac - (1 - BLEND)) / BLEND);
  const w = u * u * (3 - 2 * u);
  formation(a, i, t, g);
  let x = out.x, y = out.y, r = out.r, s = out.s;
  if (w > 0) {
    formation((a + 1) % 3, i, t, g);
    x += (out.x - x) * w;
    y += (out.y - y) * w;
    r += (out.r - r) * w;
    s += (out.s - s) * w;
  }
  cells[i].t$.set(transform().translate(r1(x), r1(y)).rotate(r1(r)).scale(r2(s)));
  written += 1;
}

function placeAll() {
  squares.batch(() => {
    for (let i = 0; i < loop.n; i++) place(i, loop.g, loop.t);
  });
}

function tickAuto(dt) {
  loop.t += dt * loop.speed;
  const g = loop.g;
  const k = Math.min(PER_FRAME, g.n);
  squares.batch(() => {
    for (let j = 0; j < k; j++) place((loop.cursor + j) % g.n, g, loop.t);
  });
  loop.cursor = (loop.cursor + k) % g.n;
}

/** Starts the current mode from scratch: the intro (touch) or every tile placed (auto). */
function enterMode() {
  hint$.set(loop.mode === 'touch' ? touchHint : PER_FRAME + ' tiles a frame cycle through three formations');
  resetTouch();
  touchShown$.set('0');
  shocks.length = 0;
  shockLoop.on = false;
  intro.on = false;
  stats.mode = loop.mode;
  if (loop.mode === 'touch') startIntro();
  else placeAll();
}

function showTouch() {
  touchAt$.set('translate(' + (touch.x - R_OUT).toFixed(1) + 'px, ' + (touch.y - R_OUT).toFixed(1) + 'px)');
}
function onDown(e) {
  if (loop.mode !== 'touch' || touch.down) return;
  const shock = startTouch(e);
  if (intro.on) {
    // A touch during the fly-in hands the tiles to the physics where they are.
    intro.on = false;
    for (let i = 0; i < loop.g.n; i++) awake[i] = 1;
  }
  if (shock) shocks.push({ x: touch.x, y: touch.y, age: 0 });
  showTouch();
  touchShown$.set('1');
}
function onMove(e) {
  if (!touch.down || e.pointerId !== touch.id) return;
  moveTouch(e);
  showTouch();
}
function onUp(e) {
  if (!touch.down || e.pointerId !== touch.id) return;
  touchShown$.set('0');
  const hint = endTouch(e);
  if (hint) hint$.set(hint);
}

// Place the tiles before the first render so the baked frame can show them.
enterMode();

function TileBatch({ group, g }) @{
  const size = g.size;
  const radius = Math.max(1, Math.round(g.size * 0.28));
  @for (const c of group; key c.id) {
    <View class="cell" style={{ width: size, height: size, borderRadius: radius, backgroundColor: g.color[c.id], transform: c.t$ }} />
  }
}

// Update all four readouts in one render, independently of the tile tree.
function Hud() @{
  const [hud, setHud] = useState({ fps: '—', label: 'FPS', js: '0.00', vpf: '0' });
  useEffect(() => {
    let last = 0;
    let windowStart = 0;
    let frames = 0;
    let jsTotal = 0;
    let jsMax = 0;
    let views = 0;
    let peak = 0;
    const tick = (now) => {
      loop.raf = requestAnimationFrame(tick);
      const dt = last ? Math.min(now - last, 100) / 1000 : 1 / 60;
      last = now;
      const t0 = performance.now();
      written = 0;
      if (loop.mode === 'touch') tickTouch(Math.min(dt, 0.05));
      else tickAuto(dt);
      const ms = performance.now() - t0;
      frames += 1;
      stats.frames += 1;
      stats.writes += written;
      jsTotal += ms;
      views += written;
      if (written > peak) peak = written;
      if (ms > jsMax) jsMax = ms;
      if (!windowStart) windowStart = now;
      if (now - windowStart >= 500) {
        stats.fps = (frames * 1000) / (now - windowStart);
        // [content fps, vsync fps, dropped, hitches] from a debug core; none: the rAF rate. A host
        // reports a refresh that applied only direct cells as a frame too (the perf monitor's
        // contract), so the card counts those frames as well.
        const screen = globalThis.__bakePerfFrames?.();
        stats.contentFps = screen ? screen[0] : null;
        stats.vsyncFps = screen ? screen[1] : null;
        stats.dropped = screen ? screen[2] : null;
        stats.jsMs = jsTotal / frames;
        stats.jsMaxMs = jsMax;
        stats.viewsPerFrame = Math.round(views / frames);
        stats.peakViewsPerFrame = peak;
        stats.n = loop.g.n;

        const headline = globalThis.__bakePerfHeadline?.();
        if (TRACE) console.log('stress hud fps=' + (screen ? screen[0] : stats.fps).toFixed(1) + ' vsync=' + (screen ? screen[1].toFixed(1) : '-') + ' raf=' + stats.fps.toFixed(1));
        setHud({
          fps: headline ?? stats.fps.toFixed(0),
          label: headline !== undefined ? 'RENDER CADENCE' : 'RAF FPS',
          js: stats.jsMs.toFixed(2),
          vpf: commas(stats.viewsPerFrame),
        });
        windowStart = now;
        frames = 0;
        jsTotal = 0;
        jsMax = 0;
        views = 0;
        peak = 0;
      }
    };
    loop.raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(loop.raf);
  }, []);

  <View class="hud" testID="hud">
    <View class="hud-item hud-rate"><Text accessibilityRole="paragraph" class="hud-value" testID="fps">{hud.fps}</Text><Text accessibilityRole="paragraph" class="hud-label">{hud.label}</Text></View>
    <View class="hud-item"><Text accessibilityRole="paragraph" class="hud-value" testID="js-ms">{hud.js}</Text><Text accessibilityRole="paragraph" class="hud-label">JS / FRAME</Text></View>
    <View class="hud-item"><Text accessibilityRole="paragraph" class="hud-value" testID="views-per-frame">{hud.vpf}</Text><Text accessibilityRole="paragraph" class="hud-label">VIEWS / FRAME</Text></View>
  </View>
}

export function App() @{
  const [n, setN] = useState(loop.n);
  const [mode, setMode] = useState(loop.mode);
  const [speed, setSpeed] = useState(loop.speed);
  const [shocking, setShocking] = useState(false);
  const [visible, setVisible] = useState(1);
  useEffect(() => revealTiles(loop.g.groups, setVisible), []);

  const choose = (count) => {
    loop.n = count;
    loop.g = geometry(count);
    loop.cursor = 0;
    enterMode();
    setShocking(false);
    setN(count);
  };
  const chooseMode = (m) => {
    if (m === loop.mode) return;
    loop.mode = m;
    loop.cursor = 0;
    enterMode();
    setShocking(false);
    setMode(m);
  };
  const shockwaves = () => {
    const on = !shockLoop.on;
    if (loop.mode !== 'touch') { loop.mode = 'touch'; setMode('touch'); }
    enterMode();
    if (on) {
      intro.on = false;
      placeHome();
      shockLoop.on = true;
      shockLoop.t = 0;
      shocks.push({ x: W / 2, y: H / 2, age: 0 });
    }
    stats.shockLoop = on;
    setShocking(on);
  };
  const g = loop.g;
  const groups = mode === 'touch' && !shocking ? g.groups.slice(0, visible) : g.groups;
  const ring = Math.round(R_OUT * 2);
  const disk = Math.round(R_IN * 1.5);

  <View class="page">
    <Text accessibilityRole="paragraph" class="title" testID="title">{commas(groups.length * groups[0].length) + ' native views'}</Text>
    <Text accessibilityRole="paragraph" class="subtitle">Each one moved by a plain JavaScript loop, frame by frame</Text>
    <Hud />
    <View
      class="stage"
      testID="stage"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      @for (const group of groups; key group[0].id) {
        <TileBatch group={group} g={g} />
      }
      <View class="touch" testID="touch" style={{ width: ring, height: ring, transform: touchAt$, opacity: touchShown$ }}>
        <View class="touch-ring" style={{ width: ring, height: ring }} />
        <View class="touch-disk" style={{ left: R_OUT - disk / 2, top: R_OUT - disk / 2, width: disk, height: disk, borderRadius: disk / 2 }} />
        <View class="touch-dot" style={{ left: R_OUT - 5, top: R_OUT - 5 }} />
      </View>
    </View>
    <Text accessibilityRole="paragraph" class="hint" testID="hint">{hint$}</Text>
    <View class="controls">
      <View class="row">
        <Pressable class={mode === 'touch' ? 'count count-on' : 'count'} testID="mode-touch" onPress={() => chooseMode('touch')}>Touch</Pressable>
        <Pressable class={mode === 'auto' ? 'count count-on' : 'count'} testID="mode-auto" onPress={() => chooseMode('auto')}>{'Auto · ' + PER_FRAME + '/frame'}</Pressable>
        <Pressable class={shocking ? 'count count-on' : 'count'} testID="shockwaves" onPress={shockwaves}>Shockwaves</Pressable>
      </View>
      @if (mode === 'auto') {
        <View class="row">
          <Text class="speed-label">{'Speed ' + speed.toFixed(2) + 'x'}</Text>
          @if (import.meta.env.BAKE_TARGET === 'web') {
            <input type="range"
              class="slider"
              min="0"
              max="3"
              step="0.25"
              value={speed}
              aria-label="Speed"
              data-testid="speed"
              onInput={(e) => { loop.speed = Number(e.target.value); setSpeed(loop.speed); }}
            />
          } @else {
            <bake-slider
              class="slider"
              min="0"
              max="3"
              step="0.25"
              value={speed}
              aria-label="Speed"
              data-testid="speed"
              onInput={(e) => { loop.speed = Number(e.target.value); setSpeed(loop.speed); }}
            />
          }
        </View>
      }
      <View class="row">
        @for (const count of COUNTS; key count) {
          <Pressable class={count === n ? 'count count-on' : 'count'} testID={'count-' + count} onPress={() => choose(count)}>
            {commas(count)}
          </Pressable>
        }
      </View>
    </View>
  </View>
}
