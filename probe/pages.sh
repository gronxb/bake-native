set -eu; P=$W/mine/probe
for d in head parent; do bash $P/build.sh $d "--profile unit-perf" rv_mine rv_hand rv_cost & done; wait; ls "$T"/rv_*-head "$T"/rv_*-parent; ! cmp -s "$T/rv_mine-head" "$T/rv_mine-parent"
for c in dump_before_the_commit lines_before_the_commit offsets_before_the_commit a_dump_after_the_commit; do for d in parent head; do e=0; "$T/rv_hand-$d" --exact $c --nocapture > "$L/hand-$d-$c.txt" 2>&1 || e=$?; echo "HAND $d $c: exit $e $(grep -oE 'DUMP.*|LINES.*|OFFSET.*|panicked.*|null pointer.*' "$L/hand-$d-$c.txt" | tr '\n' ' ')"; done; done
for d in parent head; do RV_NOC=1 "$T/rv_cost-$d" --exact rv_needed --nocapture 2>/dev/null | grep -oE 'NEEDED.*' | sed "s/^/$d /"; done
for d in parent head; do RV_NOC=1 "$T/rv_cost-$d" --exact rv_calls --nocapture 2>/dev/null | grep -oE 'CALLS.*' > "$L/calls-$d.txt"; done
python3 - <<'PY'
import os,re
L=os.environ['L']; R=[[l.rstrip('\n') for l in open(f'{L}/calls-{d}.txt')] for d in ('parent','head')]; n=lambda l:int(re.search(r': (\d+) \{',l).group(1)); k=lambda l:l.split(': ')[0]
assert [k(x) for x in R[0]]==[k(x) for x in R[1]]; less=same=0
for a,b in zip(*R):
    less+=n(b)<n(a); same+=n(b)==n(a)
    if n(b)>n(a): print('MORE CALLS',a,'->',b)
print('ROWS',len(R[0]),'fewer',less,'the same',same)
for a,b in zip(*R):
    if re.search(r'^CALLS plain restored .* \| (same css, new key|height|safe area|one text|first screen)',a): print('  ',a,'->',n(b))
PY
one() { o="$L/o-$1-$3-$2"; export RV_MODE=file; [ $3 = old ] && export RV_NOC=1; RV_FROM=$2 RV_SEEDS=250 RV_OUT="$o" timeout 900 "$T/rv_mine-$1" --exact rv_mine > "$T/log-$1-$3-$2" 2>&1 && return 0; e=$?; echo "BLOCK $1 $3 $2 exit $e"
  : > "$o"; for s in $(seq $2 $(($2+249))); do if RV_FROM=$s RV_SEEDS=1 RV_OUT="$T/x-$1-$3-$2" timeout 120 "$T/rv_mine-$1" --exact rv_mine > "$T/log-$1-$3-$2" 2>&1; then cat "$T/x-$1-$3-$2" >> "$o"; else echo "$s|panic" >> "$o"; echo "STOPPED $1 $3 $s: $(grep -m1 -A1 -E 'panicked|overflow' "$T/log-$1-$3-$2" | tr '\n' ' ' | cut -c1-240)"; fi; done; }; export -f one
SECONDS=0; k=0; while [ $SECONDS -lt ${LONG:-1300} ]; do for j in 0 1 2 3; do for d in head parent; do echo "$d $((5000000+(k*4+j)*250)) mine"; done; done | xargs -P 4 -L 1 bash -c 'one "$@"' _; k=$((k+1)); done; echo "my pages: $k thousand in $SECONDS s"
SECONDS=0; k=0; while [ $SECONDS -lt 420 ]; do for j in 0 1 2 3; do for d in head parent; do echo "$d $((200000+(k*4+j)*250)) old"; done; done | xargs -P 4 -L 1 bash -c 'one "$@"' _; k=$((k+1)); done; echo "pages of the other generator, new seeds: $k thousand in $SECONDS s"
timeout 420 python3 $P/judge.py "$L" "$T/rv_mine-head" "$T/rv_mine-parent" mine 'mine-*' 8 | tee "$L/judge-mine.txt" | head -c 60000
RV_NOC=1 timeout 300 python3 $P/judge.py "$L" "$T/rv_mine-head" "$T/rv_mine-parent" 'old generator' 'old-*' 6 | tee "$L/judge-old.txt" | head -c 30000
gzip -q "$L"/o-* || true
