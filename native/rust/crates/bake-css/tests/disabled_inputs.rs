//! The default look of every disabled `<input>` type on the native targets. Expected values: `getComputedStyle`
//! of Chromium 159.0.8154.6 on a page without styles.

#[path = "support/mod.rs"]
mod support;

use bake_css::*;
use support::*;

const NONE: [f64; 4] = [0.0; 4];
const FAINT: [f64; 4] = [118.0, 118.0, 118.0, 0.3];

/// `color`, `background-color`, `border-top-color` in light, then in dark.
type Look = [[f64; 4]; 3];
const FIELD: [Look; 2] = [
    [[84.0, 84.0, 84.0, 1.0], [239.0, 239.0, 239.0, 0.3], FAINT],
    [[170.0, 170.0, 170.0, 1.0], [59.0, 59.0, 59.0, 0.3], FAINT],
];
const BUTTON: [Look; 2] = [
    [[16.0, 16.0, 16.0, 0.3], [239.0, 239.0, 239.0, 0.3], FAINT],
    [[255.0, 255.0, 255.0, 0.3], [19.0, 1.0, 1.0, 0.3], [195.0, 195.0, 195.0, 0.3]],
];
const CHECK: [Look; 2] = [
    [[84.0, 84.0, 84.0, 1.0], NONE, [84.0, 84.0, 84.0, 1.0]],
    [[170.0, 170.0, 170.0, 1.0], NONE, [170.0, 170.0, 170.0, 1.0]],
];
const BARE: [Look; 2] = [[[84.0, 84.0, 84.0, 1.0], NONE, FAINT], [[170.0, 170.0, 170.0, 1.0], NONE, FAINT]];
const RANGE: [Look; 2] = [[[197.0, 197.0, 197.0, 1.0], NONE, FAINT]; 2];

const TYPES: [(&str, [Look; 2]); 23] = [
    ("", FIELD),
    ("text", FIELD),
    ("password", FIELD),
    ("search", FIELD),
    ("email", FIELD),
    ("url", FIELD),
    ("tel", FIELD),
    ("number", FIELD),
    ("date", FIELD),
    ("time", FIELD),
    ("datetime-local", FIELD),
    ("month", FIELD),
    ("week", FIELD),
    ("color", BUTTON),
    ("button", BUTTON),
    ("submit", BUTTON),
    ("reset", BUTTON),
    ("checkbox", CHECK),
    ("radio", CHECK),
    ("range", RANGE),
    ("file", BARE),
    ("image", BARE),
    ("hidden", BARE),
];

fn input(ty: &str, disabled: bool, scheme: ColorScheme) -> ComputedStyle {
    let mut attrs = Vec::new();
    if !ty.is_empty() {
        attrs.push(("type", ty));
    }
    if disabled {
        attrs.push(("disabled", ""));
    }
    // A primitive in the tree selects the sheet of the native targets.
    let tree = n("bake-container").kids(vec![n("input").attrs(&attrs).key("input")]);
    Rendered::new(&[":root { color-scheme: light dark }"], env(scheme), tree).key("input").clone()
}

/// The colors in the numbers of `getComputedStyle`: channels of 0 to 255, and the strength.
fn look(style: &ComputedStyle) -> Look {
    let numbers = |c: Rgba| {
        let channel = |v| (f64::from(v) * 255.0).round();
        [channel(c.r), channel(c.g), channel(c.b), (f64::from(c.a) * 1000.0).round() / 1000.0]
    };
    let background = style.background_color.map_or(NONE, numbers);
    [numbers(style.color), if background[3] == 0.0 { NONE } else { background }, numbers(style.border_color.top)]
}

#[test]
fn every_disabled_input_type_looks_like_chromiums() {
    let mut wrong = Vec::new();
    for (ty, looks) in TYPES {
        for (scheme, expected) in [ColorScheme::Light, ColorScheme::Dark].into_iter().zip(looks) {
            let style = input(ty, true, scheme);
            if look(&style) != expected || style.cursor != "default" {
                wrong.push(format!("{ty:?} {scheme:?}: {:?} {}, not {expected:?}", look(&style), style.cursor));
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// Calibration: an enabled field has other values, so the test above cannot pass without the rules.
#[test]
fn an_enabled_field_keeps_its_own_look() {
    for (scheme, text, ground, border) in
        [(ColorScheme::Light, 0.0, 255.0, 118.0), (ColorScheme::Dark, 255.0, 59.0, 133.0)]
    {
        let style = input("text", false, scheme);
        assert_eq!(look(&style), [text, ground, border].map(|v| [v, v, v, 1.0]), "{scheme:?}");
        assert_eq!(style.cursor, "text");
    }
}
