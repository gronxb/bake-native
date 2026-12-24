# then #731's onlayout file on both apps. rest: 34 files on #731's app. main: the named files on main's app.
export PATH=$HOME/.cargo/bin:$PATH; B=$WORK; L=$B/logs; D=$SIMULATOR; I=com.bakenative.examples.brownfield; cd $B/main || exit 1
BASE=92030e160d2e6d84f39b444369366f6638b4d12c; PR=$(cat $B/head-m92)
M=tests/e2e/.out/ios-build/Build/Products/Debug-iphonesimulator/iOSBrownfield.app
free=$(df -g $B | awk 'NR==2{print $4}'); echo "free: $free GiB"; [ "$free" -ge 60 ] || { echo "below 60 GiB, stop"; exit 1; }
at() { git checkout -q -- . && git checkout -q --detach $1 && [ "$(git rev-parse HEAD)" = $1 ] || { echo "cannot check out $1"; exit 1; }; }
K="defaults read com.apple.keyboard.preferences AutomaticMinimizationEnabled"
kbd_on() { old=$(xcrun simctl spawn $D $K 2>/dev/null); echo "AutomaticMinimizationEnabled was ${old:-not set}"; xcrun simctl spawn $D defaults write com.apple.keyboard.preferences AutomaticMinimizationEnabled -bool NO; echo "now $(xcrun simctl spawn $D $K)"; }
kbd_back() { if [ -n "$old" ]; then xcrun simctl spawn $D defaults write com.apple.keyboard.preferences AutomaticMinimizationEnabled -bool $([ "$old" = 1 ] && echo YES || echo NO); else xcrun simctl spawn $D defaults delete com.apple.keyboard.preferences AutomaticMinimizationEnabled; fi; echo "put back to $(xcrun simctl spawn $D $K 2>&1 | tail -1)"; }
