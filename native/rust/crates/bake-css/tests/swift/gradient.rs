//! Port of `GradientTests.swift` (6 tests).

use std::collections::HashSet;

use crate::support::*;
use bake_css::*;

#[test]
fn parses_directions_and_stops() {
    let g = style("div { background-image: linear-gradient(90deg, red, blue 80%) }", n("div")).bg.background_gradient.clone().unwrap();
    assert_eq!(g.direction, GradientDirection::Angle(90.0));
    assert!(g.stops.len() == 2 && g.stops[0].position.is_none() && g.stops[1].position == Some(pct(80.0)));
    assert_eq!(
        style("div { background: linear-gradient(to bottom right, #fff, #000) }", n("div")).bg.background_gradient.clone().map(|g| g.direction),
        Some(GradientDirection::Corner { x: 1, y: 1 })
    );
    assert_eq!(
        style("div { background: linear-gradient(#fff, #000) }", n("div")).bg.background_gradient.clone().map(|g| g.direction),
        Some(GradientDirection::Angle(180.0))
    );
    assert_eq!(
        style("div { background-image: linear-gradient(to left, red 10px 20px, blue) }", n("div"))
            .bg.background_gradient.clone()
            .map(|g| g.stops.len()),
        Some(3)
    );
}

#[test]
fn resolves_current_color_and_em() {
    let g = style("div { color: red; font-size: 10px; background-image: linear-gradient(currentColor 2em, blue) }", n("div"))
        .bg.background_gradient.clone()
        .unwrap();
    assert!(g.stops[0].color == Rgba::rgb(1.0, 0.0, 0.0) && g.stops[0].position == Some(px(20.0)));
}

#[test]
fn other_images_are_not_supported() {
    assert_eq!(style("div { background-image: repeating-radial-gradient(red, blue) }", n("div")).bg.background_gradient, None);
    assert_eq!(style("div { background: url(a.png) #00f }", n("div")).background_color, Some(Rgba::rgb(0.0, 0.0, 1.0)));
    // The native author profile permits a single linear gradient.
    assert!(!lint(".a { background: url(a.png) #00f }").is_empty());
    assert!(!lint(".a { background: url(a.png), url(b.png) }").is_empty());
    assert!(!lint(".a { background-image: repeating-linear-gradient(red, blue 10px) }").is_empty());
    assert!(!lint(".a { background-image: linear-gradient(red, 30%, blue) }").is_empty(), "color hint");
    assert!(!lint(".a { background-image: radial-gradient(circle at top left, red, blue 40px) }").is_empty());
    assert!(!lint(".a { background-image: conic-gradient(from 45deg at 30% 60%, red, blue 90deg, red) }").is_empty());
    assert!(lint(".a { background: linear-gradient(135deg, #f0f, #0ff 60%) }").is_empty());
}

#[test]
fn fixes_up_stop_positions() {
    let stop = |p: Option<Length>| GradientStop { color: Rgba::BLACK, position: p };
    let g = LinearGradient {
        direction: GradientDirection::Angle(90.0),
        stops: vec![stop(None), stop(None), stop(Some(pct(60.0))), stop(Some(pct(40.0))), stop(None)],
    };
    let at: Vec<f64> = g.resolved_stops(100.0).iter().map(|s| s.1).collect();
    assert_eq!(at, vec![0.0, 0.3, 0.6, 0.6, 1.0]);
}

#[test]
fn corner_angles() {
    let g = LinearGradient { direction: GradientDirection::Corner { x: 1, y: -1 }, stops: vec![] };
    assert!((g.angle(100.0, 100.0) - 45.0).abs() < 1e-9);
    let g2 = LinearGradient { direction: GradientDirection::Corner { x: 1, y: 1 }, stops: vec![] };
    assert!((g2.angle(100.0, 100.0) - 135.0).abs() < 1e-9);
}

#[test]
fn encodes_deterministically() {
    // Styles are compared and deduplicated by their bytes: equal gradients, equal encodings.
    let mut seen: HashSet<Vec<u8>> = HashSet::new();
    for _ in 0..50 {
        let st = style("div { background: linear-gradient(to bottom right, #fde68a, #f97316 60%, #7c2d12) }", n("div"));
        seen.insert(st.to_binary());
    }
    assert_eq!(seen.len(), 1);
}

#[test]
fn background_shorthand_with_gradient_size_position_and_repeat() {
    let css = "div { background: linear-gradient(90deg, #ef4444, #3b82f6) bottom / 100% 4px no-repeat #f1f5f9 }";
    assert!(lint(css).is_empty(), "expected shorthand to pass lint: {:?}", lint(css));
    let st = style(css, n("div"));
    assert!(st.bg.background_gradient.is_some());
    assert_eq!(st.bg.background_size, CssBackgroundSize::Explicit(pct(100.0), px(4.0)));
    assert_eq!(st.bg.background_position, CssImagePosition { x: pct(50.0), y: pct(100.0) });
    assert_eq!(st.bg.background_repeat, CssBackgroundRepeat { x: false, y: false });
    assert!(st.background_color.is_some());

    // Single-layer gradient + color without explicit pos/size/repeat computes both gradient & color.
    let simple = "div { background: linear-gradient(red, blue) #f1f5f9 }";
    assert!(lint(simple).is_empty(), "expected gradient+color to pass lint: {:?}", lint(simple));
    let st_simple = style(simple, n("div"));
    assert!(st_simple.bg.background_gradient.is_some());
    assert!(st_simple.background_color.is_some());

    // Supported padding-box origin + clip combinations pass lint.
    assert!(lint(".a { background: linear-gradient(red, blue) padding-box }").is_empty());
    assert!(lint(".a { background: linear-gradient(red, blue) padding-box border-box }").is_empty());

    // Fail-closed: unsupported attachment, non-padding-box origin, duplicate colors, and misplaced `/`.
    for bad in [
        ".a { background: linear-gradient(red, blue) fixed no-repeat }",
        ".a { background: linear-gradient(red, blue) local }",
        ".a { background: linear-gradient(red, blue) content-box border-box }",
        ".a { background: linear-gradient(red, blue) bottom / 100% 4px no-repeat border-box }",
        ".a { background: linear-gradient(red, blue) #ff0000 #00ff00 no-repeat }",
        ".a { background: linear-gradient(red, blue) bottom no-repeat / 100% 4px }",
        ".a { background: linear-gradient(red, blue) bottom / 100% no-repeat 4px }",
        ".a { background: linear-gradient(90deg, red, blue) bottom / 100% 4px no-repeat, #f1f5f9 }",
        ".a { background: linear-gradient(red, blue) fixed, #fff }",
        ".a { background: none, linear-gradient(red, blue) }",
        ".a { background: red, blue }",
        ".a { background: url(a.png) fixed, #fff }",
    ] {
        assert!(!lint(bad).is_empty(), "expected lint to reject `{bad}` fail-closed");
    }
}

#[test]
fn background_shorthand_resets_prior_size_position_and_repeat_longhands() {
    let css = r#"
        .card {
            background-image: linear-gradient(90deg, #ef4444, #3b82f6);
            background-size: 100% 4px;
            background-position: bottom;
            background-repeat: no-repeat;
        }
        .card.full {
            background: linear-gradient(180deg, #10b981, #059669);
        }
    "#;
    let base = style(css, n("div").cls("card"));
    assert_eq!(base.bg.background_size, CssBackgroundSize::Explicit(pct(100.0), px(4.0)));
    assert_eq!(base.bg.background_position, CssImagePosition { x: pct(50.0), y: pct(100.0) });
    assert_eq!(base.bg.background_repeat, CssBackgroundRepeat { x: false, y: false });

    let full = style(css, n("div").cls("card full"));
    assert!(full.bg.background_gradient.is_some());
    assert_eq!(full.bg.background_size, CssBackgroundSize::Explicit(Length::Auto, Length::Auto));
    assert_eq!(full.bg.background_position, CssImagePosition::TOP_LEFT);
    assert_eq!(full.bg.background_repeat, CssBackgroundRepeat { x: true, y: true });
}
