import { resolve } from 'node:path';
import { object, or } from '@optique/core/constructs';
import { formatMessage, message } from '@optique/core/message';
import { map, multiple, optional, withDefault } from '@optique/core/modifiers';
import { parse, type InferValue, type Parser } from '@optique/core/parser';
import { argument, command, constant, flag, option } from '@optique/core/primitives';
import { choice, firstOf, float, integer, json, string, type ValueParser } from '@optique/core/valueparser';

export const TARGETS = ['windows', 'mac', 'ios', 'android'] as const;
const text = string();
const ms = float({ min: 0, max: 1e9, metavar: 'MS' });

export function parseRef(ref: string) {
  const digits = /^@?e?0*([1-9]\d*)$/.exec(ref);
  if (!digits) throw new Error('expected a node id or ref (12, e12, @e12)');
  const id = Number(digits[1]);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('expected a node id or ref (12, e12, @e12)');
  return id;
}

const refValue: ValueParser<'sync', number> = {
  mode: 'sync',
  metavar: 'REF',
  placeholder: 1,
  parse(input) {
    try {
      return { success: true, value: parseRef(input) };
    } catch {
      return { success: false, error: message`Expected a node id or ref (12, e12, @e12).` };
    }
  },
  format: (id) => `e${id}`,
};

const ref = argument(refValue, { description: message`View node id or ref (12, e12, or @e12).` });

const until = or(
  command(
    'text',
    object({ text: argument(text, { description: message`Substring that must appear in laid-out text.` }) }),
    { brief: message`Until laid-out text contains STRING.` },
  ),
  command(
    'no-text',
    object({
      no_text: argument(text, { description: message`Substring that must no longer appear in laid-out text.` }),
    }),
    { brief: message`Until no laid-out text contains STRING.` },
  ),
  command('idle', constant({ idle: true }), {
    brief: message`Until no timer, deferred commit or CSS motion is due within a step.`,
  }),
  command('net-idle', constant({ net_idle: true }), { brief: message`Until no fetch is in flight.` }),
  command(
    'timers',
    object({
      timers: withDefault(
        argument(integer({ min: 0, max: 1e6, metavar: 'COUNT' }), {
          description: message`Maximum number of armed timers allowed (default: 0).`,
        }),
        0,
      ),
    }),
    { brief: message`Until at most COUNT timers (default 0) are armed.` },
  ),
);

const clock = or(
  command('driven', constant({ op: 'driven' }), { brief: message`Hold time: timers run only when advanced.` }),
  command('live', constant({ op: 'live' }), { brief: message`Run timers on real time again.` }),
  command(
    'advance',
    object({
      op: constant('advance'),
      ms: argument(ms, { description: message`Virtual milliseconds to advance.` }),
    }),
    { brief: message`Run the timers due within MS virtual ms and commit their frames.` },
  ),
  command(
    'settle',
    object({
      op: constant('settle'),
      max_ms: optional(argument(ms, { description: message`Maximum virtual ms to advance (default: 10000).` })),
    }),
    { brief: message`Run timers until none is due, for at most MS (default 10 s).` },
  ),
  command(
    'until',
    object({
      op: constant('until'),
      until,
      step_ms: optional(
        option('--step', float({ min: 1, max: 1e9, metavar: 'MS' }), {
          description: message`Virtual ms per step (default one frame).`,
        }),
      ),
      max_ms: optional(option('--max', ms, { description: message`Give up after MS virtual ms (default 10 s).` })),
    }),
    { brief: message`Advance a step at a time until the condition holds.` },
  ),
);

const method = optional(
  option('--method', string({ metavar: 'METHOD' }), { description: message`Only requests with this HTTP method.` }),
);
const urlGlob = argument(string({ metavar: 'URL_GLOB' }), {
  description: message`URL glob pattern to match (for example, */api/* or *).`,
});
const abortCode = string({
  metavar: 'CODE',
  pattern: /^[A-Za-z][A-Za-z0-9_-]*$/,
  errors: { patternMismatch: message`Expected an error code identifier, such as timedout or failed.` },
});
const route = object({
  url: urlGlob,
  method,
  json: optional(option('--json', json(), { description: message`Respond with this JSON body.` })),
  body: optional(option('--body', text, { description: message`Respond with this text body.` })),
  status: optional(
    option('--status', integer({ min: 200, max: 599, metavar: 'STATUS' }), {
      description: message`Respond with this HTTP status code (200-599).`,
    }),
  ),
  abort: optional(flag('--abort', { description: message`Fail the request with a network error.` })),
  abortCode: optional(
    option('--abort-code', abortCode, {
      description: message`Fail the request with this specific error code (implies --abort, e.g. timedout).`,
    }),
  ),
  continue: optional(flag('--continue', { description: message`Let the request through to the network.` })),
  delay_ms: optional(option('--delay', ms, { description: message`Answer after MS.` })),
  times: optional(
    option('--times', integer({ min: 1, max: 1e6, metavar: 'COUNT' }), {
      description: message`Match this many requests, then stop.`,
    }),
  ),
});
function routeQuery(r: InferValue<typeof route>) {
  const fulfill = r.json !== undefined || r.body !== undefined || r.status !== undefined;
  const abort = r.abortCode ?? (r.abort ? true : undefined);
  if ([fulfill, abort !== undefined, !!r.continue].filter(Boolean).length !== 1)
    throw new Error(
      'net route: give exactly one of a fulfill (--json / --body / --status), --abort/--abort-code, or --continue',
    );
  if (r.json !== undefined && r.body !== undefined) throw new Error('net route: --json or --body, not both');
  return {
    op: 'route',
    match: { url: r.url, method: r.method },
    delay_ms: r.delay_ms,
    times: r.times,
    abort,
    continue: r.continue,
    fulfill: fulfill ? { json: r.json, body: r.body, status: r.status } : undefined,
  };
}
const net = or(
  command('route', map(route, routeQuery), {
    brief: message`Mock fetch requests to URL_GLOB: a response (--json, --body, --status), --abort/--abort-code, or --continue.`,
  }),
  command(
    'unroute',
    map(object({ url: optional(urlGlob), method }), (match) => {
      if (match.method !== undefined && match.url === undefined) throw new Error('--method needs the url glob');
      return { op: 'unroute', match };
    }),
    { brief: message`Remove the mocks for URL_GLOB, or every mock.` },
  ),
  command(
    'requests',
    object({
      op: constant('requests'),
      clear: optional(flag('--clear', { description: message`Then clear the log.` })),
    }),
    { brief: message`The request log.` },
  ),
);

const system = choice(['system'], { metavar: 'system', caseInsensitive: true });
const bcp47 = string({
  metavar: 'LOCALE',
  pattern: /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/,
  errors: { patternMismatch: message`Expected a BCP 47 language tag (such as ko-KR) or "system".` },
});
const prefer = object({
  scheme: optional(
    option('--scheme', choice(['dark', 'light', 'system'], { metavar: 'SCHEME' }), {
      description: message`Color scheme override: dark, light, or system (reset).`,
    }),
  ),
  font_scale: optional(
    option('--font-scale', firstOf(system, float({ min: 0.5, max: 4, metavar: 'SCALE' })), {
      description: message`Text size multiplier (0.5 to 4) or system (reset).`,
    }),
  ),
  locale: optional(
    option('--locale', firstOf(system, bcp47), {
      description: message`BCP 47 language tag (such as ko-KR) or system (reset).`,
    }),
  ),
});
const act = or(
  command('click', object({ action: constant('click'), id: ref }), { brief: message`Click the view REF.` }),
  command(
    'fill',
    object({
      action: constant('fill'),
      id: ref,
      value: argument(text, { description: message`Text value to type into the field.` }),
    }),
    { brief: message`Type STRING into the field REF.` },
  ),
);

const bakedNodeIndex: ValueParser<'sync', number> = {
  mode: 'sync',
  metavar: 'INDEX',
  placeholder: 0,
  parse(input) {
    const digits = /^(?:#|@?e)?(\d+)$/.exec(input.trim());
    if (!digits) return { success: false, error: message`Expected a node index (0, #0, or e0).` };
    const idx = Number(digits[1]);
    if (!Number.isSafeInteger(idx) || idx < 0)
      return { success: false, error: message`Expected a non-negative node index.` };
    return { success: true, value: idx };
  },
  format: (idx) => `#${idx}`,
};

const baked = object({
  query: constant('baked' as const),
  path: withDefault(
    argument(string({ metavar: 'PATH' }), {
      description: message`Path to a .baked file or built bundle directory (default: dist).`,
    }),
    'dist',
  ),
  node: optional(
    option('--node', bakedNodeIndex, {
      description: message`Show full details for one node row index (0, #0, or e0).`,
    }),
  ),
  styles: withDefault(
    flag('--styles', { description: message`Include decoded inline styles on each node in the tree.` }),
    false,
  ),
  attrs: withDefault(flag('--attrs', { description: message`Include all node attributes in the tree.` }), false),
  css: withDefault(flag('--css', { description: message`Print the embedded CSS section.` }), false),
  depth: optional(
    option('--depth', integer({ min: 1, max: 1000, metavar: 'N' }), {
      description: message`Limit tree output to N levels deep.`,
    }),
  ),
  filter: optional(
    option('--filter', string({ metavar: 'QUERY' }), {
      description: message`Only show branches matching tag, class, text, payload, or attribute.`,
    }),
  ),
  hbc: optional(
    option('--hbc', string({ metavar: 'PATH' }), {
      description: message`Compare hbc_identity against a specific app.hbc file.`,
    }),
  ),
  strict: withDefault(flag('--strict', { description: message`Exit non-zero on warnings as well as errors.` }), false),
  json: withDefault(flag('--json', { description: message`Print the inspection report as JSON.` }), false),
  ui: withDefault(
    flag('--ui', { description: message`Start the localhost interactive Baked Inspector web UI.` }),
    false,
  ),
  open: withDefault(
    flag('--open', { description: message`Start the localhost Baked Inspector web UI and open it in the browser.` }),
    false,
  ),
  port: optional(
    option('--port', integer({ min: 0, max: 65535, metavar: 'PORT' }), {
      description: message`Port for the localhost Baked Inspector UI server (0 for a free port; default: 4179).`,
    }),
  ),
  params: multiple(
    option('--param', string({ metavar: 'KEY=VALUE' }), {
      description: message`Pre-fill a launch or query parameter in the UI (repeatable; e.g. ?tab=recent, :id=42, or search.q=shoes).`,
    }),
  ),
});

const query = or(
  command('tree', constant({ query: 'tree' }), {
    brief: message`Every view, nested: ref, role, name, text, test id, rect, states and style.`,
  }),
  command('a11y', constant({ query: 'a11y' }), {
    brief: message`The core's semantic tree: roles, names, states, positions.`,
  }),
  // Debug-app queries (one `or`: optique's overloads stop at 15 alternatives).
  or(
    command(
      'errors',
      map(
        object({ clear: optional(flag('--clear', { description: message`Then clear the records.` })) }),
        ({ clear }) => (clear ? { query: 'errors', clear: true } : { query: 'errors' }),
      ),
      { brief: message`JS errors and render failures the core caught (the error overlay's records).` },
    ),
    command(
      'capture',
      map(
        optional(
          argument(string({ metavar: 'PNG' }), {
            description: message`Output PNG file path (omit to return base64 in JSON).`,
          }),
        ),
        (path) =>
          // The app writes the file: an absolute path (a simulator app shares this Mac's files).
          path ? { query: 'capture', path: resolve(path) } : { query: 'capture' },
      ),
      { brief: message`macOS and the iOS simulator: the root view at the clock's time; writes PNG when given.` },
    ),
    command('baked', baked, {
      brief: message`Inspect an offline .baked snapshot or built bundle directory (header, view tree, styles, CSS, HBC pairing).`,
    }),
  ),
  command('style', constant({ query: 'style' }), { brief: message`Style-phase counters.` }),
  command('layout', constant({ query: 'layout' }), { brief: message`The laid-out element tree.` }),
  command('hello', constant({ query: 'hello' }), { brief: message`This app's transport facts.` }),
  command('list', constant({ query: 'list' }), { brief: message`Every debug app the transports see.` }),
  command('node', object({ query: constant('node'), id: ref }), {
    brief: message`One view (12, e12 or @e12): props, listeners, frame and computed style.`,
  }),
  command(
    'perf',
    object({
      query: constant('perf'),
      monitor: optional(
        argument(choice(['on', 'off'], { metavar: 'on|off' }), {
          description: message`Show (on) or hide (off) the perf monitor overlay.`,
        }),
      ),
      // The monitor's 30 s trend (500 ms buckets), recorded while the monitor is on.
      history: optional(
        flag('--history', {
          description: message`Add the last 30 s in 500 ms buckets, recorded while the monitor is on.`,
        }),
      ),
    }),
    { brief: message`The perf monitor's counters; on or off shows or hides its overlay.` },
  ),
  command(
    'state',
    map(
      multiple(
        argument(
          string({
            metavar: 'NAME',
            pattern: /^[\w.$-]+$/,
            errors: { patternMismatch: message`Expected an exposed state key (letters, digits, _, ., $, -).` },
          }),
          { description: message`Exposed state key(s) to read (default: all).` },
        ),
      ),
      (names) => (names.length ? { query: 'state', names } : { query: 'state' }),
    ),
    { brief: message`What the app exposes with exposeState.` },
  ),
  command(
    'clock',
    map(optional(clock), (op) => ({ query: 'clock', ...op })),
    { brief: message`The clock's state, or drive it.` },
  ),
  command(
    'net',
    map(optional(net), (op) => ({ query: 'net', ...op })),
    { brief: message`fetch mocks and the request log.` },
  ),
  command(
    'act',
    map(act, (action) => ({ query: 'act', ...action })),
    { brief: message`Click a view or type into a field through the core, without OS input.` },
  ),
  command(
    'prefer',
    map(prefer, (p) => ({
      query: 'prefer',
      scheme: p.scheme === 'system' ? null : p.scheme,
      font_scale: p.font_scale === 'system' ? null : p.font_scale,
      locale: p.locale === 'system' ? null : p.locale,
    })),
    {
      brief: message`Read current overrides (with no flags), or override color scheme, text size, and locale until reset to system.`,
    },
  ),
  map(option('--query', json(), { hidden: true }), (raw) => {
    if (!raw || typeof raw !== 'object' || !('query' in raw) || typeof raw.query !== 'string')
      throw new Error('--query: expected an object with a "query" string');
    return raw;
  }),
);

export const inspectParser: Parser<
  'sync',
  {
    query: any;
    pid: number | null;
    target: (typeof TARGETS)[number] | null;
    device: string | null;
    pipe: string | null;
    full: boolean;
  },
  any
> = object({
  query,
  pid: withDefault(
    option('--pid', integer({ min: 1, metavar: 'PID' }), {
      description: message`The app's process id (required when several debug apps run).`,
    }),
    null,
  ),
  target: withDefault(
    option('-t', '--target', choice(TARGETS, { metavar: 'TARGET' }), {
      description: message`Target platform: windows, mac, ios (simulator), or android (default: this machine's).`,
    }),
    null,
  ),
  device: withDefault(
    option('--device', text, { description: message`An Android serial or an iOS simulator UDID.` }),
    null,
  ),
  pipe: withDefault(option('--pipe', text, { hidden: true }), null),
  full: withDefault(
    flag('--full', {
      description: message`Print the whole reply (perf: not only the monitor; tree: not only the root).`,
    }),
    false,
  ),
});

export function inspectRequest({ query, ...opts }: InferValue<typeof inspectParser>) {
  if (opts.device !== null && opts.target && !['ios', 'android'].includes(opts.target))
    throw new Error('--device names an Android serial or an iOS simulator UDID (--target android or ios)');
  if (opts.device !== null && opts.pipe)
    throw new Error('--device cannot be combined with --pipe (--pipe is the Windows transport)');
  if (opts.pipe && opts.target && opts.target !== 'windows')
    throw new Error('--pipe is the Windows transport (--target windows)');
  if (query.query === 'list') {
    if (opts.pid !== null) throw new Error('bake inspect list does not take --pid');
    if (opts.pipe !== null) throw new Error('bake inspect list does not take --pipe');
    if (opts.full) throw new Error('bake inspect list does not take --full');
  }
  if (query.query === 'baked') {
    if (opts.pid !== null) throw new Error('bake inspect baked does not take --pid');
    if (opts.target !== null) throw new Error('bake inspect baked does not take --target');
    if (opts.device !== null) throw new Error('bake inspect baked does not take --device');
    if (opts.pipe !== null) throw new Error('bake inspect baked does not take --pipe');
    if (opts.full) throw new Error('bake inspect baked does not take --full');
    const serveUi = Boolean(query.ui || query.open);
    if (query.port !== undefined && !serveUi) {
      throw new Error('bake inspect baked: --port requires --ui or --open');
    }
    if (query.params?.length && !serveUi) {
      throw new Error('bake inspect baked: --param requires --ui or --open');
    }
    if (
      serveUi &&
      (query.json || query.node !== undefined || query.css || query.styles || query.attrs || query.strict)
    ) {
      throw new Error(
        'bake inspect baked: --ui/--open cannot be combined with CLI output flags (--json, --node, --css, --styles, --attrs, --strict)',
      );
    }
  }
  return { query, opts };
}

export function parseArgs(args: string[]) {
  const result = parse(inspectParser, args);
  if (result.success === false) throw new Error(formatMessage(result.error));
  const { query, opts } = inspectRequest(result.value);
  // The programmatic parser returns the same JSON object sent over the inspect transport.
  return { query: JSON.parse(JSON.stringify(query)), opts };
}
