#!/bin/bash
# The same test file at two commits.
set -u
R=${1:?} L=$1/logs; mkdir -p $L; K=native/rust/crates; export CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 CARGO_BUILD_JOBS=2 CARGO_TERM_COLOR=never
for s in head:$HEAD_SHA par:$PAR_SHA; do [ "$(git -C $R/${s%%:*} rev-parse HEAD)" = "${s#*:}" ] || { echo "wrong commit"; exit 9; }; echo "${s%%:*} $(git -C $R/${s%%:*} rev-parse HEAD HEAD:native | tr '\n' ' ')" >> $L/summary.txt; done
for s in head par; do ( cp $R/files/rv_append.rs $R/$s/$K/bake-core/tests/; cd $R/$s; CARGO_TARGET_DIR=$R/t-$s cargo test --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-core --features url-ffi --test rv_append -- --nocapture --test-threads 1 > $L/append-$s.txt 2>&1; echo "$s exit $? rows $(grep -c 'APPEND ' $L/append-$s.txt)" >> $L/summary.txt ) & done; wait
cat $L/summary.txt; grep -hE -A12 '^error' $L/append-*.txt | head -60; [ $(grep -c 'exit 0 rows 56' $L/summary.txt) = 2 ]
