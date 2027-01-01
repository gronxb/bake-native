#!/usr/bin/env bash
# probe.sh <base folder> <head folder> <output folder> [runs]: how often the address comes back, and whether the test still
# finds its defect. Works on plain copies of the repository and restores what it changes.
set -euo pipefail
base=$1 head=$2 out=$3 runs=${4:-200}
name=a_new_parent_at_the_address_of_an_old_one_starts_without_a_past
core=native/rust/crates/bake-core
mkdir -p "$out"
build() { # <folder> <test program> <name of the copy>
  local log="$out/$3.build.log" exe
  (cd "$1/native/rust" && cargo test --locked -p bake-core --test "$2" --no-run) > "$log" 2>&1 || { tail -40 "$log"; exit 1; }
  exe=$(tr -d '\r' < "$log" | sed -nE 's/^ *Executable .*\((.*)\)$/\1/p')
  (cd "$1/native/rust" && cp "$exe" "$out/$3.exe")
}
counted() { # <folder> <test program> <name>: a build that prints the number of rounds with the address
  local file="$1/$core/tests/$2.rs"
  cp "$file" "$out/$3.saved"
  perl -0pi -e 's/(        assert!\(came_back > 0)/        eprintln!("CAME_BACK {came_back}");\n$1/ or die "no check"' "$file"
  build "$1" "$2" "$3"
  cp "$out/$3.saved" "$file"
}
without_fix() { # the same with the guarded line taken out of the product
  local file="$1/$core/src/doc/tree.rs"
  cp "$file" "$out/tree.saved"
  perl -0pi -e 's/        self\.child_changes\.forget\(node\);\r?\n// or die "no line"' "$file"
  build "$1" "$2" "$3"
  cp "$out/tree.saved" "$file"
}
many() { # <name> <times> [test arguments]
  local exe="$out/$1.exe" label=$1 times=$2 ok=0 bad=0 i start; shift 2
  : > "$out/$label.log"; start=$(perl -MTime::HiRes=time -e 'print time')
  for ((i = 0; i < times; i++)); do
    if "$exe" "$@" >> "$out/$label.log" 2>&1; then ok=$((ok + 1)); else bad=$((bad + 1)); fi
  done
  perl -MTime::HiRes=time -e 'printf "%s: %d runs, %d passed, %d failed, %.1f ms a run\n", $ARGV[0], $ARGV[1], $ARGV[2], $ARGV[3], (time - $ARGV[4]) * 1000 / $ARGV[1]' "$label" "$times" "$ok" "$bad" "$start"
  tr -d '\r' < "$out/$label.log" | sed -nE 's/^.*CAME_BACK ([0-9]+).*$/\1/p' | sort -n | uniq -c | awk '{ printf "  %d runs: the address came back in %d of 200 rounds\n", $1, $2 }'
  tr -d '\r' < "$out/$label.log" | grep -E '^test result|panicked at|^no address|left:|right:|overflow|out of range' | sed -E 's/finished in .*//; s/\([0-9]+\) panicked/panicked/' | sort | uniq -c | sort -rn | head -8
}
counted "$base" position_selectors base-count
counted "$head" address_reuse head-count
build "$base" position_selectors base
build "$head" address_reuse head
build "$head" position_selectors head-others
without_fix "$base" position_selectors base-without-fix
without_fix "$head" address_reuse head-without-fix
echo "== before"; many base-count "$runs" --exact "$name" --nocapture; many base "$runs" --exact "$name"
echo "== after"; many head-count "$runs" --exact "$name" --nocapture; many head "$runs"
echo "== the guarded line taken out"; many base-without-fix 20 --exact "$name"; many head-without-fix 20
echo "== the other tests of the file"; many base 1; many head-others 1
grep -q "^test result: ok. 1 passed; 0 failed" "$out/head.log"
[ "$(grep -c '^test result: ok. 1 passed; 0 failed' "$out/head.log")" = "$runs" ] || { echo "RED: not every run passed"; exit 1; }
[ "$(grep -c '^test result: FAILED. 0 passed; 1 failed' "$out/head-without-fix.log")" = 20 ] || { echo "RED: the defect was not found"; exit 1; }
grep -q '^test result: ok' "$out/head-others.log" || { echo "RED: the other tests"; exit 1; }
echo GREEN
