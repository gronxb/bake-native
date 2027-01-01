#!/usr/bin/env bash
# compare.sh <work folder with the trees `par` and `head`> <folder of the probes>
# The probes of the review of #1728 on the parent and on the change. They print and do not assert.
set -u
V=$1 HERE=$2 L=$1/logs; mkdir -p "$L"
CT="cargo test --locked --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-core --features url-ffi"
folder() { export CARGO_TARGET_DIR=$1; }
for s in head par; do
  cp "$HERE"/*.rs "$V/$s/native/rust/crates/bake-core/tests/"
  (cd "$V/$s"; folder "$V/t-$s"; $CT --no-run --test rv_text --test rv_cost --test rv_hidden --test rv_container --test rv_hidden_part --test rv_more_sends --test rv_transition --test rv_control --test rv_frame > "$L/build-$s.log" 2>&1 || { grep -A9 '^error' "$L/build-$s.log" | head -60; exit 1; }) || exit 1
done
for s in head par; do cd "$V/$s"; folder "$V/t-$s"
  $CT --test rv_hidden -- --nocapture > "$L/hidden-$s.txt" 2>&1; echo "hidden $s exit $?"; grep '^TABLE\|^TOTAL' "$L/hidden-$s.txt"
  grep '| nothing |' "$L/hidden-$s.txt" | grep -o 'sent [0-9]*' | sort | uniq -c
  for t in rv_container rv_hidden_part rv_more_sends rv_transition rv_control rv_frame; do $CT --test $t -- --nocapture --test-threads 1 > "$L/$t-$s.txt" 2>&1; echo "$t $s exit $?"; grep -ho 'CONTAINER-TOTAL.*\|PART .*\|MORE .*\|TRANSITION-TOTAL.*\|CONTROL .*\|SIZE .*\|FRAME .*\|panicked.*' "$L/$t-$s.txt"; done
  $CT --test rv_text rv_fixed -- --nocapture > "$L/fixed-$s.txt" 2>&1; echo "fixed $s exit $?"; grep 'FIXED-TOTAL' "$L/fixed-$s.txt"
  $CT --test rv_cost rv_calls -- --nocapture > "$L/calls-$s.txt" 2>&1; echo "calls $s exit $?"
done
echo "== fixed cases wrong at the head and right at the parent"
for s in head par; do grep 'FIXED ' "$L/fixed-$s.txt" | grep '| WRONG |' | sed 's/ | WRONG |.*//; s/^.*FIXED /FIXED /' | sort > "$L/wrong-$s"; done
comm -23 "$L/wrong-head" "$L/wrong-par"
echo "== calls that differ (< parent, > head)"; diff <(grep -h '^.*CALLS' "$L/calls-par.txt") <(grep -h '^.*CALLS' "$L/calls-head.txt")
uptime; k=0; for s in par head head par par head head par; do k=$((k+1)); cd "$V/$s"; folder "$V/t-$s"; { $CT --test rv_cost rv_time -- --nocapture --test-threads 1; $CT --test rv_frame rv_one -- --nocapture; } 2>/dev/null | grep -o 'TIME.*' | sed "s/^/$s $k /"; done | sort -k3 -s; uptime
for k in $(seq 0 9); do for s in head par; do (cd "$V/$s"; folder "$V/t-$s"
  RV_FROM=$((k*300)) RV_SEEDS=300 RV_SECS=600 RV_OUT="$L/seeds-$s-$k" $CT --test rv_text rv_random -- --nocapture 2>/dev/null | grep -o 'RANDOM from.*' | sed "s/^/$s /") & done; wait
  paste -d '|' "$L/seeds-head-$k" "$L/seeds-par-$k" >> "$L/pairs.txt"; done
bad=$(awk -F'|' '{n=split($1,a," ");split($2,b," ");for(i=2;i<=n;i++){split(a[i],x,":");split(b[i],y,":");if(x[1]%2==1&&y[1]%2==0){print a[1];break}}}' "$L/pairs.txt")
echo "seeds with a text right at the parent and wrong at the head: $(echo "$bad" | grep -c .) of $(wc -l < "$L/pairs.txt")"; echo "$bad" | head -12
awk -F'|' '{n=split($1,a," ");split($2,b," ");for(i=2;i<=n;i++){split(a[i],x,":");split(b[i],y,":");if(x[1]%2==0&&y[1]%2==1){c++;break}}} END{print "seeds the other way round: " c+0}' "$L/pairs.txt"
awk -F'|' '{n=split($1,a," ");split($2,b," ");for(i=2;i<=n;i++){split(a[i],x,":");split(b[i],y,":");if(x[4]!=y[4])d++}} END{print "new pages that differ between parent and head (0 wanted): " d+0}' "$L/pairs.txt"
list=$(echo "$bad" | head -4 | paste -sd , -)
[ -n "$list" ] && for s in head par; do cd "$V/$s"; folder "$V/t-$s"; echo "== list $s"; RV_LIST=$list $CT --test rv_text rv_random -- --nocapture 2>/dev/null | cut -c1-1500 | head -80; done
echo DONE
