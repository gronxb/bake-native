use super::*;
use bake_css::{ColorScheme, MediaEnvironment, StyleSheet};

/// What the three paint: for each box `-`, or its parts, and `below` when it lies behind every box of the page.
fn looks(css: &str) -> [String; 3] {
    let sheet = StyleSheet::new(css);
    let resolver = StyleResolver::new(&[&sheet], MediaEnvironment::new(ColorScheme::Light, 200., 120.));
    page_looks([resolver.html_style(), resolver.body_style(), resolver.root_style()]).map(|look| {
        let Some(look) = look else { return "-".into() };
        assert_eq!(look.c1.pointer_events, CssPointerEvents::None, "{css}");
        let parts = [
            ("colour", look.background_color.is_some()),
            ("image", look.bg.has_image()),
            ("border", look.border_width.top > 0.),
            ("shadow", !look.fx.box_shadow.is_empty()),
            ("outline", look.fx.outline_style != CssOutlineStyle::None),
            ("below", look.z_index == Some(i64::from(i32::MIN))),
        ];
        parts.iter().filter(|part| part.1).map(|part| part.0).collect::<Vec<_>>().join(" ")
    })
}

#[test]
fn each_box_paints_what_the_window_does_not_take() {
    let gradient = "background: linear-gradient(red, blue)";
    for (css, expected) in [
        ("", ["-", "-", "-"]),
        ("html, body, #root { height: 100%; margin: 0; border-radius: 9px; opacity: .5; overflow: hidden }", ["-", "-", "-"]),
        ("#root { background: red }", ["-", "-", "colour"]),
        ("body { background: red }", ["-", "-", "-"]),
        ("html { background: red }", ["-", "-", "-"]),
        ("html, body { background: red }", ["-", "colour", "-"]),
        ("body { background: red; border: 1px solid }", ["-", "border", "-"]),
        ("html { border: 1px solid; background: red }", ["border below", "-", "-"]),
        (&format!("#root {{ {gradient} }}"), ["-", "-", "image"]),
        (&format!("body {{ {gradient} }}"), ["image below", "-", "-"]),
        (&format!("html {{ {gradient} }} body {{ background: red }}"), ["image below", "colour", "-"]),
        ("#root { box-shadow: 0 0 4px red }", ["-", "-", "shadow"]),
        ("#root { outline: 2px solid red }", ["-", "-", "outline"]),
        ("#root { background: rgba(255, 0, 0, 0); border: 3px solid transparent; outline: 0 solid red }", ["-", "-", "-"]),
        ("#root { background: red; visibility: hidden }", ["-", "-", "-"]),
        ("#root { background: red; display: contents }", ["-", "-", "-"]),
        ("#root { background: red } html { display: none }", ["-", "-", "-"]),
    ] {
        assert_eq!(looks(css), expected, "{css}");
    }
}

/// A box is behind what its page puts behind the content (`z-index: -1`) when it, or a box in it, is a stacking context.
#[test]
fn a_box_lies_below_all_when_it_holds_the_layers() {
    let all = "html { background: white; border: 1px solid } body, #root { background: red }";
    for (css, body, root) in [
        ("", false, false),
        ("#root { position: relative }", false, false),
        ("#root { z-index: 0 }", false, false),
        ("#root { position: relative; z-index: 0 }", true, true),
        ("body { display: flex } #root { z-index: 0 }", true, true),
        ("html { display: grid } body { display: contents } #root { z-index: 0 }", false, true),
        ("#root { isolation: isolate }", true, true),
        ("#root { transform: translateX(0) }", true, true),
        ("#root { opacity: .9 }", true, true),
        ("#root { filter: blur(0) }", true, true),
        ("#root { filter: blur(3px) }", false, false),
        ("#root { position: sticky }", true, true),
        ("body { isolation: isolate }", true, false),
    ] {
        let mark = |below| if below { "colour below" } else { "colour" };
        let body = if css.contains("body { display: contents }") { "-" } else { mark(body) };
        assert_eq!(looks(&format!("{all} {css}")), ["border below", body, mark(root)], "{css}");
    }
}
