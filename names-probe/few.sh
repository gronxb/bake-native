#!/usr/bin/env bash
# few.sh <folder with the trees `par` and `head`> <this folder>: instructions of one commit on the parent and on the change.
set -eu
V=$1 HERE=$2 L=$1/logs; mkdir -p "$L"
export CARGO_PROFILE_UNIT_PERF_DEBUG=1 CARGO_PROFILE_RELEASE_DEBUG=1 CARGO_PROFILE_RELEASE_STRIP=false
build() { local s=$1
  cp "$HERE/rv_ir.rs" "$V/$s/native/rust/crates/bake-core/tests/"
  for p in release; do
    (cd "$V/$s"; CARGO_TARGET_DIR="$V/t-$s" cargo test --locked --manifest-path native/rust/Cargo.toml --profile $p -p bake-core --features url-ffi --no-run --test rv_ir > "$L/build-$s-$p.log" 2>&1) || { tail -40 "$L/build-$s-$p.log"; exit 1; }
    bin=$(grep -o '(.*rv_ir-[0-9a-f]*)' "$L/build-$s-$p.log" | tr -d '()'); [ -x "$V/$s/$bin" ] || [ -x "$bin" ]; cp "$([ -x "$bin" ] && echo "$bin" || echo "$V/$s/$bin")" "$V/bin-$s-$p"
  done
}
build par & q=$!; build head; wait $q
sha256sum "$V"/bin-par* "$V"/bin-head*; for p in "$V"/bin-par*; do h=${p/bin-par/bin-head}; [ -s "$p" ] && [ -s "$h" ] && ! cmp -s "$p" "$h" || { echo "::error::$p and $h are one program, or one is missing"; exit 1; }; done
one() { # tree, profile, name of the style, style, commits, round
  local o="$L/cg-$1-$2-$3-$5-$6"
  RV_N=$5 RV_STYLE=$4 valgrind --tool=callgrind --callgrind-out-file="$o.out" "$V/bin-$1-$2" --exact rv_ir --test-threads 1 --nocapture > "$o.txt" 2>&1 || { tail -20 "$o.txt"; return 1; }
  callgrind_annotate --threshold=100 --show-percs=no "$o.out" > "$o.fn"
  echo "$1 $2 $3 n=$5 round $6: $(grep -o 'Collected.*' "$o.txt") $(grep -o 'CALLS .*' "$o.txt")"
}
p=release
run() { while [ "$(jobs -rp | wc -l)" -ge "$(nproc)" ]; do wait -n; done; one "$1" $p "$2" "$2" "$3" "$4" & }
export RUST_MIN_STACK=268435456
for s in par head; do for n in 50 250; do for c in text-target hide-target text-other; do run $s $c $n 1; done; done; done
for r in 1 2 3 4 5 6 7 8 9 10 11 12; do for s in par head; do for n in 10 30; do for c in many-none many-one; do run $s $c $n $r; done; done; done; done; wait
python3 -I - "$L" <<'PY'
import re, statistics as st, sys
L = sys.argv[1]
def own(s, c, n):
    out = {}
    for line in open(f"{L}/cg-{s}-release-{c}-{n}-1.fn"):
        m = re.match(r"\s*([\d,]+)\s+(\S.*)$", line)
        if not m or "=>" in line or "PROGRAM TOTALS" in line: continue
        name = re.sub(r"\s*\[[^\]]*\]$", "", m[2]); name = re.sub(r"^.*?/(par|head)/", "", name)
        out[name] = out.get(name, 0) + int(m[1].replace(",", ""))
    return out
for c in ("text-target", "hide-target", "text-other"):
    d = {}
    for s in ("par", "head"):
        a, b = own(s, c, 50), own(s, c, 250); d[s] = {k: (b.get(k, 0) - a.get(k, 0)) / 200 for k in a.keys() | b.keys()}
    rows = sorted(((d["head"].get(k, 0) - d["par"].get(k, 0), k) for k in d["par"].keys() | d["head"].keys()), key=lambda x: -abs(x[0]))
    print(f"OWN {c}: the sum of all differences {sum(x for x, _ in rows):+.0f}")
    for x, k in rows[:12]: print(f"OWN   {x:+9.0f}  {d['par'].get(k, 0):9.0f} -> {d['head'].get(k, 0):9.0f}  {k[:150]}")
for c in ("many-none", "many-one"):
    get = lambda s, n, r: int(re.search(r"Collected\s*:\s*(\d+)", open(f"{L}/cg-{s}-release-{c}-{n}-{r}.txt").read())[1])
    v = {s: [(get(s, 30, r) - get(s, 10, r)) / 20 for r in range(1, 13)] for s in ("par", "head")}
    m = {s: st.mean(x) for s, x in v.items()}; e = (st.variance(v["par"]) / 12 + st.variance(v["head"]) / 12) ** .5
    print(f"MANY {c}: parent {m['par']:.0f} ({min(v['par']):.0f} to {max(v['par']):.0f}), change {m['head']:.0f} ({min(v['head']):.0f} to {max(v['head']):.0f}), {100 * (m['head'] / m['par'] - 1):+.3f}% +- {200 * e / m['par']:.3f}% (95%)")
PY
echo DONE
