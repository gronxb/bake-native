//! The author's background under a form control, as Chromium paints it. Expected values come
//! from Chromium 141 (Playwright): a 60×30 control with `background-color: rgb(255 0 0)` shows
//! the red in its box for select, meter, date / time / datetime-local / color inputs and a span
//! (ActivityIndicator on the web), and none for a checkbox, radio, switch (`role=switch`
//! checkbox), range input or progress bar with `appearance: auto`; with `appearance: none` the
//! checkbox, radio, switch and range paint it, the progress bar still does not (its bar covers
//! the box).
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use support::mock_doc;
use bake_core::tags::Tag;
use bake_core::custom_view::*;

const RED: u32 = 0xFFFF_0000;

/// Whether the hosts get the red background for each control.
fn painted(appearance: &str, controls: &[(&str, Tag, u32)]) -> Vec<(String, bool)> {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet(&format!(
            ".x {{ width: 60px; height: 30px; background-color: rgb(255 0 0); appearance: {appearance}; }}"
        ));
        let nodes: Vec<_> = controls
            .iter()
            .map(|&(_, tag, id)| {
                let n = if tag == Tag::Custom {
                    doc.create_custom_node(id)
                } else {
                    doc.create_node(tag)
                };
                doc.set_class_list(n, "x");
                doc.insert_node(doc.root, n, std::ptr::null_mut());
                n
            })
            .collect();
        doc.commit(390.0, 844.0);
        controls
            .iter()
            .zip(nodes)
            .map(|((name, ..), n)| {
                let v = (*n).applied.visual.expect("applied visual");
                (name.to_string(), v.bg_argb == RED)
            })
            .collect()
    }
}

const CONTROLS: [(&str, Tag, u32); 12] = [
    ("checkbox", Tag::Custom, CUSTOM_TYPE_CHECKBOX),
    ("radio", Tag::Custom, CUSTOM_TYPE_RADIO),
    ("switch", Tag::Switch, CUSTOM_TYPE_NONE),
    ("range", Tag::Slider, CUSTOM_TYPE_NONE),
    ("progress", Tag::Custom, CUSTOM_TYPE_PROGRESS),
    ("meter", Tag::Custom, CUSTOM_TYPE_METER),
    ("date", Tag::Custom, CUSTOM_TYPE_DATE),
    ("time", Tag::Custom, CUSTOM_TYPE_TIME),
    ("datetime-local", Tag::Custom, CUSTOM_TYPE_DATETIME),
    ("color", Tag::Custom, CUSTOM_TYPE_COLOR),
    ("select", Tag::Custom, CUSTOM_TYPE_SELECT),
    ("spinner", Tag::ActivityIndicator, CUSTOM_TYPE_NONE),
];

fn expect(paints: &[&str]) -> Vec<(String, bool)> {
    CONTROLS.iter().map(|(name, ..)| (name.to_string(), paints.contains(name))).collect()
}

#[test]
fn a_control_with_its_platform_look_paints_the_background_where_chromium_does() {
    assert_eq!(
        painted("auto", &CONTROLS),
        expect(&["meter", "date", "time", "datetime-local", "color", "select", "spinner"]),
    );
}

#[test]
fn appearance_none_paints_the_background_of_checkbox_radio_switch_and_range() {
    assert_eq!(
        painted("none", &CONTROLS),
        expect(&[
            "checkbox", "radio", "switch", "range", "meter", "date", "time", "datetime-local", "color", "select", "spinner",
        ]),
    );
}
