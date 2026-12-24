#!/bin/bash
# gatecheck.sh check|build|smoke [core|ios|start|scroll|android ...]
# Do the gate programs of one side build and start? Prints row counts and exit codes, never a time. Makes no worktree.
# SIDE=old (default): pr-498/base at 31b367050. SIDE=new COMMIT=<sha of main>: pr-472/main, which must already be at that commit.
# Run build in `slot heavy`, smoke in `slot heavy,ios`.
# android only builds: the release APK for scroll.sh, copied to <out>/android.apk. It is never built unasked, and no device is used.
# GATE_ROOT is the folder with the checkouts, GATE_ENV the file with this machine's PATH and simulator.
set -u
P=${GATE_ROOT:-/Volumes/SSD_2TB/.tmp}; T=$P/gate; K=${KIT:-$P/gate-bench/benchmarks/gate}; E=${GATE_LOGS:-$HOME/bn-evidence/gate}; kit=1eae312b67de3bad7e7f8ac74f56d6b40d869160
. "${GATE_ENV:-$P/pr-477/env.sh}"; unset CARGO_TARGET_DIR XCODE_XCCONFIG_FILE BAKE_HERMES_ARTIFACTS BAKE_RUST_SLICES
case ${SIDE:-old} in
old) d=$P/pr-498/base; want=31b3670504560800c4dc2810bbed1024900addd5 ;;
new) d=$P/pr-472/main; want=${COMMIT:?} ;;
*) echo "SIDE is old or new"; exit 2 ;;
esac
s=${SIDE:-old}; out=${OUT:-$T/out/$s}; mkdir -p $T/tmp $out $E; export TMPDIR=$T/tmp PYTHONDONTWRITEBYTECODE=1
what=${1:-}; shift; kinds=${*:-core ios start scroll}; bad=0
state() { # the checkout is the wanted commit, clean, and has what build.sh needs
  local n=0
  [ "$(git -C $d rev-parse HEAD)" = $want ] || { echo "gate $s: $d is not at $want"; n=1; }
  [ -z "$(git -C $d status --porcelain)" ] || { echo "gate $s: $d has changes"; n=1; }
  [ "$(git -C $P/gate-bench rev-parse HEAD)" = $kit ] && [ -z "$(git -C $P/gate-bench status --porcelain)" ] || { echo "gate: the kit is not $kit"; n=1; }
  for f in node_modules packages/cli/dist/bake.js native/hermes/artifacts/bin/hermesc native/hermes/artifacts/hermesvm.xcframework; do [ -e $d/$f ] || { echo "gate $s: $f is missing"; n=1; }; done
  case " $kinds " in *' android '*) # else make.ts stops only after it has built all pages
    for f in libhermesvm.so libbakehermes.so libc++_shared.so; do [ -e $d/native/hermes/artifacts/android/arm64-v8a/$f ] || { echo "gate $s: android/arm64-v8a/$f is missing"; n=1; }; done ;;
  esac
  return $n
}
android() { # the release app with one page, react/coin-list: on the old side another page (pretext) does not build. And what scroll.sh asks of an APK
  local dir=$d/examples/android-brownfield apk name=$out/android.apk c
  rm -rf "$dir/app/build/outputs/apk/release" "$dir/build/react" "$dir/build/octane" "$name" || return 1 # so that an older APK cannot be taken for this one, also when this build fails
  (cd $d && GRADLE_OPTS="${GRADLE_OPTS:-} -Dorg.gradle.daemon=false" node examples/android-brownfield/make.ts --no-run --abis arm64-v8a --only coin-list) || return 1
  apk=$(ls "$dir"/app/build/outputs/apk/release/*.apk) && [ "$(echo "$apk" | wc -l)" -eq 1 ] || { echo "error: not one APK: $apk"; return 1; }
  c=$(unzip -p "$apk" assets/react/build.json | sed -nE 's/^\{"commit":"([^"]+)"\}.*/\1/p')
  [ -n "$c" ] && [ "$(git -C $d rev-parse --verify --quiet "$c^{commit}")" = $want ] || { echo "error: the APK says commit \"$c\", wanted $want"; return 1; }
  unzip -Z1 "$apk" | grep -qx assets/react/coin-list/app.hbc || { echo "error: the APK has no page react/coin-list"; return 1; }
  cp "$apk" "$name" || return 1
  echo "APK sha256=$(shasum -a 256 "$name" | cut -d ' ' -f 1) commit=$want" \
    "abi=$(unzip -Z1 "$name" | sed -nE 's#^lib/([^/]+)/.*#\1#p' | sort -u | paste -sd, -)" \
    "bytecode=$(unzip -p "$name" assets/react/coin-list/app.hbc | od -An -tu4 -j8 -N4 | tr -d ' ')"
}
case $what in
check) state; bad=$?; echo "gate check $s exit $bad" ;;
build)
  state || exit 1
  for k in $kinds; do
    if [ $k = android ]; then android > $E/build-$s-$k.log 2>&1; else /bin/bash $K/build.sh $d $out $k > $E/build-$s-$k.log 2>&1; fi
    r=$?; echo "gate build $s $k exit $r"; [ $k != android ] || grep '^APK ' $E/build-$s-$k.log
    [ $r = 0 ] || { bad=1; grep -E "error[:[]|Error" $E/build-$s-$k.log | sort -u | head -6 | cut -c1-300; tail -4 $E/build-$s-$k.log | cut -c1-300; }
    state || { bad=1; break; }
  done ;;
smoke)
  case " $kinds " in *' android '*) echo "gate: android is only built here, scroll.sh starts it"; exit 2 ;; esac
  for k in $kinds; do [ $k = core ] && l="scale perf" || l=$k
    [ $k = core ] || [ -n "${NOSIM:-}" ] || { xcrun simctl boot $UDID 2>/dev/null; xcrun simctl bootstatus $UDID > /dev/null || { echo "gate: no simulator"; exit 1; }; }
    for g in $l; do SIM=$UDID python3 -I - $K/gate.py $g $out $E/smoke-$s-$g.log <<'Y' || bad=1
import importlib.util as u, subprocess, sys
sys.dont_write_bytecode = True
path, kind, out, log = sys.argv[1:]
spec = u.spec_from_file_location('g', path); g = u.module_from_spec(spec); spec.loader.exec_module(g)
want = {'scale': 15, 'perf': 5, 'ios': 3, 'start': 4, 'scroll': 3}[kind]
try:
    x = subprocess.run(g.command(kind, out), capture_output=True, text=True, timeout=600); code, text = x.returncode, x.stdout + x.stderr
except Exception as e:
    code, text = 'none', repr(e)
open(log, 'w').write(text)
rows = g.parse(kind, text); refused = [r for r, v in rows.items() if v is None]
print(f'gate smoke {kind}: exit {code}, rows {len(rows)} of {want}, refused {refused or "none"}')
ok = code == 0 and len(rows) == want and not refused
if not ok: print(f'  see {log}')
sys.exit(not ok)
Y
    done; done
  [ -n "${NOSIM:-}" ] || xcrun simctl shutdown $UDID 2>/dev/null ;;
*) sed -n 2,7p "$0"; exit 2 ;;
esac
echo "gate $what $s done, exit $bad"; exit $bad
