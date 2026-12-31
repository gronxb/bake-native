// @bake-native/testing: e2e.com engines and fixtures that let one test file drive an
// BakeNative app on web and on Windows, with the time, network and perf controls only bake has.
//
//   bakeWeb(webOptions)       @e2e-dev/web's engine plus the fixtures below. `clock` is a fake
//                            clock installed before the app loads (initScripts); `net` is
//                            e2e.com's own `browser.route`; `perf` reads the page.
//   bakeWindows({ exe, ... }) a Windows debug app (a fresh process per attempt, driven clock),
//                            located and acted on through `bake inspect` (tree, act); its
//                            fixtures are `bake inspect clock | net | perf`.
//
// Fixtures (same API on both; times are virtual ms):
//   clock.advance(ms)                   run timers due within ms, then move time to now + ms
//   clock.settle({ maxMs })             run every timer due within maxMs (default 10 s)
//   clock.until(cond, { stepMs, maxMs }) advance a frame (or stepMs) at a time until cond holds;
//                                       throws when maxMs (default 10 s) passes first.
//                                       cond: { text } | { noText } | 'idle' | 'netIdle'
//   net.route(url, action, { method, delayMs, times })
//       url: a glob (`*` matches anything, `/` too); action: { fulfill: { status, json | body,
//       headers } } | 'abort' | { abort: code } | 'continue'
//   net.unroute(url?)                   one route (by its url glob) or all
//   net.requests({ clear })             [{ method, url, body, routed }] seen since the first
//                                       net call (web) / the app's launch (native)
//   perf.snapshot()                     { platform, ... } (native: `bake inspect perf --full`)
//   capture.shot({ path })              the app as drawn at the clock. Apple debug apps:
//                                       `bake inspect capture` ({ hash, path, width, height,
//                                       clock_ns }); web: CSS animations synced to the clock and
//                                       { hash: null } (take app.screenshot() next)
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { defineEngine, EngineError } from '@e2e-dev/core/engine';
import { connect } from '../../cli/cli/client.ts';
import { installFakeClock } from './web-clock.js';
import { macCapture } from './mac-capture.ts';

const VERSION = '0.1.0';

const FIXTURE_OPS: any = {
  clock: {
    advance: { kind: 'resource', label: (ms) => `clock.advance(${ms})` },
    settle: { kind: 'resource', label: () => 'clock.settle()' },
    until: { kind: 'assertion', label: (cond) => `clock.until(${JSON.stringify(cond)})`, timeout: false },
  },
  net: {
    route: {
      kind: 'resource',
      label: (url, action) =>
        `net.route(${url}, ${typeof action === 'string' ? action : Object.keys(action ?? {})[0]})`,
    },
    unroute: { kind: 'resource', label: (url) => `net.unroute(${url ?? ''})` },
    requests: { kind: 'resource', label: () => 'net.requests()' },
  },
  perf: { snapshot: { kind: 'resource', label: () => 'perf.snapshot()' } },
  capture: { shot: { kind: 'resource', label: (o) => `capture.shot(${o?.path ?? ''})` } },
  errors: { list: { kind: 'resource', label: () => 'errors.list()' } },
  launch: { adoption: { kind: 'resource', label: () => 'launch.adoption()' } },
};

// ---------------------------------------------------------------------------------------------
// shared argument checks (fail closed, the same messages on both targets)

/** The core's `clock until` condition for a fixture condition. */
export function untilCondition(cond) {
  if (cond === 'idle') return { idle: true };
  if (cond === 'netIdle') return { net_idle: true };
  if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
    const keys = Object.keys(cond);
    if (keys.length === 1 && typeof cond.text === 'string') return { text: cond.text };
    if (keys.length === 1 && typeof cond.noText === 'string') return { no_text: cond.noText };
  }
  throw new TypeError(`clock.until: expected { text }, { noText }, 'idle' or 'netIdle', got ${JSON.stringify(cond)}`);
}

/** The core's `net route` query for a fixture route. */
export function routeQuery(url: any, action: any, { method, delayMs, times }: any = {}) {
  if (typeof url !== 'string' || !url) throw new TypeError('net.route: url must be a glob string');
  const q: any = { query: 'net', op: 'route', match: { url } };
  if (method !== undefined) q.match.method = String(method).toUpperCase();
  if (action === 'abort') q.abort = true;
  else if (action === 'continue') q.continue = true;
  else if (action && typeof action === 'object' && 'abort' in action)
    q.abort = action.abort === true ? true : String(action.abort);
  else if (action && typeof action === 'object' && action.fulfill && typeof action.fulfill === 'object') {
    const f = action.fulfill;
    if ('json' in f && 'body' in f) throw new TypeError('net.route: fulfill takes json or body, not both');
    q.fulfill = {};
    if (f.status !== undefined) q.fulfill.status = f.status;
    if (f.headers !== undefined) q.fulfill.headers = f.headers;
    if ('json' in f) q.fulfill.json = f.json;
    if (f.body !== undefined) q.fulfill.body = String(f.body);
  } else
    throw new TypeError(
      `net.route: action must be { fulfill }, 'abort', { abort: code } or 'continue', got ${JSON.stringify(action)}`,
    );
  if (delayMs !== undefined) q.delay_ms = delayMs;
  if (times !== undefined) q.times = times;
  return q;
}

/** A url glob (core semantics: `*` matches any run of characters) as an anchored RegExp. */
export function globRegExp(glob) {
  return new RegExp(
    `^${glob
      .split('*')
      .map((s) => s.replace(/[.+?^${}()|[\]\\/]/g, '\\$&'))
      .join('.*')}$`,
  );
}

const until = async (step, check, cond, { stepMs = 1000 / 60, maxMs = 10000 } = {}) => {
  let elapsed = 0;
  for (;;) {
    if (await check()) return { met: true, elapsedMs: elapsed };
    if (elapsed >= maxMs)
      throw new Error(`clock.until(${JSON.stringify(cond)}) did not hold within ${maxMs} virtual ms`);
    const by = Math.min(stepMs, maxMs - elapsed);
    await step(by);
    elapsed += by;
  }
};

// ---------------------------------------------------------------------------------------------
// web: @e2e-dev/web plus the fixtures

const ENGINE_KEYS = [
  'workers',
  'secrets',
  'observe',
  'readStyle',
  'perform',
  'actions',
  'locate',
  'performAt',
  'pointerActions',
  'tapModifiers',
  'keyboard',
  'isolation',
  'state',
  'artifacts',
  'validateApp',
  'session',
  'prepare',
  'finish',
  'doctor',
  'init',
  'startAttempt',
  'settleAttempt',
  'endAttempt',
  'dispose',
];

/**
 * `web()` from @e2e-dev/web with the fake clock and the `clock` / `net` / `perf` fixtures.
 * `web` is passed in so this package does not pin the e2e.com version the project uses.
 */
export function bakeWeb(web: any, options: any = {}) {
  if (typeof web !== 'function') throw new TypeError('bakeWeb(web, options): pass the web factory from @e2e-dev/web');
  const clockSource = `(${installFakeClock.toString()})();`;
  const base = web({ ...options, initScripts: [clockSource, ...(options.initScripts ?? [])] });
  const spec: any = {
    name: 'bake-web',
    version: `${base.version}+bake.${VERSION}`,
    spiVersion: base.spiVersion,
    platform: 'web',
  };
  for (const k of ENGINE_KEYS) if (base[k] !== undefined) spec[k] = base[k];
  const browserOf = (context) => base.fixtures.browser(context);
  spec.fixtures = {
    ...base.fixtures,
    clock: (context) => {
      const page = browserOf(context);
      const advance = (ms: any) => page.evaluate((v: any) => (window as any).__bakeClock.advance(v), ms);
      return context.fixture(
        'clock',
        {
          advance: async (ms: any) => {
            if (!(ms >= 0)) throw new TypeError(`clock.advance: expected ms >= 0, got ${ms}`);
            await advance(ms);
          },
          settle: async ({ maxMs }: any = {}) => {
            await page.evaluate((v: any) => (window as any).__bakeClock.settle(v), maxMs ?? 10000);
          },
          until: async (cond: any, opts?: any) => {
            const c = untilCondition(cond);
            const check = () =>
              page.evaluate((c: any) => {
                const text = document.body ? document.body.innerText : '';
                if (c.text !== undefined) return text.includes(c.text);
                if (c.no_text !== undefined) return !text.includes(c.no_text);
                if (c.idle) return (window as any).__bakeClock.pending() === 0;
                return true; // net_idle: browser.route answers synchronously to the clock
              }, c);
            return until(advance, check, cond, opts);
          },
        },
        FIXTURE_OPS.clock,
      );
    },
    net: (context) => {
      const page = browserOf(context);
      const log = [];
      const routes = new Map();
      let logging = null;
      const ensureLogger = () =>
        (logging ??= page.route(/.*/, async (route) => {
          log.push({
            method: route.request.method,
            url: route.request.url,
            body: route.request.postData ?? null,
            routed: false,
          });
          await route.fallback();
        }));
      return context.fixture(
        'net',
        {
          route: async (url, action, opts = {}) => {
            const q = routeQuery(url, action, opts);
            await ensureLogger();
            const pattern = globRegExp(url);
            let left = q.times ?? Infinity;
            const handler = async (route) => {
              const r = route.request;
              if ((q.match.method && r.method.toUpperCase() !== q.match.method) || left <= 0) return route.fallback();
              left -= 1;
              log.push({ method: r.method, url: r.url, body: r.postData ?? null, routed: true });
              if (q.delay_ms) await new Promise((resolve) => setTimeout(resolve, q.delay_ms));
              if (q.abort !== undefined) return route.abort();
              if (q.continue) return route.continue();
              const f = q.fulfill;
              return route.fulfill({
                status: f.status ?? 200,
                headers: f.headers,
                ...('json' in f ? { json: f.json } : { body: f.body ?? '' }),
              });
            };
            routes.set(url, pattern);
            await page.route(pattern, handler);
          },
          unroute: async (url) => {
            if (url === undefined) {
              for (const pattern of routes.values()) await page.unroute(pattern);
              routes.clear();
              return;
            }
            const pattern = routes.get(url);
            if (!pattern)
              throw new Error(`net.unroute: no route for ${url} (routes: ${[...routes.keys()].join(', ') || 'none'})`);
            await page.unroute(pattern);
            routes.delete(url);
          },
          requests: async ({ clear = false } = {}) => {
            const out = log.slice();
            if (clear) log.length = 0;
            return out;
          },
        },
        FIXTURE_OPS.net,
      );
    },
    capture: (context) => {
      const page = browserOf(context);
      return context.fixture(
        'capture',
        {
          // The page's pixels come from app.screenshot(); here every animation moves to the clock.
          shot: async () => ({ hash: null, fresh: await page.evaluate(() => (window as any).__bakeClock.sync()) }),
        },
        FIXTURE_OPS.capture,
      );
    },
    perf: (context) => {
      const page = browserOf(context);
      return context.fixture(
        'perf',
        {
          snapshot: () =>
            page.evaluate(() => ({
              platform: 'web',
              nodes: document.getElementsByTagName('*').length,
              heapUsed: (performance as any).memory ? (performance as any).memory.usedJSHeapSize : -1,
              now: performance.now(),
            })),
        },
        FIXTURE_OPS.perf,
      );
    },
  };
  return defineEngine(spec);
}

// ---------------------------------------------------------------------------------------------
// Windows: a debug app driven through `bake inspect`

/** Flattens an `bake inspect tree` root into e2e SemanticNodes (the root keeps its children). */
/**
 * A node of the debug core's `bake inspect tree` as an e2e SemanticNode. Rects become what is on
 * screen: the core reports them at scroll 0, with `scroll` on the root (the page) and on every
 * scroll container the host scrolled, and `fixed` on `position: fixed` views; a rect moves up by
 * the page's scroll (unless it or an ancestor is fixed) and by its ancestors' container scrolls.
 * Sticky shifts are not applied.
 */
export function toSemantic(
  node: any,
  revision: any,
  at = { page: node.scroll ?? { x: 0, y: 0 }, x: 0, y: 0, fixed: false },
): any {
  const fixed = at.fixed || Boolean(node.fixed);
  const dx = (fixed ? 0 : at.page.x) + at.x;
  const dy = (fixed ? 0 : at.page.y) + at.y;
  const inner =
    node.role === 'root'
      ? at
      : { page: at.page, x: at.x + (node.scroll?.x ?? 0), y: at.y + (node.scroll?.y ?? 0), fixed };
  const states: any = {};
  for (const [k, v] of Object.entries(node.states ?? {}))
    if (['checked', 'disabled', 'selected', 'expanded', 'hidden'].includes(k)) states[k] = v;
  const style = node.style;
  if (style && (style.visibility === 'hidden' || style.display === 'none' || style.opacity === 0)) states.hidden = true;
  const out: any = {
    ref: { id: node.ref ?? 'root', revision },
    ...(node.role && node.role !== 'generic' && node.role !== 'root'
      ? { role: node.role === 'text' ? 'text' : node.role }
      : {}),
    ...(node.name ? { name: node.name.slice(0, 256) } : {}),
    ...(node.text ? { text: node.text.slice(0, 512) } : {}),
    ...(node.value !== undefined ? { value: node.value } : {}),
    ...(node.testId ? { testId: node.testId } : {}),
    ...(node.level ? { level: node.level } : {}),
    ...(Object.keys(states).length ? { states } : {}),
    ...(node.rect ? { rect: { ...node.rect, x: node.rect.x - dx, y: node.rect.y - dy } } : {}),
  };
  if (node.children?.length) out.children = node.children.map((c) => toSemantic(c, revision, inner));
  return out;
}

const textOf = (n) => [n.name, n.text, ...(n.children ?? []).map(textOf)].filter(Boolean).join(' ');

function matchText(pattern, value) {
  if (value === undefined || value === null) return false;
  if (pattern.kind === 'regexp') return new RegExp(pattern.source, pattern.flags).test(value);
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  return pattern.exact
    ? norm(value) === norm(pattern.value)
    : norm(value).toLowerCase().includes(norm(pattern.value).toLowerCase());
}

const isHidden = (n, ancestors) => n.states?.hidden || ancestors.some((a) => a.states?.hidden);

function walk(node, fn, ancestors = []) {
  fn(node, ancestors);
  for (const c of node.children ?? []) walk(c, fn, [...ancestors, node]);
}

/** Resolves an e2e LocatorExpression against a SemanticNode tree (document order). */
export function resolveExpression(expr, root) {
  switch (expr.kind) {
    case 'query': {
      const scopes = expr.scope ? resolveExpression(expr.scope, root) : [root];
      const out = [];
      for (const scope of scopes) {
        walk(scope, (n, ancestors) => {
          if (n === scope || out.includes(n)) return;
          if (
            queryMatches(expr.query, n) &&
            !(expr.query.visible && isHidden(n, ancestors)) &&
            !(expr.query.kind === 'role' && isHidden(n, ancestors))
          )
            out.push(n);
        });
      }
      return out;
    }
    case 'filter':
      return resolveExpression(expr.source, root).filter(
        (n) =>
          (!expr.hasText || matchText(expr.hasText, textOf(n))) &&
          (!expr.hasNotText || !matchText(expr.hasNotText, textOf(n))) &&
          (!expr.has || resolveExpression(expr.has, n).length > 0) &&
          (!expr.hasNot || resolveExpression(expr.hasNot, n).length === 0),
      );
    case 'index': {
      const all = resolveExpression(expr.source, root);
      const i =
        expr.index === 'first'
          ? 0
          : expr.index === 'last'
            ? all.length - 1
            : expr.index < 0
              ? all.length + expr.index
              : expr.index;
      return all[i] ? [all[i]] : [];
    }
    case 'union': {
      const set = new Set([...resolveExpression(expr.left, root), ...resolveExpression(expr.right, root)]);
      const out = [];
      walk(root, (n) => set.has(n) && out.push(n));
      return out;
    }
    default:
      throw new EngineError(
        'UNSUPPORTED_CAPABILITY',
        `bakeWindows: ${expr.kind} locators are not supported (role, text, label, testId queries are)`,
        { retryable: false },
      );
  }
}

function queryMatches(q, n) {
  switch (q.kind) {
    case 'role':
      if (!n.role || !matchText(q.value, n.role)) return false;
      if (q.name && !matchText(q.name, n.name ?? n.text ?? textOf(n))) return false;
      if (q.level !== undefined && n.level !== q.level) return false;
      for (const [k, v] of Object.entries(q.states ?? {})) if (Boolean(n.states?.[k]) !== v) return false;
      return true;
    case 'text':
      // The innermost node showing the text (a button's label row matches the button, not its parents).
      return (
        matchText(q.value, n.text ?? n.name) && !(n.children ?? []).some((c) => matchText(q.value, c.text ?? c.name))
      );
    case 'label':
      return matchText(q.value, n.name);
    case 'testId':
      return matchText(q.value, n.testId);
    case 'displayValue':
      return matchText(q.value, n.value);
    case 'placeholder':
      return false;
    default:
      return false;
  }
}

/**
 * One Windows debug app process as the Windows engines drive it: launched fresh (a driven clock
 * unless `driven: false`), found through its inspect pipe, asked `bake inspect` queries.
 * `bakeWindows` and the engine server (windows-engine.ts) share it. `name` prefixes errors.
 */
export function windowsApp({
  exe,
  args = [],
  env = {},
  cwd,
  launchTimeoutMs = 30000,
  driven = true,
  name = 'bakeWindows',
  waitForInspect = true,
  target = 'windows',
  buildHint = 'node examples/windows/windows.ts --debug --no-run',
  start,
  device,
}: any = {}) {
  if (!start && (typeof exe !== 'string' || !exe))
    throw new TypeError(`${name}({ exe }): the path of a debug BakeNative exe is required`);
  let child = null;
  let client = null;
  let revision = 0;
  // Routes this attempt registered: a relaunch (app.open, restart) applies them again, as a
  // browser keeps its routes across navigations.
  let routes = [];

  const ask = async (query) => {
    if (!client) throw new EngineError('INVALID_STATE', `${name}: the app is not running`, { retryable: false });
    const answer = await client.ask(query);
    if (answer.status !== 0)
      throw new EngineError(
        'ENGINE_FAILURE',
        `bake inspect ${query.query}: ${answer.reply?.error ?? `status ${answer.status}`}`,
        { retryable: false },
      );
    return answer.reply;
  };

  const stop = async () => {
    const c = child;
    child = null;
    client = null;
    if (!c || c.exitCode !== null) return;
    await new Promise((resolve) => {
      c.once('exit', resolve);
      c.kill();
      setTimeout(resolve, 5000);
    });
  };

  /**
   * Starts the app fresh. `extraArgs` follow `args` for this launch (a link's arguments). With
   * `waitForInspect` (default) it is ready once `bake inspect tree` lists views (a debug core);
   * without, once spawned (the caller waits for its window).
   */
  const launch = async (extraArgs = []) => {
    await stop();
    const appEnv = { BAKE_NO_DIALOGS: '1', ...(driven ? { BAKE_CLOCK: 'driven' } : {}), ...env };
    if (!start && !existsSync(exe))
      throw new EngineError('ENGINE_FAILURE', `${name}: ${exe} does not exist (build it: ${buildHint})`, {
        retryable: false,
      });
    // `start` (a simulator app): launches it and returns a child-like { pid, exitCode, kill, once }.
    const c = start
      ? await start([...args, ...extraArgs], appEnv)
      : spawn(exe, [...args, ...extraArgs], {
          cwd,
          env: { ...process.env, ...appEnv },
          stdio: 'ignore',
          windowsHide: false,
        });
    child = c;
    if (!waitForInspect) {
      revision += 1;
      return;
    }
    const deadline = Date.now() + launchTimeoutMs;
    let last = 'the pipe never appeared';
    while (Date.now() < deadline) {
      if (c.exitCode !== null)
        throw new EngineError('ENGINE_FAILURE', `${name}: ${exe} exited with ${c.exitCode} during launch`, {
          retryable: false,
        });
      try {
        const cl = await connect({ target, pid: c.pid, device, timeoutMs: 5000 });
        const tree = await cl.ask({ query: 'tree' });
        if (tree.status === 0 && tree.reply?.root?.children?.length) {
          client = cl;
          revision += 1;
          for (const q of routes) await ask(q);
          return;
        }
        last =
          tree.status === 0
            ? tree.reply?.root === undefined
              ? 'a release core (no tree detail): build with --debug'
              : 'no views yet'
            : tree.reply?.error;
        if (tree.status === 0 && tree.reply?.root === undefined) break;
      } catch (e) {
        last = e.message;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await stop();
    throw new EngineError(
      'ENGINE_FAILURE',
      `${name}: ${exe} did not answer bake inspect tree within ${launchTimeoutMs} ms (${last})`,
      { retryable: false },
    );
  };

  /** The core's view tree as e2e SemanticNodes, and the viewport (the root view's box, DIPs). */
  const observeTree = async () => {
    const reply = await ask({ query: 'tree' });
    const rootView = reply.root;
    const root = toSemantic({ ...rootView, ref: 'root' }, String(revision));
    const box = rootView.children?.[0]?.rect ?? { width: 0, height: 0 };
    return { root, viewport: { width: box.width, height: box.height } };
  };

  /** `bake inspect act` (core-side input) on a view of the core tree. */
  const act = async (ref, action) => {
    const m = /^e(\d+)$/.exec(ref.id);
    if (!m) throw new EngineError('NOT_ACTIONABLE', `${name}: ${ref.id} is not a view`, { retryable: false });
    let id = Number(m[1]);
    const known = await ask({ query: 'tree' });
    const exists = JSON.stringify(known.root).includes(`"ref":"${ref.id}"`);
    if (!exists) throw new EngineError('NODE_STALE', `${name}: ${ref.id} is gone`, { retryable: true });
    // A tap on a text view (its own node in the core tree) goes to the nearest button around it,
    // as a finger on the label presses the button (`act click` targets the view it is given).
    if (action.kind === 'tap') {
      const path = [];
      const find = (n) => {
        path.push(n);
        if (n.ref === ref.id) return true;
        for (const c of n.children ?? []) if (find(c)) return true;
        path.pop();
        return false;
      };
      if (find(known.root) && path[path.length - 1].role === 'text') {
        const button = [...path].reverse().find((n) => n.role === 'button' && /^e\d+$/.test(n.ref ?? ''));
        if (button) id = Number(button.ref.slice(1));
      }
    }
    try {
      if (action.kind === 'tap') await ask({ query: 'act', action: 'click', id });
      else if (action.kind === 'fill') await ask({ query: 'act', action: 'fill', id, value: action.value });
      else if (action.kind === 'clear') await ask({ query: 'act', action: 'fill', id, value: '' });
      else throw new EngineError('UNSUPPORTED_CAPABILITY', `${name}: ${action.kind}`, { retryable: false });
    } catch (e) {
      if (e instanceof EngineError) throw e;
      throw new EngineError('ACTION_MAY_HAVE_COMMITTED', `${name}: ${action.kind} on ${ref.id}: ${e.message}`, {
        retryable: false,
        cause: e,
      });
    }
  };

  return {
    launch,
    stop,
    ask,
    observeTree,
    act,
    /** The running app's process id (undefined when it is not running). */
    get pid() {
      return child && child.exitCode === null ? child.pid : undefined;
    },
    get routes() {
      return routes;
    },
    set routes(v) {
      routes = v;
    },
    platform: target,
  };
}

/**
 * An e2e.com engine for a Windows debug app: a fresh process per attempt with a driven clock
 * (BAKE_CLOCK=driven), found through its inspect pipe, observed with `bake inspect tree`, acted
 * on with `bake inspect act` (core-side input: no OS focus or mouse, so it runs beside other
 * work on the desktop). `exe`: the staged debug exe (examples/windows `--debug`).
 */
export function bakeWindows(options = {}) {
  const app = windowsApp(options);
  const { launch, stop, observeTree } = app;

  return defineEngine({
    name: 'bake-windows',
    version: VERSION,
    spiVersion: 1,
    platform: 'windows',
    workers: 1,
    isolation: 'attempt',
    startAttempt: () => {
      app.routes = [];
      return launch();
    },
    endAttempt: () => stop(),
    dispose: () => stop(),
    observe: async () => observeTree(),
    locate: async (expression) => resolveExpression(expression, (await observeTree()).root),
    actions: ['tap', 'fill', 'clear'],
    perform: (ref, action) => app.act(ref, action),
    // No `open` (navigate): app.open() relaunches the app through `restart`, like a device app.
    session: {
      restart: () => launch(),
    },
    fixtures: windowsFixtures(app),
  });
}

/**
 * An e2e.com engine for a macOS debug app, as `bakeWindows` drives a Windows one: a fresh process
 * per attempt with a driven clock, found through its localhost inspect transport (the discovery
 * file of its pid), observed with `bake inspect tree`, acted on with `bake inspect act`. `exe`: a
 * debug host that stays up with a bundle (tests/e2e/parity5/mac Parity5Mac `--serve`); its core
 * must be a debug one (`BAKE_RUST_FEATURES=perf-monitor tools/build-rust-apple.sh`) for `act`.
 * `app.startRecording()` / screenshots: the app's window through ScreenCaptureKit
 * (`mac-capture.ts`, screen recording permission; `captureTool`: the recorder binary).
 * `input`: how a tap reaches the app. 'core' (default): `bake inspect act`, a click the core gets
 * on the node (the host's hit testing is not exercised). 'host': `bake inspect host_tap`, a left
 * click the host delivers in its own process as AppKit would (its views' hit test and mouse
 * handling, the core's pointer input), at the middle of where the node is drawn; `screen.tapAt`
 * too. Neither moves the system pointer or changes the key window.
 */
export function bakeMac(options: any = {}) {
  const input = options.input ?? 'core';
  if (!['core', 'host'].includes(input)) throw new TypeError(`bakeMac: input must be 'core' or 'host', got ${input}`);
  const app = windowsApp({
    name: 'bakeMac',
    target: 'macos',
    buildHint: 'node tests/e2e/inspect/build.ts',
    ...options,
  });
  const { launch, stop, observeTree } = app;
  /** `bake inspect host_tap` (input 'host'): at a node (`id`) or a point of the visible page (`x`, `y`). */
  const hostTap = async (where, label) => {
    try {
      await app.ask({ query: 'host_tap', ...where });
    } catch (e) {
      if (e instanceof EngineError) throw e;
      throw new EngineError('ACTION_MAY_HAVE_COMMITTED', `bakeMac: tap ${label}: ${e.message}`, {
        retryable: false,
        cause: e,
      });
    }
  };
  const perform = async (ref, action) => {
    if (input !== 'host' || action.kind !== 'tap') return app.act(ref, action);
    const m = /^e(\d+)$/.exec(ref.id);
    if (!m) throw new EngineError('NOT_ACTIONABLE', `bakeMac: ${ref.id} is not a view`, { retryable: false });
    return hostTap({ id: Number(m[1]) }, `on ${ref.id}`);
  };
  // Screenshots and video of the app's window through ScreenCaptureKit (mac-capture.ts).
  const capture = macCapture({ pid: () => app.pid, name: 'bakeMac', tool: options.captureTool });
  return defineEngine({
    name: 'bake-mac',
    version: VERSION,
    spiVersion: 1,
    platform: 'macos',
    workers: 1,
    isolation: 'attempt',
    startAttempt: (context) => {
      app.routes = [];
      capture.setDir(context.artifactsDir);
      return launch();
    },
    endAttempt: async () => {
      await capture.abort();
      await stop();
    },
    dispose: async () => {
      await capture.abort();
      await stop();
    },
    artifacts: {
      screenshot: (label) => capture.screenshot(label),
      startVideo: () => capture.startVideo(),
      stopVideo: () => capture.stopVideo(),
    },
    observe: async () => observeTree(),
    locate: async (expression) => resolveExpression(expression, (await observeTree()).root),
    actions: ['tap', 'fill', 'clear'],
    perform,
    ...(input === 'host'
      ? {
          performAt: async (point, action) => {
            if (action.kind !== 'tap')
              throw new EngineError('UNSUPPORTED_CAPABILITY', `bakeMac: ${action.kind} at a point`, {
                retryable: false,
              });
            return hostTap({ x: point.x, y: point.y }, `at ${point.x},${point.y}`);
          },
          pointerActions: ['tap'],
        }
      : {}),
    session: {
      restart: () => launch(),
    },
    fixtures: {
      ...windowsFixtures(app),
      capture: appleCapture(app),
    },
  });
}

/**
 * A simulator app as a child-like handle for `windowsApp({ start })`: `xcrun simctl launch` (the
 * app's environment through SIMCTL_CHILD_*) returns its pid, a process of this Mac; `kill`
 * terminates it with simctl.
 */
export function simulatorStart({ udid, bundleId }) {
  return async (args, env) => {
    const childEnv = Object.fromEntries(Object.entries(env).map(([k, v]) => [`SIMCTL_CHILD_${k}`, v]));
    const out = await new Promise<string>((resolve, reject) => {
      const p = spawn('xcrun', ['simctl', 'launch', '--terminate-running-process', udid, bundleId, ...args], {
        env: { ...process.env, ...childEnv } as any,
      });
      let text = '';
      p.stdout!.on('data', (d) => {
        text += d;
      });
      p.stderr!.on('data', (d) => {
        text += d;
      });
      p.on('exit', (code) =>
        code === 0
          ? resolve(text)
          : reject(
              new EngineError('ENGINE_FAILURE', `simctl launch ${bundleId}: ${text.trim()}`, { retryable: false }),
            ),
      );
    });
    const pid = Number(/:\s*(\d+)\s*$/.exec(out.trim())?.[1]);
    if (!pid)
      throw new EngineError('ENGINE_FAILURE', `simctl launch ${bundleId}: no pid in ${JSON.stringify(out)}`, {
        retryable: false,
      });
    const exited = [];
    const handle = {
      pid,
      exitCode: null,
      once: (event, fn) => {
        if (event === 'exit') exited.push(fn);
      },
      kill: () => {
        const t = spawn('xcrun', ['simctl', 'terminate', udid, bundleId], { stdio: 'ignore' });
        t.on('exit', () => {
          handle.exitCode = 0;
          for (const fn of exited.splice(0)) fn();
        });
      },
    };
    return handle;
  };
}

/**
 * An e2e.com engine for an iOS simulator debug app, as `bakeMac` drives a macOS one: launched
 * fresh per attempt with `simctl launch` (driven clock), found through its discovery file (the
 * simulator app writes the host's /tmp/bakenative-inspect), observed and acted on with `bake inspect`.
 * `udid`: a booted simulator (take its `.sim-lock` first); `bundleId`; `args`: launch arguments.
 */
export function bakeIosSim({ udid, bundleId, captureSkipTop = 0, ...options }: any = {}) {
  if (!udid || !bundleId)
    throw new TypeError('bakeIosSim({ udid, bundleId }): a booted simulator and the app id are required');
  const app = windowsApp({
    name: 'bakeIosSim',
    target: 'ios-sim',
    device: udid,
    start: simulatorStart({ udid, bundleId }),
    ...options,
  });
  const { launch, observeTree } = app;
  // `capture` freezes the status bar (its clock would change the pixels); put back at the end.
  let statusBar = false;
  const stop = async () => {
    await app.stop();
    if (statusBar) {
      statusBar = false;
      execFileSync('xcrun', ['simctl', 'status_bar', udid, 'clear'], { stdio: 'ignore' });
    }
  };
  return defineEngine({
    name: 'bake-ios-sim',
    version: VERSION,
    spiVersion: 1,
    platform: 'ios',
    workers: 1,
    isolation: 'attempt',
    startAttempt: () => {
      app.routes = [];
      return launch();
    },
    endAttempt: () => stop(),
    dispose: () => stop(),
    observe: async () => observeTree(),
    locate: async (expression) => resolveExpression(expression, (await observeTree()).root),
    actions: ['tap', 'fill', 'clear'],
    perform: (ref, action) => app.act(ref, action),
    session: {
      restart: () => launch(),
    },
    fixtures: {
      ...windowsFixtures(app),
      // The simulator's own screenshot (the pixels the system composited): an in-app snapshot
      // of a large layer tree takes seconds. The clock query first: the app applies what it
      // published and samples motion at the clock before it answers.
      capture: (context) =>
        context.fixture(
          'capture',
          {
            shot: async ({ path }: any = {}) => {
              if (!statusBar) {
                statusBar = true;
                execFileSync(
                  'xcrun',
                  [
                    'simctl',
                    'status_bar',
                    udid,
                    'override',
                    '--time',
                    '9:41',
                    '--batteryState',
                    'charged',
                    '--batteryLevel',
                    '100',
                    '--wifiBars',
                    '3',
                    '--cellularBars',
                    '4',
                    '--dataNetwork',
                    'wifi',
                  ],
                  { stdio: 'ignore' },
                );
              }
              const clock = await app.ask({ query: 'clock' });
              const file = path ?? join(tmpdir(), 'bake-capture', `${udid}-${Date.now()}.png`);
              mkdirSync(dirname(file), { recursive: true });
              // The screen once two screenshots in a row agree: the simulator's screenshot can come
              // before the frame just committed reaches its display.
              // Hashed below `captureSkipTop` (share of the height): the status bar and the system
              // navigation bar's buttons, which UIKit animates on its own clock.
              const shoot = () => {
                execFileSync('xcrun', ['simctl', 'io', udid, 'screenshot', '--type=png', file], { stdio: 'ignore' });
                const raw = execFileSync(
                  'ffmpeg',
                  [
                    '-v',
                    'error',
                    '-i',
                    file,
                    '-vf',
                    `crop=iw:ih-trunc(ih*${captureSkipTop}):0:trunc(ih*${captureSkipTop})`,
                    '-f',
                    'rawvideo',
                    '-pix_fmt',
                    'rgba',
                    '-',
                  ],
                  { maxBuffer: 1 << 28 },
                );
                return createHash('sha256').update(raw).digest('hex').slice(0, 16);
              };
              let hash = shoot();
              let shots = 1;
              for (; shots < 6; shots++) {
                await new Promise((r) => setTimeout(r, 100));
                const next = shoot();
                if (next === hash) break;
                hash = next;
              }
              return {
                hash,
                path: file,
                clock_ns: clock.now_ns,
                driven: clock.driven,
                source: 'simctl',
                shots: shots + 1,
              };
            },
          },
          FIXTURE_OPS.capture,
        ),
    },
  });
}

/** `capture` on Apple debug apps: `bake inspect capture`, the root view drawn at the clock. */
function appleCapture(app) {
  return (context) =>
    context.fixture(
      'capture',
      {
        shot: async ({ path }: any = {}) => app.ask({ query: 'capture', ...(path ? { path } : {}) }),
      },
      FIXTURE_OPS.capture,
    );
}

/**
 * The `clock` / `net` / `perf` fixtures over a Windows app's `bake inspect` queries. `app` has
 * `ask(query)` and `routes` (the route queries a relaunch applies again): a `windowsApp`, or a
 * connection to an app another process launched (the engine server's, windows-engine.ts).
 */
export function windowsFixtures(app) {
  const ask = (q) => app.ask(q);
  return {
    // `bake inspect errors`: the error records of the running root (debug cores), and what the
    // red error overlay shows (`overlay`: shown, count, kind, title, message, meta, stack, id,
    // buttons), as the CLI prints them.
    // How the root took over its first screen (`bake inspect tree` `adoption`: phase, matched,
    // views_created, mismatch, ...), null before the first commit or without a first screen.
    launch: (context) =>
      context.fixture(
        'launch',
        {
          adoption: async () => (await ask({ query: 'tree' })).adoption ?? null,
        },
        FIXTURE_OPS.launch,
      ),
    errors: (context) =>
      context.fixture(
        'errors',
        {
          list: async () => ask({ query: 'errors' }),
        },
        FIXTURE_OPS.errors,
      ),
    clock: (context) =>
      context.fixture(
        'clock',
        {
          advance: async (ms) => {
            if (!(ms >= 0)) throw new TypeError(`clock.advance: expected ms >= 0, got ${ms}`);
            await ask({ query: 'clock', op: 'advance', ms });
          },
          settle: async ({ maxMs }: any = {}) => {
            await ask({ query: 'clock', op: 'settle', ...(maxMs !== undefined ? { max_ms: maxMs } : {}) });
          },
          until: async (cond: any, { stepMs, maxMs = 10000 }: any = {}) => {
            const reply = await ask({
              query: 'clock',
              op: 'until',
              until: untilCondition(cond),
              max_ms: maxMs,
              ...(stepMs !== undefined ? { step_ms: stepMs } : {}),
            });
            if (!reply.result?.met)
              throw new Error(`clock.until(${JSON.stringify(cond)}) did not hold within ${maxMs} virtual ms`);
            return { met: true, elapsedMs: reply.result.elapsed_ns / 1e6 };
          },
        },
        FIXTURE_OPS.clock,
      ),
    net: (context) =>
      context.fixture(
        'net',
        {
          route: async (url, action, opts) => {
            const q = routeQuery(url, action, opts);
            await ask(q);
            app.routes.push(q);
          },
          unroute: async (url) => {
            const reply = await ask({ query: 'net', op: 'unroute', match: url === undefined ? {} : { url } });
            if (url !== undefined && reply.removed === 0) throw new Error(`net.unroute: no route for ${url}`);
            app.routes = url === undefined ? [] : app.routes.filter((q) => q.match.url !== url);
          },
          requests: async ({ clear = false } = {}) => {
            const reply = await ask({ query: 'net', op: 'requests', ...(clear ? { clear: true } : {}) });
            return reply.requests.map((r) => ({
              method: r.method,
              url: r.url,
              body: r.body ?? null,
              routed: r.route !== null && r.route !== undefined,
            }));
          },
        },
        FIXTURE_OPS.net,
      ),
    perf: (context) =>
      context.fixture(
        'perf',
        {
          snapshot: async () => ({ platform: app.platform ?? 'windows', ...(await ask({ query: 'perf' })) }),
        },
        FIXTURE_OPS.perf,
      ),
  };
}
