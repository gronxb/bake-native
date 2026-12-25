#!/bin/bash
[ -e /Volumes/SSD_2TB/.tmp/gate/go985 ] || { echo "#985: held until the number of pairs is decided"; exit 75; }
# Nothing else of ours runs from the start of a row to its end (audit, 25 Dec 2026): between.py looks at load and disk between two pairs only. MINUTE lets the clock of quiet.sh sleep for the whole row. The locks: slot bench, ~/.merge-keeper/quiet and ~/.disk-keeper/lock, which quiet.sh takes and gives back, also after an error.
# rows985.sh : #985 on iOS, counted instructions of the scripted scroll: proof of the instrument, control, comparison. One job on one boot, in `slot bench`. A refused start ends it: "not run".
G=/Volumes/SSD_2TB/.tmp/gate; K=$G/kit-985; E=$HOME/bn-evidence/issue-985; . /Volumes/SSD_2TB/.tmp/pr-477/env.sh; mkdir -p $E/run-logs; export MINUTE=1000000; export TMPDIR=$E/run-logs PYTHONDONTWRITEBYTECODE=1 SIM=$UDID
A=/Volumes/SSD_2TB/.tmp/711/r985/pair/pair3-base B=/Volumes/SSD_2TB/.tmp/711/r985/pair/pair3-head; [ "$(cat $A/commit) $(cat $B/commit)" = "b895e3a1d3077dc9ab86c48a38a9dfbcf0d2d78f c8c2ad986a065260e7b305f018059ddd0d7f7fad" ] || { echo "not the two builds of the pair"; exit 1; }
[ -s $E/rules-rows.md ] || { echo "the rules are not written"; exit 1; }; ! ls -d $E/rows-[0-9]* > /dev/null 2>&1 || { echo "rows exist: no second try without a word"; exit 1; }
python3 $K/settings.py $A $B scroll > $E/settings-rows.log 2>&1; r=$?; grep -E "DIFFER|SETTINGS|settings:|NOT" $E/settings-rows.log; [ $r = 0 ] || exit 1
trap 'xcrun simctl uninstall $UDID com.bakenative.bench 2>/dev/null; xcrun simctl shutdown $UDID 2>/dev/null' EXIT; xcrun simctl boot $UDID; xcrun simctl bootstatus $UDID > /dev/null || exit 1; sleep 15
raw=$E/diag-$(date +%H%M%S).jsonl
B0=$(bash $G/bootid.sh $UDID) || { echo "no boot identity: stopped"; exit 1; }; echo "boot of the simulator: $B0"
shown() { local b; b=$(bash $G/bootid.sh $UDID); [ "$b" = "$B0" ] || { echo "VOID: the simulator is on another boot (${b:-none}), numbers not read"; mv "$1" "$1.void"; exit 1; }; cat "$1"; }
ROW_NAME="#985 instrument" ROW_MINUTES=16 bash $G/quiet.sh "#985 instrument" 16 -- python3 $G/scrolldiag985.py $A $raw 8 > $E/diag.log 2>&1; r=$?; shown $E/diag.log; [ $r = 0 ] || { echo "the proof did not end: no #985 row runs"; exit 1; }
python3 $G/plan985.py $raw 8 | tee $E/plan.txt; r=${PIPESTATUS[0]}
if [ $r = 3 ]; then echo "counts decide: one start of each side, no time and no instructions judged"; for o in $A $B; do python3 $K/gate.py launch scroll $o > $E/counts-$(basename $o).log 2>&1 || { echo "$(basename $o) did not start:"; tail -4 $E/counts-$(basename $o).log | cut -c1-400; exit 1; }; sed "s/^/$(basename $o) /" $E/counts-$(basename $o).log | grep -E "GATE_LAYERS|GATE_SCROLL"; done; exit 3; fi
[ $r = 0 ] || { echo "no #985 row runs"; exit 1; }; n=$(sed -nE 's/^PAIRS ([0-9]+)$/\1/p' $E/plan.txt); [ "$n" -ge 12 ] && [ "$n" -le 24 ] || { echo "no number of pairs"; exit 1; }
# The command that waits for this job is ended 2 hours after it was queued (T0). A part that would not end before that does not start.
fits() { [ -z "$T0" ] || [ $(($(date +%s) + $2 * 60 + 600)) -lt $((T0 + 7200)) ] || { echo "$1 not started: about $2 min, but only $(((T0 + 7200 - $(date +%s)) / 60)) min left for this job"; exit 7; }; }
judged() { local b; b=$(bash $G/bootid.sh $UDID); [ "$b" = "$B0" ] || { echo "VOID: the simulator is on another boot (${b:-none}), numbers not read"; mv "$1-$2.log" "$1-$2.log.void"; exit 1; }; JUDGED='instr$' python3 $G/judged.py $K/gate.py scroll $2 $1 $1-$2.log; } # both verdicts, with and without the marked pairs, before any number
patient() { [ -z "$T0" ] || [ $(($(date +%s) + 2160 + $1 * 60)) -lt $((T0 + 7200)) ]; } # is there time to wait up to 35 minutes for the start just after a run of the cleaning job?
run() { local o i r; export CLEANWAIT=1; patient $((2 * $4 * 5 / 6 + 25)) || { CLEANWAIT=; echo "$1: no wait for the cleaning job, the time is short"; }; fits "$1" $(($4 * 5 / 6 + 5)); for i in 1 2; do for o in $A $2; do python3 $K/gate.py launch scroll $o >> $E/uncounted-$1.log 2>&1 || { echo "an uncounted start of $(basename $o) failed:"; tail -4 $E/uncounted-$1.log | cut -c1-400; return 1; }; done; done # two uncounted starts of each side
  ROW_NAME="#985 $1" ROW_MINUTES=$(($4 * 5 / 6 + 1)) bash $G/quiet.sh "#985 $1" $(($4 * 5 / 6 + 1)) -- python3 $G/between.py $K/gate.py scroll $1 $A $2 $3 $4 > $3-$1.log 2>&1; r=$?; judged $3 $1; j=$?; [ $r = 0 ] || return $r; return $j; } # <control|compare> <other build> <folder> <pairs>
sleep 10; run control $A $E/rows-$n $n || exit 1; python3 $G/pairs985.py control $E/rows-$n/scroll-control.json | tee $E/control.txt; [ ${PIPESTATUS[0]} = 0 ] || { echo "the control is not good: CANNOT ANSWER"; exit 1; }
echo "#985 pairs: $n, written $(date '+%F %H:%M'), before the head ran" | tee $E/rows-pairs.txt; sleep 10
run compare $B $E/rows-$n $n; r=$?; python3 $G/pairs985.py layers $E/rows-$n/scroll-control.jsonl $E/rows-$n/scroll-compare.jsonl | tee $E/layers.txt; exit $r
