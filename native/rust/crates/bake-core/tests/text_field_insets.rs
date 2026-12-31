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

/// Compare single-line and multiline fields, first live and then restored from a binary .baked file.
fn check_fields(css: &str, class: &str, wanted: [f32; 4]) {
    unsafe {
        let mut live = mock_doc();
        live.load_stylesheet(css);
        add_fields(&mut live, class);
        live.commit(390.0, 844.0);

        let baked = encode_baked_from_doc(&live, css, 0, 7, 390.0, 844.0);
        let mut loaded = mock_doc();
        load_baked(&mut loaded, &baked, Some(7)).expect("the first screen loads");
        loaded.commit(390.0, 844.0);

        let measured = [&live, &loaded].map(|doc| {
            let fields = &(*doc.root).children;
            assert_eq!(fields.len(), 2);
            [insets(doc, fields[0]), insets(doc, fields[1])]
        });
        assert_eq!(
            measured, [[wanted; 2]; 2],
            "live and restored, each single-line then multiline"
        );
    }
}

#[test]
fn a_raw_field_keeps_its_default_padding_and_border() {
    check_fields("bake-text { color: red }", "", [3.0, 4.0, 3.0, 4.0]);
}

#[test]
fn unstyled_octane_fields_have_no_insets() {
    check_fields(&[CONTROLS, OCTANE].concat(), "bake-textinput", [0.0; 4]);
}

#[test]
fn unstyled_react_fields_have_no_insets() {
    check_fields(&[CONTROLS, REACT].concat(), "bake-textinput", [0.0; 4]);
}

#[test]
fn app_padding_and_border_win_even_before_the_renderer_sheet() {
    for renderer in [REACT, OCTANE] {
        let padding = ".own { padding: 3px 5px 7px 11px }";
        check_fields(
            &[CONTROLS, renderer, padding].concat(),
            "bake-textinput own",
            [3.0, 5.0, 7.0, 11.0],
        );
        let border = ".own { border: 2px solid red }";
        check_fields(
            &[CONTROLS, padding, border, renderer].concat(),
            "bake-textinput own",
            [5.0, 7.0, 9.0, 13.0],
        );
    }
}
