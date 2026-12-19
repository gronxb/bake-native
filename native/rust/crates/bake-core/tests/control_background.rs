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

const RED: u32 = 0xFFFF_0000;

/// Whether the hosts get the red background for each control.
fn painted(appearance: &str, controls: &[(&str, Tag, Option<&str>)]) -> Vec<(String, bool)> {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet(&format!(
            ".x {{ width: 60px; height: 30px; background-color: rgb(255 0 0); appearance: {appearance}; }}"
        ));
        let nodes: Vec<_> = controls
            .iter()
            .map(|(_, tag, ty)| {
                let n = doc.create_node(*tag);
                if let Some(ty) = ty {
                    doc.set_attr(n, "type", Some(ty));
                }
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

const CONTROLS: [(&str, Tag, Option<&str>); 12] = [
    ("checkbox", Tag::Input, Some("checkbox")),
    ("radio", Tag::Input, Some("radio")),
    ("switch", Tag::Switch, None),
    ("range", Tag::Input, Some("range")),
    ("progress", Tag::Progress, None),
    ("meter", Tag::Meter, None),
    ("date", Tag::Input, Some("date")),
    ("time", Tag::Input, Some("time")),
    ("datetime-local", Tag::Input, Some("datetime-local")),
    ("color", Tag::Input, Some("color")),
    ("select", Tag::Select, None),
    ("spinner", Tag::ActivityIndicator, None),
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
