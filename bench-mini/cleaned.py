#!/usr/bin/python3
"""cleaned.py : when the owner's cleaning job last wrote its log. For the script of a timed row on the Mac mini, and for nobody by hand.

    cleaned.py wait <minutes of the part> [--log <path>]   before the start: may wait, prints what it did
    cleaned.py changed [--log <path>]                      prints the change time in s, or `unknown`
    cleaned.py beside <earlier> <pair> [--log <path>]      between two pairs: prints the new change time, then the mark for the pair, if any

Rule of the audit (25 Dec 2026): a timed row's own script may read one thing, the change time of this one file, before the start and between
two pairs. The file is never opened, its size is not used, no folder is listed. A missing file is not searched for.
The path stands in no branch, pull request or issue, and nothing here prints it. It comes from --log or from the first line of PATH_FILE on the machine.

The limit: the time says when the job last WROTE its log, not when it began. "Just after a run" means after its last line.
A mark is only printed. It drops no pair and can only turn a verdict into "cannot answer". Every command ends with 0, so a row never fails because of it."""
import os, sys, time

PATH_FILE = "~/.bench-host/cleaning-log"
EVERY, LONGEST = 30 * 60, 35 * 60  # s: the job comes every 30 minutes; the longest wait
MARGIN = 120  # s: the part must end this long before the next run is expected
SETTLED = 60  # s without a new line: the last line is written
UNKNOWN = "the owner's cleaning job: not known"


def log_path(given=None):
    if given:
        return given
    try:
        with open(os.path.expanduser(PATH_FILE)) as f:
            return f.readline().strip() or None
    except OSError:
        return None


def changed(path):
    """The change time of the log in seconds, or None when it cannot be read."""
    try:
        return os.stat(path).st_mtime if path else None
    except OSError:
        return None


def clock(t):
    return time.strftime("%H:%M:%S", time.localtime(t))


def wait(part, path, now=time.time, sleep=time.sleep, read=changed):
    """Before a part of `part` seconds: waits until just after a run when the part would meet the next one. Returns the line to print."""
    last, start = read(path), now()
    if last is None:
        return f"{UNKNOWN}, no wait"
    said = f"the owner's cleaning job: last wrote at {clock(last)}"
    if start + part + MARGIN <= last + EVERY:
        return f"{said}, the part fits before the next run"
    if part + SETTLED + MARGIN > EVERY:
        return f"{said}, the part does not fit between two runs, no wait"
    if start - last > LONGEST:
        return f"{said}, nobody can say when it comes, no wait"
    seen = last
    while now() - start < LONGEST:
        sleep(5)
        seen = read(path)
        if seen is None:
            return f"{UNKNOWN} any more, starts after {(now() - start) / 60:.0f} min"
        if seen != last and now() - seen >= SETTLED:
            return f"the owner's cleaning job: wrote at {clock(seen)}, starts just after it, waited {(now() - start) / 60:.0f} min"
    return f"{said if seen == last else UNKNOWN + ' to be over'}, waited {LONGEST // 60} min, starts anyway"


def beside(earlier, pair, path, read=changed):
    """Between two pairs: (the change time now, the mark for `pair` or an empty text). `earlier` is the time read before that pair."""
    seen = read(path)
    if seen == earlier:
        return seen, ""
    if seen is None:
        return seen, UNKNOWN + " any more"
    return seen, f"the owner's cleaning job wrote its log at {clock(seen)}, beside pair {pair}"


def main(args):
    given = None
    if "--log" in args:
        at = args.index("--log")
        given, args = args[at + 1], args[:at] + args[at + 2:]
    path, show = log_path(given), lambda t: "unknown" if t is None else repr(t)  # as text and back it is the same number
    if args[0] == "wait":
        print(wait(float(args[1]) * 60, path), flush=True)
    elif args[0] == "changed":
        print(show(changed(path)))
    elif args[0] == "beside":
        seen, mark = beside(None if args[1] == "unknown" else float(args[1]), args[2], path)
        print(show(seen) + (f"\n{mark}" if mark else ""))
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:] or ["help"])
