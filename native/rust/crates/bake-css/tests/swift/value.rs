//! Port of `ValueTests.swift` (Unit 7 + Color 5 + Shorthand 11 + Media 3 + InlineStyle 4 = 30 tests).

use crate::support::*;
use bake_css::*;

// MARK: - UnitTests

#[test]
fn absolute_and_relative_units() {
    let tree = n("div").cls("p").kids(vec![n("div").cls("c").key("c")]);
    let css = "html { font-size: 20px }
.p { font-size: 10px }
.c {
  font-size: 2em;            /* parent's font-size -> 20px */
  padding-top: 1em;          /* own font-size -> 20px */
  padding-right: 1rem;       /* html font-size -> 20px */
  padding-bottom: 10%;
  padding-left: 2ch;         /* 0.5em approx -> 20px */
  margin-top: 10vw;          /* 80px */
  margin-right: 10vh;        /* 60px */
  margin-bottom: 50dvh;      /* 300px */
  margin-left: 12pt;         /* 16px */
  width: 1in; height: 2.54cm; min-width: 10svh; min-height: 10lvh; max-width: 1ex; max-height: 10vmin;
  top: 10vmax; left: -3px; right: 1.5e1px;
}";
    let st = style_in(css, tree, "c");
    assert_eq!(st.font_size, 20.0);
    assert_eq!(st.padding, edges(px(20.0), px(20.0), pct(10.0), px(20.0)));
    assert_eq!(st.margin, edges(px(80.0), px(60.0), px(300.0), px(16.0)));
    assert_eq!(st.width, px(96.0));
    assert!(close_len(st.height, 96.0));
    assert!(st.min_width == px(60.0) && st.min_height == px(60.0));
    assert_eq!(st.max_width, px(10.0));
    assert_eq!(st.max_height, px(60.0));
    assert!(st.top == px(80.0) && st.left == px(-3.0) && st.right == px(15.0));
}

#[test]
fn rem_uses_root_font_size_and_html_rem_uses_initial() {
    let mut e = MediaEnvironment::new(ColorScheme::Light, 800.0, 600.0);
    e.root_font_size = 18.0;
    let r = Rendered::new(&["html { font-size: 2rem } div { padding: 1rem }"], e, n("div"));
    assert_eq!(r.resolver.html_style().font_size, 36.0);
    assert_eq!(r.app().padding.top, px(36.0));
    // medium / keywords follow the environment's default size
    assert_eq!(Rendered::new(&["div { font-size: medium }"], e, n("div")).app().font_size, 18.0);
    assert_eq!(Rendered::new(&[], e, n("div")).resolver.html_style().font_size, 18.0);
}

#[test]
fn rem_on_root_uses_its_own_font_size_except_for_font_size() {
    let sheet = StyleSheet::new("html { font-size: 62.5%; padding: 2rem; margin: 1em }");
    let r = StyleResolver::new(&[&sheet], env_test());
    assert_eq!(r.html_style().font_size, 10.0);
    assert_eq!(r.html_style().padding.top, px(20.0));
    assert_eq!(r.html_style().margin.top, px(10.0));
    let sheet2 = StyleSheet::new("html { font-size: 2rem }");
    let r2 = StyleResolver::new(&[&sheet2], env_test());
    assert_eq!(r2.html_style().font_size, 32.0);
}

#[test]
fn calc() {
    let css = "div {
  width: calc(100% - 2rem);
  height: calc(10px + 2em);      /* 10 + 32 */
  min-width: calc(50% / 2);
  max-width: calc((100vw - 200px) * 0.5);
  margin-left: -webkit-calc(3 * 4px);
  padding-left: max(10px, 2rem);
  padding-right: min(10px, 2rem);
  padding-top: clamp(1rem, 5vw, 3rem);
  padding-bottom: calc(1px + calc(2px * 3));
  font-size: 16px;
  line-height: calc(1 + 0.5);
  margin-top: min(10%, 20%);
}";
    let st = style(css, n("div"));
    assert_eq!(st.width, Length::Calc { px: -32.0, percent: 100.0 });
    assert_eq!(st.width.resolve(Some(200.0)), Some(168.0));
    assert_eq!(st.height, px(42.0));
    assert_eq!(st.min_width, pct(25.0));
    assert_eq!(st.max_width, px(300.0));
    assert_eq!(st.margin.left, px(12.0));
    assert_eq!(st.padding.left, px(32.0));
    assert_eq!(st.padding.right, px(10.0));
    assert_eq!(st.padding.top, px(40.0));
    assert_eq!(st.padding.bottom, px(7.0));
    assert_eq!(st.line_height, CssLineHeight::Factor(1.5));
    assert_eq!(st.margin.top, pct(10.0));
}

#[test]
fn nested_and_mixed_percent_math() {
    let css = "div {
  width: min(200px, 100%);
  height: clamp(100px, 50%, 180px);
  min-width: calc(100% - min(40px, 20%));
  padding-left: max(12px, min(10%, 32px));
  max-width: clamp(16px, calc(2vw + 8px), 32px);
  margin-left: min(100px, max(40px, 10%));
  padding-right: calc(min(200px, 100%) / 2);
}";
    // env_test() is 800x600, so 2vw = 16px, calc(2vw + 8px) = 24px -> folds to Px(24.0).
    let st = style(css, n("div"));
    assert_eq!(st.width.resolve(Some(300.0)), Some(200.0));
    assert_eq!(st.width.resolve(Some(150.0)), Some(150.0));
    assert_eq!(st.width.resolve(None), None);

    assert_eq!(st.height.resolve(Some(160.0)), Some(100.0));
    assert_eq!(st.height.resolve(Some(300.0)), Some(150.0));
    assert_eq!(st.height.resolve(Some(500.0)), Some(180.0));

    assert_eq!(st.min_width.resolve(Some(100.0)), Some(80.0));
    assert_eq!(st.min_width.resolve(Some(300.0)), Some(260.0));

    assert_eq!(st.padding.left.resolve(Some(200.0)), Some(20.0));
    assert_eq!(st.padding.left.resolve(Some(400.0)), Some(32.0));
    assert_eq!(st.padding.left.resolve(Some(80.0)), Some(12.0));

    // Pure-px nested expression folds immediately to Length::Px.
    assert_eq!(st.max_width, px(24.0));

    assert_eq!(st.margin.left.resolve(Some(200.0)), Some(40.0));
    assert_eq!(st.margin.left.resolve(Some(600.0)), Some(60.0));
    assert_eq!(st.margin.left.resolve(Some(1500.0)), Some(100.0));

    assert_eq!(st.padding.right.resolve(Some(150.0)), Some(75.0));
    assert_eq!(st.padding.right.resolve(Some(300.0)), Some(100.0));

    // StyleBinary round-trip preserves non-linear math lengths losslessly.
    let bytes = st.to_binary();
    let decoded = ComputedStyle::from_binary(&bytes).unwrap();
    assert_eq!(decoded.width, st.width);
    assert_eq!(decoded.height, st.height);
    assert_eq!(decoded.min_width, st.min_width);
    assert_eq!(decoded.padding.left, st.padding.left);
    assert_eq!(decoded.width.resolve(Some(150.0)), Some(150.0));
    assert_eq!(decoded.padding.left.resolve(Some(200.0)), Some(20.0));

    // Infix arithmetic inside min()/max()/clamp(), plus font-size & line-height math.
    // Use a class selector so the synthetic `<div id="root">` stays at 16px.
    let infix = style(
        ".box {
  width: min(100% - 32px, 480px);
  font-size: clamp(14px, 120%, 24px);
  line-height: max(18px, 150%);
}",
        n("div").cls("box"),
    );
    assert_eq!(infix.width.resolve(Some(400.0)), Some(368.0));
    assert_eq!(infix.width.resolve(Some(600.0)), Some(480.0));
    // Default parent font-size is 16px -> 120% = 19.2px clamped in [14, 24] = 19.2px.
    assert!((infix.font_size - 19.2).abs() < 1e-6);
    // line-height: max(18px, 150% of 19.2px = 28.8px) = 28.8px.
    assert!(matches!(infix.line_height, CssLineHeight::Px(v) if (v - 28.8).abs() < 1e-9));

    // Non-finite overflow & excessively deep non-linear chains are rejected cleanly.
    let overflow = style("div { width: 50px; width: calc(1e308px * 10); }", n("div"));
    assert_eq!(overflow.width, px(50.0));
    let deep_chain = format!(
        "div {{ width: 50px; width: calc({}); }}",
        (0..70).map(|_| "min(1px, 1%)").collect::<Vec<_>>().join(" + ")
    );
    assert_eq!(style(&deep_chain, n("div")).width, px(50.0));
}

#[test]
fn font_size_keywords_and_relative() {
    let fs = |parent: &str, value: &str| -> f64 {
        let tree = n("div").cls("p").kids(vec![n("span").cls("c").key("c")]);
        style_in(&format!(".p {{ font-size: {parent} }} .c {{ font-size: {value} }}"), tree, "c").font_size
    };
    assert_eq!(fs("16px", "xx-small"), 9.0);
    assert_eq!(fs("16px", "small"), 13.0);
    assert_eq!(fs("16px", "x-large"), 24.0);
    assert_eq!(fs("16px", "xx-large"), 32.0);
    assert!(close(fs("16px", "larger"), 19.2));
    assert!(close(fs("16px", "smaller"), 13.3333));
    assert_eq!(fs("10px", "150%"), 15.0);
    assert_eq!(fs("10px", "0.5rem"), 8.0);
}

#[test]
fn font_weights() {
    let w = |parent: &str, value: &str| -> i64 {
        let tree = n("div").cls("p").kids(vec![n("span").cls("c").key("c")]);
        style_in(&format!(".p {{ font-weight: {parent} }} .c {{ font-weight: {value} }}"), tree, "c").font_weight
    };
    assert_eq!(w("400", "bold"), 700);
    assert_eq!(w("700", "normal"), 400);
    assert_eq!(w("400", "bolder"), 700);
    assert_eq!(w("700", "bolder"), 900);
    assert_eq!(w("300", "bolder"), 400);
    assert_eq!(w("700", "lighter"), 400);
    assert_eq!(w("400", "lighter"), 100);
    assert_eq!(w("400", "600"), 600);
    assert_eq!(w("400", "1001"), 400); // invalid -> inherited
}

#[test]
fn letter_spacing_and_line_height() {
    let st = style("div { font-size: 20px; letter-spacing: 0.1em; line-height: 24px }", n("div"));
    assert!(close(st.letter_spacing, 2.0));
    assert_eq!(st.line_height, CssLineHeight::Px(24.0));
    assert_eq!(style("div { letter-spacing: normal; line-height: normal }", n("div")).line_height, CssLineHeight::Normal);
}

// MARK: - ColorTests

fn c(v: &str) -> Rgba {
    style(&format!("div {{ color: {v} }}"), n("div")).color
}

#[test]
fn hex() {
    assert_eq!(c("#f00"), rgb(255.0, 0.0, 0.0));
    assert_eq!(c("#F00A"), rgba(255.0, 0.0, 0.0, 170.0 / 255.0));
    assert_eq!(c("#23272f"), rgb(35.0, 39.0, 47.0));
    assert_eq!(c("#ffffff1a"), rgba(255.0, 255.0, 255.0, 26.0 / 255.0));
    assert_eq!(c("#ggg"), Rgba::BLACK); // invalid -> initial
}

#[test]
fn functional() {
    assert_eq!(c("rgb(1, 2, 3)"), rgb(1.0, 2.0, 3.0));
    assert_eq!(c("rgba(255, 255, 255, 0.1)"), rgba(255.0, 255.0, 255.0, 0.1));
    assert_eq!(c("rgb(255 0 0 / 50%)"), rgba(255.0, 0.0, 0.0, 0.5));
    assert_eq!(c("rgb(100% 0% 0% / 0.25)"), rgba(255.0, 0.0, 0.0, 0.25));
    assert_eq!(c("rgba(0 0 0 / .5)"), rgba(0.0, 0.0, 0.0, 0.5));
    assert!(close_c(c("hsl(120, 100%, 50%)"), rgb(0.0, 255.0, 0.0)));
    assert!(close_c(c("hsl(0 100% 50% / 0.5)"), rgba(255.0, 0.0, 0.0, 0.5)));
    assert!(close_c(c("hsla(240deg, 100%, 50%, 1)"), rgb(0.0, 0.0, 255.0)));
    assert!(close_c(c("hsl(0.5turn 100% 25%)"), rgb(0.0, 128.0, 128.0)));
    assert!(close_c(c("hwb(0 0% 0%)"), rgb(255.0, 0.0, 0.0)));
    assert_eq!(c("RGB(1,2,3)"), rgb(1.0, 2.0, 3.0));
}

#[test]
fn named_and_special() {
    assert_eq!(c("rebeccapurple"), rgb(102.0, 51.0, 153.0));
    assert_eq!(c("CornflowerBlue"), rgb(100.0, 149.0, 237.0));
    assert_eq!(c("transparent"), Rgba::TRANSPARENT);
    assert_eq!(style("div { background: transparent }", n("div")).background_color, None);
    assert_eq!(c("light-dark(red, blue)"), rgb(255.0, 0.0, 0.0));
    assert_eq!(
        style_env("div { color: light-dark(red, blue) }", n("div"), env(ColorScheme::Dark)).color,
        rgb(255.0, 0.0, 0.0)
    ); // no color-scheme -> light
    assert_eq!(style(":root { color-scheme: dark } div { color: light-dark(red, blue) }", n("div")).color, rgb(0.0, 0.0, 255.0));
    assert_eq!(named_colors().len(), 148);
}

#[test]
fn system_colors_follow_scheme() {
    let a = || n("a").attr("href", "/");
    assert_eq!(style_env("", a(), env(ColorScheme::Light)).color, rgb(0.0, 0.0, 238.0));
    assert_eq!(style_env(":root { color-scheme: dark }", a(), env(ColorScheme::Dark)).color, rgb(158.0, 158.0, 255.0));
    assert_eq!(
        style(":root { color-scheme: dark } div { background-color: Canvas; color: CanvasText }", n("div")).background_color,
        Some(rgb(18.0, 18.0, 18.0))
    );
}

/// Blink's default system colors (no OS mapping; Chromium on Linux), light and dark.
#[test]
fn system_colors_are_chromiums() {
    #[rustfmt::skip]
    let table: &[(&str, [u8; 3], [u8; 3])] = &[
        ("Canvas", [255, 255, 255], [18, 18, 18]),
        ("CanvasText", [0, 0, 0], [255, 255, 255]),
        ("LinkText", [0, 0, 238], [158, 158, 255]),
        ("VisitedText", [85, 26, 139], [208, 173, 240]),
        ("ActiveText", [255, 0, 0], [255, 0, 0]),
        ("ButtonFace", [239, 239, 239], [107, 107, 107]),
        ("ButtonText", [0, 0, 0], [255, 255, 255]),
        ("ButtonBorder", [0, 0, 0], [255, 255, 255]),
        ("Field", [255, 255, 255], [59, 59, 59]),
        ("FieldText", [0, 0, 0], [255, 255, 255]),
        ("GrayText", [128, 128, 128], [128, 128, 128]),
        ("Highlight", [25, 103, 210], [25, 103, 210]),
        ("HighlightText", [255, 255, 255], [255, 255, 255]),
        ("SelectedItem", [25, 103, 210], [153, 200, 255]),
        ("SelectedItemText", [255, 255, 255], [59, 59, 59]),
        ("Mark", [255, 255, 0], [255, 255, 0]),
        ("MarkText", [0, 0, 0], [0, 0, 0]),
        ("AccentColor", [0, 117, 255], [0, 117, 255]),
        ("AccentColorText", [255, 255, 255], [255, 255, 255]),
        ("ThreeDFace", [239, 239, 239], [107, 107, 107]),
        ("Window", [255, 255, 255], [18, 18, 18]),
        ("WindowText", [0, 0, 0], [255, 255, 255]),
        ("-webkit-link", [0, 0, 238], [158, 158, 255]),
        ("-webkit-activelink", [255, 0, 0], [255, 158, 158]),
    ];
    for (name, light, dark) in table {
        for (scheme, want) in [(ColorScheme::Light, light), (ColorScheme::Dark, dark)] {
            let css = format!(":root {{ color-scheme: light dark }} div {{ color: {name} }}");
            let got = style_env(&css, n("div"), env(scheme)).color;
            let want = rgb(want[0] as f64, want[1] as f64, want[2] as f64);
            assert_eq!(got, want, "{name} ({scheme:?})");
        }
    }
}

#[test]
fn opacity() {
    assert_eq!(style("div { opacity: 0.5 }", n("div")).opacity, 0.5);
    assert_eq!(style("div { opacity: 40% }", n("div")).opacity, 0.4);
    assert_eq!(style("div { opacity: 3 }", n("div")).opacity, 1.0);
}

// MARK: - ShorthandTests

fn sh(decls: &str) -> ComputedStyle {
    style(&format!(".t {{ {decls} }}"), n("div").cls("t"))
}

#[test]
fn box_shorthands() {
    assert_eq!(sh("margin: 1px").margin, Edges::all(px(1.0)));
    assert_eq!(sh("margin: 1px 2px").margin, edges(px(1.0), px(2.0), px(1.0), px(2.0)));
    assert_eq!(sh("margin: 1px 2px 3px").margin, edges(px(1.0), px(2.0), px(3.0), px(2.0)));
    assert_eq!(sh("margin: 1px auto 3px 4px").margin, edges(px(1.0), Length::Auto, px(3.0), px(4.0)));
    assert_eq!(sh("padding: 3rem 1.5rem").padding, edges(px(48.0), px(24.0), px(48.0), px(24.0)));
    assert!(sh("inset: 0 auto").top == px(0.0) && sh("inset: 0 auto").right == Length::Auto);
    assert_eq!(
        sh("margin-inline: auto; margin-block: 4px 8px").margin,
        edges(px(4.0), Length::Auto, px(8.0), Length::Auto)
    );
    assert_eq!(sh("padding-inline-start: 5px").padding.left, px(5.0));
}

#[test]
fn borders() {
    let b = sh("border: 2px dashed #f00");
    assert!(
        b.border_width == Edges::all(2.0)
            && b.border_style == Edges::all("dashed".to_owned())
            && b.border_color == Edges::all(rgb(255.0, 0.0, 0.0))
    );
    let t = sh("color: blue; border-top: solid");
    assert!(t.border_width.top == 3.0 && t.border_width.left == 0.0 && t.border_color.top == rgb(0.0, 0.0, 255.0));
    let w = sh("border-style: solid; border-width: 1px 2px; border-color: red green blue");
    assert_eq!(w.border_width, edges(1.0, 2.0, 1.0, 2.0));
    assert!(w.border_color.bottom == rgb(0.0, 0.0, 255.0) && w.border_color.left == rgb(0.0, 128.0, 0.0));
    assert_eq!(sh("border: thin solid").border_width.top, 1.0);
    assert_eq!(sh("border: none").border_width, Edges::all(0.0));
    assert_eq!(sh("border: 1px solid red; border: 0").border_width, Edges::all(0.0));
    assert_eq!(sh("border: 1px solid red blue").border_width, Edges::all(0.0)); // invalid
}

#[test]
fn initial_border_width_is_medium() {
    assert_eq!(sh("border-style: solid").border_width, Edges::all(3.0));
    assert_eq!(sh("border-top-style: dashed").border_width, edges(3.0, 0.0, 0.0, 0.0));
    assert_eq!(sh("border-style: solid; border-width: initial").border_width, Edges::all(3.0));
}

#[test]
fn border_radius() {
    assert_eq!(sh("border-radius: 0.9rem").border_radius, Corners::all(px(14.4)));
    let r = sh("border-radius: 1px 2px 3px");
    assert_eq!(r.border_radius, Corners::new(px(1.0), px(2.0), px(3.0), px(2.0)));
    let e = sh("border-radius: 10px 20px / 5px");
    assert_eq!(e.border_radius, Corners::new(px(10.0), px(20.0), px(10.0), px(20.0)));
    assert_eq!(e.border_radius_vertical, Corners::all(px(5.0)));
    assert_eq!(sh("border-radius: 50%").border_radius, Corners::all(pct(50.0)));
    assert_eq!(sh("border-top-left-radius: 4px 8px").border_radius_vertical.top_left, px(8.0));
}

#[test]
fn background() {
    assert_eq!(sh("background: #fff").background_color, Some(Rgba::WHITE));
    assert_eq!(
        sh("background: url(a.png) no-repeat center / cover, linear-gradient(red, blue) rgb(1 2 3)").background_color,
        Some(rgb(1.0, 2.0, 3.0))
    );
    assert_eq!(sh("background: url(a.png)").background_color, None);
    assert_eq!(sh("background-color: red; background: none").background_color, None);
}

#[test]
fn flex() {
    let f = |v: &str| {
        let x = sh(&format!("flex: {v}"));
        (x.flex_grow, x.flex_shrink, x.flex_basis)
    };
    assert_eq!(f("1"), (1.0, 1.0, CssFlexBasis::Length(pct(0.0))));
    assert_eq!(f("auto"), (1.0, 1.0, CssFlexBasis::Length(Length::Auto)));
    assert_eq!(f("none"), (0.0, 0.0, CssFlexBasis::Length(Length::Auto)));
    assert_eq!(f("1 1 0"), (1.0, 1.0, CssFlexBasis::Length(px(0.0))));
    assert_eq!(f("2 3"), (2.0, 3.0, CssFlexBasis::Length(pct(0.0))));
    assert_eq!(f("2 30px"), (2.0, 1.0, CssFlexBasis::Length(px(30.0))));
    assert_eq!(f("10rem"), (1.0, 1.0, CssFlexBasis::Length(px(160.0))));
    assert_eq!(f("initial"), (0.0, 1.0, CssFlexBasis::Length(Length::Auto)));
    assert_eq!(f("0 0 content"), (0.0, 0.0, CssFlexBasis::Content));
    let ff = sh("flex-flow: column wrap");
    assert!(ff.flex_direction == CssFlexDirection::Column && ff.flex_wrap == CssFlexWrap::Wrap);
    assert_eq!(sh("flex-flow: wrap-reverse").flex_direction, CssFlexDirection::Row);
}

#[test]
fn gaps_and_placement() {
    let g = sh("gap: 1px 2px");
    assert!(g.row_gap == px(1.0) && g.column_gap == px(2.0));
    assert_eq!(sh("gap: normal").row_gap, px(0.0));
    assert_eq!(sh("grid-gap: 5%").column_gap, pct(5.0));
    let p = sh("place-items: center start");
    assert!(p.align_items == CssAlign::Center && p.justify_items == CssAlign::Start);
    let pc = sh("place-content: space-between");
    assert!(pc.align_content == CssAlign::SpaceBetween && pc.justify_content == CssAlign::SpaceBetween);
    let ps = sh("place-self: end");
    assert!(ps.align_self == CssAlign::End && ps.justify_self == CssAlign::End);
    assert_eq!(sh("align-items: safe center").align_items, CssAlign::Center);
    assert_eq!(sh("align-items: first baseline").align_items, CssAlign::Baseline);
}

#[test]
fn grid() {
    use GridTrack as G;
    let t = sh(
        "grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr)); grid-template-rows: [a] 100px auto [b] minmax(min-content, 2fr) repeat(2, 10%)",
    );
    assert_eq!(t.grid.grid_template_columns, vec![G::RepeatAutoFit(vec![G::Minmax(Box::new(G::Length(px(240.0))), Box::new(G::Fr(1.0)))])]);
    assert_eq!(
        t.grid.grid_template_rows,
        vec![
            G::LineNames(vec!["a".into()]),
            G::Length(px(100.0)),
            G::Auto,
            G::LineNames(vec!["b".into()]),
            G::Minmax(Box::new(G::MinContent), Box::new(G::Fr(2.0))),
            G::RepeatCount(2, vec![G::Length(pct(10.0))]),
        ]
    );
    assert_eq!(
        sh("grid-template-columns: repeat(auto-fill, 100px) 50px").grid.grid_template_columns,
        vec![G::RepeatAutoFill(vec![G::Length(px(100.0))]), G::Length(px(50.0))]
    );
    assert_eq!(
        sh("grid-template-columns: 100px fit-content(50%)").grid.grid_template_columns,
        vec![G::Length(px(100.0)), G::FitContent(pct(50.0))]
    );
    // CSS Grid 1 §7.2.3.2: intrinsic tracks cannot be combined with auto-fill/auto-fit.
    assert_eq!(
        sh("grid-template-columns: repeat(auto-fill, 100px) fit-content(50%)").grid.grid_template_columns,
        vec![]
    );
    let gt = sh("grid-template: auto 1fr / 1fr 2fr");
    assert!(gt.grid.grid_template_rows == vec![G::Auto, G::Fr(1.0)] && gt.grid.grid_template_columns == vec![G::Fr(1.0), G::Fr(2.0)]);
    let gc = sh("grid-column: 1 / -1; grid-row: span 2");
    assert_eq!(gc.grid.grid_column, CssGridPlacement::new(CssGridLine::Line(1), CssGridLine::Line(-1)));
    assert_eq!(gc.grid.grid_row, CssGridPlacement::new(CssGridLine::Span(2), CssGridLine::Auto));
    let ga = sh("grid-area: 2 / 3 / span 2");
    assert!(
        ga.grid.grid_row == CssGridPlacement::new(CssGridLine::Line(2), CssGridLine::Span(2))
            && ga.grid.grid_column.start == CssGridLine::Line(3)
    );
    assert_eq!(sh("grid-template-columns: none").grid.grid_template_columns, vec![]);
}

/// Line names, named placements and `grid-template-areas`.
#[test]
fn grid_names() {
    use GridTrack as G;
    let n = |v: &[&str]| G::LineNames(v.iter().map(|s| s.to_string()).collect());
    let t = sh("grid-template-columns: [full-start] 10px [Main main-start] repeat(2, [c] 1fr) [full-end]");
    assert_eq!(
        t.grid.grid_template_columns,
        vec![
            n(&["full-start"]),
            G::Length(px(10.0)),
            n(&["Main", "main-start"]),
            G::RepeatCount(2, vec![n(&["c"]), G::Fr(1.0)]),
            n(&["full-end"]),
        ]
    );
    // Adjacent name lists, `span` / `auto` as names, and names alone do not parse.
    for bad in ["[a] [b] 1fr", "[span] 1fr", "[auto] 1fr", "[a]", "repeat(2, repeat(2, 1px))"] {
        assert_eq!(sh(&format!("grid-template-columns: {bad}")).grid.grid_template_columns, vec![], "{bad}");
    }
    let named = CssGridLine::Named;
    let gc = sh("grid-column: Main / span c 2; grid-row: 2 b / span x");
    assert_eq!(gc.grid.grid_column, CssGridPlacement::new(named("Main".into(), 0), CssGridLine::NamedSpan("c".into(), 2)));
    assert_eq!(gc.grid.grid_row, CssGridPlacement::new(named("b".into(), 2), CssGridLine::NamedSpan("x".into(), 1)));
    let ga = sh("grid-area: hd");
    assert!(ga.grid.grid_row == CssGridPlacement::new(named("hd".into(), 0), named("hd".into(), 0)) && ga.grid.grid_column == ga.grid.grid_row);
    for bad in ["0 a", "span 0 a", "span", "a b", "2 span a", "span -1 a"] {
        assert_eq!(sh(&format!("grid-column-start: {bad}")).grid.grid_column.start, CssGridLine::Auto, "{bad}");
    }
    let a = sh("grid-template-areas: \"hd hd hd\" \"nav main .\" '. main ...'").grid.grid_template_areas.clone().unwrap();
    assert_eq!((a.rows, a.columns), (3, 3));
    let area = |name: &str| a.areas.iter().find(|x| x.name == name).map(|x| (x.row_start, x.row_end, x.column_start, x.column_end));
    assert_eq!(area("hd"), Some((1, 2, 1, 4)));
    assert_eq!(area("nav"), Some((2, 3, 1, 2)));
    assert_eq!(area("main"), Some((2, 4, 2, 3)));
    // Not rectangles, ragged rows, trash tokens.
    for bad in ["\"a b a\"", "\"a a\" \"a b\"", "\"a b\" \"c\"", "\"a #\"", "a"] {
        assert_eq!(sh(&format!("grid-template-areas: {bad}")).grid.grid_template_areas, None, "{bad}");
    }
}

/// `grid-auto-rows` / `grid-auto-columns` / `grid-auto-flow`.
#[test]
fn grid_auto() {
    use GridTrack as G;
    let t = sh("grid-auto-rows: 20px minmax(10px, auto); grid-auto-columns: 1fr; grid-auto-flow: dense column");
    assert_eq!(t.grid.grid_auto_rows, vec![G::Length(px(20.0)), G::Minmax(Box::new(G::Length(px(10.0))), Box::new(G::Auto))]);
    assert_eq!(t.grid.grid_auto_columns, vec![G::Fr(1.0)]);
    assert_eq!(t.grid.grid_auto_flow, CssGridAutoFlow::ColumnDense);
    for (v, want) in [
        ("row", CssGridAutoFlow::Row),
        ("column", CssGridAutoFlow::Column),
        ("dense", CssGridAutoFlow::RowDense),
        ("row dense", CssGridAutoFlow::RowDense),
        ("DENSE ROW", CssGridAutoFlow::RowDense),
    ] {
        assert_eq!(sh(&format!("grid-auto-flow: {v}")).grid.grid_auto_flow, want, "{v}");
    }
    for bad in ["row column", "dense dense", "rows", "row dense row", ""] {
        assert_eq!(sh(&format!("grid-auto-flow: column; grid-auto-flow: {bad}")).grid.grid_auto_flow, CssGridAutoFlow::Column, "{bad}");
    }
    // `<track-size>+`: no repeat(), no line names.
    for bad in ["repeat(2, 1fr)", "[a] 1fr", "none", "-1px"] {
        assert_eq!(sh(&format!("grid-auto-rows: 5px; grid-auto-rows: {bad}")).grid.grid_auto_rows, vec![G::Length(px(5.0))], "{bad}");
    }
    let back = ComputedStyle::from_binary(&t.to_binary()).unwrap();
    assert_eq!((back.grid.grid_auto_rows.clone(), back.grid.grid_auto_columns.clone(), back.grid.grid_auto_flow), (t.grid.grid_auto_rows.clone(), t.grid.grid_auto_columns.clone(), t.grid.grid_auto_flow));
}

#[test]
fn font() {
    let f = sh("font: italic bold 12px/30px Georgia, \"Times New Roman\", serif");
    assert!(f.italic && f.font_weight == 700 && f.font_size == 12.0 && f.line_height == CssLineHeight::Px(30.0));
    assert_eq!(*f.font_family, fam(&["Georgia", "Times New Roman", "serif"]));
    let f2 = sh("line-height: 3; font: 1.25rem system-ui");
    assert!(f2.font_size == 20.0 && f2.line_height == CssLineHeight::Normal && *f2.font_family == fam(&["system-ui"]));
    let f3 = sh("font: 600 1em/1.5 -apple-system, BlinkMacSystemFont");
    assert!(
        f3.font_weight == 600
            && f3.line_height == CssLineHeight::Factor(1.5)
            && *f3.font_family == fam(&["-apple-system", "BlinkMacSystemFont"])
    );
    assert_eq!(sh("font: bold").font_weight, 400); // invalid (no size/family)
    assert_eq!(*sh("font-family: SF Mono, SFMono-Regular, ui-monospace").font_family, fam(&["SF Mono", "SFMono-Regular", "ui-monospace"]));
}

#[test]
fn text_and_lists() {
    assert!(sh("text-decoration: underline dotted red").text_decoration_underline);
    assert!(!sh("text-decoration: none").text_decoration_underline);
    assert!(sh("text-decoration-line: underline line-through").text_decoration_line_through);
    assert_eq!(sh("list-style: none").list_style_type, "none");
    assert_eq!(sh("list-style: square inside").list_style_type, "square");
    assert_eq!(sh("text-transform: uppercase; white-space: pre-wrap").text_transform, CssTextTransform::Uppercase);
    assert_eq!(sh("white-space: nowrap").white_space, CssWhiteSpace::Nowrap);
    let o = sh("overflow: hidden auto");
    assert!(o.overflow_x == CssOverflow::Hidden && o.overflow_y == CssOverflow::Auto);
    assert_eq!(sh("overflow: hidden").overflow_y, CssOverflow::Hidden);
}

#[test]
fn misc() {
    let m = sh(
        "position: sticky; z-index: 5; order: -1; box-sizing: border-box; visibility: collapse; cursor: url(x.cur), pointer; font-style: oblique 10deg",
    );
    assert!(
        m.position == CssPosition::Sticky && m.z_index == Some(5) && m.order == -1 && m.box_sizing == CssBoxSizing::BorderBox
    );
    assert!(m.visibility == CssVisibility::Collapse && m.cursor == "pointer" && m.italic);
    assert_eq!(sh("z-index: auto").z_index, None);
    assert_eq!(sh("display: flow-root").display, CssDisplay::Block);
    assert_eq!(sh("display: inline flex").display, CssDisplay::InlineFlex);
    // Transitions of properties native does not animate are dropped (and linted); others apply.
    let tr = sh("transition: background 0.15s, border-color 0.15s; transform: translateY(-1px)");
    assert!(
        tr.transform == vec![TransformOp::Translate(px(0.0), px(-1.0))]
            && tr.declared.get("display").map(String::as_str) == Some("block")
    );
    assert_eq!(sh("max-width: none; max-height: 10px").max_width, Length::None);
    assert_eq!(sh("width: fit-content").width, Length::Auto);
    assert_eq!(sh("max-width: max-content").max_width, Length::None);
    assert_eq!(sh("max-width: 5px; max-width: none").max_width, Length::None); // `none` must parse (not drop)
}

// MARK: - MediaTests

fn mcolor(css: &str, w: f64, scheme: ColorScheme) -> Rgba {
    style_env(css, n("div"), env_w(scheme, w)).color
}
fn mc(css: &str) -> Rgba {
    mcolor(css, 800.0, ColorScheme::Light)
}

#[test]
fn width_queries() {
    let red = rgb(255.0, 0.0, 0.0);
    assert_eq!(mc("@media (min-width: 600px) { div { color: red } }"), red);
    assert_eq!(mc("@media (min-width: 900px) { div { color: red } }"), Rgba::BLACK);
    assert_eq!(mc("@media (max-width: 50em) { div { color: red } }"), red); // 800 <= 800
    assert_eq!(mc("@media (width >= 600px) { div { color: red } }"), red);
    assert_eq!(mc("@media (400px <= width < 800px) { div { color: red } }"), Rgba::BLACK);
    assert_eq!(mc("@media (400px <= width <= 800px) { div { color: red } }"), red);
    assert_eq!(mc("@media (width: 800px) { div { color: red } }"), red);
}

#[test]
fn logic() {
    let red = rgb(255.0, 0.0, 0.0);
    assert_eq!(mc("@media screen and (min-width: 100px) { div { color: red } }"), red);
    assert_eq!(mc("@media only screen and (min-width: 100px) and (max-width: 200px) { div { color: red } }"), Rgba::BLACK);
    assert_eq!(mc("@media print { div { color: red } }"), Rgba::BLACK);
    assert_eq!(mc("@media not print { div { color: red } }"), red);
    assert_eq!(mc("@media print, (min-width: 10px) { div { color: red } }"), red);
    assert_eq!(mc("@media all { div { color: red } }"), red);
    assert_eq!(mc("@media not (min-width: 900px) { div { color: red } }"), red);
    assert_eq!(mc("@media (min-width: 900px) or (orientation: landscape) { div { color: red } }"), red);
    assert_eq!(mc("@media (hover: hover) and (pointer: fine) { div { color: red } }"), red);
    assert_eq!(mc("@media (prefers-reduced-motion: reduce) { div { color: red } }"), Rgba::BLACK);
    assert_eq!(mc("@media (unknown-feature: 1) { div { color: red } }"), Rgba::BLACK);
}

#[test]
fn color_scheme_and_nesting() {
    let css = "@media (prefers-color-scheme: dark) { div { color: red } } @media screen { @media (prefers-color-scheme: light) { div { color: blue } } }";
    assert_eq!(mcolor(css, 800.0, ColorScheme::Dark), rgb(255.0, 0.0, 0.0));
    assert_eq!(mcolor(css, 800.0, ColorScheme::Light), rgb(0.0, 0.0, 255.0));
    assert_eq!(mc("@supports (display: grid) { div { color: red } }"), rgb(255.0, 0.0, 0.0));
    assert_eq!(mc("@layer base { div { color: red } }"), rgb(255.0, 0.0, 0.0));
}

// MARK: - InlineStyleTests

#[test]
fn numbers_get_px_unless_unitless() {
    let st = style(
        "",
        n("div").style(vec![
            ("width", num(100.0)),
            ("height", num(12.5)),
            ("marginTop", num(0.0)),
            ("paddingLeft", num(8.0)),
            ("opacity", num(0.5)),
            ("lineHeight", num(1.5)),
            ("flex", num(1.0)),
            ("zIndex", num(2.0)),
            ("fontWeight", num(700.0)),
            ("flexGrow", num(2.0)),
            ("order", num(3.0)),
            ("fontSize", InlineValue::from(20.0f32)),
            ("--gap", num(4.0)),
            ("gap", s("var(--gap)")),
        ]),
    );
    assert!(st.width == px(100.0) && st.height == px(12.5));
    assert!(st.margin.top == px(0.0) && st.padding.left == px(8.0));
    assert_eq!(st.opacity, 0.5);
    assert_eq!(st.line_height, CssLineHeight::Factor(1.5));
    assert_eq!(st.flex_grow, 2.0); // longhand beats the `flex` shorthand
    assert!(st.flex_shrink == 1.0 && st.flex_basis == CssFlexBasis::Length(pct(0.0)));
    assert!(st.z_index == Some(2) && st.font_weight == 700 && st.order == 3);
    assert_eq!(st.font_size, 20.0);
    assert_eq!(st.custom_properties.get("--gap").map(String::as_str), Some("4"));
    assert_eq!(st.row_gap, px(0.0)); // "4" is not a valid length -> invalid at computed time -> initial
}

#[test]
fn strings_keys_and_junk() {
    let st = style(
        "",
        n("div").style(vec![
            ("backgroundColor", s("red")),
            ("WebkitBoxSizing", s("border-box")),
            ("border-top-width", s("3px")),
            ("borderTopStyle", s("solid")),
            ("color", InlineValue::Null),
            ("display", InlineValue::Bool(true)),
            ("textAlign", s("")),
        ]),
    );
    assert_eq!(st.background_color, Some(rgb(255.0, 0.0, 0.0)));
    assert_eq!(st.box_sizing, CssBoxSizing::BorderBox);
    assert_eq!(st.border_width.top, 3.0);
    assert!(st.color == Rgba::BLACK && st.display == CssDisplay::Block && st.text_align == CssTextAlign::Start);
}

#[test]
fn json_numbers_from_bridge() {
    // Swift parses `{"width": 50, "opacity": 0.25, "hidden": false, "margin": "1rem"}` with
    // JSONSerialization (NSNumber; `false` is a CFBoolean and dropped).
    let st = style(
        "",
        n("div").style(vec![
            ("width", num(50.0)),
            ("opacity", num(0.25)),
            ("hidden", InlineValue::Bool(false)),
            ("margin", s("1rem")),
        ]),
    );
    assert_eq!(st.width, px(50.0));
    assert_eq!(st.opacity, 0.25);
    assert_eq!(st.margin, Edges::all(px(16.0)));
}

#[test]
fn shorthand_then_longhand() {
    let st = style(
        "",
        n("div").style(vec![
            ("padding", num(10.0)),
            ("paddingTop", num(2.0)),
            ("border", s("1px solid red")),
            ("borderColor", s("blue")),
        ]),
    );
    assert_eq!(st.padding, edges(px(2.0), px(10.0), px(10.0), px(10.0)));
    assert_eq!(st.border_color.top, rgb(0.0, 0.0, 255.0));
}
