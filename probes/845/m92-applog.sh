#!/bin/bash
# m92-applog.sh: main dbb46bef6 with log lines in the keyboard code; smooth-scroll 8 runs = 16 results (fixed before the start), keyboard shown, retries 0.
source $WORK/kb/helpers.sh; type kbd_on kbd_back at > /dev/null || exit 1
rm -f native/uikit-tests/KeyboardMotion*.swift; at dbb46bef608055f76893801c04b43504809b49f8; cp $B/kb/Logged.swift native/uikit/Sources/BakeRootKeyboardAvoidance.swift; uptime
A=$B/ios/brownfield-m92-log.app
[ -d $A ] || { { pnpm install --prefer-offline --frozen-lockfile && pnpm build && node tests/e2e/prepare.ts ios; } > $L/m92-build-log.log 2>&1 || { echo "build failed"; tail -20 $L/m92-build-log.log; exit 1; }; cp -R $M $A; }
strings $A/iOSBrownfield.debug.dylib | grep -c KBLOG
O=$WORK/smooth-scroll-log; mkdir -p $O; export AGENT_TMP=$O
xcrun simctl shutdown $D 2>/dev/null; xcrun simctl bootstatus $D -b > /dev/null; sleep 5; kbd_on
xcrun simctl uninstall $D $I; xcrun simctl install $D $A
xcrun simctl spawn $D log stream --style compact --predicate 'eventMessage CONTAINS "KBLOG"' > $O/kblog.txt 2>&1 & LP=$!
for n in 1 2 3 4 5 6 7 8; do T=$L/m92-applog-$n.log; echo "RUN $n" >> $O/kblog.txt
  E2E_IOS_DEVICE=$D pnpm e2e:ios platform/keyboard/smooth-scroll.e2e.ts --retries 0 --output .e2e/m92-applog-$n > $T 2>&1
  sed 's/\x1b\[[0-9;]*m//g' $T | awk -v h="run $n" '/^\} \[/{s=$0;c=gsub(/null/,"",s);k=k" nulls="c} /^ +[✓×] \|ios\| .* > keyboard.*s$/{r=r" "$1} END{print h, r, k}'; cp $T $O/; done
kill $LP; kbd_back; uptime; xcrun simctl shutdown $D; git checkout -q -- .; grep -c KBLOG $O/kblog.txt
