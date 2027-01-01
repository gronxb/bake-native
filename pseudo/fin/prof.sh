#!/usr/bin/env bash
# prof.sh <work folder with the trees par, red, head> <folder with rv_deep.rs>: which functions take the instructions at depth 1,000
set -eu; V=$1 H=$2 L=$V/prof; mkdir -p "$L"; export CARGO_PROFILE_RELEASE_DEBUG=1 CARGO_PROFILE_RELEASE_STRIP=false
for s in red head; do (cp "$H/rv_deep.rs" "$V/$s/native/rust/crates/bake-core/tests/"; cd "$V/$s/native/rust"; CARGO_TARGET_DIR="$V/r-$s" cargo test --locked --release -p bake-core --features url-ffi --no-run --test rv_deep > "$L/b-$s" 2>&1 || { tail -30 "$L/b-$s"; exit 1; }
  bin=$(grep -o '(.*rv_deep-[0-9a-f]*)' "$L/b-$s" | tr -d '()'); [ -x "$bin" ] || bin="$V/$s/native/rust/$bin"; cp "$bin" "$L/bin-$s") & done; wait
for s in red head; do for n in 4 12; do (RV_N=$n RV_CASE=1000-1-color valgrind --tool=callgrind --main-stacksize=1073741824 --callgrind-out-file="$L/out-$s-$n" "$L/bin-$s" --exact rv_deep --nocapture > "$L/log-$s-$n" 2>&1; callgrind_annotate --threshold=100 --show-percs=no "$L/out-$s-$n" > "$L/fn-$s-$n") & done; done; wait
python3 - "$L" <<'P'
import re, sys
L = sys.argv[1]
def read(s, n):
    out = {}
    for line in open(f"{L}/fn-{s}-{n}"):
        m = re.match(r"\s*([\d,]+)\s+(?:\([^)]*\)\s+)?(\S.*)$", line)
        if m and ":" in m[2]:
            f = re.sub(r"^\S*?:", "", m[2]); f = re.sub(r" \[.*", "", f); f = re.sub(r"::h[0-9a-f]{16}", "", f)
            out[f] = out.get(f, 0) + int(m[1].replace(",", ""))
    return out
per = {}
for s in ("red", "head"):
    a, b = read(s, 4), read(s, 12)
    per[s] = {f: (b.get(f, 0) - a.get(f, 0)) / 8 for f in {*a, *b}}
print("PROF totals", {s: round(sum(v.values())) for s, v in per.items()})
for f in sorted({*per["red"], *per["head"]}, key=lambda f: -abs(per["head"].get(f, 0) - per["red"].get(f, 0)))[:22]:
    print(f"PROF {per['red'].get(f, 0):12.0f} {per['head'].get(f, 0):12.0f} {f[:150]}")
P
