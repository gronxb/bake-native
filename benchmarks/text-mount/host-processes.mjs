// Launch checks reject load. The interval sampler makes the CPU decision.
// Never include a command, program name, or pattern in a diagnostic.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { userInfo } from 'node:os';
import { basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const LIST = fileURLToPath(new URL('./host-processes.txt', import.meta.url));
/** Programs of macOS itself. They run for every user and are not ours. */
const SYSTEM = /^\(|^\/(System|usr\/libexec|usr\/sbin|sbin|Library\/Apple)\//;

/** Builds, tests, installs and farm sessions, by the name of the program. */
const LOAD =
  /^(java|gradlew?|kotlinc?|cargo|rustc|rustdoc|clang(\+\+)?|cc1?|ld|ld64\.lld|lld|ninja|cmake|make|swiftc?|swift-(build|frontend|test)|xcodebuild|ibtoold|actool|pnpm|npm|npx|yarn|vitest|tsc|tsgo|esbuild|hermesc|wasm-pack|apksim|simlock|agent-device)$/;
/** The same for a script that node or python runs: the name of its file, or of a folder of its path. */
const SCRIPT =
  /(^|\/)(vitest|gradle|pnpm|npm|nx|typescript|tsc|tsgo|oxlint|oracle-gaps|playwright|vite|rolldown|simlock|agent-device|bake|make|prepare|check|check-[\w-]+)(\.[cm]?[jt]s)?(\/|$)/;
/** One more device on this machine. It is load also when the list lets the row's own device through, since that one runs before the first look. */
const DEVICE = /^(qemu-system-.*|launchd_sim|Simulator|emulator)$/;
export const isDevice = (command) => DEVICE.test(basename(programOf(command)[0]));

const LONGEST_PATH = 1024; // of macOS, in bytes
/** Never an error: a look that throws would void a row. A name that is too long or a closed folder has no file for us. */
function isFile(path) {
  try {
    return !!statSync(path, { throwIfNoEntry: false })?.isFile();
  } catch {
    return false;
  }
}
/**
 * The program at the beginning of a command line, and the rest. `ps` puts no quotes around a path with a space, as
 * `/Applications/Android Studio.app/.../java -version`, so a whole path goes up to the first space where a file ends. No file is opened.
 * When there is no such file, for example since the program was deleted, it goes up to the first space.
 */
export function programOf(command) {
  if (command.startsWith('/'))
    for (let end = 0; end < command.length && end < LONGEST_PATH; end++) {
      end = command.indexOf(' ', end);
      if (end < 0) end = command.length;
      if (isFile(command.slice(0, end))) return [command.slice(0, end), command.slice(end + 1)];
    }
  const [program, ...words] = command.split(' ');
  return [program, words.join(' ')];
}

/** Is this command a build, a test, an install or a device? `listed`: the list lets it through, so devices and compiler invocations still count. */
export function isLoad(command, listed = false) {
  const [program, rest] = programOf(command);
  const words = rest.split(' ');
  const name = basename(program);
  // The standing server has no arguments. An invocation with a compiler is always load.
  if (name === 'sccache') return rest.trim().length > 0;
  if (DEVICE.test(name)) return true;
  if (listed) return false;
  if (name === 'adb') return words.some((word) => /^(install|install-multiple|push)$/.test(word));
  if (/^(node|bun|deno|python[\d.]*|Python)$/.test(name))
    return SCRIPT.test(programOf(rest.replace(/^(-\S* +)*/, ''))[0]);
  return LOAD.test(name);
}

/** The patterns of a list. A line without a reason is an error, and so is a pattern that lets everything through. */
export function patternsOf(text) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const [pattern, reason] = line.split(' # ');
      if (!reason?.trim()) throw new Error('missing program rule reason');
      let starts;
      try {
        starts = new RegExp(`^(?:${pattern.trim()})`);
      } catch {
        throw new Error('invalid program rule');
      }
      if (starts.test('') || starts.test('/some/other program')) throw new Error('unbounded program rule');
      return Object.assign(starts, { agent: reason.trim().startsWith('agent:') });
    });
}

/**
 * The lines of `ps -axo pid=,ppid=,user=,args=`, or with `lstart=` before `args=`: then each one has the time of its start. With `time=` after
 * `lstart=` it also has `worked`: its seconds of processor time.
 */
export function processesOf(said) {
  return said
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const found =
        /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(?:([A-Z][a-z]{2} [A-Z][a-z]{2} [ \d]\d \d\d:\d\d:\d\d \d{4})\s+(?:(\d+):(\d\d\.\d\d)\s+)?)?(.*)$/.exec(
          line,
        );
      if (!found) throw new Error('invalid process sample');
      const [, pid, parent, user, since, minutes, seconds, command] = found;
      const worked = minutes && { worked: Number(minutes) * 60 + Number(seconds) };
      return { pid: Number(pid), parent: Number(parent), user, since, ...worked, command };
    });
}

/** Our processes, without the programs of macOS. This script, the programs that started it and its own `ps` are left out. */
export function ours(processes, { user, self, includeParents = false }) {
  const own = new Set();
  for (let pid = self; pid > 1 && !own.has(pid); pid = processes.find((one) => one.pid === pid)?.parent ?? 0)
    own.add(pid);
  if (!own.has(self) || !processes.some(({ pid }) => pid === self))
    throw new Error('this script is not in the list of ps');
  return processes.filter(
    ({ pid, parent, user: of, command }) =>
      of === user &&
      (includeParents || !own.has(pid)) &&
      !(parent === self && /^(\/bin\/)?ps /.test(command)) &&
      (!SYSTEM.test(command) || isDevice(command)),
  );
}

/** The ones that are on no line of the list. */
export function unknown(processes, patterns, who) {
  return ours(processes, who).filter(({ command }) => !patterns.some((pattern) => pattern.test(command)));
}

// Importers include CLIs with no outer try/catch. Keep the exception
// useful to their guards without exposing a stack or the underlying stderr.
export function safeError(message) {
  const failure = new Error(message);
  failure.stack = message;
  return failure;
}

// An exec launcher is eligible only under the agent that actually launched
// this check. Unknown, missing and mixed child sets all stay load.
const FORBIDDEN = /\b(build|install|test|run|compile)\b/i;
const PROTOCOL = /(?:^|[-_.])mcp(?:[-_.]|$)/i;
function protocolChild(command) {
  const [exe, args] = programOf(command);
  if (basename(exe) !== 'node' || FORBIDDEN.test(args)) return false;
  const [entry, rest] = programOf(args);
  return !rest.trim() && PROTOCOL.test(basename(entry)) && !isLoad(command);
}

export function launcherHelpers(rows, patterns, { user, self }) {
  const byId = new Map(rows.map((p) => [p.pid, p]));
  const visited = new Set();
  const helpers = new Set();
  let owner = byId.get(self);
  while (owner && owner.pid > 1 && !visited.has(owner.pid)) {
    if (owner.user === user && patterns.some((rule) => rule.agent && rule.test(owner.command))) {
      for (const p of rows) {
        if (p.user !== user || p.parent !== owner.pid) continue;
        const [exe, args] = programOf(p.command);
        if (!/^(npm|pnpm|yarn|npx)$/.test(basename(exe)) || !/^exec\s+/.test(args) || FORBIDDEN.test(args)) continue;
        const children = rows.filter((child) => child.parent === p.pid);
        if (children.length && children.every((child) => child.user === user && protocolChild(child.command)))
          helpers.add(p);
      }
      break;
    }
    visited.add(owner.pid);
    owner = byId.get(owner.parent);
  }
  return helpers;
}

export function onlyKnown(
  list = LIST,
  ps = () =>
    execFileSync('ps', ['-axo', 'pid=,ppid=,user=,args='], {
      encoding: 'utf8',
      maxBuffer: 1 << 26,
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
) {
  let count;
  try {
    const patterns = patternsOf(readFileSync(list, 'utf8'));
    const all = processesOf(ps());
    const who = { user: userInfo().username, self: process.pid, includeParents: true };
    const helpers = launcherHelpers(all, patterns, who);
    const rows = ours(all, who).filter((p) => !helpers.has(p));
    count = rows.filter(
      ({ command }) =>
        !isDevice(command) &&
        isLoad(
          command,
          patterns.some((q) => q.test(command)),
        ),
    ).length;
  } catch {
    throw safeError('invalid process sample');
  }
  if (count) throw safeError('NOT STARTED: load count=' + count);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  try {
    onlyKnown(process.argv[2]);
  } catch {
    console.error('NOT STARTED: load or invalid process sample');
    process.exitCode = 1;
  }
