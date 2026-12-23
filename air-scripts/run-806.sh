#!/bin/sh
# #806. Run in the root of a clean checkout of the commit in README.md: run-806.sh zero|ios|macos
set -u; : "${OUT:?folder for logs and pictures}"; mkdir -p "$OUT"; app=com.bakenative.examples.brownfield
want=efbbc3f492c04978d216aa55455d9ac169ea551d; [ "$(git rev-parse HEAD)" = $want ] || { echo "wrong commit"; exit 1; }
test_file=scenarios/disabled-styles/disabled-styles.e2e.ts; only=react/disabled-styles,octane/disabled-styles
case "$1" in
zero) # needs JAVA_HOME (JDK 17)
  cargo test --locked --manifest-path native/rust/Cargo.toml -p bake-host-android --lib --no-default-features --features jvm-test -- host_jni::jvm_test::live_document_commit_direct_writes_and_generational_event_round_trip --exact --show-output > "$OUT/zero.log" 2>&1
  echo "exit $?"; grep -E "^error|JNI allocation|test result|panicked" "$OUT/zero.log" ;;
ios)
  : "${UDID:?simulator id}"; export E2E_IOS_DEVICE="$UDID"
  { pnpm install --frozen-lockfile && pnpm build && BAKE_RUST_SLICES="ios-sim macos" sh tools/build-rust-apple.sh; } > "$OUT/build.log" 2>&1 || { tail -20 "$OUT/build.log"; exit 1; }
  node tests/e2e/prepare.ts ios --only $only > "$OUT/prepare-ios.log" 2>&1 || { tail -25 "$OUT/prepare-ios.log"; exit 1; }
  pnpm e2e:ios $test_file --reporter list --retries 0 2>&1 | tee "$OUT/ios.log"
  # The first state of the screen is the disabled one.
  for r in octane react; do
    xcrun simctl terminate "$UDID" $app >/dev/null 2>&1; xcrun simctl launch "$UDID" $app -BakeE2ENoTransitions 1 -BakeE2EOpen $r/disabled-styles >/dev/null
    sleep 6; xcrun simctl io "$UDID" screenshot "$OUT/ios-disabled-$r.png"
  done ;;
macos) # after ios: uses its packages and Rust build
  node tests/e2e/prepare.ts macos --only $only > "$OUT/prepare-macos.log" 2>&1 || { tail -25 "$OUT/prepare-macos.log"; exit 1; }
  pnpm e2e:macos $test_file --reporter list --retries 0 2>&1 | tee "$OUT/macos.log" ;;
esac
