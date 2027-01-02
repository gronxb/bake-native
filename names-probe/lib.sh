# build <tree> <probe> <name of the program>: no result without a build.
set -u; V=${1:?} H=${2:?} O=$1/out FAIL=0; mkdir -p "$O"; export RUST_BACKTRACE=0
build() { cp "$H/$2.rs" "$V/$1/native/rust/crates/bake-core/tests/"; (cd "$V/$1"; CARGO_TARGET_DIR="$V/t-$1" cargo test --locked --manifest-path native/rust/Cargo.toml --no-run -p bake-core --features url-ffi --test "$2" > "$O/build-$3.txt" 2>&1) || { tail -40 "$O/build-$3.txt"; echo "STOPPED: no build of $3"; exit 1; }
  p=$(grep -o "(.*$2-[0-9a-f]*)" "$O/build-$3.txt" | tr -d '()'); cp "$([ -x "$p" ] && echo "$p" || echo "$V/$1/$p")" "$V/bin-$3" || exit 1; rm "${V:?}/${1:?}/native/rust/crates/bake-core/tests/${2:?}.rs"; }
CPUS=${CPUS:-$(nproc)}; many() { while [ "$(jobs -rp | wc -l)" -ge "$CPUS" ]; do sleep 0.2; done; }
verdict() { if [ "$2" = 0 ]; then echo "CRITERION $1: PASS"; else echo "CRITERION $1: FAIL"; FAIL=1; fi; }
