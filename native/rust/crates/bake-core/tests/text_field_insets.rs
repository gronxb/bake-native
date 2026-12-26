//! Where the text of a text field starts: after the padding and the border of its style, and nothing else.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::node::Node;
use bake_core::tags::Tag;
use support::{MockDoc as Doc, mock_doc};

const CONTROLS: &str = include_str!("../../../../../packages/core/src/controls.css");
const OCTANE: &str = include_str!("../../../../../packages/octane/src/primitives.css");
const REACT: &str = include_str!("../../../../../packages/react/src/primitives.css");

/// Padding plus border of a field: top, right, bottom, left.
unsafe fn insets(doc: &Doc, field: *const Node) -> [f32; 4] {
    doc.layout.content_insets((*field).layout_id)
}

unsafe fn add_fields(doc: &mut Doc, class: &str) {
    for multiline in [false, true] {
        let field = doc.create_node(Tag::TextInput);
        doc.set_class_list(field, class);
        if multiline {
            doc.set_attr(field, "multiline", Some("true"));
        }
        doc.insert_node(doc.root, field, std::ptr::null_mut());
    }
}

/// Style sheets, class of the field, its insets. Without a rule Chromium gives `padding: 1px 2px` and a border of
/// 2px. The first screen of an app has the sheets of its renderer also when the app has none of its own.
fn cases() -> Vec<(&'static str, String, &'static str, [f32; 4])> {
    vec![
        ("no rule for a field", "bake-text { color: red }".into(), "", [3.0, 4.0, 3.0, 4.0]),
        ("Octane, no style of the app", [CONTROLS, OCTANE].concat(), "bake-textinput", [1.0, 2.0, 1.0, 2.0]),
        ("React, no style of the app", [CONTROLS, REACT].concat(), "bake-textinput", [0.0; 4]),
        (
            "a padding of the app",
            [CONTROLS, REACT, ".own { padding: 3px 5px 7px 11px }"].concat(),
            "bake-textinput own",
            [3.0, 5.0, 7.0, 11.0],
        ),
    ]
}

#[test]
fn a_field_has_the_insets_of_its_style_live_and_from_a_first_screen() {
    unsafe {
        for (name, css, class, wanted) in cases() {
            let mut live = mock_doc();
            live.load_stylesheet(&css);
            add_fields(&mut live, class);
            live.commit(390.0, 844.0);

            let baked = encode_baked_from_doc(&live, &css, 0, 7, 390.0, 844.0);
            let mut loaded = mock_doc();
            load_baked(&mut loaded, &baked, Some(7)).expect("the first screen loads");
            loaded.commit(390.0, 844.0);

            for (from, doc) in [("live", &live), ("first screen", &loaded)] {
                let fields = &(*doc.root).children;
                assert_eq!(fields.len(), 2, "{name}, {from}");
                for &field in fields.iter() {
                    assert_eq!(insets(doc, field), wanted, "{name}, {from}");
                }
            }
        }
    }
}
