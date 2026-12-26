#!/bin/bash
# #736, every Mac row at one final head. Start only when 80dc says the mini is free.
#   run.sh all <head, 40 digits> <merge base with main, 40 digits>     #969's red test: run.sh 969 <head> <base>
#   run.sh bench <head> <base>: only on COORD's word. CASES=ACD (Audit).
#   After-run list, each on its own: run.sh uikit27 | pictures | ios18 (U18=<UDID of an iOS 18.1 simulator leased from the home farm>)
# Cheap rows first. A row that is red stops the script, so the long bench never runs on a head that changes again.
P=$1; H=$2; B=$3
D=/Volumes/SSD_2TB/.tmp/736-rerun; M=/Volumes/SSD_2TB/.tmp/541-mini; S=~/.bake-slots/slot; PB=/Volumes/SSD_2TB/.tmp/pr-736
R=/Volumes/SSD_2TB/.t3/worktrees/bake-native/t3-621e10d0-944f0066c44ce58a
E=~/bn-evidence/pr-736/${H:0:9}-2; RED=110ca4ec5; U26=10AB9405-035A-4243-8D85-154B641AA009; U27=E9E906B7-C0A8-4637-B306-C830718DCF20
SKIP="--skip=desktop_e2e_ime_korean_composition_cursor_selection_and_clipboard --skip=gpui_builtin_modules_and_svg_chart_scene_records --skip=gpui_clipboard_json_decoding_and_svg_current_color_raster"
[ ${#H} = 40 ] && [ ${#B} = 40 ] || { echo "two full SHAs wanted"; exit 2; }
mkdir -p "$E"; cd $R || exit 1; export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:$PATH"; unset CARGO_TARGET_DIR; export NX_DAEMON=false # no server stays behind
for v in $(env | grep -oE '^(Malloc|NSZombie|NSDebug|OBJC_|DYLD_|SIMCTL_CHILD_|LIBDISPATCH|OS_ACTIVITY)[A-Za-z_]*'); do unset $v; done # clean, also for the core rows, which start from this shell
stop() { echo "STOP: $*"; exit 1; }
at() { [ -z "$(git status --porcelain)" ] || { git status --short | head; stop "the checkout has changes"; }; git switch -q --detach $1 || stop "no $1"; }
cargo_row() { n=$1; shift; cargo test --no-fail-fast --manifest-path native/rust/Cargo.toml "$@" > "$E/$n.log" 2>&1; x=$?
  grep -E "\.\.\. FAILED|^FAIL " "$E/$n.log"; grep -A12 -E "^error(\[|:)" "$E/$n.log" | head -40; awk -v n=$n -v x=$x '/^test result/{s+=$4;f+=$6}/^ok  /{o++}END{print "== " n ": " s " passed, " f " failed, " o+0 " own lines ok, exit " x}' "$E/$n.log"; return $x; }
# "ran / listed": every test that cargo lists with the same features has a result (passed, failed or ignored).
listed() { n=$1; shift; cargo test --no-fail-fast --manifest-path native/rust/Cargo.toml "$@" -- --list > "$E/$n.list" 2>&1 || { echo "== $n: --list failed"; return 1; }
  l=$(grep -cE ': test$' "$E/$n.list"); a=$(awk '/^test result/{s+=$4+$6;i+=$8}END{print s+0, i+0}' "$E/$n.log"); set -- $a; echo "== $n: ran $1 / listed $l, ignored $2"; [ $(($1 + $2)) = $l ]; }
kit_build() { bash $M/build.sh "$E/$1"; }
with_sim() { u=$1; shift; xcrun simctl list devices | grep $u | grep -q Shutdown || stop "simulator $u is in use"
  xcrun simctl boot $u && xcrun simctl bootstatus $u -b > /dev/null || stop "simulator $u does not start"; "$@"; x=$?; xcrun simctl shutdown $u; return $x; }
# The unit rows start xctest without the scheme. CloseCrashTests asserts its MallocScribble. No time is measured here.
kit() { SIMCTL_CHILD_MallocScribble=1 MAXERR=30 bash $M/test-own.sh "$E/$1.log" $2 "$3" | tee "$E/$1.txt"; grep -q "^exit 0" "$E/$1.txt" && grep -qE "Executed [1-9][0-9]* tests?, with 0 failures" "$E/$1.txt"; }

template() { # The iOS app template against the kit just built. `bake` writes the two functions at the end into each app.
  T=$D/template; rm -rf $T; mkdir -p $T; cp packages/create-bake-app/templates/base/ios/App/App.swift packages/create-bake-app/templates/base/ios/App/Performance/*.swift $T/
  sed -i '' 's/__IOS_EDGE_TO_EDGE__/    rootView.ignoresSafeArea = true/' $T/App.swift
  printf 'import BakeNativeKit\n@MainActor func registerBakeViews() {}\n@MainActor func bakeRegistryModules() -> [BakeNativeModule] { [] }\n' > $T/Generated.swift
  for flags in "" "-D DEBUG"; do xcrun -sdk iphonesimulator swiftc -typecheck -swift-version 5 $flags -target arm64-apple-ios16.0-simulator -module-name TemplateApp -module-cache-path $D/module-cache \
    -I $M/dd/Build/Products/Debug-iphonesimulator -Xcc -fmodule-map-file=$R/native/rust/apple/Sources/CBakeNativeRust/include/module.modulemap $T/*.swift > "$E/template.log" 2>&1 || { grep -A3 "error:" "$E/template.log" | head -30; return 1; }; done; echo "== app template: compiles, release and debug"; }
tests() { # heavy: compile and the Rust tests at the head
  [ "$(df -g . | awk 'NR==2{print $4}')" -ge 110 ] || stop "below 110 GiB free"
  at $H; r=0; kit_build kit-head || stop "UIKit tests do not compile"
  template || stop "the app template does not compile"
  cargo_row rust-core -p bake-core --features url-ffi || r=1; listed rust-core -p bake-core --features url-ffi || r=1; cargo_row rust-abi -p bake-abi || r=1; cargo_row rust-gpui -p bake-host-gpui -- $SKIP || r=1; return $r; }
kit26() { kit kit-26.4 $U26 All; }; kit27() { kit kit-27.2 $U27 All; }
uikit() { with_sim $U26 kit26; } # heavy,ios
kitbuild() { at $H; kit_build kit-head || stop "UIKit tests do not compile"; }
uikit27() { with_sim $U27 kit27; } # heavy,ios
ios18() { [ -n "$U18" ] || stop "U18=<UDID> of a leased iOS 18.1 simulator wanted"; SIMCTL_CHILD_MallocScribble=1 MAXERR=30 bash $M/test.sh "$E/kit-18.1.log" $U18 All | tee "$E/kit-18.1.txt"; grep -q '^exit 0' "$E/kit-18.1.txt"; } # heavy,ios
redbuild() { at $RED; kit_build kit-red || stop "the red commit does not compile: no proof"
  cargo_row rust-red -p bake-core --test page_appearance && stop "page_appearance is green on the red commit"; return 0; }
redkit() { kit kit-red $U26 PageLookCallTests,PushedPageTests,RootBackgroundTests && stop "all green on the red commit"; return 0; }
red() { with_sim $U26 redkit; } # heavy,ios
appbuild() { # heavy: the E2E app at the head
  at $H; sh tools/build-rust-apple.sh > "$E/rust-app.log" 2>&1 || stop "Rust for the app"
  { pnpm install --prefer-offline --frozen-lockfile && pnpm build && node tests/e2e/prepare.ts ios; } > "$E/app.log" 2>&1 || { tail -20 "$E/app.log"; stop "E2E app"; }
  TMPDIR=$D/vt; export TMPDIR; mkdir -p $TMPDIR; pnpm exec vitest run packages/create-bake-app/test/create.test.ts > "$E/create.log" 2>&1; x=$?; grep -E "FAIL|Test Files|  Tests " "$E/create.log" | head -20; [ $x = 0 ] || stop "create-bake-app tests"
  git checkout -q -- examples/ios-brownfield/iOSBrownfield.xcodeproj/project.pbxproj; }
picbuild() { at $H; KINDS=host OUT=$M/pics/out bash $M/pics/build.sh || stop "picture app"; } # heavy
bars() { # E2E without retries
  l=$(plutil -extract AppleLanguages.0 raw ~/Library/Developer/CoreSimulator/Devices/$U26/data/Library/Preferences/.GlobalPreferences.plist); case $l in en*) ;; *) stop "simulator language $l";; esac
  xcrun simctl spawn $U26 defaults write com.apple.keyboard.preferences AutomaticMinimizationEnabled -bool NO
  A=tests/e2e/.out/ios-build/Build/Products/Debug-iphonesimulator/iOSBrownfield.app; I=com.bakenative.examples.brownfield
  xcrun simctl uninstall $U26 $I 2>/dev/null; xcrun simctl install $U26 $A || stop "install"
  [ "$(shasum < "$(xcrun simctl get_app_container $U26 $I app)/iOSBrownfield.debug.dylib")" = "$(shasum < $A/iOSBrownfield.debug.dylib)" ] || stop "another app is installed"
  E2E_IOS_DEVICE=$U26 pnpm e2e:ios scenarios/navigation platform/navigation scenarios/router platform/router platform/safe-area scenarios/catalog/interactions.e2e.ts platform/catalog/held-press.e2e.ts \
    --retries 0 --reporter list --output .e2e/736 > "$E/e2e.log" 2>&1; x=$?
  sed 's/\x1b\[[0-9;]*m//g' "$E/e2e.log" | grep -E "^ +[✓×] |Test Files|  Tests |Duration|NO_TESTS" | cut -c1-200; echo "== e2e exit $x"; return $x; }
pics() { # status bar, header and sheets over light and dark pages
  sed "s#--set \$HOME/.simlock/devices/ios##" $M/pics/shoot-final.sh > $D/shoot.sh; bash $D/shoot.sh $U26 "$E/pictures"; xcrun simctl ui $U26 appearance light; return 0; }
pictures() { with_sim $U26 pics; } # heavy,ios
e2e() { with_sim $U26 bars; } # heavy,ios
benchbuild() { bash $PB/page/build.sh b $B && bash $PB/page/build.sh h $H && bash $PB/kit/build.sh; } # heavy
CASES=${CASES:-ACD} # the variants Audit approved
benchtry() { UDID=$U26 HEADSHA=$H python3 -I $D/page.py try $CASES; }; benchtry_() { shared; with_sim $U26 benchtry; } # heavy,ios
OWN=f7994ea38e3aeb83d0cdfb89791d68484e000f24 # keep/own-processes-check, shared by all timed rows of this Mac
own() { # directly before the first pair of each timed part: stops when a process of ours runs that is not on the list
  git show $OWN:benchmarks/host-check/own.py > $D/own.py && [ -s $D/own.py ] || stop "the shared process check is missing"
  /usr/bin/python3 $D/own.py "$@" || stop "nothing measured in this part"; }
ALARM=b962e9201204a173bf8a8a751ead2b8e2c5e7af2 # keep/980-kit-2: what runs beside a pair, the standing services that mark nothing, and the verdict twice
CLEANED=fdabec19aaa4e1575b3588724964b9e798ee7da3 # shared too: when the owner's cleaning job last wrote its log, and nothing else of it
shared() { git show $CLEANED:benchmarks/host-check/cleaned.py > $D/cleaned.py && [ -s $D/cleaned.py ] || stop "the shared cleaned.py is missing"
  [ -s "$LANES" ] && [ -s "$HOSTLIST" ] || stop "LANES and HOSTLIST wanted: the local lists of lanes and of known programs"; export LANES # they stay on this Mac
  mkdir -p $D/beside; for f in beside.mjs host-processes.mjs standing.mjs; do git show $ALARM:benchmarks/text-mount/$f > $D/beside/$f && [ -s $D/beside/$f ] || stop "the shared $f is missing"; done
  git show $ALARM:benchmarks/text-mount/twice.py > $D/twice.py && [ -s $D/twice.py ] || stop "the shared twice.py is missing"; cp "$HOSTLIST" $D/beside/host-processes.txt; }
window() { python3 -I $D/cleaned.py wait $(($2 + 4)) # 4: quiet Mac, start of the simulator
  quiet_on "#736 bench, $1" $2 || stop "somebody else holds the quiet file"; }
variant() { # <try|bench|more> <variant>: control and comparison in turns, one boot of the simulator, one quiet window
  f="$E/page/raw-$2$([ $1 = more ] && echo -more).jsonl"; [ ! -e "$f" ] || { echo "variant $2: $(basename "$f") exists, not measured again; the verdict judges it as it is"; return 0; }
  window "variant $2, $1" 19; xcrun simctl boot $U26; xcrun simctl bootstatus $U26 -b > /dev/null || stop "simulator $U26 does not start"; sleep 20
  own --sim $U26; python3 -I $D/page.py $1 $2; x=$?; xcrun simctl shutdown $U26; return $x; }
alone() { # slot bench, before `bench`: the watcher for 14 minutes on the booted simulator, no page and no core row. Exit 4: above 10 % marked, to Audit
  shared; . $D/quiet.sh; trap 'quiet_off; xcrun simctl shutdown $U26 2>/dev/null' EXIT; export UDID=$U26 HEADSHA=$H
  shasum -a 256 "$HOSTLIST" | cut -d" " -f1 >> "$E/list-of-programs.sha256"
  window "the watcher alone" 16; xcrun simctl boot $U26; xcrun simctl bootstatus $U26 -b > /dev/null || stop "simulator $U26 does not start"; sleep 20
  own --sim $U26; python3 -I $D/alone.py; return $?; }
bench() { # slot bench: the core rows, then each variant in a window of its own, a pause between them
  shared; . $D/quiet.sh; trap 'quiet_off; xcrun simctl shutdown $U26 2>/dev/null' EXIT; export UDID=$U26 HEADSHA=$H; r=0
  shasum -a 256 "$HOSTLIST" | cut -d" " -f1 >> "$E/list-of-programs.sha256"
  python3 -I $D/judge.py complete core; x=$?; [ $x != 1 ] || stop "the judging broke"; [ $x = 0 ] || { window "core rows" 5; own; python3 -I $D/core.py || stop "core rows"; } # kept after a stop only with the complete control and comparison
  for c in $(echo $CASES | fold -w1); do quiet_pause; variant bench $c || r=1; done
  quiet_off; python3 -I $D/judge.py verdict $CASES | tee "$E/page/verdict.txt"; [ ${PIPESTATUS[0]} != 1 ] || stop "the judging broke, no verdict"; [ $r = 0 ] || echo "some runs were bad, see above"; return 0; }
more() { # slot bench, only after NOT DECIDED, once for each variant in CASES
  shared; . $D/quiet.sh; trap 'quiet_off; xcrun simctl shutdown $U26 2>/dev/null' EXIT; export UDID=$U26 HEADSHA=$H; first=1
  for c in $(echo $CASES | fold -w1); do python3 -I $D/judge.py open $c; x=$?; [ $x != 1 ] || stop "the judging broke"; [ $x = 0 ] || { echo "variant $c: no further pairs, only after NOT DECIDED and once"; continue; }; [ -n "$first" ] || quiet_pause; first=; variant more $c || echo "variant $c: not run or some runs were bad"; done
  quiet_off; python3 -I $D/judge.py verdict $CASES | tee "$E/page/verdict-more.txt"; [ ${PIPESTATUS[0]} != 1 ] || stop "the judging broke, no verdict"; return 0; }
r969build() { at $H; git cherry-pick -n 189616c7e || { git reset -q --hard; stop "#969's test does not apply"; }
  kit_build kit-969; x=$?; git reset -q --hard; [ $x = 0 ] || stop "#969's test does not compile"; }
r969run() { kit kit-969-red $U26 PageAppearanceTests/testADarkPageKeepsTheFontsOfTheBar && echo "GREEN: no proof for #969"; return 0; }
r969() { with_sim $U26 r969run; }

row() { slots=$1; shift; echo "---- $1 $(date +%T)"; $S $slots -- "$D/run.sh" "do:$1" $H $B || { echo "STOPPED at $1 $(date +%T)"; git -C $R switch -q $BACK; exit 1; }; }
fin() { git switch -q $BACK; echo "$1 DONE $(date +%T)"; }
BACK=$(git rev-parse --abbrev-ref HEAD) # the branch the worktree goes back to
case $P in
  do:*) ${P#do:};;
  all) row heavy tests; row heavy,ios uikit; row heavy redbuild; row heavy,ios red; row heavy appbuild; row heavy,ios e2e; fin ALL;;
  bench) row heavy benchbuild; row heavy,ios benchtry_; row bench bench; fin BENCH;;
  more) row bench more; fin MORE;; # on COORD's word
  uikit27) row heavy kitbuild; row heavy,ios uikit27; fin UIKIT27;;
  pictures) row heavy picbuild; row heavy,ios pictures; fin PICTURES;;
  ios18) row heavy kitbuild; row heavy,ios ios18; fin IOS18;;
  969) row heavy r969build; row heavy,ios r969; fin 969;;
  *) echo "all, 969, bench, uikit27, pictures or ios18"; exit 2;;
esac
