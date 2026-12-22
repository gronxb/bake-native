//! W3C Selectors Level 4 §6.3.1 attribute selector matching across HTML and SVG elements
//! (Issues #434 and #382).

#[path = "support/mod.rs"]
mod support;

use bake_css::*;
use support::*;

#[test]
fn svg_attribute_names_match_case_sensitively_while_html_matches_case_insensitively() {
    let css = r#"
        .alert > [viewBox] { transform: translateY(2px); }
        .alert > [viewbox] { opacity: 0.25; }
        [viewBox="0 0 24 24"] { width: 20px; }
        [viewbox="0 0 24 24"] { height: 99px; }
        [viewBox^="0 0"] { z-index: 5; }
        [DATA-FOO="bar"] { margin-top: 8px; }
        [data-foo="bar"] { color: #ff0000; }
        [aria-label="Close"] { letter-spacing: 2px; }
    "#;

    let tree = n("bake-container").cls("alert").kids(vec![
        n("svg")
            .key("svg")
            .attrs(&[
                ("viewBox", "0 0 24 24"),
                ("data-foo", "bar"),
                ("aria-label", "Close"),
            ]),
        n("bake-container")
            .key("view")
            .attrs(&[
                ("viewbox", "0 0 24 24"),
                ("data-foo", "bar"),
                ("aria-label", "Close"),
            ]),
        n("bake-text")
            .key("text")
            .attrs(&[("data-foo", "bar"), ("aria-label", "Close")]),
    ]);

    let r = Rendered::new(&[css], env_test(), tree);

    // SVG: [viewBox], [viewBox="0 0 24 24"], [viewBox^="0 0"] match; [viewbox] / [viewbox=...] / [DATA-FOO] do NOT.
    let svg = r.key("svg");
    assert_eq!(svg.transform, vec![TransformOp::Translate(px(0.0), px(2.0))]);
    assert_eq!(svg.opacity, 1.0, "[viewbox] must not match case-sensitive SVG element");
    assert_eq!(svg.margin.top, px(0.0), "[DATA-FOO] must not match case-sensitive SVG element");
    assert_eq!(svg.width, px(20.0));
    assert_eq!(svg.height, Length::Auto);
    assert_eq!(svg.z_index, Some(5));
    assert_eq!(svg.color, rgb(255.0, 0.0, 0.0));
    assert_eq!(svg.letter_spacing, 2.0);

    // HTML / BakeNative <bake-container>: attribute names match ASCII case-insensitively.
    let view = r.key("view");
    assert_eq!(view.transform, vec![TransformOp::Translate(px(0.0), px(2.0))]);
    assert_eq!(view.opacity, 0.25, ".alert > [viewbox] must match HTML element case-insensitively");
    assert_eq!(view.margin.top, px(8.0), "[DATA-FOO] must match HTML element case-insensitively");
    assert_eq!(view.width, px(20.0));
    assert_eq!(view.height, px(99.0));
    assert_eq!(view.z_index, Some(5));
    assert_eq!(view.color, rgb(255.0, 0.0, 0.0));
    assert_eq!(view.letter_spacing, 2.0);

    // HTML / BakeNative <bake-text>: [DATA-FOO], [data-foo="bar"], [aria-label="Close"] match.
    let text = r.key("text");
    assert_eq!(text.margin.top, px(8.0));
    assert_eq!(text.color, rgb(255.0, 0.0, 0.0));
    assert_eq!(text.letter_spacing, 2.0);
}

#[test]
fn html_case_insensitive_value_attributes_remain_case_sensitive_on_svg() {
    let css = r#"
        [type="TEXT"] { opacity: 0.4; }
        [type="TEXT" i] { width: 42px; }
    "#;
    let html_input = style(css, n("input").attr("type", "text"));
    assert_eq!(html_input.opacity, 0.4);
    assert_eq!(html_input.width, px(42.0));

    let svg = style(css, n("svg").attr("type", "text"));
    assert_eq!(svg.opacity, 1.0, "HTML-only case-insensitive value rule must stay case-sensitive on <svg>");
    assert_eq!(svg.width, px(42.0), "explicit `i` flag still matches ASCII case-insensitively on <svg>");
}
