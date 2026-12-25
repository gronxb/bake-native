#!/bin/bash
# row.sh <folder of the row> <new folder> : a core row on the Mac mini, from the builds to the answer. See README.md. Nothing else has to be started.
# It takes the heavy slot for the builds, then the bench slot for the times, and it sets and removes ~/.merge-keeper/quiet.
# Start it in a checkout of this branch, straight from the shell: own.py knows a slot only below the shell that asked.
# LANES=<list>, an absolute path, is needed: the lanes on this machine, see ../text-mount/beside.mjs. A turn of a lane marks its round.
# Exit: 0 ok, 1 above the limit, 2 cannot answer, 3 void, 6 not started, anything else: it broke off.
set -euo pipefail
kit=$(cd "$(dirname "$0")" && pwd)
host=$kit/../host-check
slot=${SLOT:-$HOME/.bake-slots/slot}
minutes=19 # the most that the timed part takes. rows.mjs stops there

# compile <side> <folder for the program>
compile() {
  CARGO_TARGET_DIR=$out/target cargo test --locked --release --manifest-path "$out/src/native/rust/Cargo.toml" \
    -p bake-core --test core_row --no-run --message-format=json </dev/null >"$out/$2-$1.json"
  cp "$(node rows.mjs program "$out/$2-$1.json")" "$out/$2/$1"
}

build() {
  cd "$kit"
  node rows.mjs sides "$row" >"$out/sides"
  while read -r side sha; do git cat-file -e "$sha^{commit}" 2>/dev/null || git fetch -q origin "$sha"; done <"$out/sides"
  counts=$(node rows.mjs counts "$row")
  mkdir "$out/bin" "$out/counted"
  git worktree add --detach "$out/src" "$(sed -n 's/^main //p' "$out/sides")"
  tests=$out/src/native/rust/crates/bake-core/tests
  # Also after an error: this script made both.
  trap 'rm -rf "$tests/core_row" "$tests/core_row.rs" "$out/target"; git -C "$kit" worktree remove "$out/src" || true' EXIT
  while read -r side sha; do
    git -C "$out/src" checkout -q --detach "$sha"
    mkdir "$tests/core_row"
    cp "$kit/core_row.rs" "$tests/"
    cp "$row"/*.rs "$tests/core_row/"
    compile "$side" bin
    if test "$counts" = yes; then
      # The same side with the counter in it. The timed program is already copied and has none.
      node rows.mjs patch "$row" "$out/src"
      compile "$side" counted
      git -C "$out/src" checkout -q -- .
    fi
    rm -r "$tests/core_row" "$tests/core_row.rs"
    echo "$side $sha $(shasum -a 256 "$out/bin/$side" | cut -d ' ' -f 1)" | tee -a "$out/built"
  done <"$out/sides"
  test "$(cut -d ' ' -f 3 "$out/built" | sort -u | wc -l)" -eq "$(wc -l <"$out/sides")" || { echo "two of the programs are the same" >&2; exit 5; }
  if test "$counts" = yes; then node rows.mjs count "$row" "$out"; fi
}

timed() {
  set +e # each step says itself what follows
  node "$kit/rows.mjs" ready "$row" || exit 6
  /usr/bin/python3 "$host/cleaned.py" wait $minutes
  . "$host/hold-merges.sh"
  hold_merges "$(node "$kit/rows.mjs" title "$row"), ends at $(date -v+${minutes}M +%H:%M) at the latest" || exit 6
  local end=$(($(date +%s) + minutes * 60))
  node "$host/quiet.mjs" || { echo "NOT STARTED: not quiet"; exit 6; }
  /usr/bin/python3 "$host/own.py" || exit 6
  node "$kit/rows.mjs" timed "$row" "$out" $end
}

test -n "${2-}" || { echo "usage: row.sh <folder of the row> <new folder>" >&2; exit 5; }
row=$(cd "$1" && pwd)
case "${3-}" in
  build | timed) out=$2; "$3" ;;
  '')
    node "$kit/rows.mjs" ready "$row" || exit 6
    mkdir "$2"; out=$(cd "$2" && pwd)
    "$slot" heavy -- bash "$kit/row.sh" "$row" "$out" build
    exec "$slot" bench -- bash "$kit/row.sh" "$row" "$out" timed ;;
  *) echo "usage: row.sh <folder of the row> <new folder>" >&2; exit 5 ;;
esac
