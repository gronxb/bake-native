set -uo pipefail
cd $GITHUB_WORKSPACE/native/rust; export CARGO_INCREMENTAL=0 CARGO_PROFILE_TEST_DEBUG=0 CARGO_PROFILE_DEV_DEBUG=0
T=crates/bake-text/src; bad=0
rustfmt --edition 2024 --check $T/letters.rs $T/line_search.rs crates/bake-text/tests/line_break_work.rs crates/bake-core/src/doc/inline_text/ellipsis.rs 2>&1 | head -80
cargo test --locked -p bake-text -- --show-output > /tmp/t.log 2>&1 || { bad=1; }
grep -E "^test result|FAILED|failed|panicked|^error|Questions|One question|Held for|lines$|questions and letters" /tmp/t.log | cut -c1-220
[ $bad = 0 ] || tail -60 /tmp/t.log
red() { # name file sed
  cp $2 /tmp/save; sed -i "$3" $2; cmp -s $2 /tmp/save && { echo "RED $1: the change was not made"; bad=1; }
  if cargo test --locked -p bake-text --lib --test line_break_work --no-fail-fast > /tmp/r.log 2>&1; then echo "RED $1: STAYS GREEN"; bad=1; else echo "RED $1:"; grep -E "^test .*FAILED|^error" /tmp/r.log; fi
  cp /tmp/save $2; touch $2; }
red "no half in least_gain" $T/layout.rs 's|advance_share(&self.text, i) / 2.0|advance_share(\&self.text, i)|'
red "no limit in skip" $T/line_search.rs 's|self.below = self.below.min(bound);|let _ = bound;|'
red "a flag can be cut" $T/letters.rs 's/|| indicators % 2 == 0/|| true/'
cargo test --locked -p bake-core --features url-ffi > /tmp/c.log 2>&1 || { bad=1; tail -60 /tmp/c.log; }
grep -E "^test result|FAILED" /tmp/c.log
exit $bad
