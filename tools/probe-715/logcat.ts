// Finds what one try left in `logcat` (threadtime format). Android 9 does not always empty the log at once, so lines of
// earlier tries can still be there. Pure: the text of the log comes in as an argument.

type Line = { pid: string; tag: string; text: string };

const parse = (log: string): Line[] =>
  log.split('\n').flatMap((line) => {
    const m = /^\d\d-\d\d \d\d:\d\d:\d\d\.\d+\s+(\d+)\s+\d+ [A-Z] (.*?)\s*: (.*)$/.exec(line);
    return m ? [{ pid: m[1]!, tag: m[2]!, text: m[3]! }] : [];
  });

/** The process of the try: the test writes `TRY <token>` first, and every try has a token of its own. */
export const pidOf = (log: string, token: string): string | undefined =>
  parse(log).findLast((l) => l.tag === 'PROBE715' && l.text === `TRY ${token}`)?.pid;

export const noteOf = (log: string, pid: string, token: string): string | undefined =>
  parse(log).findLast((l) => l.pid === pid && l.tag === 'PROBE715' && l.text.startsWith(`PROBE ${token} `))?.text;

/** The native crash of process `pid`. Another process writes it, so its lines are found by the `pid: …` in the report. */
export function crashOf(log: string, pid: string): string[] {
  const lines = parse(log).filter((l) => l.tag === 'DEBUG');
  const at = lines.findLastIndex((l) => l.text.startsWith(`pid: ${pid}, `));
  if (at < 0) return [];
  const writer = lines[at]!.pid;
  const report: string[] = [];
  for (const line of lines.slice(at)) {
    if (line.pid !== writer) continue;
    if (report.length && /^pid: \d+, /.test(line.text)) break;
    report.push(line.text);
  }
  return report.filter((t) => /^signal \d+|^Abort message|#\d\d pc/.test(t));
}
