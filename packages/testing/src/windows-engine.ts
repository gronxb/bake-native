#!/usr/bin/env node
// The Windows e2e engine: the desktop host (`bakenative-app.exe`) read through UI Automation and
// driven with window messages, both by the native probe `bakenative-win-probe`
// (native/rust/crates/bake-win-probe: one process per worker, JSON lines over stdio).
//
//   windowsEngine({ exe, probe?, args?, env?, launchTimeoutMs? })
//
// Launch   An attempt starts with no app. `app.open()` (session.restart) ends the running app and
//          starts `exe` with `args`, then waits until its window lists content. A target passes
//          `args: ['--args-file', file]` and a test rewrites that file before each `app.open()`.
// Tree     The window's UI Automation control view, as a screen reader gets it: role from
//          AriaRole, name, testId = AutomationId, states from the patterns. `text` is what a node
//          shows: the text inside it, else its name; a field or a checkbox named by a label
//          beside it shows none. The viewport is the window's client area in DIPs, so the
//          host's title bar is its top strip and the page starts below it.
// Input    A node that has a UI Automation pattern is tapped through it (Invoke, Toggle,
//          SelectionItem, ExpandCollapse), any other node with a click at its centre. Clicks,
//          drags, the wheel, keys and text are window messages: the window need not be in front
//          and the real pointer and keyboard stay where they are. A swipe in a direction turns
//          the wheel (`down` shows what is below); a swipe or drag between two points is a mouse
//          drag, which moves what follows the pointer and does not pan a list.
// Not here The host knows no long press (a held press is a press: hold one with a swipe from a
//          point to itself); it marks no field secure; a closed select lists no options, so
//          selectOption takes `{ value }`.
//
// `windowsEngine(options)` is the target's engine: `connectEngine` to this file served in a
// process of its own (`serveEngine` below), with the manifest of the same engine, so the two
// sides cannot drift. When the connection drops, the server exits and ends the app with it.
// Logging goes to stderr: stdout carries the protocol.
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  connectEngine,
  defineEngine,
  describeEngine,
  EngineError,
  OBSERVED_NAME_LIMIT,
  OBSERVED_TEXT_LIMIT,
  parseKey,
  resolveExpression,
  serveEngine,
  spawnTransport,
} from '@e2e-dev/core/engine';

const NAME = 'bake-windows-engine';
const VERSION = '0.2.0';
const SELF = fileURLToPath(import.meta.url);
const PROBE = 'bakenative-win-probe.exe';
const OPTIONS = ['exe', 'probe', 'args', 'env', 'launchTimeoutMs'];
/** The id of the observation root: the window, the same across observations and launches. */
export const ROOT_ID = 'root';

function fail(code: string, message: string, cause?: unknown) {
  return new EngineError(code as any, `${NAME}: ${message}`, {
    retryable: code === 'NODE_STALE',
    ...(cause === undefined ? {} : { cause }),
  });
}

// ---------------------------------------------------------------------------------------------
// options

/** The options as the engine uses them; a wrong or unknown one is a TypeError. */
export function checkOptions(options: any) {
  if (!options || typeof options !== 'object' || Array.isArray(options))
    throw new TypeError(`${NAME}: options are required ({ exe })`);
  const unknown = Object.keys(options).filter((key) => !OPTIONS.includes(key));
  if (unknown.length)
    throw new TypeError(`${NAME}: unknown option ${unknown.join(', ')} (it takes ${OPTIONS.join(', ')})`);
  const { exe, probe, args = [], env = {}, launchTimeoutMs = 30000 } = options;
  if (typeof exe !== 'string' || !exe) throw new TypeError(`${NAME}: exe must be the path of the host's exe`);
  if (probe !== undefined && (typeof probe !== 'string' || !probe))
    throw new TypeError(`${NAME}: probe must be the path of ${PROBE}`);
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== 'string'))
    throw new TypeError(`${NAME}: args must be a list of strings`);
  if (!env || typeof env !== 'object' || Array.isArray(env) || Object.values(env).some((v) => typeof v !== 'string'))
    throw new TypeError(`${NAME}: env must be an object of strings`);
  if (!Number.isFinite(launchTimeoutMs) || launchTimeoutMs <= 0)
    throw new TypeError(`${NAME}: launchTimeoutMs must be a positive number`);
  return { exe, ...(probe === undefined ? {} : { probe }), args: [...args], env: { ...env }, launchTimeoutMs };
}

/**
 * What a launch runs: `exe` and `probe` against the project root (the probe next to the exe by
 * default), `args` as given, and the worker's environment under the options' `env`.
 */
export function launchPlan(options: any, projectRoot: string, env: Record<string, string | undefined> = {}) {
  const o = checkOptions(options);
  const exe = resolve(projectRoot, o.exe);
  const merged: Record<string, string> = {};
  for (const [key, value] of Object.entries<string | undefined>({ ...env, ...o.env }))
    if (value !== undefined) merged[key] = value;
  return {
    exe,
    probe: resolve(projectRoot, o.probe ?? join(dirname(exe), PROBE)),
    args: o.args,
    env: merged,
    launchTimeoutMs: o.launchTimeoutMs,
  };
}

// ---------------------------------------------------------------------------------------------
// keys, text and the wheel as probe requests

const VIRTUAL_KEYS: Record<string, number> = {
  Enter: 0x0d,
  Escape: 0x1b,
  Tab: 0x09,
  Backspace: 0x08,
  Delete: 0x2e,
  Insert: 0x2d,
  Space: 0x20,
  ArrowLeft: 0x25,
  ArrowUp: 0x26,
  ArrowRight: 0x27,
  ArrowDown: 0x28,
  Home: 0x24,
  End: 0x23,
  PageUp: 0x21,
  PageDown: 0x22,
};
for (let n = 1; n <= 12; n += 1) VIRTUAL_KEYS[`F${n}`] = 0x6f + n;

/**
 * A key of the contract grammar as the probe's `key` request: `{ vk }` for a named key, `{ char }`
 * for a character (the probe presses the key that types it), and the modifiers held with it.
 * `ControlOrMeta` is Control here; the Windows key belongs to the shell and is refused.
 */
export function keyMessage(key: string): { vk?: number; char?: string; modifiers?: string[] } {
  const parsed = typeof key === 'string' ? parseKey(key) : undefined;
  if (!parsed) throw fail('UNSUPPORTED_CAPABILITY', `no key ${JSON.stringify(key)}`);
  const modifiers = parsed.modifiers.map((modifier) => (modifier === 'ControlOrMeta' ? 'Control' : modifier));
  if (modifiers.includes('Meta'))
    throw fail('UNSUPPORTED_CAPABILITY', `${key}: the Windows key belongs to the shell, a window is not sent it`);
  const held = modifiers.length ? { modifiers: [...new Set(modifiers)] } : {};
  return parsed.key.kind === 'named'
    ? { vk: VIRTUAL_KEYS[parsed.key.name], ...held }
    : { char: parsed.key.char, ...held };
}

/** Text as a person types it: runs of characters, with Enter for a line break and Tab for a tab. */
export function typedParts(text: string): ({ text: string } | { key: 'Enter' | 'Tab' })[] {
  const parts: ({ text: string } | { key: 'Enter' | 'Tab' })[] = [];
  for (const piece of text.split(/(\r\n|\r|\n|\t)/)) {
    if (piece === '') continue;
    if (piece === '\t') parts.push({ key: 'Tab' });
    else if (/^[\r\n]+$/.test(piece)) parts.push({ key: 'Enter' });
    else parts.push({ text: piece });
  }
  return parts;
}

/** The host scrolls one line 24 DIPs (bake-host-gpui's SCROLL_LINE_PX); a wheel notch is 120. */
const LINE_DIPS = 24;
const NOTCH = 120;

/** The wheel turn that scrolls `dips`, when a notch scrolls `linesPerNotch` lines: never zero for a distance. */
export function wheelUnits(dips: number, linesPerNotch = 3): number {
  const lines = linesPerNotch >= 1 && linesPerNotch <= 100 ? linesPerNotch : 3;
  const units = Math.round((Math.abs(dips) * NOTCH) / (lines * LINE_DIPS));
  return dips === 0 ? 0 : Math.sign(dips) * Math.max(1, units);
}

/**
 * How far a swipe scrolls, in DIPs along each axis: `down` shows what is below and `right` what is
 * to the right, as on every other engine. The distance is a share of the box swiped in.
 */
export function swipeScroll(direction: string, momentum: string | undefined, box: { width: number; height: number }) {
  const share = momentum === 'fast' ? 1.5 : momentum === 'slow' ? 0.75 : 0.5;
  switch (direction) {
    case 'down':
      return { x: 0, y: Math.round(box.height * share) };
    case 'up':
      return { x: 0, y: -Math.round(box.height * share) };
    case 'right':
      return { x: Math.round(box.width * share), y: 0 };
    case 'left':
      return { x: -Math.round(box.width * share), y: 0 };
    default:
      throw fail('UNSUPPORTED_CAPABILITY', `no swipe direction ${JSON.stringify(direction)}`);
  }
}

// ---------------------------------------------------------------------------------------------
// the probe

const PROBE_CODES: Record<string, string> = {
  stale: 'NODE_STALE',
  'no-window': 'INVALID_STATE',
  'no-pattern': 'NOT_ACTIONABLE',
  'no-key': 'UNSUPPORTED_CAPABILITY',
};

/** `bakenative-win-probe`: one process, one JSON request per line, answered by id. */
export function startProbe(path: string) {
  if (!existsSync(path))
    throw fail('ENGINE_FAILURE', `the probe ${path} is missing: build it with node tests/e2e/prepare.ts windows`);
  const child = spawn(path, [], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const waiting = new Map<number, { cmd: string; resolve: (reply: any) => void; reject: (error: Error) => void }>();
  let next = 1;
  let dead: string | null = null;
  const end = (reason: string) => {
    dead ??= reason;
    for (const call of waiting.values()) call.reject(fail('ENGINE_FAILURE', `${PROBE} ${dead}`));
    waiting.clear();
  };
  createInterface({ input: child.stdout }).on('line', (line) => {
    let reply: any;
    try {
      reply = JSON.parse(line);
    } catch {
      return;
    }
    const call = waiting.get(reply.id);
    if (!call) return;
    waiting.delete(reply.id);
    if (reply.ok) call.resolve(reply);
    else
      call.reject(
        Object.assign(fail(PROBE_CODES[reply.code] ?? 'ENGINE_FAILURE', `${call.cmd}: ${reply.error}`), {
          probeCode: reply.code,
        }),
      );
  });
  child.on('error', (error) => end(`did not start: ${error.message}`));
  child.on('exit', (code) => end(`exited with ${code}`));
  // A probe that died takes the write with it; the call was already rejected.
  child.stdin.on('error', () => {});
  return {
    call(cmd: string, args: Record<string, unknown> = {}): Promise<any> {
      if (dead) return Promise.reject(fail('ENGINE_FAILURE', `${PROBE} ${dead}`));
      const id = next++;
      return new Promise((res, rej) => {
        waiting.set(id, { cmd, resolve: res, reject: rej });
        child.stdin.write(`${JSON.stringify({ id, cmd, ...args })}\n`);
      });
    },
    close() {
      if (dead) return;
      child.stdin.end();
      setTimeout(() => dead || child.kill(), 2000).unref();
    },
  };
}

// ---------------------------------------------------------------------------------------------
// UI Automation tree -> SemanticNode

/** ARIA's name for a ControlType, for a node whose provider gives no AriaRole. */
const CONTROL_ROLES: Record<string, string> = {
  Button: 'button',
  CheckBox: 'checkbox',
  ComboBox: 'combobox',
  Edit: 'textbox',
  Group: 'group',
  Hyperlink: 'link',
  Image: 'image',
  List: 'list',
  ListItem: 'listitem',
  Menu: 'menu',
  MenuItem: 'menuitem',
  ProgressBar: 'progressbar',
  RadioButton: 'radio',
  Separator: 'separator',
  Slider: 'slider',
  Spinner: 'spinbutton',
  Tab: 'tablist',
  TabItem: 'tab',
  Table: 'table',
  Text: 'text',
  ToolBar: 'toolbar',
  ToolTip: 'tooltip',
};
/** AriaRole values the contract spells otherwise; `generic` is no role. */
const ARIA_ROLES: Record<string, string | undefined> = { img: 'image', generic: undefined, none: undefined };
/** Roles whose checked state is theirs: a toggle that is off is `checked: false`. */
const CHECKABLE = new Set(['checkbox', 'switch', 'radio', 'menuitemcheckbox', 'menuitemradio']);
/** Roles that hold a value a person edits. */
const EDITABLE = new Set(['textbox', 'searchbox']);
/** Roles named by a label, which is not text they show: only text inside them is. */
const LABELLED = new Set([
  ...EDITABLE,
  'combobox',
  'slider',
  'spinbutton',
  'progressbar',
  'checkbox',
  'switch',
  'radio',
]);

export interface Binding {
  id: string;
  /** Control view child indexes from the window's element: how the probe finds the node again. */
  path: number[];
  rid?: number[];
  parent?: string;
  role?: string;
  patterns: string[];
  rect?: { x: number; y: number; width: number; height: number };
  disabled: boolean;
  focused: boolean;
  focusable: boolean;
  readonly: boolean;
  /** The number a RangeValue pattern reads. */
  range?: number;
}

function roleOf(n: any): string | undefined {
  if (n.aria) return n.aria in ARIA_ROLES ? ARIA_ROLES[n.aria] : n.aria;
  return CONTROL_ROLES[n.type];
}

function shown(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/**
 * The probe's `uia-tree` as an observation: the SemanticNode tree and, by node id, what an action
 * needs to reach the node again. A node's id is its UI Automation runtime id, which it keeps for
 * as long as it lives; the window is `root` and its system title bar is left out. `limits` cut
 * names and text as an observation does; a `locate` passes none and reads them whole.
 */
export function uiaToSemantic(
  uia: any,
  revision = '',
  limits: { name?: number; text?: number } = { name: OBSERVED_NAME_LIMIT, text: OBSERVED_TEXT_LIMIT },
) {
  const bindings = new Map<string, Binding>();
  const cut = (value: string | undefined, limit: number | undefined) =>
    value === undefined || limit === undefined ? value : value.slice(0, limit);

  // Returns the node and the whole text it shows, which its ancestors show too.
  const project = (n: any, path: number[], parent?: string): { node: any; text?: string } => {
    const isRoot = parent === undefined;
    const patterns: string[] = n.patterns ?? [];
    let id = isRoot ? ROOT_ID : n.rid?.length ? n.rid.join('.') : `path:${path.join('.')}`;
    if (bindings.has(id)) id = `${id}@${path.join('.')}`;
    const role = isRoot ? undefined : roleOf(n);
    const name = isRoot ? undefined : shown(n.name);
    const readonly = n.readonly === true || n.disabled === true;
    bindings.set(id, {
      id,
      path,
      ...(n.rid?.length ? { rid: n.rid } : {}),
      ...(isRoot ? {} : { parent }),
      ...(role ? { role } : {}),
      patterns,
      ...(n.rect ? { rect: n.rect } : {}),
      disabled: n.disabled === true,
      focused: !isRoot && n.focused === true,
      focusable: n.focusable === true,
      readonly,
      ...(n.range && Number.isFinite(n.range.value) ? { range: n.range.value } : {}),
    });

    const children: any[] = [];
    const inside: string[] = [];
    (n.children ?? []).forEach((child: any, index: number) => {
      if (isRoot && child.type === 'TitleBar') return;
      const projected = project(child, [...path, index], id);
      children.push(projected.node);
      if (projected.text !== undefined) inside.push(projected.text.trim());
    });
    const text = isRoot ? undefined : (shown(inside.join(' ')) ?? (role && LABELLED.has(role) ? undefined : name));

    const states: Record<string, boolean> = {};
    if (n.disabled) states.disabled = true;
    if (n.offscreen) states.hidden = true;
    if (!isRoot && n.focused) states.focused = true;
    const toggled = n.toggle === 1 ? true : n.toggle === 0 ? false : undefined;
    if (role && CHECKABLE.has(role)) {
      const checked = toggled ?? (n.toggle === undefined ? n.selected : undefined);
      if (checked !== undefined) states.checked = checked;
    } else {
      if (toggled !== undefined) states.pressed = toggled;
      if (n.selected !== undefined) states.selected = n.selected;
    }
    if (n.expanded !== undefined) states.expanded = n.expanded;
    if (role && EDITABLE.has(role) && patterns.includes('Value')) states.readonly = readonly;

    const value =
      n.value !== undefined && (n.value !== '' || (role && EDITABLE.has(role)))
        ? n.value
        : n.range && Number.isFinite(n.range.value)
          ? String(n.range.value)
          : role && EDITABLE.has(role)
            ? ''
            : undefined;
    // Under the names the other engines use: the accessible name and the developer's identifier.
    const attributes: Record<string, string> = {
      controlType: n.type,
      ...(name !== undefined && name.length <= 1000 ? { label: name } : {}),
      ...(n.id ? { identifier: n.id } : {}),
      ...(n.help ? { hint: n.help } : {}),
      ...(n.live ? { live: n.live } : {}),
      ...(n.required ? { required: 'true' } : {}),
      ...(n.invalid ? { invalid: 'true' } : {}),
      ...(patterns.length ? { patterns: patterns.join(',') } : {}),
      ...(n.range && Number.isFinite(n.range.min) ? { min: String(n.range.min) } : {}),
      ...(n.range && Number.isFinite(n.range.max) ? { max: String(n.range.max) } : {}),
    };
    const node = {
      ref: { id, revision },
      ...(role ? { role } : {}),
      ...(name !== undefined ? { name: cut(name, limits.name) } : {}),
      ...(text !== undefined ? { text: cut(text, limits.text) } : {}),
      ...(value !== undefined ? { value } : {}),
      ...(!isRoot && n.id ? { testId: n.id } : {}),
      ...(Object.keys(states).length ? { states } : {}),
      ...(n.level ? { level: n.level } : {}),
      ...(isRoot ? {} : { attributes }),
      ...(n.rect ? { rect: n.rect } : {}),
      ...(children.length ? { children } : {}),
    };
    return { node, ...(text === undefined ? {} : { text }) };
  };

  const root = project(uia, []).node;
  const size = uia?.rect ? { width: uia.rect.width, height: uia.rect.height } : undefined;
  return { root, bindings, ...(size ? { viewport: size } : {}) };
}

// ---------------------------------------------------------------------------------------------
// geometry of an action

type Rect = { x: number; y: number; width: number; height: number };

const centreOf = (rect: Rect) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
const sameRect = (a?: Rect, b?: Rect) =>
  !!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const hasArea = (rect?: Rect): rect is Rect => !!rect && rect.width > 0 && rect.height > 0;

/** The part of `a` inside `b`; no area when they do not meet. */
function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y),
  };
}

/** Whether `frame` shows `rect`: all of it, or all `frame` has room for along each axis. */
function shows(frame: Rect, rect: Rect): boolean {
  const along = (start: number, length: number, from: number, room: number) =>
    length <= room
      ? start >= from - 1 && start + length <= from + room + 1
      : start <= from + 1 && start + length >= from + room - 1;
  return along(rect.x, rect.width, frame.x, frame.width) && along(rect.y, rect.height, frame.y, frame.height);
}

/** The point of `frame`, a little inside its edge, nearest the centre of `rect`. */
export function nearestPoint(frame: Rect, rect: Rect) {
  const to = centreOf(rect);
  const within = (value: number, from: number, length: number) => {
    const inset = Math.min(12, length / 2);
    return Math.min(Math.max(value, from + inset), from + length - inset);
  };
  return { x: within(to.x, frame.x, frame.width), y: within(to.y, frame.y, frame.height) };
}

/**
 * The scroll, in DIPs along each axis, that brings the centre of `rect` to the centre of `frame`.
 * Positive scrolls down or right: the content moves up or left.
 */
export function scrollToward(frame: Rect, rect: Rect) {
  const from = centreOf(rect);
  const to = centreOf(frame);
  return { x: Math.round(from.x - to.x), y: Math.round(from.y - to.y) };
}

// ---------------------------------------------------------------------------------------------
// the engine (server side)

const TAP_PATTERNS = ['Invoke', 'Toggle', 'SelectionItem', 'ExpandCollapse'];
/** A UI Automation action runs on the host's next frame; input sent after this pause follows it. */
const FRAME_PAUSE_MS = 50;
const DRAG_HOLD_MS = 150;
const SWIPE_MS = 300;

/** The engine the server serves. `options` are JSON: they cross the protocol's `initialize`. */
export function bakeWindowsHost(options: any) {
  const o = checkOptions(options);
  let plan = launchPlan(o, process.cwd(), process.env);
  let probe: ReturnType<typeof startProbe> | null = null;
  let app: ChildProcess | null = null;
  let stderrTail = '';
  let win: { hwnd: number; title: string; client: { width: number; height: number } } | null = null;
  let wheel = { lines: 3, chars: 3 };
  let artifactsDir: string | null = null;
  let shots = 0;
  let revision = 0;
  let exitHook = false;

  const probeCall = (cmd: string, args?: Record<string, unknown>) => (probe ??= startProbe(plan.probe)).call(cmd, args);
  const said = () => (stderrTail.trim() ? `; it wrote: ${stderrTail.trim().slice(-1500)}` : '');

  const stop = async () => {
    const child = app;
    app = null;
    win = null;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise((done) => child.once('exit', done));
    child.kill();
    await Promise.race([gone, sleep(3000)]);
  };

  const running = () => {
    if (!win) throw fail('INVALID_STATE', 'the app is not running: call app.open() first');
    return win;
  };

  /** Ends the running app, starts `exe`, and waits until its window lists content. */
  const launch = async (context?: any) => {
    await stop();
    if (!existsSync(plan.exe))
      throw fail('INVALID_STATE', `${plan.exe} is missing: build it with node tests/e2e/prepare.ts windows`);
    if (!exitHook) {
      exitHook = true;
      // A server that loses its connection exits without `dispose`; the app must not outlive it.
      process.once('exit', () => app?.kill());
    }
    stderrTail = '';
    const child = spawn(plan.exe, plan.args, { env: plan.env, stdio: ['ignore', 'ignore', 'pipe'] });
    app = child;
    let ended: string | null = null;
    child.stderr!.on('data', (chunk) => {
      stderrTail = (stderrTail + chunk).slice(-4000);
    });
    child.once('error', (error) => {
      ended = `did not start: ${error.message}`;
    });
    child.once('exit', (code, signal) => {
      ended ??= `exited with ${signal ?? `code ${code}`}`;
      if (app === child) {
        app = null;
        win = null;
      }
    });
    const deadline = Date.now() + Math.min(plan.launchTimeoutMs, context?.timeoutMs ?? Infinity);
    let waitingFor = 'its window';
    for (;;) {
      if (ended) throw fail('ENGINE_FAILURE', `${plan.exe} ${ended} before it showed ${waitingFor}${said()}`);
      if (context?.signal?.aborted) {
        await stop();
        throw fail('CANCELLED', 'the launch was cancelled');
      }
      try {
        const found = await probeCall('window', { pid: child.pid });
        waitingFor = 'content';
        const { root } = await probeCall('uia-tree', { hwnd: found.hwnd });
        if ((root.children ?? []).some((node: any) => node.type !== 'TitleBar')) {
          win = { hwnd: found.hwnd, title: found.title ?? '', client: found.client };
          return;
        }
      } catch (error: any) {
        // No window yet, or one that does not answer yet: both pass. A probe that died does not.
        if (error?.probeCode === undefined) throw error;
      }
      if (Date.now() > deadline) {
        await stop();
        throw fail('ENGINE_FAILURE', `${plan.exe} did not show ${waitingFor} in time${said()}`);
      }
      await sleep(100);
    }
  };

  /** One fresh read of the tree. `whole`: names and text uncut, as a locate reads them. */
  const read = async (whole = false) => {
    const { hwnd, client } = running();
    let reply: any;
    try {
      reply = await probeCall('uia-tree', { hwnd });
    } catch (error: any) {
      if (error?.probeCode === 'no-window') throw fail('INVALID_STATE', `the app's window is gone${said()}`, error);
      throw error;
    }
    revision += 1;
    const seen = uiaToSemantic(reply.root, String(revision), whole ? {} : undefined);
    return { ...seen, viewport: seen.viewport ?? client };
  };

  const boundIn = (seen: { bindings: Map<string, Binding> }, ref: { id: string }) => {
    const node = seen.bindings.get(ref.id);
    if (!node) throw fail('NODE_STALE', `node ${ref.id} is gone`);
    return node;
  };
  const bound = async (ref: { id: string }) => boundIn(await read(), ref);

  const capture = async (out: string) => {
    const shot = await probeCall('capture', { hwnd: running().hwnd, out });
    if (shot.nonBlack < 0.01)
      throw fail('ENGINE_FAILURE', `the capture is black (${shot.method}): is the session locked or not interactive?`);
    return shot;
  };

  const observe = async (_context?: any, observeOptions: any = {}) => {
    const { root, viewport } = await read();
    const snapshot: any = { root, viewport, ...(running().title ? { location: running().title } : {}) };
    if (observeOptions.pixels) {
      const file = join(tmpdir(), `${NAME}-${process.pid}-${revision}.png`);
      try {
        const shot = await capture(file);
        snapshot.pixels = {
          data: new Uint8Array(readFileSync(file)),
          mediaType: 'image/png',
          width: shot.width,
          height: shot.height,
          scale: shot.scale,
        };
      } finally {
        rmSync(file, { force: true });
      }
    }
    return snapshot;
  };

  // ---- input

  const act = async (node: Binding, pattern: string, value?: unknown) => {
    await probeCall('uia-act', {
      hwnd: running().hwnd,
      path: node.path,
      ...(node.rid ? { rid: node.rid } : {}),
      pattern,
      ...(value === undefined ? {} : { value }),
    });
    await sleep(FRAME_PAUSE_MS);
  };

  const pressKey = async (key: string) => {
    const message = keyMessage(key);
    const { hwnd } = running();
    try {
      await probeCall('key', { hwnd, ...message });
    } catch (error: any) {
      // A character no key of this layout types is typed as text, when nothing is held with it.
      if (error?.probeCode !== 'no-key' || message.modifiers || message.char === undefined) throw error;
      await probeCall('text', { hwnd, text: message.char });
    }
  };

  /** Turns the wheel over `point` to scroll `by` DIPs: positive `y` shows what is below, `x` what is right. */
  const scrollAt = async (point: { x: number; y: number }, by: { x: number; y: number }) => {
    const dy = -wheelUnits(by.y, wheel.lines);
    const dx = wheelUnits(by.x, wheel.chars);
    if (dx === 0 && dy === 0) return;
    await probeCall('wheel', { hwnd: running().hwnd, x: point.x, y: point.y, dx, dy });
  };

  /**
   * Scrolls until the viewport shows the node, one container at a time from the innermost: a
   * container that does not show the node takes the wheel over its own box, first at the point
   * nearest the node (what is there scrolls with the node, not on its own), then at its centre.
   * One the wheel does not move the node in is passed over: a box may leave its content unclipped.
   */
  const scrollIntoView = async (ref: { id: string }, context?: any) => {
    const deadline = Date.now() + Math.min(context?.timeoutMs ?? 20000, 20000);
    const still = new Map<string, number>();
    for (let round = 0; round < 60; round += 1) {
      const seen = await read();
      const node = boundIn(seen, ref);
      if (!hasArea(node.rect)) throw fail('NOT_ACTIONABLE', `node ${ref.id} has no box to scroll to`);
      const view = { x: 0, y: 0, ...seen.viewport };
      let blocker: { id: string; frame: Rect } | undefined;
      for (let id = node.parent; id !== undefined && !blocker; id = seen.bindings.get(id)?.parent) {
        const box = id === ROOT_ID ? view : seen.bindings.get(id)?.rect;
        const frame = hasArea(box) ? intersect(box, view) : undefined;
        if (frame && hasArea(frame) && (still.get(id) ?? 0) < 2 && !shows(frame, node.rect)) blocker = { id, frame };
      }
      if (!blocker) {
        if (shows(view, node.rect)) return;
        throw fail('NOT_ACTIONABLE', `node ${ref.id} did not scroll into the window`);
      }
      if (Date.now() > deadline || context?.signal?.aborted)
        throw fail('NOT_ACTIONABLE', `node ${ref.id} did not scroll into the window in time`);
      const tried = still.get(blocker.id) ?? 0;
      const over = tried === 0 ? nearestPoint(blocker.frame, node.rect) : centreOf(blocker.frame);
      await scrollAt(over, scrollToward(blocker.frame, node.rect));
      await sleep(FRAME_PAUSE_MS * 2);
      still.set(blocker.id, sameRect((await bound(ref)).rect, node.rect) ? tried + 1 : 0);
    }
    throw fail('NOT_ACTIONABLE', `node ${ref.id} did not scroll into the window`);
  };

  /** Where a pointer lands on a node: its centre, once the window shows it and it holds still. */
  const aim = async (ref: { id: string }, context?: any) => {
    let seen = await read();
    let node = boundIn(seen, ref);
    if (!hasArea(node.rect)) throw fail('NOT_ACTIONABLE', `node ${ref.id} has no box to point at`);
    if (ref.id !== ROOT_ID) {
      // A node no scrolling shows whole still takes the pointer on the part the window shows.
      await scrollIntoView(ref, context).catch((error) => {
        if (error?.code !== 'NOT_ACTIONABLE') throw error;
      });
      seen = await read();
      node = boundIn(seen, ref);
      if (!hasArea(node.rect) || !hasArea(intersect(node.rect, { x: 0, y: 0, ...seen.viewport })))
        throw fail('NOT_ACTIONABLE', `node ${ref.id} is not in the window to point at`);
    }
    for (let i = 0; i < 10; i += 1) {
      await sleep(FRAME_PAUSE_MS);
      seen = await read();
      const again = boundIn(seen, ref);
      if (sameRect(again.rect, node.rect)) break;
      node = again;
    }
    const point = centreOf(intersect(node.rect!, { x: 0, y: 0, ...seen.viewport }));
    return { point, node };
  };

  const click = (point: { x: number; y: number }, how: Record<string, unknown> = {}) =>
    probeCall('click', { hwnd: running().hwnd, x: point.x, y: point.y, ...how });

  /** The left button pressed at `from`, held, moved to `to` over `durationMs`, and released. */
  const drag = async (
    from: { x: number; y: number },
    to: { x: number; y: number },
    durationMs: number,
    holdMs: number,
  ) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 8));
    await probeCall('drag', {
      hwnd: running().hwnd,
      path: [from, to],
      holdMs,
      stepMs: Math.max(1, Math.round(durationMs / steps)),
    });
  };

  const enabled = (node: Binding, what: string) => {
    if (node.disabled) throw fail('NOT_ACTIONABLE', `node ${node.id} is disabled: it takes no ${what}`);
    return node;
  };

  const setValue = async (ref: { id: string }, value: string) => {
    const node = enabled(await bound(ref), 'text');
    if (node.patterns.includes('Value')) {
      if (node.readonly) throw fail('NOT_ACTIONABLE', `node ${ref.id} is read-only`);
      return act(node, 'Value', value);
    }
    if (node.patterns.includes('RangeValue') && value.trim() !== '' && Number.isFinite(Number(value))) {
      await act(node, 'RangeValue', Number(value));
      // The pattern answers before the host acts, and a slider that is only a role takes no
      // value from it: one that still reads as before did not move.
      for (let i = 0; i < 10; i += 1) {
        const now = (await bound(ref)).range;
        if (now === undefined || now === Number(value) || now !== node.range) return;
        await sleep(FRAME_PAUSE_MS);
      }
      throw fail(
        'NOT_ACTIONABLE',
        `node ${ref.id} did not take the value ${value} (it stays ${node.range}): press arrow keys on it or tap its track`,
      );
    }
    throw fail('NOT_ACTIONABLE', `node ${ref.id} takes no text: it has no Value pattern`);
  };

  const perform = async (ref: { id: string }, action: any, context?: any) => {
    switch (action.kind) {
      case 'tap': {
        const node = enabled(await bound(ref), 'tap');
        if (TAP_PATTERNS.some((pattern) => node.patterns.includes(pattern))) return act(node, 'tap');
        return click((await aim(ref, context)).point);
      }
      case 'doubleTap':
        return click((await aim(ref, context)).point, { count: 2 });
      case 'secondaryTap':
        return click((await aim(ref, context)).point, { button: 'right' });
      case 'hover':
        return probeCall('move', { hwnd: running().hwnd, ...(await aim(ref, context)).point });
      case 'fill':
        return setValue(ref, String(action.value));
      case 'clear':
        return setValue(ref, '');
      case 'press': {
        keyMessage(action.key);
        const node = await bound(ref);
        // The key goes to what has focus: the node takes it first when it can.
        if (ref.id !== ROOT_ID && !node.focused && node.focusable && !node.disabled) await act(node, 'SetFocus');
        return pressKey(action.key);
      }
      case 'check':
      case 'uncheck': {
        const node = enabled(await bound(ref), action.kind);
        if (node.patterns.includes('Toggle')) return act(node, 'Toggle', action.kind === 'check');
        if (action.kind === 'check' && node.patterns.includes('SelectionItem')) return act(node, 'SelectionItem');
        throw fail('UNSUPPORTED_CAPABILITY', `node ${ref.id} cannot ${action.kind}: it has no Toggle pattern`);
      }
      case 'focus':
        return act(enabled(await bound(ref), 'focus'), 'SetFocus');
      case 'selectOption': {
        const node = enabled(await bound(ref), 'selection');
        const option = action.value;
        if (node.patterns.includes('SelectionItem') && typeof option !== 'object') return act(node, 'SelectionItem');
        if (node.patterns.includes('Value') && typeof option === 'object' && typeof option.value === 'string')
          return act(node, 'Value', option.value);
        throw fail(
          'UNSUPPORTED_CAPABILITY',
          `selectOption(${JSON.stringify(option)}) on node ${ref.id}: a closed select lists no options here, so select by { value }`,
        );
      }
      case 'scrollIntoView':
        return scrollIntoView(ref, context);
      case 'swipe': {
        // On the root this is the viewport swipe: the wheel turns over the middle of the window.
        const seen = await read();
        const view = { x: 0, y: 0, ...seen.viewport };
        const box = ref.id === ROOT_ID ? view : intersect(boundIn(seen, ref).rect ?? view, view);
        if (!hasArea(box)) throw fail('NOT_ACTIONABLE', `node ${ref.id} is not in the window to swipe`);
        return scrollAt(centreOf(box), swipeScroll(action.direction, action.momentum, box));
      }
      case 'dragTo': {
        const from = (await aim(ref, context)).point;
        const to = (await aim(action.target, context)).point;
        return drag(from, to, SWIPE_MS, DRAG_HOLD_MS);
      }
      default:
        throw fail('UNSUPPORTED_CAPABILITY', `no ${action.kind} action`);
    }
  };

  const performAt = async (point: { x: number; y: number }, action: any) => {
    const { hwnd } = running();
    switch (action.kind) {
      case 'tap':
        return click(point);
      case 'doubleTap':
        return click(point, { count: 2 });
      case 'secondaryTap':
        return click(point, { button: 'right' });
      case 'hover':
        return probeCall('move', { hwnd, ...point });
      case 'dragTo':
        return drag(point, action.target, SWIPE_MS, DRAG_HOLD_MS);
      case 'swipeTo':
        return drag(point, action.target, action.durationMs ?? SWIPE_MS, 0);
      case 'swipe':
        return scrollAt(point, swipeScroll(action.direction, action.momentum, (await read()).viewport));
      default:
        throw fail('UNSUPPORTED_CAPABILITY', `no ${action.kind} at a point`);
    }
  };

  const doctor = async (info?: any) => {
    const found = info ? launchPlan(o, info.projectRoot, info.env) : plan;
    const build = 'build it with node tests/e2e/prepare.ts windows';
    const checks: { id: string; status: string; message: string }[] = [
      existsSync(found.exe)
        ? { id: 'app-exe', status: 'pass', message: found.exe }
        : { id: 'app-exe', status: 'fail', message: `${found.exe} is missing: ${build}` },
    ];
    if (!existsSync(found.probe)) {
      checks.push({ id: 'probe', status: 'fail', message: `${found.probe} is missing: ${build}` });
      return checks;
    }
    checks.push({ id: 'probe', status: 'pass', message: found.probe });
    const check = startProbe(found.probe);
    try {
      const s = await check.call('session');
      const where = `session ${s.session} (console ${s.consoleSession}), ${s.windowStation || '?'}\\${s.desktop || '?'}`;
      checks.push(
        !s.interactive
          ? {
              id: 'interactive-session',
              status: 'fail',
              message: `${where}: run in the logged-on user's session on WinSta0, not as a service or over ssh`,
            }
          : s.shown
            ? { id: 'interactive-session', status: 'pass', message: where }
            : {
                id: 'interactive-session',
                status: 'warn',
                message: `${where}: the desktop is not the one on screen (locked?), so captures may be black`,
              },
      );
    } finally {
      check.close();
    }
    return checks;
  };

  return defineEngine({
    name: NAME,
    version: VERSION,
    spiVersion: 1,
    platform: 'windows',
    workers: 1,
    isolation: 'attempt',
    init: async (info: any) => {
      plan = launchPlan(o, info.projectRoot, info.env);
      const session = await probeCall('session');
      wheel = { lines: session.wheelLines ?? 3, chars: session.wheelChars ?? 3 };
    },
    startAttempt: async (context: any) => {
      artifactsDir = context.artifactsDir;
      shots = 0;
    },
    endAttempt: () => stop(),
    dispose: async () => {
      await stop();
      probe?.close();
      probe = null;
    },
    observe,
    locate: async (expression: any) => resolveExpression(expression, [(await read(true)).root], { textQuery: 'text' }),
    actions: [
      'tap',
      'doubleTap',
      'secondaryTap',
      'hover',
      'fill',
      'clear',
      'press',
      'check',
      'uncheck',
      'focus',
      'selectOption',
      'scrollIntoView',
      'swipe',
      'dragTo',
    ],
    perform,
    pointerActions: ['tap', 'doubleTap', 'secondaryTap', 'hover', 'dragTo', 'swipe', 'swipeTo'],
    performAt,
    keyboard: {
      type: async (text: string, { replace }: { replace: boolean }) => {
        const { hwnd } = running();
        const focused = [...(await read()).bindings.values()].find((node) => node.focused);
        if (!focused || !focused.patterns.includes('Value') || focused.readonly)
          throw fail('NOT_ACTIONABLE', 'no text field has focus to type into');
        if (replace) {
          await pressKey('Control+a');
          await pressKey('Delete');
        }
        for (const part of typedParts(text)) {
          if ('key' in part) await pressKey(part.key);
          else await probeCall('text', { hwnd, text: part.text });
        }
      },
      press: (key: string) => pressKey(key),
    },
    session: { restart: (context: any) => launch(context) },
    artifacts: {
      screenshot: async (label: string | undefined) => {
        if (!artifactsDir) throw fail('INVALID_STATE', 'a screenshot belongs to an attempt');
        shots += 1;
        const name = (label ?? 'screenshot').replaceAll(/[^A-Za-z0-9._-]/g, '_').slice(0, 64) || 'screenshot';
        // With `/` on every OS: the report takes no other separator.
        const relative = `screenshots/${String(shots).padStart(3, '0')}-${name}.png`;
        mkdirSync(join(artifactsDir, 'screenshots'), { recursive: true });
        await capture(join(artifactsDir, relative));
        return relative;
      },
    },
    doctor,
  } as any);
}

// ---------------------------------------------------------------------------------------------
// the client side: the target's engine

/**
 * The target's engine: `connectEngine` to the server, which `transport` starts (by default this
 * file in a Node process of its own). Relative `exe` and `probe` paths are against the project root.
 */
export function windowsEngine(options: any, { transport }: any = {}) {
  const o = checkOptions(options);
  return connectEngine({
    manifest: describeEngine(bakeWindowsHost(o)),
    transport: transport ?? spawnTransport({ command: process.execPath, args: [SELF] }),
    initializationOptions: o,
  });
}

// The server process: one engine over stdio, until the connection ends.
if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  await serveEngine((options) => bakeWindowsHost(options));
  process.exit(0);
}
