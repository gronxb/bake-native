#!/bin/zsh
# #1060, IN A NORMAL SLOT, before the measurement: the two programs, each from its own commit, release profile.
#   zsh bench-mini/build-device-lengths.sh <out>
# Uses a worktree of its own (<out>/src) and removes it at the end. Needs git, cargo and node.
set -e
[[ -n "$1" ]] || { echo "usage: build-device-lengths.sh <out>"; exit 2; }
here=${0:A:h}; mkdir -p "$1"; out=${1:A}
[[ ! -e $out/src ]] || { echo "NOT STARTED: $out/src exists"; exit 1; }
cd $here/..
git fetch -q origin keep/1037-bench-old keep/1037-bench-new3
typeset -A commits
# old = main d297aa706; new = #1060 with the stored inverse, b0612283e, which contains it. Both hold the same timing program.
commits=(old 1764014660d70a98208b8816e888ef65e301cf15 new 65bd3b84cd3ea04c876ec54dfef9808cffcf5a72)
git worktree add -q --detach $out/src $commits[old]
for side in old new; do
  git -C $out/src checkout -q --detach $commits[$side]
  cd $out/src/native/rust
  # rustc prints its own errors; the JSON names the program it made.
  cargo build --release -p bake-core --example device_lengths_bench --message-format=json-render-diagnostics > $out/$side.json
  exe=$(node -e 'const a=require("fs").readFileSync(process.argv[1],"utf8").trim().split("\n").map((l)=>JSON.parse(l)).filter((m)=>m.reason==="compiler-artifact"&&m.target.name==="device_lengths_bench"&&m.executable);if(a.length!==1)throw new Error("no program");console.log(a[0].executable)' $out/$side.json)
  cp $exe $out/$side
  echo "$side $(git -C $out/src rev-parse HEAD) $(shasum -a 256 $out/$side | cut -c1-16)"
done
cd $here/..
git -C $out/src checkout -q -- .
git worktree remove $out/src
[[ $(shasum -a 256 $out/old $out/new | cut -d' ' -f1 | sort -u | wc -l) -eq 2 ]] || { echo "FAILED: the two programs are the same"; exit 1; }
echo "the quiet check once, to see that it reads this machine (its answer does not count here):"; node $here/quiet.mjs || true
echo "one trial round, judges nothing:"; node $here/device-lengths.mjs $out --try
echo "BUILT: $out"
