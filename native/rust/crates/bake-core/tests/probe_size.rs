//! PROBE, not for main: prints the size of the computed style as a failure.
#[test]
fn probe_size_of_the_computed_style() {
    assert_eq!(size_of::<bake_core::style::StyleComputed>(), 0);
}
