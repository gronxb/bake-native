#[path = "ACCDIR/acc.rs"]
mod acc;
mod support;
#[test]
fn acc_default() { acc::values("default", support::mock_doc); acc::taps("default", support::mock_doc); }
#[test]
fn acc_callbacks() { acc::values("callbacks", || bake_core::doc::Doc::new(Default::default(), std::ptr::dangling_mut())); }
