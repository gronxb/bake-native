
#[cfg(all(test, not(target_arch = "wasm32")))]
#[path = "ACCDIR/acc.rs"]
mod acc;
#[cfg(all(test, not(target_arch = "wasm32")))]
#[test]
fn acc_studio() { acc::values("studio", || bake_core::doc::Doc::new_with_host(StudioHost, ())); }
