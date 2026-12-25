#!/bin/bash
# slot bench -- bash trykit.sh : the try of the real look with the kit of #1028 and #1019. A thrown-away copy, a short part, no number is shown, all results are deleted unread. shown.py hides every value and verdict before the log is written.
# Changed in the copy only: a part starts no group after 30 s (not 13 min), and no wait for the cleaning job. It ends once normally and once with Ctrl-C, and looks for ~/.merge-keeper/quiet after each.
P=/Volumes/SSD_2TB/.tmp; G=$P/gate; M=${M:-$P/mini}; QF=${HOLD_MERGES:-$HOME/.merge-keeper/quiet}; . $P/pr-477/env.sh; unset SIM; export TMPDIR=$G/tmp; LIST=$HOME/.bench-host/lanes.txt
[ "$(git -C $M/co rev-parse HEAD)" = "${KIT:-$(cat $G/kit1028)}" ] && [ -s $M/co/bench-mini/host-processes.txt ] || { echo "NOT RUN: the kit is not built at its commit"; exit 1; }
[ ! -e $QF ] || { echo "NOT RUN: the quiet file is there and not ours"; exit 3; }
T=$(mktemp -d $G/tmp/trykit.XXXXXX) || exit 1; trap 'rm -rf "${T:?}"' EXIT; bad=0
cp -R $M/co/bench-mini $T/bench-mini; for f in before after mark; do cp $M/1028/$f $T/$f; done
sed -i '' 's/const PART_MS = 13 \* 60_000;/const PART_MS = 30_000;/' $T/bench-mini/reading-order.mjs; sed -i '' '/cleaned.py wait/d' $T/bench-mini/run-reading-order.sh
grep -q 'PART_MS = 30_000' $T/bench-mini/reading-order.mjs && ! grep -q 'cleaned.py wait 17' $T/bench-mini/run-reading-order.sh || { echo "NOT RUN: the copy could not be changed"; exit 1; }
gone() { if [ ! -e $QF ]; then echo "$1: the quiet file is gone"; else bad=1; echo "$1: THE QUIET FILE IS STILL THERE"; grep -q "(bench-mini" $QF && rm -f $QF && echo "  it was this script's own, removed"; fi; }
said() { grep -E "NOT STARTED|not on the list|QUIET|OWN PROCESSES|STOPPED|Error|error" $1 | cut -c1-220; }
found() { node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1]));const c={};for(const {mark,found} of s.seen){if(mark)c["cleaning job"]=(c["cleaning job"]??0)+1;for(const o of found){const k=(o.process??"lane "+o.lane)+(o.load?" LOAD":o.listed?" listed":" marks");c[k]=(c[k]??0)+1}}console.log(`${s.rounds.length} pairs, ${s.seen.length} looks:`,JSON.stringify(c))' $T/mark-parts.json; } # names only, no number
held() { for i in $(seq 900); do [ -e $QF ] && return 0; kill -0 $1 2>/dev/null || return 1; sleep 1; done; return 1; }
set -m
echo "== 1. normal end"; zsh $T/bench-mini/run-reading-order.sh $T $LIST > >(python3 $G/shown.py trial > $T/log) 2>&1 & p=$!; held $p && echo "quiet file: $(cat $QF)"; wait $p; r=$?; echo "exit $r (5 = a part is done)"; [ $r = 5 ] || bad=1; sleep 1; said $T/log; gone "after the normal end"; [ -e $T/mark-parts.json ] && found
rm -f "$T/mark-parts.json"
echo "== 2. Ctrl-C while it measures"; zsh $T/bench-mini/run-reading-order.sh $T $LIST > >(python3 $G/shown.py trial > $T/log) 2>&1 & p=$!; held $p; for i in $(seq 300); do grep -q "^machine:" $T/log && break; kill -0 $p 2>/dev/null || break; sleep 1; done; sleep 5
[ -e $QF ] && echo "quiet file is held" || { bad=1; echo "it was not measuring:"; said $T/log; }; kill -INT -- -$p; wait $p; echo "exit $? (130 = Ctrl-C)"; sleep 1; gone "after Ctrl-C"; pgrep -g $p > /dev/null && { bad=1; echo "STILL RUNNING: a program of the part"; } || echo "nothing of it runs on"
set +m
echo "== 3. #1019, --try of reorder and scrollend"; mkdir $T/save; cd $M/co && node tests/e2e/list-order/time.ts --apps $M/1019/apps --save $T/save --only reorder,scrollend --try --lanes $LIST 2>&1 | python3 $G/shown.py trial > $T/log; r=${PIPESTATUS[0]}; echo "exit $r"; [ $r = 0 ] || { bad=1; tail -3 $T/log | cut -c1-300; }
grep -oE "(LOAD OF OURS|SOMETHING RAN|NOT KNOWN|nothing of ours was seen|new processes of known programs|VOID|CANNOT ANSWER)[^;]*|^  \{.*\"(process|lane)\".*" $T/log | sort | uniq -c | cut -c1-260; ls $T/save | xargs echo "saved and deleted unread:"
[ -z "$(git status --porcelain)" ] || { bad=1; echo "the checkout is not clean"; }; [ $bad = 0 ] && echo "TRY OK" || echo "TRY NOT OK"; exit $bad
