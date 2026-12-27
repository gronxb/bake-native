#!/bin/bash
# row.sh <folder of the row> <new folder> : a core row on the Mac mini, from the builds to the answer. See README.md. Nothing else has to be started.
# It takes the heavy slot for the builds, then the bench slot for the times, and it sets and removes ~/.merge-keeper/quiet.
# Start it in a checkout of this branch, straight from the shell: own.py knows a slot only below the shell that asked.
# LANES=<list>, an absolute path, is needed: the lanes on this machine, see ../text-mount/beside.mjs. A turn of a lane marks its round.
# row.sh <row> <new folder> calibrate : for a row with a `loop`, before its night: main against main and against main with the loop, 19 minutes at most
#   after the builds. It starts no other side. A row with a `loop` takes a night then: up to four parts of 19 minutes in two hours, and the merge
#   queue looks between two of them.
# Exit: 0 ok, 1 above the limit, 2 cannot answer, 3 void, 6 not started, anything else: it broke off.
set -euo pipefail
kit=$(cd "$(dirname "$0")" && pwd)
host=$kit/../host-check
slot=${SLOT:-$HOME/.bake-slots/slot}
minutes=19 # the most that the timed part takes. rows.mjs stops there

looked=${LOOKED:-$HOME/.merge-keeper/looked}

# compile <side> <folder for the program>
compile() {
  CARGO_TARGET_DIR=$out/target cargo test --locked --release --manifest-path "$out/src/native/rust/Cargo.toml" \
    -p bake-core --test core_row --no-run --message-format=json </dev/null >"$out/$2-$1.json"
  cp "$(node rows.mjs program "$out/$2-$1.json")" "$out/$2/$1"
}

build() {
  cd "$kit"
  node rows.mjs "${1:-sides}" "$row" >"$out/sides"
  while read -r side sha; do git cat-file -e "$sha^{commit}" 2>/dev/null || git fetch -q origin "$sha"; done <"$out/sides"
  counts=$(node rows.mjs counts "$row")
  if test "${1-}" = loop-sides; then counts=no; fi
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

# quiet_part <what> <command...> : one part of at most $minutes minutes on a quiet machine, with the merge queue held. The end is the last argument.
quiet_part() {
  local what=$1; shift
  hold_merges "$(node "$kit/rows.mjs" title "$row"), $what, ends at $(date -v+${minutes}M +%H:%M) at the latest" || return 6
  local end=$(($(date +%s) + minutes * 60)) status=6
  if node "$host/quiet.mjs" && /usr/bin/python3 "$host/own.py"; then node "$kit/rows.mjs" "$@" $end; status=$?; else echo "NOT STARTED: not quiet, or something of ours runs"; fi
  let_merges_go
  return $status
}

calibrating() {
  set +e
  /usr/bin/python3 "$host/cleaned.py" wait $minutes
  . "$host/hold-merges.sh"
  quiet_part calibration calibrate "$row" "$out"
  exit
}

night() {
  set +e
  local parts part status night
  parts=$(node "$kit/rows.mjs" parts "$row") || exit 5
  . "$host/hold-merges.sh"
  for part in $(seq "$parts"); do
    /usr/bin/python3 "$host/cleaned.py" wait $minutes
    night=${night:-$(($(date +%s) + 120 * 60))} # two hours from the first part on
    test $(($(date +%s) + minutes * 60)) -le "$night" || { echo "the night is over before part $part of $parts: no result"; exit 5; }
    quiet_part "part $part of $parts" part "$row" "$out" "$part"
    status=$?
    test "$part" -lt "$parts" || exit $status
    test $status -eq 0 || { echo "part $part of $parts broke off: no result"; test "$part" -eq 1 && exit $status; exit 5; }
    # The merge queue looks once with nothing left to do, or gets 10 minutes.
    touch "$out/released"
    for _ in $(seq 120); do test "$looked" -nt "$out/released" && break; sleep 5; done
  done
}

timed() {
  set +e # each step says itself what follows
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
  build | timed | calibrating | night) out=$2; "$3" ;;
  loop-build) out=$2; build loop-sides ;;
  calibrate)
    node "$kit/rows.mjs" ready-calibrate "$row" || exit 6
    mkdir "$2"; out=$(cd "$2" && pwd)
    "$slot" heavy -- bash "$kit/row.sh" "$row" "$out" loop-build
    exec "$slot" bench -- bash "$kit/row.sh" "$row" "$out" calibrating ;;
  '')
    node "$kit/rows.mjs" ready "$row" || exit 6
    mkdir "$2"; out=$(cd "$2" && pwd)
    "$slot" heavy -- bash "$kit/row.sh" "$row" "$out" build
    how=timed; test "$(node "$kit/rows.mjs" parts "$row")" -eq 0 || how=night
    exec "$slot" bench -- bash "$kit/row.sh" "$row" "$out" $how ;;
  *) echo "usage: row.sh <folder of the row> <new folder>" >&2; exit 5 ;;
esac
