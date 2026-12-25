// Two services that always run on the Mac mini start `simctl` and `devicectl` every few seconds. Audit, 25 December 2026: such a start is a named
// exception, listed and counted and no mark, when its parent process is one of these services and it only asks. Unknown parent, a lane of ours, or a
// start that acts (boot, install, launch, shutdown): it marks as before.
// The result says how many fell in each side. More than 1.5 times as many in one side as in another, from 10 starts in all: it goes to Audit with the verdict.
//
// The services stand in ~/.bench-host/standing-services.txt, a file of the machine that measures and of no branch: "<pattern for the whole command
// line> # <neutral label>". No file, no exception.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { patternsOf } from './host-processes.mjs';

export const SERVICES = join(homedir(), '.bench-host', 'standing-services.txt');
/** Only these words, all seen from the services on 25 December 2026. `--set` names the set of devices to ask about. */
const ASKS = /^(?:\S*\/)?(?:simctl(?: --set \S+)? list|devicectl (?:list|device info))(?: |$)/;
const MOST_UNEVEN = 1.5;
const FEWEST = 10; // below it the counts say nothing, and the control row decides alone

/** The services of the list. The label is what a result prints. */
export function servicesOf(text) {
  const lines = text.split('\n').filter((line) => line.trim() && !line.trim().startsWith('#'));
  const patterns = patternsOf(text);
  return lines.map((line, i) => ({ pattern: patterns[i], label: line.split(' # ')[1].trim() }));
}

/** { service } when one of them started this process to ask something. The service itself has to be a child of launchd: a copy that a lane started is none. */
export function serviceOf({ parent, command }, all, services) {
  if (!ASKS.test(command)) return {};
  const by = all.find(({ pid }) => pid === parent);
  const service = by?.parent === 1 && services.find(({ pattern }) => pattern.test(by.command));
  return service ? { service: service.label } : {};
}

/**
 * How many of these starts fell in each side. `looks`: [the side that ran last before the look, what it found]. A look sees what still runs, so a
 * start belongs to that side. All sides run last equally often.
 */
export function startsLine(looks, sides) {
  const counts = sides.map((side) =>
    looks.reduce((sum, [last, found]) => sum + (last === side ? found.filter((one) => one.service).length : 0), 0),
  );
  const said = `starts of standing services, no marks: ${sides.map((side, i) => `${side} ${counts[i]}`).join(', ')}`;
  const all = counts.reduce((sum, count) => sum + count, 0);
  return all >= FEWEST && Math.max(...counts) > MOST_UNEVEN * Math.min(...counts)
    ? `${said}. UNEVEN, to Audit with the verdict`
    : said;
}
