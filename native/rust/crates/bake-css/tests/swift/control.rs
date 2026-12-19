//! Port of `ControlAppearanceTests.swift` (6 tests).

use crate::support::*;
use bake_css::*;

#[test]
fn unstyled_controls_are_native() {
    assert!(style("", n("button")).native_appearance);
    assert!(style("button { color: red; padding: 8px; font-size: 20px }", n("button")).native_appearance);
    assert!(style("", n("input")).native_appearance);
}

#[test]
fn only_controls_with_a_native_counterpart() {
    assert!(style("", n("input").attr("type", "search")).native_appearance);
    assert!(style("", n("input").attr("type", "Password")).native_appearance);
    assert!(style("", n("input").attr("type", "checkbox")).native_appearance); // system form controls
    assert!(style("", n("input").attr("type", "range")).native_appearance);
    assert!(style("", n("select")).native_appearance);
    assert!(!style("", n("input").attr("type", "file")).native_appearance);
    assert!(!style("", n("textarea")).native_appearance);
    assert!(!style("textarea { appearance: auto }", n("textarea")).native_appearance);
}

/// The shipped baseline is web-only. Native controls keep their host appearance.
#[test]
fn control_baseline_is_web_only() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../../packages/core/src/controls.css");
    let css = std::fs::read_to_string(path).expect("packages/core/src/controls.css");
    assert!(style(&css, n("button")).native_appearance);
    assert!(style(&css, n("input")).native_appearance);
    assert!(style(&css, n("button").cls("native")).native_appearance);
    assert!(style(&css, n("input").cls("native")).native_appearance);
    assert!(!style(&css, n("textarea").cls("native")).native_appearance);
    assert!(!style(&format!("{css} .b {{ background: red }}"), n("button").cls("native b")).native_appearance);
    // The web-only button padding cannot override an author reset on native.
    assert_eq!(style(&format!("{css} * {{ padding: 0 }}"), n("button")).padding.left, px(0.0));
    assert_eq!(style(&format!("{css} button {{ border-radius: 2px }}"), n("button")).border_radius.top_left, px(2.0));
    assert_eq!(style(&format!("{css} .x {{ padding-left: 1px }}"), n("button").cls("x")).padding.left, px(1.0));
}

#[test]
fn author_paint_makes_the_box_the_authors() {
    assert!(!style("button { background: #eee }", n("button")).native_appearance);
    assert!(!style(".b { border: 1px solid red }", n("button").cls("b")).native_appearance);
    assert!(!style("input { border-radius: 4px }", n("input")).native_appearance);
    assert!(!style("", n("button").style(vec![("backgroundColor", s("red"))])).native_appearance);
}

#[test]
fn appearance_decides() {
    assert!(!style("button { appearance: none }", n("button")).native_appearance);
    assert!(!style("button { -webkit-appearance: none }", n("button")).native_appearance);
    assert!(style("button { background: red; appearance: auto }", n("button")).native_appearance);
    assert_eq!(style("button { appearance: button }", n("button")).appearance, CssAppearance::Auto);
}

#[test]
fn survives_the_binary_codec() {
    let st = style("button { appearance: none }", n("button"));
    let back = ComputedStyle::from_binary(&st.to_binary()).unwrap();
    assert!(back.appearance == CssAppearance::None && !back.native_appearance);
}
