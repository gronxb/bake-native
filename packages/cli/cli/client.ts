// bake inspect <command> [args] [--pid N | -t/--target T | --device ID] [--pipe NAME] [--full]
//
// Asks a running debug app's core what only bake knows and prints JSON. agent-device
// stays the way agents drive the UI (snapshot / press / fill / screenshot); `bake inspect` adds
// the core's view of the same screen: the view tree with rects and computed style, perf
// counters, the deterministic clock, fetch mocks, environment overrides and app state.
//
//   tree                      nested views: ref (e<id>), id, role, name, text, testId, rect, style, source
//   a11y                      the core's semantic tree: role, name, level, description, value,
//                             states, testId, focusIndex, nested in reading order; focusOrder, focused
//   node <id|e<id>|@e<id>>    one node: props, listeners, frame, computed style
//   style | layout            style-phase counters | the laid-out element tree (parity shape)
//   perf [on|off] [--history] perf monitor counters (--full: every perf field); on/off: overlay
//   clock [driven|live|advance <ms>|settle [max_ms]|until <cond> [value]] [--step ms] [--max ms]
//                             cond: text, no-text, idle, net-idle, timers
//   net [route <url-glob> (--json J | --body B | --status N | --abort | --abort-code CODE | --continue)
//        [--method M] [--delay ms] [--times n] | unroute [url-glob] [--method M] | requests [--clear]]
//   prefer [--scheme dark|light|system] [--font-scale N|system] [--locale TAG|system]
//   state [name...]           what the app exposes with exposeState (@bake-native/octane/devtools)
//   errors [--clear]          JS errors and render failures the core caught (the red error
//                             overlay's records: kind, message, Hermes stack, source, module,
//                             code), oldest first, and what the overlay shows (`overlay`)
//   capture [PNG]             macOS and the iOS simulator: root view snapshot at the clock's time
//   act click <id> | act fill <id> <value>   core-side input (e2e engines; agents use agent-device)
//   hello | list              this app's transport facts | every debug app the transports see
//   --query '<json>'          a raw inspect query object
//
// Transport: picked by -t/--target (default: this machine's platform).
// windows: `\\.\pipe\bakenative-inspect-<pid>`. mac / ios (simulator): a localhost TCP port
// from a discovery file (`$BAKE_INSPECT_DIR`, default /tmp/bakenative-inspect, `<pid>.json` =
// {pid, port, token, platform: 'macos'|'ios-sim'}). android: `adb forward` to the abstract
// socket `bakenative-inspect-<pid>`. Every transport carries one JSON query line out and one
// `{"status","reply"}` line back. With several apps running, --pid picks one (fail closed: no
// guessing). Release builds serve nothing.
//
// Exit status: 0 ok; 1 the core refused the query (status != ok); 2 usage / no app / transport.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { connect as netConnect } from 'node:net';
import { join } from 'node:path';

import { formatBakedReport, inspectBakedPath, reportHasFailures, serializeBakedReport } from '../src/baked-inspect.ts';
import { parseCliParamFlags } from '../src/baked-inspector-data.ts';
import { startBakedInspectorServer } from '../src/baked-inspector-server.ts';
import { parseArgs, TARGETS } from './inspect.ts';
export { parseArgs, parseRef, TARGETS } from './inspect.ts';

export const PIPE_PREFIX = 'bakenative-inspect-';
export const COMMANDS = [
  'tree',
  'a11y',
  'node',
  'style',
  'layout',
  'perf',
  'clock',
  'net',
  'prefer',
  'state',
  'act',
  'errors',
  'capture',
  'hello',
  'list',
  'baked',
];
export const USAGE = `usage: bake inspect <${COMMANDS.join('|')}> [args] [--pid N] [-t/--target ${TARGETS.join('|')}] [--device ID] [--full]
       bake inspect --query '<json>' [--pid N] [-t/--target ${TARGETS.join('|')}] [--device ID] [--full]
see \`bake inspect --help\` or https://bake-native.com/docs/guides/dev-tool#bake-inspect`;

/** What to print for a reply (`perf` prints the monitor unless --full). */
export function selectOutput(query: any, reply: any, full?: boolean) {
  if (!full && query.query === 'perf' && reply && typeof reply === 'object' && reply.monitor) return reply.monitor;
  if (!full && query.query === 'tree' && reply && typeof reply === 'object' && reply.root) return reply.root;
  return reply;
}

// ---------------------------------------------------------------------------------------------
// Transports

/** The default target for this machine. */
export function defaultTarget(platform = process.platform) {
  return platform === 'win32' ? 'windows' : platform === 'darwin' ? 'mac' : null;
}

/** The pipe to talk to among `names` (entries of \\.\pipe\), or an error message. */
export function pickPipe(names: string[], pid?: number | null) {
  const apps = names
    .filter((n) => n.startsWith(PIPE_PREFIX))
    .map((n) => Number(n.slice(PIPE_PREFIX.length)))
    .filter((n) => Number.isInteger(n) && n > 0);
  return pick(apps, pid, (p) => ({ pipe: PIPE_PREFIX + p }));
}

/** One app among `pids` (fail closed: no guessing). */
export function pick<T extends Record<string, any>>(
  pids: number[],
  pid: number | null | undefined,
  make: (p: number) => T,
): (T & { error?: undefined }) | { error: string } {
  if (pid != null)
    return pids.includes(pid)
      ? make(pid)
      : { error: `no debug BakeNative app with pid ${pid} (running: ${pids.join(', ') || 'none'})` };
  if (pids.length === 1) return make(pids[0]);
  if (!pids.length) return { error: 'no debug BakeNative app is running (release builds serve no inspect transport)' };
  return { error: `several debug BakeNative apps are running (pids ${pids.join(', ')}): pass --pid` };
}

export function inspectDir(env = process.env) {
  return env.BAKE_INSPECT_DIR || '/tmp/bakenative-inspect';
}

/** The process is alive (a simulator app is a process of this Mac too). */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e: any) {
    return e.code === 'EPERM';
  }
}

/** Apple discovery files: `<dir>/<pid>.json` = {pid, port, token, platform}. A file left by an
 *  app that is gone (killed: no exit handler ran) is not an app. */
export function readDiscovery(dir: string, platform?: string, isAlive: (pid: number) => boolean = alive): any[] {
  if (!existsSync(dir)) return [];
  const out: any[] = [];
  for (const f of readdirSync(dir)) {
    if (!/^\d+\.json$/.test(f)) continue;
    try {
      const d = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      if (
        Number.isInteger(d.pid) &&
        Number.isInteger(d.port) &&
        typeof d.token === 'string' &&
        (!platform || d.platform === platform) &&
        isAlive(d.pid)
      )
        out.push(d);
    } catch {
      // A half-written or foreign file is not an app.
    }
  }
  return out;
}

function lineRequest(socket: any, query: any, label: string, timeoutMs: number): Promise<any> {
  return new Promise((resolve, reject) => {
    let data = '';
    let settled = false;
    const done = (fn: (v: any) => void, v: any) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      fn(v);
    };
    const timer = setTimeout(() => done(reject, new Error(`no answer from ${label} in ${timeoutMs} ms`)), timeoutMs);
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write(JSON.stringify(query) + '\n'));
    socket.on('data', (chunk: string) => {
      data += chunk;
      const nl = data.indexOf('\n');
      if (nl >= 0) {
        const line = data.slice(0, nl);
        try {
          done(resolve, JSON.parse(line));
        } catch {
          done(reject, new Error(`unreadable answer from ${label}: ${line.slice(0, 200)}`));
        }
      }
    });
    socket.on('error', (e: any) =>
      done(reject, new Error(`${label}: ${e.code === 'ENOENT' ? 'the app is gone' : e.message}`)),
    );
    socket.on('close', () => done(reject, new Error(`${label} closed without an answer`)));
  });
}

/**
 * Connects to one debug app: `{ target, pid, label, ask(query) }`. Throws with a clear message
 * (no app, several apps without --pid, a transport not served yet).
 */
export async function connect({
  target = null,
  pid = null,
  device = null,
  pipe = null,
  timeoutMs = 30000,
  env = process.env,
}: {
  target?: string | null;
  pid?: number | null;
  device?: string | null;
  pipe?: string | null;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
} = {}) {
  target ??= pipe ? 'windows' : defaultTarget();
  if (!target) throw new Error(`no default target on ${process.platform}: pass --target (${TARGETS.join(', ')})`);
  if (target === 'windows') {
    if (device) throw new Error('--device: a Windows app has no device (pass --target android or --target ios)');
    if (process.platform !== 'win32')
      throw new Error('--target windows: the inspect pipe is local to the Windows machine the app runs on');
    let name = pipe;
    if (!name) {
      const picked = pickPipe(readdirSync('\\\\.\\pipe\\'), pid);
      if ('error' in picked) throw new Error(picked.error);
      name = picked.pipe;
    }
    const path = `\\\\.\\pipe\\${name}`;
    const appPid = Number(name.slice(PIPE_PREFIX.length)) || pid;
    return {
      target,
      pid: appPid,
      label: name,
      ask: (query: any) => lineRequest(netConnect(path), query, name!, timeoutMs),
    };
  }
  if (target === 'mac' || target === 'macos' || target === 'ios' || target === 'ios-sim') {
    const isMac = target === 'mac' || target === 'macos';
    if (device && isMac) throw new Error('--device: a Mac app has no device (use --pid)');
    const platform = isMac ? 'macos' : 'ios-sim';
    const canonical = isMac ? 'mac' : 'ios';
    const apps = readDiscovery(inspectDir(env), platform).filter((d) => !device || d.device === device);
    const picked = pick(
      apps.map((d) => d.pid),
      pid,
      (p) => ({ app: apps.find((d) => d.pid === p) }),
    );
    if ('error' in picked)
      throw new Error(
        `${picked.error} [${platform}: discovery in ${inspectDir(env)}${!isMac ? "; a simulator app writes the host's /tmp/bakenative-inspect (SIMCTL_CHILD_BAKE_INSPECT_DIR moves it); an iOS device is not served" : ''}]`,
      );
    const { app } = picked;
    return {
      target: canonical,
      pid: app.pid,
      label: `${platform}:${app.pid}`,
      ask: (query: any) =>
        lineRequest(
          netConnect({ host: '127.0.0.1', port: app.port }),
          { ...query, token: app.token },
          `${platform}:${app.pid}`,
          timeoutMs,
        ),
    };
  }
  if (target === 'android') {
    const adb = (args: string[]) =>
      execFileSync('adb', [...(device ? ['-s', device] : []), ...args], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    let unix: string;
    try {
      unix = adb(['shell', 'cat', '/proc/net/unix']);
    } catch (e: any) {
      throw new Error(
        `android: adb failed (${(e.stderr || e.message).trim().split('\n')[0]}); pass --device <serial> when several devices are attached`,
      );
    }
    const pids = [...unix.matchAll(/@bakenative-inspect-(\d+)/g)].map((m) => Number(m[1]));
    const picked = pick([...new Set(pids)], pid, (p) => ({ pid: p }));
    if ('error' in picked)
      throw new Error(
        `${picked.error} [android: abstract sockets @bakenative-inspect-<pid>; see https://bake-native.com/docs/guides/dev-tool#bake-inspect]`,
      );
    const appPid = picked.pid;
    return {
      target,
      pid: appPid,
      label: `android:${appPid}`,
      ask: async (query: any) => {
        const port = Number(adb(['forward', 'tcp:0', `localabstract:${PIPE_PREFIX}${appPid}`]).trim());
        if (!Number.isInteger(port) || port <= 0) throw new Error('android: adb forward returned no port');
        try {
          return await lineRequest(netConnect({ host: '127.0.0.1', port }), query, `android:${appPid}`, timeoutMs);
        } finally {
          try {
            adb(['forward', '--remove', `tcp:${port}`]);
          } catch {}
        }
      },
    };
  }
  throw new Error(`unknown target ${target}`);
}

/** Every debug app this machine's transports see (`bake inspect list`). */
export async function list({
  env = process.env,
  target = null,
  device = null,
}: { env?: NodeJS.ProcessEnv; target?: string | null; device?: string | null } = {}) {
  const apps: any[] = [];
  if (process.platform === 'win32' && !device && (!target || target === 'windows')) {
    for (const n of readdirSync('\\\\.\\pipe\\')) {
      if (!n.startsWith(PIPE_PREFIX)) continue;
      const pid = Number(n.slice(PIPE_PREFIX.length));
      if (!Number.isInteger(pid) || pid <= 0) continue;
      try {
        const a = await lineRequest(netConnect(`\\\\.\\pipe\\${n}`), { query: 'hello' }, n, 5000);
        apps.push({ target: 'windows', ...a.reply });
      } catch (e: any) {
        apps.push({ target: 'windows', pid, error: e.message });
      }
    }
  }
  for (const d of readDiscovery(inspectDir(env))) {
    const normalized = d.platform === 'macos' ? 'mac' : d.platform === 'ios-sim' ? 'ios' : d.platform;
    if (target && normalized !== target) continue;
    if (device && d.device !== device) continue;
    apps.push({
      target: normalized,
      pid: d.pid,
      port: d.port,
      device: d.device,
    });
  }
  return apps;
}

export async function inspect(args: string[]) {
  let parsed: any;
  try {
    parsed = parseArgs(args);
  } catch (e: any) {
    console.error(e.message);
    return 2;
  }
  return inspectParsed(parsed);
}

export async function inspectParsed({ query, opts }: { query: any; opts: any }) {
  if (query.query === 'baked') {
    if (query.ui || query.open) {
      try {
        const initialParams = parseCliParamFlags(query.params ?? []);
        const handle = await startBakedInspectorServer({
          targetPath: query.path,
          port: query.port ?? null,
          open: Boolean(query.open),
          hbc: query.hbc ?? null,
          initialParams,
        });
        const screenCount = handle.catalog.screens.length;
        const engineLabel = handle.catalog.hasWasm
          ? 'Rust WASM preview enabled'
          : 'JS decode mode (bake-core.wasm not found)';
        console.log(`Bake Inspector: ${handle.url}`);
        console.log(
          `  Source: ${handle.catalog.targetPath} (${screenCount} baked screen${screenCount === 1 ? '' : 's'} · ${engineLabel})`,
        );
        console.log('  Press Ctrl+C to stop.');
        await new Promise<void>((resolveStop) => {
          const stop = () => {
            process.off('SIGINT', stop);
            process.off('SIGTERM', stop);
            void handle.close().finally(resolveStop);
          };
          process.on('SIGINT', stop);
          process.on('SIGTERM', stop);
        });
        return 0;
      } catch (e: any) {
        console.error(`bake inspect baked: ${e.message}`);
        return 2;
      }
    }
    try {
      const report = inspectBakedPath(query.path, { hbc: query.hbc });
      if (query.node != null && report.kind !== 'file') {
        console.error('bake inspect baked: --node applies to a single .baked file, not a directory');
        return 2;
      }
      const viewOpts = {
        node: query.node ?? null,
        styles: Boolean(query.styles),
        attrs: Boolean(query.attrs),
        css: Boolean(query.css),
        depth: query.depth ?? null,
        filter: query.filter ?? null,
      };
      if (query.json) {
        process.stdout.write(JSON.stringify(serializeBakedReport(report, viewOpts), null, 2) + '\n');
      } else {
        process.stdout.write(formatBakedReport(report, viewOpts) + '\n');
      }
      return reportHasFailures(report, Boolean(query.strict)) ? 1 : 0;
    } catch (e: any) {
      console.error(`bake inspect baked: ${e.message}`);
      return 2;
    }
  }
  if (query.query === 'list') {
    process.stdout.write(JSON.stringify(await list({ target: opts.target, device: opts.device }), null, 2) + '\n');
    return 0;
  }
  let client: any;
  try {
    client = await connect(opts);
  } catch (e: any) {
    console.error(`bake inspect: ${e.message}`);
    return 2;
  }
  let answer: any;
  try {
    answer = await client.ask(query);
  } catch (e: any) {
    console.error(`bake inspect: ${e.message}`);
    return 2;
  }
  process.stdout.write(JSON.stringify(selectOutput(query, answer.reply, opts.full), null, 2) + '\n');
  if (answer.status !== 0) {
    console.error(
      `bake inspect: the core refused the query (status ${answer.status}${answer.reply?.error ? `: ${answer.reply.error}` : ''})`,
    );
    return 1;
  }
  return 0;
}
