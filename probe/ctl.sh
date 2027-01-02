# The names that the host is told for each control, on main, on the change before this one and on this one.
set -u; code=0
for t in main change; do cp mine/probe/rv_ctl.rs $t/native/rust/crates/bake-core/tests/; (cd $t/native/rust && cargo test --locked -p bake-core --test rv_ctl -- --nocapture) > $t.log 2>&1 || { code=1; grep -E '^error' -A12 $t.log | head -80; }; grep -aoE 'CTL .*' $t.log | sort > $t.txt; echo "$t: $(wc -l < $t.txt) rows"; done
echo "== main"; cat main.txt; echo "== rows that differ with the change"; diff main.txt change.txt | grep '^>'
exit $code
