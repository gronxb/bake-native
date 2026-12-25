//! Port of `CascadeTests.swift` (20 tests).

use crate::support::*;
use bake_css::*;

fn red() -> Rgba {
    rgb(255.0, 0.0, 0.0)
}
fn blue() -> Rgba {
    rgb(0.0, 0.0, 255.0)
}
fn green() -> Rgba {
    rgb(0.0, 128.0, 0.0)
}

#[test]
fn specificity_beats_order() {
    let st = style("#a { color: red } .b { color: blue } div { color: green }", n("div").cls("b").id("a"));
    assert_eq!(st.color, red());
}

#[test]
fn later_rule_wins_at_equal_specificity() {
    assert_eq!(style(".a { color: red } .b { color: blue }", n("div").cls("a b")).color, blue());
    assert_eq!(style(".b { color: blue } .a { color: red }", n("div").cls("a b")).color, red());
}

#[test]
fn important_beats_specificity() {
    let st = style(".b { color: blue !important } #a { color: red }", n("div").cls("b").id("a"));
    assert_eq!(st.color, blue());
    // !important with extra whitespace
    assert_eq!(style(".b { color: blue ! important } #a { color: red }", n("div").cls("b").id("a")).color, blue());
}

#[test]
fn inline_styles() {
    // inline beats any normal author rule
    assert_eq!(style("#a.b.c { color: red }", n("div").cls("b c").id("a").style(vec![("color", s("blue"))])).color, blue());
    // author !important beats inline normal
    assert_eq!(style("div { color: red !important }", n("div").style(vec![("color", s("blue"))])).color, red());
    // inline !important beats author !important
    assert_eq!(style("div { color: red !important }", n("div").style(vec![("color", s("blue !important"))])).color, blue());
}

#[test]
fn author_beats_user_agent_and_ua_important_not_needed() {
    let st = style("h1 { margin: 0 }", n("h1"));
    assert_eq!(st.margin, Edges::all(px(0.0)));
    assert_eq!(st.font_weight, 700);
}

#[test]
fn selector_list_uses_highest_matching_specificity() {
    // `.x, #y` matches via #y (1,0,0) which beats `.z` (0,1,0) later in source.
    let st = style(".x, #y { color: red } .z { color: blue }", n("div").cls("z").id("y"));
    assert_eq!(st.color, red());
}

#[test]
fn invalid_declaration_keeps_earlier_value() {
    let st = style(
        ".a { color: red; color: notacolor; width: 10px; width: -5px; padding: 1px 2px 3px 4px 5px }",
        n("div").cls("a"),
    );
    assert_eq!(st.color, red());
    assert_eq!(st.width, px(10.0));
    assert_eq!(st.padding, Edges::all(px(0.0)));
}

#[test]
fn inheritance() {
    let tree = n("div").cls("p").kids(vec![n("span").key("c")]);
    let st = style_in(
        ".p { color: red; margin: 5px; font-size: 20px; letter-spacing: 2px; cursor: pointer; text-align: right; visibility: hidden; line-height: 1.5 }",
        tree,
        "c",
    );
    assert_eq!(st.color, red());
    assert_eq!(st.margin, Edges::all(px(0.0))); // not inherited
    assert_eq!(st.font_size, 20.0);
    assert_eq!(st.letter_spacing, 2.0);
    assert_eq!(st.cursor, "pointer");
    assert_eq!(st.text_align, CssTextAlign::Right);
    assert_eq!(st.visibility, CssVisibility::Hidden);
    assert_eq!(st.line_height, CssLineHeight::Factor(1.5));
}

#[test]
fn line_height_length_inherits_as_px() {
    let tree = || n("div").kids(vec![n("span").key("c")]);
    let st = style_in("div { font-size: 10px; line-height: 2em } span { font-size: 30px }", tree(), "c");
    assert_eq!(st.line_height, CssLineHeight::Px(20.0));
    let s2 = style_in("div { font-size: 10px; line-height: 150% } span { font-size: 30px }", tree(), "c");
    assert_eq!(s2.line_height, CssLineHeight::Px(15.0));
}

#[test]
fn css_wide_keywords() {
    let tree = || n("div").cls("p").kids(vec![n("span").cls("c").key("c")]);
    let css = ".p { margin: 7px; color: red; border: 2px solid blue } .c { margin: inherit; color: initial; border-top-color: initial; } ";
    let st = style_in(css, tree(), "c");
    assert_eq!(st.margin, Edges::all(px(7.0)));
    assert_eq!(st.color, Rgba::BLACK); // initial = canvastext (light)
    let s2 = style_in(".p { color: red } .c { color: unset; display: unset; margin: 3px; margin-left: unset }", tree(), "c");
    assert_eq!(s2.color, red()); // inherited
    assert_eq!(s2.display, CssDisplay::Inline); // initial
    assert_eq!(s2.margin.left, px(0.0));
    // `all`-less `revert` behaves like unset
    assert_eq!(style_in(".p { color: red } .c { color: blue; color: revert }", tree(), "c").color, red());
}

#[test]
fn current_color() {
    let st = style(
        "div { color: red; border: 1px solid; background-color: currentColor; fill: currentcolor; stroke: currentColor }",
        n("div"),
    );
    assert_eq!(st.border_color, Edges::all(red()));
    assert_eq!(st.background_color, Some(red()));
    assert!(st.svg.fill == Some(red()) && st.svg.stroke == Some(red()));
    // `color: currentColor` inherits
    let tree = n("div").kids(vec![n("span").key("c")]);
    assert_eq!(style_in("div { color: blue } span { color: currentColor }", tree, "c").color, blue());
    // border color follows the element's own (later) color
    assert_eq!(style("div { border-color: currentColor; color: green }", n("div")).border_color.top, green());
}

#[test]
fn custom_properties_and_var() {
    let tree = n("div").cls("p").kids(vec![n("span").cls("c").key("c")]);
    let css = r#":root { --x: 10px; --color: red; --nested: var(--x); }
.p { --local: 3px; --font: "A B", serif; }
.c {
  padding: var(--x);
  margin: var(--missing, var(--also-missing, 4px)) var(--local);
  color: var(--color);
  font-family: var(--nope, "Fira Code", monospace);
  width: calc(var(--nested) * 2);
  border-color: var(--missing);
  height: var(--empty-fallback,);
}"#;
    let st = style_in(css, tree, "c");
    assert_eq!(st.padding, Edges::all(px(10.0)));
    assert_eq!(st.margin, edges(px(4.0), px(3.0), px(4.0), px(3.0)));
    assert_eq!(st.color, red());
    assert_eq!(*st.font_family, fam(&["Fira Code", "monospace"]));
    assert_eq!(st.width, px(20.0));
    assert_eq!(st.border_color.top, red()); // invalid at computed time -> unset -> currentColor
    assert_eq!(st.height, Length::Auto); // empty fallback -> invalid -> initial
    assert_eq!(st.custom_properties.get("--x").map(String::as_str), Some("10px"));
    assert_eq!(st.custom_properties.get("--nested").map(String::as_str), Some("10px"));
    assert_eq!(st.custom_properties.get("--font").map(String::as_str), Some("\"A B\", serif"));
}

#[test]
fn var_cycle_and_invalid_inherited() {
    let tree = n("div").cls("p").kids(vec![n("span").cls("c").key("c")]);
    let css = ".p { color: blue } .c { --a: var(--b); --b: var(--a); color: var(--a); --ok: 1; --gone: initial }";
    let st = style_in(css, tree, "c");
    assert_eq!(st.color, blue()); // inherited property -> inherits
    assert!(st.custom_properties.get("--a").is_none() && st.custom_properties.get("--b").is_none());
    assert_eq!(st.custom_properties.get("--ok").map(String::as_str), Some("1"));
    // custom properties are case-sensitive
    assert_eq!(style(":root { --X: 1px } div { padding: var(--x, 9px) }", n("div")).padding.top, px(9.0));
}

#[test]
fn var_in_shorthands_is_expanded_per_element() {
    let st = style(
        ":root { --b: 2px dashed rgb(1, 2, 3); --p: 1px 2px } div { border: var(--b); padding: var(--p) 5px; background: var(--bg, #00ff00 url(x.png)) }",
        n("div"),
    );
    assert_eq!(st.border_width, Edges::all(2.0));
    assert_eq!(st.border_style, Edges::all("dashed".to_owned()));
    assert_eq!(st.border_color.left, rgb(1.0, 2.0, 3.0));
    assert_eq!(st.padding, edges(px(1.0), px(2.0), px(5.0), px(2.0)));
    assert_eq!(st.background_color, Some(rgb(0.0, 255.0, 0.0)));
    assert!(st.bg.background_image.is_some());
    // later longhand overrides pending shorthand
    let s2 = style(":root { --b: 1px solid red } div { border: var(--b); border-left-width: 4px }", n("div"));
    assert_eq!(s2.border_width, edges(1.0, 1.0, 1.0, 4.0));
}

#[test]
fn color_scheme_drives_system_colors() {
    let html = Rendered::new(&[":root { color-scheme: dark }"], env(ColorScheme::Light), n("div"));
    let r = &html.resolver;
    assert_eq!(r.html_style().color_scheme, ColorScheme::Dark);
    assert_eq!(r.html_style().color, Rgba::WHITE);
    assert_eq!(r.canvas_background(), rgb(18.0, 18.0, 18.0));
    let both = Rendered::new(&[":root { color-scheme: light dark }"], env(ColorScheme::Dark), n("div"));
    assert_eq!(both.resolver.html_style().color_scheme, ColorScheme::Dark);
    let none = Rendered::new(&[], env(ColorScheme::Dark), n("div"));
    assert_eq!(none.resolver.html_style().color_scheme, ColorScheme::Light); // no color-scheme: page stays light
    assert_eq!(none.resolver.html_style().color, Rgba::BLACK);
    assert_eq!(none.resolver.canvas_background(), Rgba::WHITE);
}

#[test]
fn blockification() {
    let tree = n("div").cls("flex").key("tree").kids(vec![
        n("span").key("a"),
        n("button").key("b"),
        n("div").cls("abs").key("c").kids(vec![n("i").key("ci")]),
    ]);
    let r = Rendered::new(
        &[".flex { display: inline-flex } span { display: inline-flex } .abs { position: absolute; display: inline }"],
        env_test(),
        tree,
    );
    assert_eq!(r.key("tree").display, CssDisplay::InlineFlex);
    assert_eq!(r.key("a").display, CssDisplay::Flex);
    assert_eq!(r.key("b").display, CssDisplay::Block);
    assert_eq!(r.key("c").display, CssDisplay::Block);
    assert_eq!(r.key("ci").display, CssDisplay::Inline);
}

#[test]
fn text_decoration_propagation() {
    let tree = n("a").attr("href", "#").key("tree").kids(vec![n("span").key("inner"), n("em").cls("ib").key("ib")]);
    let r = Rendered::new(&[".ib { display: inline-block }"], env_test(), tree);
    assert!(r.key("tree").text_decoration_underline);
    assert!(!r.key("inner").text_decoration_underline && r.key("inner").underline_in_effect);
    assert!(!r.key("ib").underline_in_effect);
}

#[test]
fn overflow_and_border_post_processing() {
    let st = style("div { overflow: hidden visible; border-width: 5px }", n("div"));
    assert!(st.overflow_x == CssOverflow::Hidden && st.overflow_y == CssOverflow::Auto);
    assert_eq!(st.border_width, Edges::all(0.0)); // style none
    let s2 = style("div { overflow: clip; border-left: thick double }", n("div"));
    assert!(s2.overflow_x == CssOverflow::Clip && s2.overflow_y == CssOverflow::Clip);
    assert!(s2.border_width.left == 5.0 && s2.border_width.top == 0.0);
}

#[test]
fn presentation_hints_lose_to_author_rules() {
    let svg = n("svg").attrs(&[("width", "24"), ("height", "50%"), ("fill", "green")]).key("svg").kids(vec![
        n("path").cls("p").attrs(&[("fill", "red"), ("stroke", "blue"), ("stroke-width", "3")]).key("path"),
    ]);
    let r = Rendered::new(&[".p { fill: black }"], env_test(), svg);
    assert!(r.key("svg").width == px(24.0) && r.key("svg").height == pct(50.0));
    assert_eq!(r.key("svg").svg.fill, Some(green()));
    assert_eq!(r.key("path").svg.fill, Some(Rgba::BLACK));
    assert_eq!(r.key("path").svg.stroke, Some(blue()));
    assert_eq!(r.key("path").svg.stroke_width, 3.0);
}

#[test]
fn style_attribute_string() {
    let r = StyleResolver::with_user_agent(crate::support::html_user_agent(), &[], env_test());
    let tree = Tree::new(n("div"));
    // Swift sets `n.parentElement = r.root`; here the top node's `parent()` is None (mounted under root).
    let st = r.resolve_style_attribute(&tree.node(0), "color: red; /* c */ padding: 2px !important", None, Some(r.root_style()));
    assert!(st.color == red() && st.padding == Edges::all(px(2.0)));
}

/// CSS nesting lowers as Chromium applies it: nested style rules, nested `@media` (every
/// enclosing condition must hold), declarations in order around nested rules.
#[test]
fn css_nesting_lowers() {
    let css = ".a {
  color: red;
  @media (min-width: 700px) {
    color: blue;
    @media (prefers-color-scheme: dark) { color: green; }
  }
  & > .b { color: rgb(1, 2, 3); }
  .c & { color: rgb(4, 5, 6); }
  @supports not (-bake-native: true) { color: black; }
}";
    let tree = n("div").kids(vec![n("div").cls("a").key("a").kids(vec![n("p").cls("b").key("b")])]);
    let wide = Rendered::new(&[css], env_w(ColorScheme::Light, 800.0), tree.clone());
    assert_eq!(wide.key("a").color, rgb(0.0, 0.0, 255.0));
    assert_eq!(wide.key("b").color, rgb(1.0, 2.0, 3.0));
    let narrow = Rendered::new(&[css], env_w(ColorScheme::Light, 600.0), tree.clone());
    assert_eq!(narrow.key("a").color, rgb(255.0, 0.0, 0.0));
    let dark_wide = Rendered::new(&[css], env_w(ColorScheme::Dark, 800.0), tree.clone());
    assert_eq!(dark_wide.key("a").color, rgb(0.0, 128.0, 0.0));
    let dark_narrow = Rendered::new(&[css], env_w(ColorScheme::Dark, 600.0), tree);
    assert_eq!(dark_narrow.key("a").color, rgb(255.0, 0.0, 0.0));
    let c = Rendered::new(&[css], env_test(), n("div").cls("c").kids(vec![n("div").cls("a").key("a")]));
    assert_eq!(c.key("a").color, rgb(4.0, 5.0, 6.0));
    // Order: a declaration after a nested rule comes after it.
    let later = ".a { @media (min-width: 1px) { color: blue; } color: red; }";
    assert_eq!(style(later, n("div").cls("a")).color, rgb(255.0, 0.0, 0.0));
    assert!(lint(css).is_empty(), "{:?}", lint(css));
    // Nested size container queries are supported; style() container queries still fail closed.
    assert!(lint(".a { @container (width > 1px) { color: red } }").is_empty());
    assert_eq!(lint(".a { @container style(--x: 1) { color: red } }")[0].id, "css-container-feature");
}

#[test]
fn scroll_margin_and_scroll_padding_cascade_and_lint() {
    let css = r#"
.m { scroll-margin-block: 8px 12px; scroll-margin-inline: 4px 16px; }
.m-rtl { direction: rtl; scroll-margin-inline: 4px 16px; }
.m-neg { scroll-margin: -6px; }
.p { scroll-padding-block: 10px 20%; scroll-padding-inline: 5px auto; }
.p-rtl { direction: rtl; scroll-padding-inline: 5px 15px; }
"#;
    assert!(lint(css).is_empty(), "{:?}", lint(css));

    let m = style(css, n("div").cls("m"));
    assert_eq!(m.c1.scroll_margin, Edges::new(px(8.0), px(16.0), px(12.0), px(4.0)));

    let m_rtl = style(css, n("div").cls("m-rtl"));
    assert_eq!(m_rtl.c1.scroll_margin, Edges::new(px(0.0), px(4.0), px(0.0), px(16.0)));

    let m_neg = style(css, n("div").cls("m-neg"));
    assert_eq!(m_neg.c1.scroll_margin, Edges::all(px(-6.0)));

    let p = style(css, n("div").cls("p"));
    assert_eq!(p.c1.scroll_padding, Edges::new(px(10.0), Length::Auto, Length::Percent(20.0), px(5.0)));

    let p_rtl = style(css, n("div").cls("p-rtl"));
    assert_eq!(p_rtl.c1.scroll_padding, Edges::new(Length::Auto, px(5.0), Length::Auto, px(15.0)));

    // CSS Scroll Snap 1: scroll-margin forbids percentages and auto; scroll-padding forbids negatives.
    assert_eq!(lint(".bad { scroll-margin-top: 10% }")[0].id, "css-value");
    assert_eq!(lint(".bad { scroll-margin-top: auto }")[0].id, "css-value");
    assert_eq!(lint(".bad { scroll-padding-top: -4px }")[0].id, "css-value");
}
