# b <log> <tree> <cargo arguments>: one build with a target folder of its own
export CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 CARGO_TERM_COLOR=never RV_HERMES=/acc1733/hermes BAKE_HERMES_ARTIFACTS=/acc1733/hermes LD_LIBRARY_PATH=/acc1733/hermes/lib
b() { n=$1; t=$2; shift 2; s=$SECONDS; (cd /acc1733/t/$t/native/rust && CARGO_TARGET_DIR=/acc1733/target-$t cargo test "$@" --no-run) > /acc1733/log/$n.log 2>&1; r=$?; echo "$n exit $r $((SECONDS-s)) s"; [ $r = 0 ] || grep -E "^error" -A9 /acc1733/log/$n.log | head -60; return $r; }
