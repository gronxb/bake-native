# counts each box that the layout computes
perl -0pi -e 's/(    pub fn store\(&mut self, input: &LayoutInput, layout_output: LayoutOutput\) \{\n.*?\n        \}\n)/$1        BAKE_LAYOUTS.fetch_add(1, Ordering::Relaxed);\n/s; s/(#\[derive\(Debug, Clone, Copy, PartialEq, Eq\)\]\nstruct CacheMode)/#[allow(missing_docs, unsafe_code)]\n#[unsafe(no_mangle)]\npub static BAKE_LAYOUTS: core::sync::atomic::AtomicU64 = core::sync::atomic::AtomicU64::new(0);\n\n$1/' native/rust/vendor/taffy/src/tree/cache.rs
test "$(grep -c BAKE_LAYOUTS native/rust/vendor/taffy/src/tree/cache.rs)" = 2
