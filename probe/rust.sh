# rust.sh <tree> <name>: adds the probes, runs them and the tests of the change
set -o pipefail; cd "$1/native/rust"; C=crates
for p in "core $C/bake-core/tests/acc_probe.rs" "abi $C/bake-abi/src/native_host_tests.rs" "android $C/bake-host-android/src/batch/tests.rs" "wasm $C/bake-wasm/src/host.rs"; do set -- $p "$2"; sed "s#ACCDIR#$ACC#" "$ACC/$1.rs" >> "$2"; done
export ACC_TABLE="$ACC/table.txt"
cargo test --locked --no-fail-fast -p bake-core --test acc_probe --test main_pointer --test touch_press -- --nocapture --test-threads=1
cargo test --locked --no-fail-fast -p bake-abi -p bake-host-android -p bake-wasm --lib -- --nocapture --test-threads=1 acc_ answers_for
true
