#!/usr/bin/python3
"""own.py [--sim <id>]...   Is anything of ours running that a timed row did not expect? For the Mac mini; reads `ps` once, needs about 0.1 s.

Rule of the audit (25 Dec 2026): a row's own script asks this before its first pair and does not start when a process is not on the list.
Exit 0: all are on the list. 6: at least one is not, each is printed, NOT STARTED. 1: the processes could not be read.
It never stops, closes or signals a process. Processes of macOS and the owner's apps are not ours: the check for a quiet machine sees their load.

The list:
  - T3 Code, its agents, the agents' own helpers (launcher, `git` readers, the idle `e2e mcp` server)
  - `slot`: the commands that wait, with the shell that asked and its output filters
  - merge-keeper (`mk run`), disk-keeper's sccache, the farm's adb and tunnel: SERVICES below
  - the row itself: all that its own `slot` command started
  - the owner's programs outside /Applications and the services that always run: one pattern in a line of
    ~/.bench-host/owner-programs.txt, with a reason after " # ". Nobody writes their names anywhere else, and what this prints
    can hold one: it stays on the machine too. Without that file they count as unknown, so nothing starts
  - a `sleep` of 10 minutes or more that began before the row got its slot, with the shell that only waits for it. It is printed, with the
    time it ends. A shorter one is a watcher's: that starts a new one again and again
  - the simulators named with --sim. Any other booted simulator or emulator stops the row
Everything else stops it: builds, `node`, `gh`, `tail`, shells of lanes, watchers."""
import os, re, subprocess, sys, time

SYSTEM = ("/System/", "/usr/libexec/", "/usr/sbin/", "/sbin/", "/Library/", "/Applications/")  # Xcode's own programs are taken out below
NEVER = re.compile(r"^\S*/(qemu-system-\S*|emulator|xcodebuild|Simulator)( |$)|/Applications/Xcode[^/]*\.app/")
SERVICES = [re.compile(p) for p in (
    r"^\S*/\.local/bin/mk run$", r"^\S*/\.disk-keeper/bin/sccache$", r"^\S*/adb -P 5038 nodaemon server$",
    r"^adb -L tcp:5037 fork-server server ", r"^\S*/cloudflared tunnel ", r"^/usr/bin/ssh-agent -l$", r"^cloudphotod$", r"^caffeinate -i -w \d+$")]
OWNER = os.environ.get("OWNER_PROGRAMS", os.path.expanduser("~/.bench-host/owner-programs.txt"))  # stays on the machine, in no branch
T3 = re.compile(r"^/Applications/T3 Code[^/]*\.app/Contents/MacOS/")
AGENT = re.compile(r"^(claude --output-format stream-json |\S*codex app-server)")
HELPER = re.compile(r'^/bin/sh -c (read -r _ <&4 \|\| exit 1|exec 3<&0; "\$@" & watcher=)|^node tests/e2e/mcp\.ts$|^\S+/node \S+/e2e/dist/cli/bin\.js mcp ')
GIT = re.compile(r"^\S*git ")
SLOT = re.compile(r"^\S*[Pp]ython\S* \S*/\.bake-slots/slot (?!status|move)")
SHELL = re.compile(r"^\S*/?-?(sh|bash|zsh)( |$)")
FILTER = re.compile(r"^(_|\S*(ugrep|grep|sed|tee|awk)( .*)?)\s*$", re.S)
SLEEP = re.compile(r"^(?:/bin/)?sleep (\d+)$")
IDLE = 600  # s
SIM = re.compile(r"^launchd_sim .*/Devices/([0-9A-F-]{36})/")


def seconds(etime):
    days, _, rest = etime.rpartition("-")
    total = 0
    for part in rest.split(":"):
        total = total * 60 + int(part)
    return total + int(days or 0) * 86400


def parse(text):
    """{pid: (parent, age in s, command)} from `ps -xo pid=,ppid=,etime=,command=`."""
    found = {}
    for line in text.splitlines():
        m = re.match(r"\s*(\d+)\s+(\d+)\s+([\d:-]+)\s+(.*\S)", line)
        if m:
            found[int(m[1])] = (int(m[2]), seconds(m[3]), m[4])
    return found


def owners(path=None):
    """The patterns of the owner's programs. [] without the file. A line without a reason, or one that lets a program of ours through, is an error."""
    if not os.path.exists(path or OWNER):
        return []
    found = []
    for number, line in enumerate(open(path or OWNER), 1):
        if not line.strip() or line.startswith("#"):
            continue
        pattern, _, reason = line.strip().partition(" # ")
        p = re.compile(f"^(?:{pattern})")
        if not reason or any(p.search(c) for c in ("", "/some/other program", "node build.ts", "/u/.cargo/bin/cargo test", "/bin/zsh -c x", "git fetch", "xcodebuild test", "launchd_sim /x")):
            raise ValueError(f"line {number} of the owner's programs has no reason or lets a program of ours through")  # without the line itself
        found.append(p)
    return found


def judge(procs, me, sims=(), owner=()):
    """(the ones not on the list, the old sleeps). `me` is the process that asks."""
    children = {}
    for pid, (parent, _, _) in procs.items():
        children.setdefault(parent, []).append(pid)
    command = lambda pid: procs[pid][2] if pid in procs else ""

    def tree(pid):
        todo, seen = [pid], []
        while todo:
            p = todo.pop(); seen.append(p); todo += children.get(p, [])
        return seen

    # The row: from `me` up to its `slot`, or without one up to the agent's shell. The row got its slot when slot's child began.
    chain = [me]
    while command(chain[-1]) and not SLOT.match(command(chain[-1])):
        up = procs[chain[-1]][0]
        if up <= 1 or up not in procs or AGENT.match(command(up)) or T3.match(command(up)):
            break
        chain.append(up)
    top = chain[-1]
    lease = procs[chain[-2] if len(chain) > 1 and SLOT.match(command(top)) else top][1]
    ok = set(tree(top))

    for pid, (parent, age, text) in procs.items():
        if NEVER.search(text) and not SLOT.match(text):
            continue
        if text.startswith(SYSTEM) and not SLOT.match(text):
            ok.add(pid)
        elif any(s.search(text) for s in (*SERVICES, *owner)):
            ok.update(p for p in tree(pid) if p == pid or not NEVER.search(command(p)))
        elif AGENT.match(text) or T3.match(text):
            ok.add(pid)
        elif HELPER.match(text) and (AGENT.match(command(parent)) or HELPER.match(command(parent))):
            ok.add(pid)
        elif SLOT.match(text):
            ok.add(pid)
            ok.update(p for p in children.get(pid, []) if re.match(r"^\S*ps ", command(p)))
            if SHELL.match(command(parent)):  # the shell that asked, and its filters
                ok.add(parent)
                ok.update(p for p in tree(parent) if FILTER.match(command(p)))
        elif SIM.match(text) and SIM.match(text)[1] in sims:
            ok.update(tree(pid))
        elif text.startswith("(") or text == "<defunct>":
            ok.add(pid)
    for pid, (parent, _, text) in procs.items():  # git that an agent or T3 Code reads with, also below its helper; not one of a lane's shell
        if GIT.match(text.replace("/Applications/Xcode.app", "", 1)) and (AGENT.match(command(parent)) or T3.match(command(parent)) or HELPER.match(command(parent))):
            ok.update(tree(pid))
    sleeps = []
    for pid, (parent, age, text) in procs.items():
        m = SLEEP.match(text)
        if not m or int(m[1]) < IDLE or age <= lease or pid in ok:
            continue
        ok.add(pid); sleeps.append((pid, int(m[1]) - age))
        while SHELL.match(command(parent)) and all(c in ok for c in children.get(parent, [])):
            ok.add(parent); parent = procs[parent][0]
    in_other_sim = {p for pid in procs if SIM.match(command(pid)) and pid not in ok for p in tree(pid) if p != pid}  # one line for a simulator
    return sorted(p for p in procs if p not in ok and p not in in_other_sim), sleeps


def short(text):
    """A command as one line, without what follows a shell snapshot's preamble too far and without secrets."""
    text = re.sub(r"(?i)((?:token|secret|password|key|authorization)[=: ]+)\S+", r"\1***", text.replace("\\012", " "))
    m = re.search(r"\beval '?(.*)", text)
    return re.sub(r"\s+", " ", "shell: " + m[1] if m and SHELL.match(text) else text)[:200]


def main(args):
    sims = [args[i + 1] for i, a in enumerate(args[:-1]) if a == "--sim"]
    r = subprocess.run(["/bin/ps", "-xo", "pid=,ppid=,etime=,command="], capture_output=True, text=True, errors="replace", env={**os.environ, "LC_ALL": "C"})
    procs = parse(r.stdout)
    if r.returncode or os.getpid() not in procs:
        print("OWN PROCESSES: could not be read, NOT STARTED"); return 1
    try:
        owner = owners()
    except (OSError, ValueError, re.error) as e:
        print(f"OWN PROCESSES: {e if type(e) is ValueError else 'the list of the owner cannot be read'}, NOT STARTED"); return 1
    bad, sleeps = judge(procs, os.getpid(), sims, owner)
    for pid, left in sleeps:
        print(f"old sleep {pid}, ends {time.strftime('%H:%M', time.localtime(time.time() + left))}")
    for pid in bad:
        print(f"not on the list: {pid}, parent {procs[pid][0]}, {procs[pid][1] // 60} min old: {short(procs[pid][2])}")
    print(f"OWN PROCESSES: {len(bad)} not on the list, NOT STARTED" if bad else f"OWN PROCESSES: ok, {len(procs)} seen")
    return 6 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
