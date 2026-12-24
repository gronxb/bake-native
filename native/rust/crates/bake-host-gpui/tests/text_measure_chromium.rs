//! Windows: what bake-text over DirectWrite measures is what Chromium lays out.
//! A file of its own, without a `BakeDesktopHost`: the installed engine is shared by every test of
//! a process, and a host installs one without these fonts.
#![cfg(windows)]

use std::path::Path;
use std::sync::Once;

use bake_host_gpui::text_measure::{font_metrics, install_with_faces, measure};

/// The parity5 fonts, and "Regular only": the regular file without its bold one.
fn install_parity_fonts() {
    static INSTALLED: Once = Once::new();
    INSTALLED.call_once(|| {
        let fonts = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/e2e/parity5");
        let regular = r#"font-family: "Regular only"; src: url("BakeParitySans-Regular.ttf"); font-weight: 400"#;
        let regular = bake_text::FontFaceSet::from_manifest_css(&[regular.into()], &fonts.join("fonts"));
        install_with_faces(Some(&fonts), regular);
    });
}

/// Widths and heights Chromium lays out for the parity5 font (react-view-defaults' chromium.json).
#[test]
fn measures_what_chromium_lays_out() {
    install_parity_fonts();
    let family = Some("Bake Parity Sans");
    let label = "Label text that runs past its box";
    // `.label { font-size: 20px; line-height: 24px; white-space: nowrap }`: 288.46875 wide.
    let (w, _) = measure(label, family, 20.0, 400, 0, f32::INFINITY).unwrap();
    assert_eq!(w, 288.46875);
    // Wrapped at 120px it fills its box over more than one line.
    let (w, h) = measure(label, family, 20.0, 400, 0, 120.0).unwrap();
    let (_, one) = measure("Label", family, 20.0, 400, 0, 120.0).unwrap();
    assert_eq!(w, 120.0);
    assert!(h >= 2.0 * one, "{h} for one line of {one}");
    // A clamp keeps only `max_lines` of them.
    let (_, clamped) = measure(label, family, 20.0, 400, 1, 120.0).unwrap();
    assert_eq!(clamped, one);
    // tests/rn-parity-suite `<Text style={{fontWeight: '700'}}>Outer bold{' '}<Text>accent</Text></Text>`
    // at 14px: where Chromium starts "accent" (the run's space included). With the bold file, and
    // with the regular one alone, which is emboldened and keeps its advances.
    for (family, chromium) in [("Bake Parity Sans", 77.0625), ("Regular only", 73.1875)] {
        let (lead, _) = measure("Outer bold ", Some(family), 14.0, 700, 0, f32::INFINITY).unwrap();
        assert_eq!(lead, chromium, "{family}");
    }
}

/// Chromium's inline box content areas for Bake Parity Sans (rounded ascent + descent):
/// 17 at 12px (rn-migration's badge), 21 at 15px and 29 at 20px (react-view-defaults), 24 at
/// 16px (css-c1-paint); no line gap, so `line-height: normal` is the same.
#[test]
fn font_metrics_are_what_chromium_rounds() {
    install_parity_fonts();
    let family = Some("Bake Parity Sans");
    for (fs, want) in [(12.0, (14.0, 3.0, 17.0)), (15.0, (17.0, 4.0, 21.0)), (16.0, (19.0, 5.0, 24.0)), (20.0, (23.0, 6.0, 29.0))] {
        assert_eq!(font_metrics(family, fs, 400), Some(want), "{fs}px");
    }
}
