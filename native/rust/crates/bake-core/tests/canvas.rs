//! What a page paints behind everything, as Chromium 159 does: html's background, else body's
//! (propagated to the canvas), else the `Canvas` system color for the root's used color-scheme.
//! A page that declares no color-scheme is white even when the system is dark; hosts paint
//! [`Doc::canvas_argb`], never a system color of their own. `bake_doc_root_bg_argb` stays the
//! author's background only (0 when unset), as its C ABI documents.

#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use support::mock_doc;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use support::MockDoc as Doc;

const WHITE: u32 = 0xffff_ffff;
const DARK_CANVAS: u32 = 0xff12_1212;

unsafe fn doc(dark: bool, css: Option<&str>) -> Box<Doc> {
    let mut doc = mock_doc();
    doc.set_environment(dark, 2.0, false, "en");
    if let Some(css) = css {
        doc.load_stylesheet(css);
    }
    doc.commit(390.0, 844.0);
    doc
}

unsafe fn canvas(dark: bool, css: Option<&str>) -> u32 {
    doc(dark, css).canvas_argb()
}

unsafe fn author_bg(dark: bool, css: Option<&str>) -> u32 {
    doc(dark, css).root_bg_argb()
}

#[test]
fn a_page_without_a_color_scheme_is_white_in_dark_mode() {
    unsafe {
        // Calibration: 0 (no color) lets the host paint the system's dark background.
        assert_eq!(canvas(true, None), WHITE);
        assert_eq!(canvas(true, Some("body { margin: 0 }")), WHITE);
        assert_eq!(canvas(false, Some("body { margin: 0 }")), WHITE);
        // The C ABI still reports no author background.
        assert_eq!(author_bg(true, None), 0);
        assert_eq!(author_bg(true, Some("body { margin: 0 }")), 0);
    }
}

#[test]
fn a_dark_color_scheme_paints_the_dark_canvas_in_dark_mode() {
    unsafe {
        let css = ":root { color-scheme: light dark }";
        assert_eq!(canvas(true, Some(css)), DARK_CANVAS);
        assert_eq!(canvas(false, Some(css)), WHITE);
        assert_eq!(author_bg(true, Some(css)), 0);
    }
}

#[test]
fn a_partly_transparent_background_lies_over_the_canvas_color() {
    unsafe {
        let css = |scheme: &str| format!(":root {{ {scheme} }} body {{ background: rgba(255, 0, 0, 0.2) }}");
        assert_eq!(canvas(false, Some(&css(""))), 0xffff_cccc);
        assert_eq!(canvas(false, Some(&css("color-scheme: dark"))), 0xff41_0e0e);
    }
}

/// The root is a box over the body: `root_bg_argb` is its own color, the canvas shows both.
#[test]
fn a_partly_transparent_root_lies_over_the_body() {
    unsafe {
        for (css, want) in [("body { background: #0000ff }", 0xff33_00cc), ("body { margin: 0 }", 0xffff_cccc)] {
            let mut doc = doc(false, Some(css));
            let root = doc.root;
            doc.set_style(root, StyleKey::BackgroundColor, 0x33ff_0000u32 as f64, UNIT_POINT);
            doc.commit(390.0, 844.0);
            assert_eq!(doc.canvas_argb(), want, "{css}");
            assert_eq!(doc.root_bg_argb(), 0x33ff_0000, "{css}");
        }
    }
}

#[test]
fn html_background_wins_over_body_background() {
    unsafe {
        let both = "html { background: #ff0000 } body { background: #0000ff }";
        assert_eq!(author_bg(false, Some(both)), 0xffff_0000);
        assert_eq!(canvas(false, Some(both)), 0xffff_0000);
        let body = "html { background: transparent } body { background: #0000ff }";
        assert_eq!(author_bg(true, Some(body)), 0xff00_00ff);
        assert_eq!(canvas(true, Some(body)), 0xff00_00ff);
    }
}
