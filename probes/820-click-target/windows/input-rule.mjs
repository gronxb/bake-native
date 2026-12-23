// Which inputs a Windows run may see and still count. A run may only count when nobody touched the PC.
// An input passes only when Windows marks it as sent by a program AND a line of the runner's log has the
// same kind and key within 100 ms. Each line covers one input. Everything else stops the run.
import { basename } from 'node:path';

const NEAR_MS = 100;

/**
 * The inputs each probe command causes, by `<command> <pattern>`: `[{ kind: 'key down', key: 18 }]`.
 * Empty on purpose: nobody has proven yet which command sends a key, so every input stops the run.
 * An entry needs a measurement and Audit's approval.
 */
export const CAUSES = {};

/** One line of watch-input.ps1: `device mouse`, `device key` or `program <kind>,<key>,<UTC ms>,<extra>`. */
export function parseInput(line) {
  const program = /^program (key down|key up|mouse),(\d+),(\d+),\d+$/.exec(line);
  return program ? { marked: true, kind: program[1], key: Number(program[2]), at: Number(program[3]) } : { marked: false };
}

/** The inputs a request line to the probe should cause, or none. */
export function expectedInputs(request, at, causes = CAUSES) {
  const { cmd, pattern } = JSON.parse(request);
  return (causes[pattern ? `${cmd} ${pattern}` : cmd] ?? []).map((input) => ({ ...input, at }));
}

export const isProbe = (file) => /^bakenative-win-probe(\.exe)?$/i.test(basename(String(file).replaceAll('\\', '/')));

/** `readLog` returns all expected inputs so far, in order. `stop` is called once, with the reason. */
export function createGuard({ readLog, stop, now = Date.now, later = setTimeout }) {
  const used = new Set();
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
      const at = readLog().findIndex(
        (e, i) => !used.has(i) && e.kind === input.kind && e.key === input.key && Math.abs(e.at - input.at) <= NEAR_MS,
      );
      if (at < 0) return end(`no line of the runner for: ${line}`);
      used.add(at);
      accepted.push(input.at);
    },
    /** Windows' own idle time in ms. It goes back at each input, so it finds one that the hook missed. */
    idle(ms) {
      const back = idle !== undefined && ms < idle;
      idle = ms;
      if (!back) return;
      const at = now() - ms;
      later(() => accepted.some((a) => Math.abs(a - at) <= NEAR_MS) || end('the idle time went back without an accepted input'), 300);
    },
    /** The watcher or the idle reader is gone, so nobody would see an input. */
    blind: (who) => end(`${who} ended`),
    get stopped() {
      return stopped;
    },
  };
}
