# build.sh DIR PROFILE-FLAG TEST...: each test program of a tree as $T/TEST-DIR
d=$1; profile=$2; shift 2
for x in "$@"; do cp "$W/mine/probe/$x.rs" "$W/$d/native/rust/crates/bake-core/tests/"; done
(cd "$W/$d/native/rust"; CARGO_TARGET_DIR="$T/t-$d" CARGO_BUILD_BUILD_DIR="$T/t-$d" cargo ${TOOL:-} test $profile --locked -p bake-core --features url-ffi --no-run $(for x in "$@"; do echo --test $x; done) > "$L/build-$d.log" 2>&1) || { grep -E "^error" -A14 "$L/build-$d.log" | head -120; exit 1; }
for x in "$@"; do f=$(find "$T/t-$d" -type f -perm -u+x -name "$x-*" ! -name '*.d' | head -1); test -n "$f"; cp "$f" "$T/$x-$d"; done
