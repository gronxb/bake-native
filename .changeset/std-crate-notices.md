---
'bake-native': patch
---

Name every crate inside the Rust standard library in `THIRD_PARTY_NOTICES`. `addr2line`, `object`, `miniz_oxide` and `adler2` were missing, because Rust's own notice leaves them out. Building a runtime from a source checkout now needs `rustup component add rust-src`.
