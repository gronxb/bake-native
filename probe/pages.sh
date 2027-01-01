#!/usr/bin/env bash
# pages.sh <work folder with the trees `par` and `head`> <folder of the probes>: random pages with pseudo-elements, calls and time
set -u
V=$1 HERE=$2 L=$1/logs; mkdir -p "$L"
for s in par head; do (
  T="$V/$s/native/rust/crates/bake-core/tests"; cp "$HERE/rv_text.rs" "$HERE/rv_cost.rs" "$HERE/rv_frame.rs" "$T/"; python3 "$HERE/../newpages_patch.py" "$T/rv_text.rs"; python3 "$HERE/../boost.py" "$T/rv_text.rs"
  cd "$V/$s"; export CARGO_TARGET_DIR="$V/t-$s" RV_NEW="$L/new-$s" RV_OUT="$L/out-$s" RV_SEEDS=3000 RV_SECS=900
  C="cargo test --locked --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-core --features url-ffi"
  $C --no-run --test rv_text --test rv_cost --test rv_frame > "$L/b-$s" 2>&1; echo "$s build exit $?"; grep '^error' -A9 "$L/b-$s" | head -30
  $C --test rv_text rv_random -- --nocapture > "$L/r-$s" 2>&1; echo "$s exit $?"; grep -o 'RANDOM from.*' "$L/r-$s"
  $C --test rv_cost rv_calls -- --nocapture 2>/dev/null | grep CALLS > "$L/calls-$s") & done; wait
echo "== calls that differ: $(diff "$L/calls-par" "$L/calls-head" | grep -c '^<') of $(wc -l < "$L/calls-par")"
k=0; for s in par head head par par head head par; do k=$((k+1)); (cd "$V/$s"; export CARGO_TARGET_DIR="$V/t-$s"; cargo test --locked --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-core --features url-ffi --test rv_frame rv_one -- --nocapture 2>/dev/null | grep -o 'TIME.*' | sed "s/^/$s $k /"); done | sort -k3 -s
python3 - "$L" <<'P'
import sys,json
L=sys.argv[1]
def load(s): return {a:(b,c) for a,b,c in (l.rstrip("\n").split("\t") for l in open(f"{L}/new-{s}"))}
p,h=load("par"),load("head"); n=0
pseudo=sum("::" in v[1] for v in p.values())
worse=better=0
for a,b in zip(open(f"{L}/out-par"),open(f"{L}/out-head")):
    for x,y in zip(a.split()[1:],b.split()[1:]):
        x,y=int(x.split(":")[0])&1,int(y.split(":")[0])&1; worse+=y>x; better+=x>y
print("PAGES",len(p),"with a pseudo rule",pseudo,"| updates right to wrong (each against its own new page)",worse,"wrong to right",better)
for k in p:
    if p[k][0]!=h[k][0]:
        n+=1; assert p[k][1]==h[k][1]
        if n%4==1: print("STATE "+json.dumps({"id":k,"par":p[k][0],"head":h[k][0],"state":json.loads(p[k][1])}))
print("STATES",n,"of",len(p),", every fourth is printed")
P
