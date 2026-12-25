# The second judged run of #1049, third start, in the gaps of the task DevDiskLRU, and the control-only run before it. Only on the coordinator's word.
# judged4.sh control   30 rounds of main against main -> control-4.json, then chance.mjs. Exit 0: the judged run may start.
# judged4.sh start     The judged run -> judged-4.json. Refuses unless chance.mjs allows it, and when it could end after 23:00.
cd /c/scratch/runs/field-bench; export PATH=/c/src/bn-hermes-artifacts/windows/x64:$PATH
ps1(){ powershell -NoProfile -ExecutionPolicy Bypass -File "$@"; }
case "$1" in control) N=control-4; MIN=22;; start) N=judged-4; MIN=95;; *) echo "NOT STARTED: control or start"; exit 5;; esac
late(){ [ $((10#$(date +%H)*60+10#$(date +%M)+MIN)) -gt 1380 ] && { echo "NOT STARTED: $MIN minutes from $(date +%T) end after 23:00"; exit 8; }; }
ls $N.* 2>/dev/null | grep -v "^$N.log$" && { echo "a run with this name exists"; exit 9; }
[ "$(grep -c field_bench.exe$ programs/sha256.txt)" = 3 ] && sha256sum -c programs/sha256.txt && sha256sum -c rules.sha256 || exit 1
(node pairs2.mjs --selftest | tail -1) | grep ', 0 wrong$' && (node chance.mjs --selftest | tail -1) | grep ', 0 wrong$' || { echo "NOT STARTED: self-test"; exit 2; }
[ $N = judged-4 ] && { node chance.mjs control-4.json | tail -1 | grep '^START ALLOWED' || { echo "NOT STARTED: the control-only run does not allow it"; exit 4; }; }
end=$((SECONDS+1800))
while :; do late; i=$(ps1 input.ps1 | tr -d '\r'); [ "$i" -ge 300 ] && { node ours.mjs || { sleep 30; false; }; } && ps1 quiet75.ps1 -Tries 6 && i=$(ps1 input.ps1 | tr -d '\r') && [ "$i" -ge 300 ] && break
  [ $SECONDS -ge $end ] && { node ours.mjs; echo "NOT STARTED: not quiet within 30 minutes, last input $i s ago"; exit 3; }; [ "$i" -ge 300 ] || sleep 10; done
late; echo "last input $i s ago; start $(date '+%F %T')"
if [ $N = control-4 ]; then node pairs2.mjs $N 'programs\main' --control-only > $N.txt 2> $N.err; else node pairs2.mjs $N 'programs\main' 'programs\head' 'programs\plant' --left-out=control-4.left.json > $N.txt 2> $N.err; fi
x=$?; echo "exit $x, end $(date '+%F %T')"; sha256sum -c programs/sha256.txt || x=1; cat $N.txt $N.err
[ $N = control-4 ] && [ $x = 0 ] && { node chance.mjs control-4.json; x=$?; }; exit $x
