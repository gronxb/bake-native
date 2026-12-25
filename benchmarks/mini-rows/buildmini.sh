#!/bin/bash
# buildmini.sh : the programs of #1028 and the web apps of #1019, from keep/mini-bench. In `slot heavy`. Trials only, measures nothing; shown.py hides their values before a log is written.
P=/Volumes/SSD_2TB/.tmp; K=$(cat $P/gate/kit1028); . $P/pr-477/env.sh; unset CARGO_TARGET_DIR; export TMPDIR=$P/gate/tmp NX_DAEMON=false
git -C $P/mini/co grep -qiF "$(basename "$(cat $HOME/.bench-host/cleaning-log)")" $K -- bench-mini && { echo "NOT RUN: the kit $K still looks at the log of the owner's cleaning job"; exit 1; }
cd $P/mini/co && [ -z "$(git status --porcelain)" ] && git checkout -q --detach $K || exit 1
cp $P/mini/host-processes.txt bench-mini/host-processes.txt
for x in 1028:build-reading-order.sh 1019:build-list-order.sh; do n=${x%%:*} E=$HOME/bn-evidence/issue-${x%%:*}; mkdir -p $E; rm -rf $P/mini/$n
  zsh bench-mini/${x#*:} $P/mini/$n 2>&1 | python3 $P/gate/shown.py > $E/build.log; r=${PIPESTATUS[0]}; echo "== #$n build exit $r $(date +%H:%M)"; grep -vE "Compiling|Progress|Finished|^ *$" $E/build.log | tail -$([ $n = 1028 ] && echo 30 || echo 60) | cut -c1-260
  if [ $n = 1028 ] && [ $r = 0 ]; then echo "disk: $(du -sh $P/mini/1028 | cut -f1) kept, free $(df -g $P | awk 'NR==2{print $4}') GB"
    for i in 1 2 3; do s=$(perl -MTime::HiRes=time -e 'printf "%.2f",time'); node bench-mini/reading-order.mjs $P/mini/1028 --try 2>&1 | python3 $P/gate/shown.py trial > $E/try-$i.log; q=${PIPESTATUS[0]}; echo "trial round $i: exit $q, $(perl -MTime::HiRes=time -e "printf '%.1f',time-$s") s with the start of node"; done; fi; done
git status --porcelain | head -5; git rev-parse HEAD
