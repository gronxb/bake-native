#!/bin/bash
# slot bench -- bash dryrow.sh : the try of the real look, before any row counts. #985's kit, the base against itself, 6 pairs, on the simulator of the rows. Shows only what the looks and the marks say; the times are deleted unread.
[ -e /Volumes/SSD_2TB/.tmp/gate/godry ] || { echo "dry run: no word yet"; exit 75; }
G=/Volumes/SSD_2TB/.tmp/gate; K=$G/kit-985; . /Volumes/SSD_2TB/.tmp/pr-477/env.sh; R=$G/tmp/dryrow-$(date +%H%M%S); export TMPDIR=$G/tmp PYTHONDONTWRITEBYTECODE=1 SIM=$UDID MINUTE=1000000 CLEANWAIT=; A=$G/out/l-base
trap 'xcrun simctl uninstall $UDID com.bakenative.bench 2>/dev/null; xcrun simctl shutdown $UDID 2>/dev/null' EXIT; xcrun simctl boot $UDID; xcrun simctl bootstatus $UDID > /dev/null || exit 1; sleep 15
for i in 1 2; do python3 $K/gate.py launch scroll $A > $R.uncounted 2>&1 || { echo "an uncounted start failed:"; tail -3 $R.uncounted | cut -c1-300; exit 1; }; done; rm -f "$R.uncounted"
ROW_NAME="dry run" ROW_MINUTES=6 bash $G/quiet.sh "dry run, nothing counts" 6 -- python3 $G/between.py $K/gate.py scroll control $A $A $R 6 > $R.log 2>&1; r=$?
sed '/^== scroll control/,$d' $R.log | grep -vE "GATE_|instr|mainCpu"; echo "exit $r"; rm -rf "$R" "$R.log"
cat $R-control-between.log; cat $R-control-marks.json; echo
python3 - $R-control-beside.json <<'P'
import collections, json, sys
s = json.load(open(sys.argv[1])); c = collections.Counter((o.get("process") or "lane " + o["lane"], "listed" if o.get("listed") else "LOAD" if o.get("load") else "marks") for f in s["looks"] for o in f)
print(len(s["looks"]), "looks;", *(f"{n}x {k[0]} ({k[1]})" for k, n in c.most_common()), sep="\n  ")
P
