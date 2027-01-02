source "$K/setup.sh"; cd "$W/new"; export CARGO_TARGET_DIR=$W/gt
T() { cargo test --locked --no-fail-fast --manifest-path native/rust/Cargo.toml -p bake-core --features url-ffi "${@:2}" > "$W/o.txt" 2>&1 && r=GREEN || r=RED; grep -q '^test result' "$W/o.txt" || { r='NO RESULT'; grep -m3 -A6 '^error' "$W/o.txt" || true; }; echo "MUTANT $1: $r $(grep -E '^test .* FAILED$' "$W/o.txt" | awk '{print $2}' | xargs)"; }
T unchanged --test ratio_limits; test "$r" = GREEN; grep '^test ' "$W/o.txt"
git checkout -q "$BASE_SHA" -- native/rust/vendor/taffy/src; T parent-product-code --test ratio_limits; grep -E 'wrong: ' "$W/o.txt" || true; git checkout -q HEAD -- native; test -z "$(git status --porcelain native)"
for m in $(python3 "$K/mut.py"); do python3 "$K/mut.py" "$m"; echo "lines $(git diff --numstat | xargs)"; T "$m" --test ratio_limits; git checkout -q -- native; done
