#!/bin/bash
[ -e /Volumes/SSD_2TB/.tmp/gate/go1017 ] || { echo "#1017: held until the number of pairs is decided"; exit 75; }
# Nothing else of ours runs from the start of a row to its end (audit, 25 Dec 2026): between.py looks at load and disk between two pairs only. MINUTE lets the clock of quiet.sh sleep for the whole row. The locks: slot bench, ~/.merge-keeper/quiet and ~/.disk-keeper/lock, which quiet.sh takes and gives back, also after an error.
# rows1017.sh : #1017's four time rows on iOS: control, once more with the number it asks for, comparison. One job on one boot, in `slot bench`.
G=/Volumes/SSD_2TB/.tmp/gate; K=$G/kit-1017/benchmarks/gate; E=$HOME/bn-evidence/issue-1017/kit3; . /Volumes/SSD_2TB/.tmp/pr-477/env.sh; mkdir -p $E/run-logs; export MINUTE=1000000; export TMPDIR=$E/run-logs PYTHONDONTWRITEBYTECODE=1 SIM=$UDID
A=$G/out/n1017-base B=$G/out/n1017-head; [ -e $E/trial-ok ] || { echo "no good trial: nothing measured"; exit 9; }
[ "$(cat $A/commit) $(cat $B/commit)" = "f1c8ef630f7fd86db8ec474ec03689b785ab753a $(cat $G/tmp/1017-head)" ] || { echo "not the two builds of the pair"; exit 1; }
[ ! -e $E/rows-28 ] || { echo "rows-28 exists: no second try without a word"; exit 1; }
python3 $K/settings.py $A $B boxes > $E/settings-rows.log 2>&1; r=$?; grep -E "DIFFER|SETTINGS|settings:|NOT" $E/settings-rows.log; [ $r = 0 ] || exit 1
trap 'xcrun simctl shutdown $UDID 2>/dev/null' EXIT; xcrun simctl boot $UDID; xcrun simctl bootstatus $UDID > /dev/null || exit 1; sleep 15
B0=$(bash $G/bootid.sh $UDID) || { echo "no boot identity: stopped"; exit 1; }; echo "boot of the simulator: $B0"
shown() { local b; b=$(bash $G/bootid.sh $UDID); [ "$b" = "$B0" ] || { echo "VOID: the simulator is on another boot (${b:-none}), numbers not read"; mv "$1" "$1.void"; exit 1; }; cat "$1"; }
export STOP_DIR=$E/run-logs PATH="$G/shim1017:$PATH"; [ ! -e $STOP_DIR/stopped.txt ] || { echo "an earlier run was refused: no second try without a word"; exit 1; }
# The command that waits for this job is ended 2 hours after it was queued (T0). A part that would not end before that does not start.
fits() { [ -z "$T0" ] || [ $(($(date +%s) + $2 * 60 + 600)) -lt $((T0 + 7200)) ] || { echo "$1 not started: about $2 min, but only $(((T0 + 7200 - $(date +%s)) / 60)) min left for this job"; exit 7; }; }
judged() { local b; b=$(bash $G/bootid.sh $UDID); [ "$b" = "$B0" ] || { echo "VOID: the simulator is on another boot (${b:-none}), numbers not read"; mv "$1-$2.log" "$1-$2.log.void"; exit 1; }; JUDGED='.' python3 $G/judged.py $K/gate.py boxes $2 $1 $1-$2.log; } # both verdicts, with and without the marked pairs, before any number
patient() { [ -z "$T0" ] || [ $(($(date +%s) + 2160 + $1 * 60)) -lt $((T0 + 7200)) ]; } # is there time to wait up to 35 minutes for the start just after a run of the cleaning job?
run() { export CLEANWAIT=1; patient $((2 * $4 + 25)) || { CLEANWAIT=; echo "$1: no wait for the cleaning job, the time is short"; }; fits "$1" $(($4 * 2 / 3 + 5)); ROW_NAME="#1017 $1" ROW_MINUTES=$(($4 * 2 / 3 + 1)) bash $G/quiet.sh "#1017 $1" $(($4 * 2 / 3 + 1)) -- python3 $G/between.py $K/gate.py boxes $1 $A $2 $3 $4 > $3-$1.log 2>&1; local r=$?; [ ! -e $STOP_DIR/stopped.txt ] || { cat $STOP_DIR/stopped.txt; exit 1; }; judged $3 $1; j=$?; [ $r = 0 ] || return $r; return $j; } # <control|compare> <other build> <folder> <pairs>
n=28; run control $A $E/rows-28 28 || exit 1; more=$(sed -nE 's/^pairs: ([0-9]+) for all rows.*/\1/p' $E/rows-28/boxes-control.txt)
if [ -n "$more" ] && [ $more -gt 28 ]; then [ $more -le 40 ] || { echo "the control asks for $more pairs, above 40: ask first"; exit 1; }; n=$more; sleep 10; run control $A $E/rows-$n $n || exit 1; fi
python3 - $K $E/rows-$n/boxes-control.json <<'E' || { echo "the control is outside the rules: no comparison"; exit 1; }
import json, sys
sys.path.insert(0, sys.argv[1]); import gate
rows = json.load(open(sys.argv[2]))["rows"]; bad = [r for r, n in rows.items() if "change" not in n or not gate.steady(n)]
print("control:", len(rows), "rows, outside the rules:", ", ".join(bad) or "none"); sys.exit(bool(bad) or len(rows) != 4)
E
echo "#1017 pairs: $n, written $(date '+%F %H:%M'), before the head ran" | tee $E/rows-pairs.txt; sleep 10
run compare $B $E/rows-$n $n
