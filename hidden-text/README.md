# Text that changes while it is `display: none` (#1728)

Measuring files only, not for a merge. Parent: `15df7cce487f`. Head: `6c4d84305974`.

`rv_hidden.rs` changes a text while its element, its box or its paragraph is hidden, shows it again, and compares the text runs of
the mock host with a page built new in the same state. It prints and asserts only its setup: a green run is no proof, read the lines.

Copy it to `native/rust/crates/bake-core/tests/` of each commit, then:

    cargo test --manifest-path native/rust/Cargo.toml -p bake-core --features url-ffi --test rv_hidden -- --nocapture

Seen in 720 cases:

| Parent | Head | Cases |
|---|---|---|
| right | wrong | 48 |
| wrong until the next height change | wrong, also after it | 16 |
| wrong until the next height change | right | 12 |
| right | right | 564 |
| the change shows no difference | | 80 |

All new failures: the text itself was hidden and had been shown before. It shows again by the window width, by a stylesheet that is
added and removed or replaced, or by a class on an element above it. The head sends 0 texts then, the parent 1.

Example, window width, the text changed once. Head: the host has `old\twords  here`, a new page has `new words`.
