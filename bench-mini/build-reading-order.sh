#!/bin/zsh
# #1028, IN A NORMAL SLOT, before the measurement: the three programs, each from its own commit, release profile.
#   zsh bench-mini/build-reading-order.sh <out>
# Uses a worktree of its own (<out>/src) and removes it at the end. Needs git, cargo and node.
set -e
[[ -n "$1" ]] || { echo "usage: build-reading-order.sh <out>"; exit 2; }
here=${0:A:h}; mkdir -p "$1"; out=${1:A}
[[ ! -e $out/src ]] || { echo "NOT STARTED: $out/src exists"; exit 1; }
cd $here/..
git fetch -q origin keep/reading-order-time-before keep/reading-order-time-after keep/reading-order-time-mark
typeset -A commits
# before = main without #1028; after = #1028's first repair; mark = the approved 0614b1176. All three hold the same timing program.
commits=(before 2d9616971 after 50ce8164f mark 04df109ca)
git worktree add -q --detach $out/src $commits[before]
for side in before after mark; do
  git -C $out/src checkout -q --detach $commits[$side]
  cd $out/src/native/rust
  # rustc prints its own errors; the JSON names the program it made.
  cargo build --release -p bake-core --example reading_order_time --message-format=json-render-diagnostics > $out/$side.json
  exe=$(node -e 'const a=require("fs").readFileSync(process.argv[1],"utf8").trim().split("\n").map((l)=>JSON.parse(l)).filter((m)=>m.reason==="compiler-artifact"&&m.target.name==="reading_order_time"&&m.executable);if(a.length!==1)throw new Error("no program");console.log(a[0].executable)' $out/$side.json)
  cp $exe $out/$side
  echo "$side $(git -C $out/src rev-parse HEAD) $(shasum -a 256 $out/$side | cut -c1-16)"
done
cd $here/..
git -C $out/src checkout -q -- .
git worktree remove $out/src
[[ $(shasum -a 256 $out/before $out/after $out/mark | cut -d' ' -f1 | sort -u | wc -l) -eq 3 ]] || { echo "FAILED: two programs are the same"; exit 1; }
echo "the quiet check once, to see that it reads this machine (its answer does not count here):"; node $here/quiet.mjs || true
echo "one trial round, judges nothing:"; node $here/reading-order.mjs $out --try
echo "BUILT: $out"
