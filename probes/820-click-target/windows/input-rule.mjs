// Which inputs a Windows run may see and still count. A run counts only when nobody touched the PC and no other
// thread had a host of its own open.
// The runner's log has the time of each UI Automation `Invoke` and `Value` it calls, and Windows itself sends one key
// for it. So for each such call, one press and then one release of exactly that key pass, marked by Windows as sent by a
// program, within 500 ms after the call. Everything else stops the run.
import { basename } from 'node:path';

/** The key came 60, 66, 69, 90 and 120 ms after its call in five measurements, the last on a busy PC. */
const AFTER_INVOKE_MS = 500;

/**
 * The key that `invoke.mjs` measured on Windows 11 (build 22631): one press and one release, 60 and 66 ms after one
 * Invoke, flags 16 and 144 (sent by a program). 185 is a code that Windows reserves; no keyboard key has it.
 */
export const INVOKE_KEY = { key: 185, scan: 0 };

/** One line of watch-input.ps1: `device mouse`, `device key` or `program <kind>,<key>,<scan>,<flags>,<UTC ms>,<extra>`. */
export function parseInput(line) {
  const program = /^program (key down|key up|mouse),(\d+),(\d+),(\d+),(\d+),\d+$/.exec(line);
  if (!program) return { marked: false };
  const [key, scan, , at] = program.slice(2).map(Number);
  return { marked: true, kind: program[1], key, scan, at };
}

export const isProbe = (file) => /^bakenative-win-probe(\.exe)?$/i.test(basename(String(file).replaceAll('\\', '/')));

/**
 * Whether each request to the probe makes Windows send its key: `Invoke`, and `Value`, which sets the text of a field
 * (measured once: the press came 65 ms after the call, the release 8 ms later). A `tap` calls Invoke when the node offers
 * it, which the trees tell.
 */
export function createInvokes() {
  const offers = new Map();
  const walk = (value) => {
    if (!value || typeof value !== 'object') return;
    if (value.rid) offers.set(String(value.rid), value.patterns?.includes('Invoke') ?? false);
    for (const child of Object.values(value)) walk(child);
  };
  return {
    reply: (line) => walk(JSON.parse(line)),
    isInvoke(line) {
      const { cmd, pattern, rid } = JSON.parse(line);
      return cmd === 'uia-act' && (pattern === 'Invoke' || pattern === 'Value' || (pattern === 'tap' && offers.get(String(rid)) === true));
    },
  };
}

/**
 * The hosts and probes that run on this PC, from the lines of hosts.ps1. `onNew` gets each one that starts.
 * One whose parents are already gone belongs to nobody we know, so it counts as another thread's.
 */
export function createHosts(onNew) {
  const open = new Map();
  return {
    line(text) {
      const [what, pid, name, parents = ''] = text.split(' ');
      if (what === 'gone') return open.delete(pid);
      if (what !== 'host') return;
      const host = { name: `${name} (process ${pid})`, parents: parents.split(',').map(Number) };
      open.set(pid, host);
      onNew(host);
    },
    /** The hosts that `pid` did not start. */
    others: (pid) => [...open.values()].filter((host) => !host.parents.includes(pid)),
  };
}

/** `readInvokes` returns the times of all Invoke calls so far. `stop` is called once, with the reason. */
export function createGuard({ readInvokes, stop, key = INVOKE_KEY, now = Date.now, later = setTimeout }) {
  const pressed = new Set();
  const released = new Set();
  const accepted = [];
  let stopped = false;
  let idle;
  const end = (why) => {
    if (stopped) return;
    stopped = true;
    stop(why);
  };
  return {
    input(line) {
      const input = parseInput(line);
      if (!input.marked) return end(`not marked as sent by a program: ${line}`);
      const down = input.kind === 'key down';
      if (!key || input.kind === 'mouse' || input.key !== key.key || input.scan !== key.scan) return end(`not the key of Invoke: ${line}`);
      const call = readInvokes().findIndex(
        (at, i) => input.at >= at && input.at - at <= AFTER_INVOKE_MS && (down ? !pressed.has(i) : pressed.has(i) && !released.has(i)),
      );
      if (call < 0) return end(`no Invoke for: ${line}`);
      (down ? pressed : released).add(call);
      accepted.push(input.at);
    },
    /** Windows' own idle time in ms. It goes back at each input, so it finds one that the hook missed. */
    idle(ms) {
      const back = idle !== undefined && ms < idle;
      idle = ms;
      if (!back) return;
      const at = now() - ms;
      later(() => accepted.some((a) => Math.abs(a - at) <= 100) || end('the idle time went back without an accepted input'), 300);
    },
    /** A host started; `run` is the process of our run, which starts its own. */
    host: ({ name, parents }, run) => parents.includes(run) || end(`another host started: ${name}`),
    /** One of the readers is gone, so nobody would see an input or another host. */
    blind: (who) => end(`${who} ended`),
    get stopped() {
      return stopped;
    },
  };
}
