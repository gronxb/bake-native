#!/bin/zsh
# #1060's two time rows at the repaired core, IN A NORMAL SLOT, before the measurements: two programs, each from both
# sides, release profile.   zsh bench-mini/build-device-lengths.sh <out>
# Makes <out>/mount and <out>/change, each with the programs "old" and "new".
# Uses a worktree of its own (<out>/src) and removes it at the end. Needs git, cargo and node.
set -e
[[ -n "$1" ]] || { echo "usage: build-device-lengths.sh <out>"; exit 2; }
here=${0:A:h}; mkdir -p "$1"; out=${1:A}
[[ ! -e $out/src && ! -e $out/mount && ! -e $out/change ]] || { echo "NOT STARTED: $out was used before"; exit 1; }
mkdir $out/mount $out/change
cd $here/..
git fetch -q origin keep/1060-rows-old keep/1060-rows-new
typeset -A commits programs
# old = #901's head ee3f6a8c6 (it holds main 11450cc79), without #1060. new = c78f923a9: the same #901 and main, and
# #1060 with its repair. Both sides hold the same two timing programs.
commits=(old 7507573cedf8f3510ee111e0de8d5d9458517bce new c99c123d1c5a17e9032b93a6990ebdd4e0b1c980)
programs=(mount first_mount_bench change device_lengths_bench)
git worktree add -q --detach $out/src $commits[old]
for side in old new; do
  git -C $out/src checkout -q --detach $commits[$side]
  cd $out/src/native/rust
  for row in mount change; do
    # rustc prints its own errors; the JSON names the program it made.
    cargo build --release -p bake-core --example $programs[$row] --message-format=json-render-diagnostics > $out/$row/$side.json
    exe=$(node -e 'const a=require("fs").readFileSync(process.argv[1],"utf8").trim().split("\n").map((l)=>JSON.parse(l)).filter((m)=>m.reason==="compiler-artifact"&&m.target.name===process.argv[2]&&m.executable);if(a.length!==1)throw new Error("no program");console.log(a[0].executable)' $out/$row/$side.json $programs[$row])
    cp $exe $out/$row/$side
    echo "$row $side $(git -C $out/src rev-parse HEAD) $(shasum -a 256 $out/$row/$side | cut -c1-16)"
  done
done
cd $here/..
git -C $out/src checkout -q -- .
git worktree remove $out/src
for row in mount change; do
  [[ $(shasum -a 256 $out/$row/old $out/$row/new | cut -d' ' -f1 | sort -u | wc -l) -eq 2 ]] || { echo "FAILED: the two programs of $row are the same"; exit 1; }
done
echo "the quiet check once, to see that it reads this machine (its answer does not count here):"; node $here/quiet.mjs || true
echo "one trial round of each row, judges nothing:"
node $here/first-mount.mjs $out/mount --try
node $here/device-lengths.mjs $out/change --try
echo "BUILT: $out"
