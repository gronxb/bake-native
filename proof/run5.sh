# bash run5.sh <part> <serial>: one part of 88f3's rows in a lease of its own. No time limit of its own: one idle timer of b015 ends after the expected time.
# Its output is copied into the results. When it stopped for space (exit 76) nobody opens it: only its last line is shown.
part=$1; serial=$2; K=$HOME/bn-evidence/i505-build/number-options; export START=31000
case $part in
  b-control) dir=run3; script=bc.sh; proof=bc;;
  b-verdict) dir=run3; script=bc.sh; proof=bc-2;;
  a-control|a-verdict) dir=run4; script=ad.sh; proof=;;
  d-control|d-verdict) dir=run4; script=d.sh; proof=;;
  *) echo "no such part: $part"; exit 2;;
esac
cd "$K/$dir" || exit 2
from=$(date +%H:%M); out=${RUN5_OUT:-/tmp/b015-run5}-$part.txt
if [ -n "$proof" ]; then
  OUT=$proof bash $script "$serial" proof > "$out.proof" 2>&1; r=$?
  echo "proof, end $(date +%T), exit $r"; cat "$out.proof"
  if [ $r != 0 ] || ! grep -q '(b) can run' "$out.proof"; then echo "$part: NOT STARTED, the proof does not say that (b) can run"; exit 1; fi
fi
# Audit's rule: our processes are listed before the first pair; one that is not on the written list stops the part before it starts. It is the one list that beside.mjs reads too.
H=$HOME/bn-evidence/air-run-list; ps -axo pid=,ppid=,etime=,time=,user=,args= > "$H/host/$part-ps.txt"
if ! node "$H/host/beside/host-processes.mjs" "$H/host/beside/host-processes.txt" > "$H/host/$part-check.txt" 2>&1; then cat "$H/host/$part-check.txt"; echo "$part: NOT STARTED, a process is not on the list"; exit 3; fi
cat "$H/host/$part-check.txt"
bash $script "$serial" "$part" > "$out" 2>&1 & p=$!
[ $script != d.sh ] || python3 -I "$H/proof/first-look.py" "$PWD/ad/$part-beside.json" $p &
wait $p; r=$?
[ $script != d.sh ] || cat "ad/$part-beside-first.txt" 2>/dev/null
if grep -q 'NOT ON THE LIST' "ad/$part-beside-first.txt" 2>/dev/null; then echo "$part: NOT STARTED, stopped after the first look"; exit 80; fi
echo "$part, start $from, end $(date +%T), exit $r"
bash "$HOME/bn-evidence/air-run-list/proof/foreign.sh" "$from"
if [ $r = 76 ]; then tail -n 1 "$out"; exit 76; fi
# The part did not start, for an agent, an unknown program, the load or the space: nothing was timed, so there is no number to keep closed. Every other failed look stays closed below.
if [ $script:$r = d.sh:78 ] && why=$(grep -m 1 '^NOT STARTED' "ad/$part-beside-error.txt" 2>/dev/null); then echo "$part: $why"; exit 78; fi
line=$(cat "ad/$part-beside.txt" 2>/dev/null)
# d.sh has judged twice. Its verdict holds when only agents of the list were seen beside it (Audit, 26 December 2026); it ends with 0 only when both verdicts are the same.
only_agents() { python3 -I -c '
import json, sys
found, marks = (json.load(open(f"ad/{sys.argv[1]}-{x}.json", encoding="utf8")) for x in ("beside", "marks"))
seen = [x for x in found["found"] if x.get("load") or not x.get("listed")]
sys.exit(not (seen and all(x.get("agent") and not x.get("load") for x in seen) and marks["closed"] is None))' "$part" 2>/dev/null; }
case $script:$line in
  d.sh:'nothing of ours was seen beside it'*) ;;
  d.sh:'SOMETHING RAN BESIDE IT'*) if [ $r != 0 ] || ! only_agents; then echo "$line"; echo "nobody opens $out before the audit has decided"; exit 79; fi;;
  d.sh:*) echo "${line:-NOT KNOWN what ran beside it}"; echo "nobody opens $out before the audit has decided"; exit 79;;
esac
cat "$out"; exit $r
