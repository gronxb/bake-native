//! Chromium 159.0.8154.6 at 0/400/800 ms, as opaque ARGB.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{
    style_keys::{StyleKey, UNIT_POINT},
    tags::Tag,
};
use support::mock_doc;
const BLUE: u32 = 0xff0000ff;
const RED: u32 = 0xffff0000;
const PURPLE: u32 = 0xff800080;

unsafe fn colors(shadow: bool, reverse: bool, only_color: bool) {
    let mut d = mock_doc();
    let prop = if shadow { "box-shadow" } else { "outline-color" };
    let prefix = if shadow { "0 2px 4px " } else { "" };
    let (from, to) = if reverse {
        ("red", "currentcolor")
    } else {
        ("currentcolor", "red")
    };
    let on = if only_color {
        "color:red".into()
    } else {
        format!("{prop}:{prefix}{to}")
    };
    d.load_stylesheet(&format!(".box{{color:blue;outline:2px solid currentcolor;{prop}:{prefix}{from};transition:all 800ms linear}}.on{{{on}}}"));
    let n = d.create_node(Tag::View);
    d.insert_node(d.root, n, std::ptr::null_mut());
    d.set_class_list(n, "box");
    d.commit(100., 100.);
    d.set_class_list(n, "box on");
    d.commit(100., 100.);
    assert_eq!(d.motion.active_count(), 1);
    let expected = if reverse {
        [RED, PURPLE, BLUE]
    } else {
        [BLUE, PURPLE, RED]
    };
    for (i, color) in expected.into_iter().enumerate() {
        let ends = d.tick_motion(i as f64 * 400.);
        let c = (*n).computed;
        if shadow {
            assert_eq!(c.shadow.color_argb, color, "shadow sample {i}");
        } else {
            assert_eq!(c.outline_color, color, "outline sample {i}");
        }
        if i == 2 {
            assert_eq!(
                ends.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(),
                [if only_color { "color" } else { prop }]
            );
        } else {
            assert!(ends.is_empty());
        }
    }
}
#[test]
fn outline_from_current() {
    unsafe { colors(false, false, false) }
}
#[test]
fn outline_to_current() {
    unsafe { colors(false, true, false) }
}
#[test]
fn outline_follows_color() {
    unsafe { colors(false, false, true) }
}
#[test]
fn shadow_from_current() {
    unsafe { colors(true, false, false) }
}
#[test]
fn shadow_to_current() {
    unsafe { colors(true, true, false) }
}
#[test]
fn shadow_follows_color() {
    unsafe { colors(true, false, true) }
}

unsafe fn inline_ring(key: StyleKey) {
    let mut d = mock_doc();
    d.load_stylesheet(".box{color:black;transition:all 800ms linear}.on{box-shadow:0 0 0 4px red}");
    let n = d.create_node(Tag::View);
    d.insert_node(d.root, n, std::ptr::null_mut());
    d.set_style(n, key, BLUE as f64, UNIT_POINT);
    d.set_class_list(n, "box on");
    d.commit(100., 100.);
    d.set_class_list(n, "box");
    d.commit(100., 100.);
    d.tick_motion(0.);
    d.tick_motion(400.);
    let ends = d.tick_motion(800.);
    assert_eq!(
        ends.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(),
        ["box-shadow"]
    );
    let c = (*n).computed;
    let other = if key == StyleKey::BorderColor {
        BLUE
    } else {
        0xff000000
    };
    assert_eq!(
        [
            c.border_color_top,
            c.border_color_right,
            c.border_color_bottom,
            c.border_color_left
        ],
        [BLUE, other, other, other]
    );
    d.set_class_list(n, "box extra");
    d.commit(100., 100.);
    assert!(d.motion.is_empty());
}
#[test]
fn inline_all_sides() {
    unsafe { inline_ring(StyleKey::BorderColor) }
}
#[test]
fn inline_one_side() {
    unsafe { inline_ring(StyleKey::BorderTopColor) }
}
