//! Paint effects: radial / conic gradients, shadows, outlines and filters through the
//! cascade, the binary style codec and the lint.

use crate::support::*;
use bake_css::*;

#[test]
fn radial_geometry_matches_css_images() {
    let g = style("div { background-image: radial-gradient(red, blue) }", n("div")).bg.background_radial.clone().unwrap();
    assert_eq!((g.shape, g.size), (RadialShape::Ellipse, RadialSize::FarthestCorner));
    // farthest-corner ellipse of a 200 x 100 box at its center: sqrt(2) * (100, 50).
    let (cx, cy, rx, ry) = g.geometry(200.0, 100.0);
    assert_eq!((cx, cy), (100.0, 50.0));
    assert!((rx - 100.0 * 2f64.sqrt()).abs() < 1e-9 && (ry - 50.0 * 2f64.sqrt()).abs() < 1e-9, "{rx} {ry}");
    let g = style("div { background-image: radial-gradient(circle closest-side at 25% 40px, red, blue) }", n("div")).bg.background_radial.clone().unwrap();
    assert_eq!(g.geometry(200.0, 100.0), (50.0, 40.0, 40.0, 40.0));
    let g = style("div { background-image: radial-gradient(30px 20% at right bottom, red 0, blue 10px) }", n("div")).bg.background_radial.clone().unwrap();
    assert_eq!(g.geometry(200.0, 100.0), (200.0, 100.0, 30.0, 20.0));
    // Stops along the ray: 10px of a 30px radius.
    assert!((g.resolved_stops(30.0)[1].1 - 1.0 / 3.0).abs() < 1e-9);
    assert!(style("div { background-image: radial-gradient(circle 10%, red, blue) }", n("div")).bg.background_radial.is_none());
}

#[test]
fn conic_stops_are_turn_fractions() {
    let g = style("div { background-image: conic-gradient(from 90deg at 0 0, red, blue 25%, green 180deg) }", n("div")).bg.background_conic.clone().unwrap();
    assert_eq!(g.from, 90.0);
    assert_eq!(g.center_px(100.0, 50.0), (0.0, 0.0));
    let s: Vec<f64> = g.resolved_stops().iter().map(|s| s.1).collect();
    assert_eq!(s, vec![0.0, 0.25, 0.5]);
}

#[test]
fn shadows_outline_filter_cascade() {
    let cs = style(
        "div { color: #00f; font-size: 10px; box-shadow: 1px 2px 3px 4px red, inset 0 0 1em; text-shadow: 1px 1px; \
         outline: 2px dashed; outline-offset: 0.5em; filter: blur(2px) drop-shadow(1px 1px 2px currentcolor) grayscale(150%) }",
        n("div"),
    );
    assert_eq!(cs.fx.box_shadow.len(), 2);
    assert_eq!((cs.fx.box_shadow[0].x, cs.fx.box_shadow[0].y, cs.fx.box_shadow[0].blur, cs.fx.box_shadow[0].spread), (1.0, 2.0, 3.0, 4.0));
    assert!(cs.fx.box_shadow[1].inset && cs.fx.box_shadow[1].blur == 10.0 && cs.fx.box_shadow[1].color == Rgba::rgb(0.0, 0.0, 1.0));
    assert_eq!(cs.fx.text_shadow[0].color, Rgba::rgb(0.0, 0.0, 1.0));
    assert_eq!((cs.fx.outline_style, cs.used_outline_width(), cs.fx.outline_color, cs.fx.outline_offset), (CssOutlineStyle::Dashed, 2.0, None, 5.0));
    assert_eq!(cs.fx.filter[0], CssFilterOp::Blur(2.0));
    assert_eq!(cs.fx.filter[2], CssFilterOp::Grayscale(1.0));
    assert!(cs.has_effects());
    // Round trip through the snapshot codec.
    let back = ComputedStyle::from_binary(&cs.to_binary()).unwrap();
    assert_eq!((back.fx.box_shadow.clone(), back.fx.text_shadow.clone(), back.fx.filter.clone()), (cs.fx.box_shadow.clone(), cs.fx.text_shadow.clone(), cs.fx.filter.clone()));
    assert_eq!((back.fx.outline_style, back.fx.outline_width, back.fx.outline_offset), (cs.fx.outline_style, cs.fx.outline_width, cs.fx.outline_offset));
    // Defaults: outline-style none has no used width; text-shadow inherits.
    let d = style("div { outline-width: 4px }", n("div"));
    assert_eq!(d.used_outline_width(), 0.0);
    assert!(!d.has_effects());
}

#[test]
fn effects_lint() {
    assert!(lint(".a { box-shadow: 0 1px 2px rgba(0,0,0,.2), inset 0 0 0 1px red; text-shadow: 0 1px #000; outline: 2px solid red; outline-offset: 2px; filter: blur(2px) saturate(1.5) }").is_empty());
    let ids = |css: &str| lint(css).iter().map(|d| d.id.to_owned()).collect::<Vec<_>>();
    assert_eq!(ids(".a { filter: sepia(1) }"), ["css-filter-function"]);
    assert_eq!(ids(".a { filter: url(#x) }"), ["css-value"]);
    assert_eq!(ids(".a { outline: 1px double red }"), ["css-outline-style"]);
    assert_eq!(ids(".a { outline-style: auto }"), ["css-outline-style"]);
    assert_eq!(ids(".a { backdrop-filter: blur(4px) }"), ["css-backdrop-filter"]);
    assert_eq!(ids(".a { -webkit-backdrop-filter: saturate(2) }"), ["css-backdrop-filter"]);
    assert!(ids(".a { backdrop-filter: none }").is_empty());
    // Target-scoped iOS backdrop blur: accepts blur(...) and @supports var(--tw) probes, rejects other functions.
    let ios_ids = |css: &str| lint_with(css, Some("ios"), &Vars::new()).iter().map(|d| d.id.to_owned()).collect::<Vec<_>>();
    assert!(ios_ids(".a { backdrop-filter: blur(4px) }").is_empty());
    assert!(ios_ids(".a { -webkit-backdrop-filter: var(--tw) }").is_empty());
    assert_eq!(ios_ids(".a { backdrop-filter: saturate(2) }"), ["css-backdrop-filter"]);
    let android_ids = |css: &str| {
        lint_with(css, Some("android"), &Vars::new()).iter().map(|d| d.id.to_owned()).collect::<Vec<_>>()
    };
    assert!(android_ids(".a { backdrop-filter: blur(4px) }").is_empty());
    assert!(android_ids(".a { -webkit-backdrop-filter: var(--tw) }").is_empty());
    assert_eq!(android_ids(".a { backdrop-filter: saturate(2) }"), ["css-backdrop-filter"]);
    let mac_ids = |css: &str| {
        lint_with(css, Some("mac"), &Vars::new()).iter().map(|d| d.id.to_owned()).collect::<Vec<_>>()
    };
    assert!(mac_ids(".a { backdrop-filter: blur(4px) }").is_empty());
    assert!(mac_ids(".a { -webkit-backdrop-filter: var(--tw) }").is_empty());
    assert_eq!(mac_ids(".a { backdrop-filter: saturate(2) }"), ["css-backdrop-filter"]);
    let win_ids = |css: &str| {
        lint_with(css, Some("windows"), &Vars::new()).iter().map(|d| d.id.to_owned()).collect::<Vec<_>>()
    };
    assert!(win_ids(".a { backdrop-filter: blur(4px) }").is_empty());
    assert!(win_ids(".a { -webkit-backdrop-filter: var(--tw) }").is_empty());
    assert_eq!(win_ids(".a { backdrop-filter: saturate(2) }"), ["css-backdrop-filter"]);
    assert_eq!(ids(".a { box-shadow: 0 0 10% red }"), ["css-value"]);
}

/// filter: blur() / drop-shadow() on Android: software-rasterized via `bake-core::paint_effects`
/// on every API level (including default minSdk 29 and 30), while unsupported filter functions
/// still fail closed.
#[test]
fn effects_lint_android_min_sdk() {
    let ids = |css: &str, target: &str, sdk: u32| {
        lint_with_min_sdk(css, Some(target), &Vars::new(), sdk).iter().map(|d| d.id.to_owned()).collect::<Vec<_>>()
    };
    for css in [".a { filter: blur(2px) }", ".a { filter: brightness(1.1) drop-shadow(0 1px 2px red) }"] {
        assert!(ids(css, "android", ANDROID_DEFAULT_MIN_SDK).is_empty(), "{css}");
        assert!(ids(css, "android", 30).is_empty(), "{css}");
        assert!(ids(css, "android", ANDROID_RENDER_EFFECT_SDK).is_empty(), "{css}");
        assert!(ids(css, "android", 34).is_empty(), "{css}");
        assert!(ids(css, "ios", 29).is_empty(), "{css}");
    }
    let mut vars = Vars::new();
    collect_vars(".a { filter: blur(1px) }", &mut vars);
    assert!(lint_with(".a { filter: blur(1px) }", Some("android"), &vars).is_empty());
    // Unsupported filter functions still fail closed on every Android API level.
    assert_eq!(ids(".a { filter: blur(1px) sepia(1) }", "android", 29), ["css-filter-function"]);
    assert_eq!(ids(".a { filter: blur(1px) sepia(1) }", "android", 31), ["css-filter-function"]);
    for css in [
        ".a { filter: blur(0) }",
        ".a { filter: blur(0px) }",
        ".a { filter: blur(var(--tw-enter-blur, 0)) }",
        "@keyframes enter { from { filter: blur(var(--tw-enter-blur, 0)) } }",
    ] {
        assert!(ids(css, "android", ANDROID_DEFAULT_MIN_SDK).is_empty(), "{css}");
    }
    let mut blur_vars = Vars::new();
    let blur_css = ":root { --tw-enter-blur: 4px } .a { filter: blur(var(--tw-enter-blur, 0)) } @keyframes enter { from { filter: blur(var(--tw-enter-blur, 0)) } }";
    collect_vars(blur_css, &mut blur_vars);
    assert!(
        lint_with_min_sdk(blur_css, Some("android"), &blur_vars, ANDROID_DEFAULT_MIN_SDK).is_empty(),
        "non-zero blur variable and keyframed blur must pass on Android API 29+",
    );
}

#[test]
fn outline_uses_layer_order_and_registered_initial_width() {
    let css = r#"
        @layer base, utilities;
        @property --ring { syntax: "<length>"; inherits: false; initial-value: 2px }
        .parent { --ring: 8px }
        @layer utilities { .ring { outline: var(--ring) solid blue; outline-offset: -1px } }
        @layer base { #target { outline: 4px dashed red } }
    "#;
    assert!(lint(css).is_empty());
    let child = n("div").id("target").cls("ring").key("child");
    let cs = style_in(css, n("div").cls("parent").kids(vec![child]), "child");
    assert_eq!(cs.fx.outline_style, CssOutlineStyle::Solid);
    assert_eq!(cs.used_outline_width(), 2.0);
    assert_eq!(cs.fx.outline_color, Some(Rgba::rgb(0.0, 0.0, 1.0)));
    assert_eq!(cs.fx.outline_offset, -1.0);
}
