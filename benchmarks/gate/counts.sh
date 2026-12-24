#!/bin/bash
# counts.sh <out A> <out B> <runs> <runs.jsonl> : runs the iOS commit bench of two builds (build.sh <checkout> <out> ios) in turns and prints
# instructions and cycles per commit. SIM is the simulator's id, it must be booted. The times of these runs are not printed.
set -u; K=$(cd "$(dirname "$0")" && pwd); [ $# = 4 ] && [ -d "$1/ios" ] && [ -d "$2/ios" ] && [ "$3" -gt 0 ] || { sed -n 2,3p "$0"; exit 2; }; : "${SIM:?}"
python3 -I - "$K/gate.py" "$@" <<'Y' || exit 1
import importlib.util as u, json, subprocess, sys
sys.dont_write_bytecode = True
path, a, b, n, out = sys.argv[1:]; spec = u.spec_from_file_location('g', path); g = u.module_from_spec(spec); spec.loader.exec_module(g)
with open(out, 'w') as f:
    for i in range(int(n)):
        for side, d in (('base', a), ('other', b))[:: 1 if i % 2 == 0 else -1]:
            x = subprocess.run(g.command('ios', d), capture_output=True, text=True); t = x.stdout + x.stderr
            f.write(json.dumps({'pair': i, 'side': side, 'exit': x.returncode, 'output': t[-6000:]}) + '\n')
            if x.returncode or 'WORK flex' not in t: print(f'run {i} {side}: exit {x.returncode}, no counts\n{t[-1500:]}'); sys.exit(1)
Y
echo "A $(cat "$1/commit")"; echo "B $(cat "$2/commit")"; python3 -I "$K/workrows.py" "$4"; python3 -I -c 'import json,re,sys
seen = {}
for l in map(json.loads, open(sys.argv[1])):
    for m in re.findall(r"WORK ((?:use adds|sizes).*)", l["output"]): seen[l["side"], m] = 1
for side, m in seen: print({"base": "A", "other": "B"}[side], m)' "$4"
