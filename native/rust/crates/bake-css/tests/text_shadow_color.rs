//! Which shadow layers take the color of the text, and how the style codec keeps that.

use bake_css::{ComputedStyle, CssShadow, CssTextShadows, Rgba, StyleBinaryError};

#[path = "support/mod.rs"]
#[allow(dead_code)]
mod support;
use support::*;

const BLUE: Rgba = Rgba { r: 0.0, g: 0.0, b: 1.0, a: 1.0 };

fn on_blue(shadows: &CssTextShadows) -> Vec<Rgba> {
    shadows.in_color(BLUE).map(|shadow| shadow.color).collect()
}

#[test]
fn only_a_layer_without_its_own_color_takes_the_color_of_the_text() {
    let lime = Rgba::rgb(0.0, 1.0, 0.0);
    let half = Rgba::new(0.0, 0.0, 1.0, 0.5);
    let cs = style(
        "div { color: red; text-shadow: 1px 2px, 3px 4px lime, 5px 6px CURRENTCOLOR, \
         7px 8px color-mix(in srgb, currentColor 50%, transparent) }",
        n("div"),
    );
    assert_eq!(on_blue(&cs.fx.text_shadow), [BLUE, lime, BLUE, half]);
    // The rest of a layer stays.
    let moved: Vec<_> = cs.fx.text_shadow.in_color(BLUE).map(|s| (s.x, s.y)).collect();
    assert_eq!(moved, [(1.0, 2.0), (3.0, 4.0), (5.0, 6.0), (7.0, 8.0)]);
}

/// The same resolved color with another origin is another value: the children of the element get another color.
#[test]
fn a_named_and_a_missing_color_are_different_values() {
    let bare = style("div { color: red; text-shadow: 1px 2px }", n("div"));
    let named = style("div { color: red; text-shadow: 1px 2px red }", n("div"));
    assert_eq!(bare.fx.text_shadow[0], named.fx.text_shadow[0]);
    assert_ne!(bare.fx.text_shadow, named.fx.text_shadow);
}

#[test]
fn the_codec_keeps_which_layers_take_the_color_of_the_text() {
    for value in ["1px 2px", "1px 2px, 3px 4px lime", "3px 4px lime, 1px 2px currentColor", "1px 2px lime", "none"] {
        let cs = style(&format!("div {{ color: red; text-shadow: {value} }}"), n("div"));
        let back = ComputedStyle::from_binary(&cs.to_binary()).unwrap();
        assert_eq!(back.fx.text_shadow, cs.fx.text_shadow, "{value}");
        assert_eq!(on_blue(&back.fx.text_shadow), on_blue(&cs.fx.text_shadow), "{value}");
    }
}

/// Bytes from before the field existed have the resolved colors only. They read as they did then.
#[test]
fn old_bytes_keep_their_resolved_color_and_a_wrong_count_is_refused() {
    let red = CssShadow { x: 1.0, y: 2.0, blur: 0.0, spread: 0.0, color: Rgba::rgb(1.0, 0.0, 0.0), inset: false };
    let mut old = ComputedStyle::default();
    old.fx.write().text_shadow = vec![red].into();
    let old = old.to_binary();
    assert!(!old.contains(&CURRENT_COLOR_FIELD));
    assert_eq!(on_blue(&ComputedStyle::from_binary(&old).unwrap().fx.text_shadow), [red.color]);

    let (end, layers) = old.split_last().unwrap();
    let with_field = |flags: &[u8]| [layers, &[CURRENT_COLOR_FIELD], flags, &[*end]].concat();
    let none = [0, 0, 0, 0];
    let two_absent = [2, 0, 0, 0, 0, 0];
    for count in [&none[..], &two_absent[..]] {
        assert_eq!(ComputedStyle::from_binary(&with_field(count)), Err(StyleBinaryError::BadValue(CURRENT_COLOR_FIELD)));
    }
}

const CURRENT_COLOR_FIELD: u8 = 144;
