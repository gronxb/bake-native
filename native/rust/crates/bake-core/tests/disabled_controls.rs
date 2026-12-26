//! The look of a disabled control that the core resolves for every host. Expected values: Chromium 159's
//! computed style of a disabled `<input>` and `<textarea>`, in light and in dark.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use support::{MockDoc, mock_doc};
use bake_core::node::Node;
use bake_core::tags::Tag;

/// `color`, `background-color`, `border-color`.
#[derive(Debug, PartialEq, Clone, Copy)]
struct Colors(u32, u32, u32);

const LIGHT: Colors = Colors(0xFF00_0000, 0xFFFF_FFFF, 0xFF76_7676);
const DARK: Colors = Colors(0xFFFF_FFFF, 0xFF3B_3B3B, 0xFF85_8585);
/// 0.3 of 255 is 0x4D.
const LIGHT_DISABLED: Colors = Colors(0xFF54_5454, 0x4DEF_EFEF, 0x4D76_7676);
const DARK_DISABLED: Colors = Colors(0xFFAA_AAAA, 0x4D3B_3B3B, 0x4D76_7676);

unsafe fn add(doc: &mut MockDoc, tag: Tag, attrs: &[(&str, &str)]) -> *mut Node {
    let node = doc.create_node(tag);
    for (name, value) in attrs {
        doc.set_attr(node, name, Some(value));
    }
    doc.insert_node(doc.root, node, std::ptr::null_mut());
    node
}

unsafe fn commit(doc: &mut MockDoc) {
    doc.commit(390.0, 844.0);
}

/// What the host was given for a field: the color of its text and the paint of its box.
unsafe fn colors(doc: &MockDoc, node: *mut Node) -> Colors {
    let view = bake_host::MockViewId((*node).view as usize);
    let text = doc.host.views[&view].text_runs.as_ref().expect("a text style").runs[0].argb;
    let visual = (*node).applied.visual.expect("a visual");
    Colors(text, visual.bg_argb, visual.border_argb)
}

unsafe fn background(node: *mut Node) -> u32 {
    (*node).applied.visual.map_or(0, |v| v.bg_argb)
}

unsafe fn page(dark: bool, css: &str) -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.set_environment(dark, 1.0, false, "en");
    doc.load_stylesheet(&format!(":root {{ color-scheme: light dark }} {css}"));
    doc
}

#[test]
fn a_disabled_field_has_the_colors_of_chromium_and_loses_them_when_it_is_enabled_again() {
    unsafe {
        for (dark, enabled, disabled) in [(false, LIGHT, LIGHT_DISABLED), (true, DARK, DARK_DISABLED)] {
            for attrs in [&[][..], &[("multiline", "true")], &[("type", "password")], &[("type", "search")]] {
                let mut doc = page(dark, "");
                let field = add(&mut doc, Tag::TextInput, attrs);
                commit(&mut doc);
                assert_eq!(colors(&doc, field), enabled, "enabled, dark {dark}, {attrs:?}");
                // Each look is there at the next commit: nobody wrote a transition.
                for _ in 0..2 {
                    doc.set_attr(field, "disabled", Some("true"));
                    commit(&mut doc);
                    assert_eq!(colors(&doc, field), disabled, "disabled, dark {dark}, {attrs:?}");
                    doc.set_attr(field, "disabled", None);
                    commit(&mut doc);
                    assert_eq!(colors(&doc, field), enabled, "enabled again, dark {dark}, {attrs:?}");
                }
            }
        }
    }
}

/// Chromium: `disabled` changes nothing in a field with colors of its own.
#[test]
fn the_colors_of_the_app_win_over_those_of_a_disabled_field() {
    const APP: Colors = Colors(0xFFFF_0000, 0xFF00_FF00, 0xFF00_00FF);
    const OWN: &str = "color: #ff0000; background-color: #00ff00; border-color: #0000ff";
    unsafe {
        for dark in [false, true] {
            for (css, class, style) in [
                (format!(".own {{ {OWN} }}"), "own", ""),
                (format!("input {{ {OWN} }}"), "", ""),
                (format!(":where(.own) {{ {OWN} }}"), "own", ""),
                (format!("@layer base {{ .own {{ {OWN} }} }}"), "own", ""),
                (String::new(), "", OWN),
            ] {
                let mut doc = page(dark, &css);
                let field = add(&mut doc, Tag::TextInput, &[("class", class), ("style", style)]);
                commit(&mut doc);
                assert_eq!(colors(&doc, field), APP, "enabled, dark {dark}, {css} {style}");
                doc.set_attr(field, "disabled", Some("true"));
                commit(&mut doc);
                assert_eq!(colors(&doc, field), APP, "disabled, dark {dark}, {css} {style}");
            }
        }
    }
}

/// Each color by itself: the two that the app does not set are the browser's for a disabled field.
#[test]
fn a_color_that_the_app_does_not_set_is_the_browsers() {
    let Colors(text, background, border) = LIGHT_DISABLED;
    unsafe {
        for (css, expected) in [
            ("color: #ff0000", Colors(0xFFFF_0000, background, border)),
            ("background-color: #00ff00", Colors(text, 0xFF00_FF00, border)),
            ("border-color: #0000ff", Colors(text, background, 0xFF00_00FF)),
        ] {
            let mut doc = page(false, &format!(".own {{ {css} }}"));
            let field = add(&mut doc, Tag::TextInput, &[("class", "own"), ("disabled", "true")]);
            commit(&mut doc);
            assert_eq!(colors(&doc, field), expected, "{css}");
        }
    }
}

/// Tailwind's base gives a field the color of its place. A disabled one keeps it, also when the place changes.
#[test]
fn a_disabled_field_that_inherits_its_color_follows_its_place() {
    let Colors(_, background, border) = LIGHT_DISABLED;
    unsafe {
        let mut doc = page(false, "@layer base { input { color: inherit } } .red { color: #ff0000 } .blue { color: #0000ff }");
        let place = add(&mut doc, Tag::View, &[("class", "red")]);
        let field = doc.create_node(Tag::TextInput);
        doc.set_attr(field, "disabled", Some("true"));
        doc.insert_node(place, field, std::ptr::null_mut());
        commit(&mut doc);
        assert_eq!(colors(&doc, field), Colors(0xFFFF_0000, background, border));
        doc.set_class_list(place, "blue");
        commit(&mut doc);
        assert_eq!(colors(&doc, field), Colors(0xFF00_00FF, background, border));
    }
}

/// The host draws these controls. The background of a disabled field must not appear behind them.
#[test]
fn a_disabled_control_that_the_host_draws_has_no_field_background() {
    unsafe {
        for dark in [false, true] {
            let mut doc = page(dark, "");
            for (tag, ty) in [
                (Tag::TextInput, Some("checkbox")),
                (Tag::TextInput, Some("radio")),
                (Tag::TextInput, Some("range")),
                (Tag::Slider, None),
                (Tag::Switch, None),
            ] {
                let attrs: Vec<_> = ty.iter().map(|ty| ("type", *ty)).chain([("disabled", "true")]).collect();
                let node = add(&mut doc, tag, &attrs);
                commit(&mut doc);
                assert_eq!(background(node), 0, "{tag:?} {ty:?}, dark {dark}");
            }
        }
    }
}

/// A host whose system draws the switch: the system dims it, so the core must not.
#[test]
fn the_core_does_not_dim_a_switch_that_the_system_draws() {
    unsafe {
        let mut doc = page(false, include_str!("../../../../../packages/core/src/controls.css"));
        let switch = add(&mut doc, Tag::Switch, &[("disabled", "true")]);
        commit(&mut doc);
        assert_eq!((*switch).applied.visual.map_or(1.0, |v| v.opacity), 1.0);
    }
}
