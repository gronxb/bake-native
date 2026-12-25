#!/usr/bin/python3
"""row.py --sim <id> --sessions <file> --log <file> --numbers <file> -- <command>   One timed row, with a look between its runs.

Rule of the audit (25 Dec 2026). The command prints `TIMED pause <n> from <time>` after each run and waits; the look happens then, never
inside a run. A look asks two things: which processes of ours run that are not on the list of own.py, or began since the last look; and
which session files changed since then. It reads change times only, of the files that --sessions names (`lane<TAB>path`, stays on the machine).
Its first line is the verdict. If anything of ours was seen, or a look missed its pause, it prints no number: they wait in --numbers."""
import os, re, signal, subprocess, sys, threading, time
import own

REFUSED = re.compile(r"operation not permitted|not authorized|permission denied", re.I)
PAUSE = re.compile(r"TIMED pause (\d+) (from|to) ([\d.]+)")
LIMIT = 600  # s
clock = lambda t: time.strftime("%H:%M:%S", time.localtime(t))


def seen(procs, me, sims, since, now, changed):
    """What of ours was beside the row since `since`. `changed` is {lane: change time}."""
    top = me
    while top in procs and not own.SLOT.match(procs[top][2]) and procs[top][0] > 1:
        top = procs[top][0]
    lines = [f"{own.short(procs[p][2])[:90]} (pid {p}), since {clock(now - procs[p][1])}" for p in own.judge(procs, me, sims)[0]]
    lines += [f"started: {own.short(text)[:90]} (pid {p}), {clock(now - age)}" for p, (_, age, text) in procs.items()
              if p != top and now - age >= since and (own.AGENT.match(text) or own.SLOT.match(text))]
    return lines + [f"{lane} wrote at {clock(t)}" for lane, t in changed.items() if t >= since]


def verdict(found, looks, pauses, runs):
    """The first line. A look counts only inside its pause."""
    late = [n for n in range(1, runs + 1) if n not in looks or len(pauses.get(n, {})) < 2
            or not pauses[n]["from"] <= looks[n][0] <= looks[n][1] <= pauses[n]["to"]]
    if found:
        return "SEEN BESIDE IT: " + "; ".join(dict.fromkeys(found))
    return f"NOT KNOWN: the look after run {late} was not inside its pause" if late else "nothing of ours was seen beside it"


def main(args):
    i = args.index("--"); opt = dict(zip(args[:i:2], args[1:i:2])); sims = [opt["--sim"]]
    files = dict(line.rstrip("\n").split("\t") for line in open(opt["--sessions"]) if line.strip())

    def look(since):
        now = time.time()
        text = subprocess.run(["/bin/ps", "-xo", "pid=,ppid=,etime=,command="], capture_output=True, text=True, errors="replace").stdout
        return now, seen(own.parse(text), os.getpid(), sims, since, now, {lane: os.stat(p).st_mtime for lane, p in files.items()})

    last, found = look(time.time())
    if found:
        print("NOT RUN: " + "; ".join(found)); return 6
    looks, pauses, refused = {}, {}, None
    row = subprocess.Popen(args[i + 1:], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace", env={**os.environ, "NSUnbufferedIO": "YES"})
    stop = threading.Timer(LIMIT, row.send_signal, [signal.SIGTERM]); stop.start()
    with open(opt["--log"], "w") as log:
        for line in row.stdout:
            log.write(line)
            m = PAUSE.search(line)
            if m:
                n = int(m[1]); pauses.setdefault(n, {})[m[2]] = float(m[3])
                if m[2] == "from":
                    began, more = look(last); looks[n] = (began, time.time()); found += more; last = began
            elif REFUSED.search(line) and not refused:
                refused = line.strip(); row.terminate()
    code = row.wait(); stop.cancel()
    text = open(opt["--log"]).read()
    first = verdict(found, looks, pauses, 5)
    if refused or "TIMED end" not in text:
        first = f"NOT RUN: {'refused: ' + refused if refused else f'cut off, exit {code}'}. " + first
    print(first)
    keep = [x for x in dict.fromkeys(text.splitlines()) if re.search(r"TIMED|error:|Executed", x)]
    with open(opt["--numbers"], "w") as out:
        out.write("\n".join([f"exit {code}", *(f"look {n}: {clock(a)}, {b - a:.2f} s" for n, (a, b) in looks.items()), *keep]) + "\n")
    print(open(opt["--numbers"]).read() if first.startswith("nothing") else "The numbers wait for the audit; nobody has read them.")
    return 0 if first.startswith("nothing") else 6


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
