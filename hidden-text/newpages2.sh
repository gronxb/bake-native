#!/usr/bin/env bash
# newpages2.sh <work folder with the trees `par` and `head`> <folder of the probes>: the new pages that differ, with what is needed to build them in a browser
set -u
V=$1 HERE=$2 L=$1/logs; mkdir -p "$L"
for s in par head; do (
  T="$V/$s/native/rust/crates/bake-core/tests/rv_text.rs"; cp "$HERE/rv_text.rs" "$T"; python3 "$HERE/../newpages_patch.py" "$T"
  cd "$V/$s"; export CARGO_TARGET_DIR="$V/t-$s" RV_NEW="$L/new-$s" RV_SEEDS=3000 RV_SECS=900
  cargo test --locked --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-core --features url-ffi --test rv_text rv_random -- --nocapture > "$L/r-$s" 2>&1; echo "$s exit $?"; grep '^error' -A9 "$L/r-$s" | head -30; grep -o 'RANDOM from.*' "$L/r-$s") & done; wait
python3 - "$L" <<'P'
import sys,json
L=sys.argv[1]
def load(s): return {a:(b,c) for a,b,c in (l.rstrip("\n").split("\t") for l in open(f"{L}/new-{s}"))}
p,h=load("par"),load("head"); n=0
for k in p:
    if p[k][0]!=h[k][0]:
        n+=1; assert p[k][1]==h[k][1]
        print("STATE "+json.dumps({"id":k,"par":p[k][0],"head":h[k][0],"state":json.loads(p[k][1])}))
print("STATES",n,"of",len(p))
P
