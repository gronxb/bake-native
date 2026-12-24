#!/bin/bash
# rustbuild.sh <checkout> : prints how `build.sh` builds the Rust part there: compiler, profile, flags. settings.py compares it for both sides.
set -euo pipefail
cd "$1/native/rust"
rustc -V
echo "profile ${BAKE_RUST_PROFILE:-release}, features ${BAKE_RUST_FEATURES:-none}, RUSTFLAGS ${RUSTFLAGS:-none}"
env | grep -E '^CARGO_(PROFILE|ENCODED|BUILD|TARGET_[A-Z])' | grep -v '^CARGO_TARGET_DIR=' | sort || true
awk '/^\[/{on=/^\[profile\.release/} on&&!/^#/&&NF' Cargo.toml
cat ../../.cargo/config.toml .cargo/config.toml 2>/dev/null | grep -vE '^#|^$' || true
grep -E 'cargo |--profile|--features|--crate-type' ../../tools/build-rust-apple.sh | grep -vE '^ *#'
