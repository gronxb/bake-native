//! Port of `UserAgentTests.swift` (9 tests). Expected values are Chromium's getComputedStyle
//! (html.css); the WebKit values the Swift port measured in a WKWebView are noted where they differ.

use crate::support::*;
use bake_css::*;

fn ua_full(tag: &str, attrs: &[(&str, &str)], scheme: ColorScheme, css: &str) -> ComputedStyle {
    let dark_css = if scheme == ColorScheme::Dark { ":root { color-scheme: dark }" } else { "" };
    style_env(&format!("{dark_css}{css}"), n(tag).attrs(attrs), env(scheme))
}
fn ua(tag: &str) -> ComputedStyle {
    ua_full(tag, &[], ColorScheme::Light, "")
}

#[test]
fn document_defaults() {
    let r = StyleResolver::with_user_agent(crate::support::html_user_agent(), &[], env_test());
    assert_eq!(r.html_style().display, CssDisplay::Block);
    assert_eq!(r.html_style().font_size, 16.0);
    assert_eq!(r.html_style().color, Rgba::BLACK);
    assert_eq!(r.html_style().line_height, CssLineHeight::Normal);
    assert_eq!(r.body_style().margin, Edges::all(px(8.0)));
    assert_eq!(r.body_style().display, CssDisplay::Block);
    assert_eq!(r.root_style().display, CssDisplay::Block);
    assert_eq!(r.root_style().margin, Edges::all(px(0.0)));
    assert_eq!(r.canvas_background(), Rgba::WHITE);
}

#[test]
fn headings() {
    let expected = [
        ("h1", 32.0, 21.44),
        ("h2", 24.0, 19.92),
        ("h3", 18.72, 18.72),
        ("h4", 16.0, 21.28),
        ("h5", 13.28, 22.1776),
        ("h6", 10.72, 24.9776),
    ];
    for (tag, size, margin) in expected {
        let st = ua(tag);
        assert!(close(st.font_size, size), "{tag} font-size {}", st.font_size);
        assert!(close_len_eps(st.margin.top, margin, 0.05) && close_len_eps(st.margin.bottom, margin, 0.05), "{tag} margin");
        assert!(st.margin.left == px(0.0) && st.margin.right == px(0.0));
        assert!(st.font_weight == 700 && st.display == CssDisplay::Block);
    }
}

#[test]
fn blocks_and_lists() {
    let p = ua("p");
    assert!(p.display == CssDisplay::Block && p.margin == edges(px(16.0), px(0.0), px(16.0), px(0.0)));
    let ul = ua("ul");
    assert!(ul.padding.left == px(40.0) && ul.margin.top == px(16.0) && ul.list_style_type == "disc");
    assert_eq!(ua("ol").list_style_type, "decimal");
    assert_eq!(ua("li").display, CssDisplay::ListItem);
    for tag in ["div", "main", "section", "article", "header", "footer", "nav", "aside", "form", "figure", "blockquote", "pre", "hr", "table"] {
        assert_eq!(ua(tag).display, CssDisplay::Block, "{tag}");
    }
    assert_eq!(ua("blockquote").margin, edges(px(16.0), px(40.0), px(16.0), px(40.0)));
    for tag in ["span", "a", "b", "em", "code", "label"] {
        assert_eq!(ua(tag).display, CssDisplay::Inline, "{tag}");
    }
    for tag in ["button", "input", "select", "textarea", "img", "svg"] {
        assert_eq!(ua(tag).display, CssDisplay::InlineBlock, "{tag}");
    }
    for tag in ["head", "script", "style", "template"] {
        assert_eq!(ua(tag).display, CssDisplay::None);
    }
    assert_eq!(ua_full("div", &[("hidden", "")], ColorScheme::Light, "").display, CssDisplay::None);
    assert_eq!(ua_full("div", &[("hidden", "")], ColorScheme::Light, "div { display: flex }").display, CssDisplay::Flex);
}

#[test]
fn nested_lists() {
    let outer = n("ul").kids(vec![n("li").key("li").kids(vec![n("ul").key("inner")])]);
    let r = Rendered::new(&[], env_test(), outer);
    assert_eq!(r.key("inner").list_style_type, "circle");
    assert_eq!(r.key("inner").margin.top, px(0.0));
    assert_eq!(r.key("li").text_align, CssTextAlign::Left); // match-parent resolves start -> left
}

#[test]
fn inline_formatting() {
    assert!(ua("b").font_weight == 700 && ua("strong").font_weight == 700);
    assert!(ua("em").italic && ua("i").italic);
    assert!(close(ua("small").font_size, 13.3333));
    assert!(ua("u").text_decoration_underline && ua("del").text_decoration_line_through);
    assert_eq!(ua("mark").background_color, Some(rgb(255.0, 255.0, 0.0)));
    let code = ua("code");
    assert!(*code.font_family == fam(&["monospace"]) && code.font_size == 13.0); // WebKit monospace quirk
    let pre = ua("pre");
    assert!(pre.font_size == 13.0 && pre.white_space == CssWhiteSpace::Pre && pre.margin.top == px(13.0));
    // An explicit px font-size on an ancestor disables the quirk.
    assert_eq!(style_in("div { font-size: 16px }", n("div").kids(vec![n("code").key("c")]), "c").font_size, 16.0);
    // ...and it is family-driven, so author families restore the normal size.
    assert_eq!(ua_full("code", &[], ColorScheme::Light, "code { font-family: Menlo, monospace }").font_size, 16.0);
}

#[test]
fn links() {
    for scheme in [ColorScheme::Light, ColorScheme::Dark] {
        let a = ua_full("a", &[("href", "/")], scheme, "");
        assert_eq!(a.color, if scheme == ColorScheme::Dark { rgb(158.0, 158.0, 255.0) } else { rgb(0.0, 0.0, 238.0) });
        assert!(a.text_decoration_underline);
        assert_eq!(a.cursor, "pointer"); // WebKit: auto
        let plain = ua_full("a", &[], scheme, "");
        assert!(!plain.text_decoration_underline);
        assert_eq!(plain.color, if scheme == ColorScheme::Dark { Rgba::WHITE } else { Rgba::BLACK });
    }
}

#[test]
fn form_controls() {
    for scheme in [ColorScheme::Light, ColorScheme::Dark] {
        let dark = scheme == ColorScheme::Dark;
        let b = ua_full("button", &[], scheme, "");
        assert!(b.display == CssDisplay::InlineBlock && b.margin == Edges::all(px(0.0)));
        // -webkit-small-control: the default font size less 2pt (WebKit: 11px).
        assert!(close(b.font_size, 13.3333) && *b.font_family == fam(&["system-ui"]) && b.line_height == CssLineHeight::Normal);
        assert!(close_c(b.color, if dark { Rgba::WHITE } else { Rgba::BLACK }));
        assert!(close_rgba(b.background_color, Some(if dark { rgb(107.0, 107.0, 107.0) } else { rgb(239.0, 239.0, 239.0) })));
        assert!(b.border_width == Edges::all(2.0) && b.border_style == Edges::all("outset".to_owned()));
        assert_eq!(b.padding, edges(px(1.0), px(6.0), px(1.0), px(6.0))); // WebKit: 0 6px 1px
        assert!(b.text_align == CssTextAlign::Center && b.box_sizing == CssBoxSizing::BorderBox && b.cursor == "default");
        let i = ua_full("input", &[], scheme, "");
        assert_eq!(i.background_color, Some(if dark { rgb(59.0, 59.0, 59.0) } else { Rgba::WHITE }));
        assert!(
            i.border_width == Edges::all(2.0)
                && i.border_style == Edges::all("inset".to_owned())
                && i.border_color.top == if dark { rgb(133.0, 133.0, 133.0) } else { rgb(118.0, 118.0, 118.0) }
        );
        assert_eq!(i.padding, edges(px(1.0), px(2.0), px(1.0), px(2.0))); // WebKit: 2px 5px
        assert_eq!(i.cursor, "text");
        let t = ua_full("textarea", &[], scheme, "");
        assert!(t.white_space == CssWhiteSpace::PreWrap && t.border_width == Edges::all(1.0) && t.overflow_x == CssOverflow::Auto);
        assert!(*t.font_family == fam(&["monospace"]) && close(t.font_size, 13.3333) && t.padding == Edges::all(px(2.0)));
        let sel = ua_full("select", &[], scheme, "");
        assert!(sel.color == if dark { Rgba::WHITE } else { Rgba::BLACK } && sel.border_width == Edges::all(1.0));
        let hr = ua_full("hr", &[], scheme, "");
        assert!(
            hr.border_width == Edges::all(1.0)
                && hr.border_style == Edges::all("inset".to_owned())
                && hr.color == rgb(128.0, 128.0, 128.0)
        );
        assert!(hr.margin.top == px(8.0) && hr.margin.left == Length::Auto && hr.overflow_x == CssOverflow::Hidden);
    }
}

#[test]
fn replaced_elements_and_misc() {
    assert!(ua("svg").overflow_x == CssOverflow::Hidden && ua("svg").overflow_y == CssOverflow::Hidden);
    assert!(ua("img").overflow_x == CssOverflow::Visible && ua("video").overflow_x == CssOverflow::Visible);
    let f = ua("iframe");
    assert!(f.border_width == Edges::all(2.0) && f.border_style == Edges::all("inset".to_owned()) && f.border_color.top == Rgba::BLACK);
    assert_eq!(ua_full("input", &[("type", "button")], ColorScheme::Light, "").white_space, CssWhiteSpace::Pre);
    assert!(
        ua("textarea").border_color.top == rgb(118.0, 118.0, 118.0)
            && ua_full("textarea", &[], ColorScheme::Dark, "").border_color.top == rgb(133.0, 133.0, 133.0)
    );
    let fs = ua("fieldset");
    assert!(fs.margin.left == px(2.0) && close_len(fs.padding.top, 5.6) && fs.padding.left == px(12.0));
    assert!(fs.border_style == Edges::all("groove".to_owned()) && fs.border_color.top == rgb(239.0, 239.0, 239.0));
    assert_eq!(ua("dd").margin.left, px(40.0));
    assert_eq!(ua("table").box_sizing, CssBoxSizing::BorderBox);
    assert_eq!(ua("legend").padding, edges(px(0.0), px(2.0), px(0.0), px(2.0)));
    let th = ua("th");
    assert!(th.font_weight == 700 && th.text_align == CssTextAlign::Center);
}

/// Chromium-only defaults: the checkbox / radio / range margins (WebKit gives them 0),
/// `sub` / `sup` alignment, and `meter` / `progress` keeping the inherited font.
#[test]
fn chromium_control_defaults() {
    let input = |ty: &str| ua_full("input", &[("type", ty)], ColorScheme::Light, "");
    let radio = input("radio");
    assert_eq!(radio.margin, edges(px(3.0), px(3.0), px(0.0), px(5.0)));
    assert!(radio.padding == Edges::all(px(0.0)) && radio.border_width == Edges::all(0.0) && radio.background_color.is_none());
    assert_eq!(radio.box_sizing, CssBoxSizing::BorderBox);
    let checkbox = input("checkbox");
    assert_eq!(checkbox.margin, edges(px(3.0), px(3.0), px(3.0), px(4.0)));
    assert!(checkbox.border_width == Edges::all(0.0) && checkbox.cursor == "default");
    assert_eq!(input("range").margin, Edges::all(px(2.0)));
    assert_eq!(input("hidden").display, CssDisplay::None);
    assert_eq!(ua_full("input", &[("type", "hidden")], ColorScheme::Light, "input { display: block }").display, CssDisplay::None);
    assert_eq!(ua("sub").vertical_align, CssVerticalAlign::Sub);
    assert_eq!(ua("sup").vertical_align, CssVerticalAlign::Super);
    assert!(close(ua("sub").font_size, 13.3333));
    for tag in ["meter", "progress"] {
        let m = ua(tag);
        assert!(m.font_size == 16.0 && *m.font_family == fam(&["Times"]) && m.display == CssDisplay::InlineBlock, "{tag}");
    }
    let nested = n("ul").kids(vec![n("li").kids(vec![
        n("dl").key("dl"),
        n("ol").key("ol").kids(vec![n("li").kids(vec![n("menu").key("menu")])]),
    ])]);
    let r = Rendered::new(&[], env_test(), nested);
    assert_eq!(r.key("dl").margin.top, px(0.0));
    assert_eq!(r.key("ol").list_style_type, "decimal");
    assert_eq!(r.key("menu").list_style_type, "square");
}

#[test]
fn author_overrides_control_font() {
    let b = ua_full("button", &[], ColorScheme::Light, "button { font: inherit; padding: 0; border: 0; background: none; color: inherit }");
    assert!(b.font_size == 16.0 && *b.font_family == fam(&["Times"]));
    assert!(b.padding == Edges::all(px(0.0)) && b.border_width == Edges::all(0.0) && b.background_color.is_none());
    assert_eq!(b.color, Rgba::BLACK);
}
