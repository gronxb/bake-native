# On how many of the reviewer's pages does each wrong change give other places?
source "$K/setup.sh"; build "$W/new" "$W/rv-new"; cd "$W/new"; i=0
for m in $(python3 "$K/mut.py"); do i=$((i + 1)); [ $((i % 3)) = "$SETS" ] || continue; python3 "$K/mut.py" "$m"; git diff native > "$W/p.diff"; build "$PWD" "$W/rv-$m" > /dev/null; git checkout -q -- native; node "$K/diff56.mjs" "$W/rv-new" "$W/rv-$m" "$m"; done
