//! A native Switch is the web's `<input type="checkbox" role="switch">`, so it gets the
//! user-agent styles of a checkbox (no padding, no border, no field background, margin
//! 3px 3px 3px 4px) and none of a text field's (`padding: 1px 2px`, a 2px inset border,
//! `background-color: field`).
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use support::mock_doc;
use bake_core::node::Node;
use bake_core::tags::Tag;

#[derive(Debug, PartialEq)]
struct Look {
    frame: (f32, f32, f32, f32),
    border_widths: [f32; 4],
    bg_argb: u32,
}

unsafe fn look(n: *mut Node) -> Look {
    let f = (*n).applied.frame.expect("frame");
    let (border_widths, bg_argb) = (*n).applied.visual.map_or(([0.0; 4], 0), |v| (v.border_widths, v.bg_argb));
    Look { frame: (f.x, f.y, f.w, f.h), border_widths, bg_argb }
}

/// A switch and a checkbox in their own 60×30 slots, each sized only by the author.
unsafe fn switch_and_checkbox(author_css: &str) -> (Look, Look) {
    let mut doc = mock_doc();
    doc.load_stylesheet(&format!(".slot {{ display: flex; align-items: flex-start; height: 40px; }} {author_css}"));
    let mut make = |tag: Tag, ty: Option<&str>| {
        let slot = doc.create_node(Tag::View);
        doc.set_class_list(slot, "slot");
        doc.insert_node(doc.root, slot, std::ptr::null_mut());
        let n = doc.create_node(tag);
        if let Some(ty) = ty {
            doc.set_attr(n, "type", Some(ty));
        }
        doc.set_class_list(n, "c");
        doc.insert_node(slot, n, std::ptr::null_mut());
        n
    };
    let sw = make(Tag::Switch, None);
    let cb = make(Tag::TextInput, Some("checkbox"));
    doc.commit(390.0, 844.0);
    (look(sw), look(cb))
}

#[test]
fn a_switch_gets_the_user_agent_box_of_a_checkbox_not_a_text_field() {
    unsafe {
        let (sw, cb) = switch_and_checkbox(".c { width: 51px; height: 31px; }");
        assert_eq!(sw.border_widths, [0.0; 4], "no inset text-field border");
        assert_eq!(sw.bg_argb, cb.bg_argb, "no field background");
        // A checkbox's margin (3px 3px 3px 4px) and border-box sizing with no padding: the box
        // starts 4px in and 3px down in its slot and is the author's size.
        assert_eq!(sw.frame, (4.0, 3.0, 51.0, 31.0));
        assert_eq!(sw, cb);
    }
}

#[test]
fn an_author_type_attribute_still_wins_over_the_switch_default() {
    unsafe {
        let mut doc =
            mock_doc();
        doc.load_stylesheet("input[type=\"checkbox\"] { width: 20px } input[type=\"text\"] { width: 70px }");
        let a = doc.create_node(Tag::Switch);
        let b = doc.create_node(Tag::Switch);
        doc.set_attr(b, "type", Some("text"));
        doc.insert_node(doc.root, a, std::ptr::null_mut());
        doc.insert_node(doc.root, b, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        assert_eq!((*a).applied.frame.unwrap().w, 20.0);
        // The text field's 70px content has 2px padding and a 2px border on each side.
        assert_eq!(look(b).border_widths, [2.0; 4]);
        assert_eq!((*b).applied.frame.unwrap().w, 70.0 + 2.0 * (2.0 + 2.0));
    }
}

#[test]
fn controls_css_gives_a_switch_its_box_under_every_role() {
    unsafe {
        const CONTROLS_CSS: &str = include_str!("../../../../../packages/core/src/controls.css");
        let mut doc = mock_doc();
        doc.load_stylesheet(CONTROLS_CSS);
        doc.load_stylesheet(
            "body { margin: 0; }
             .row { display: flex; flex-direction: row; align-items: center; gap: 16px; width: 340px; padding: 8px 16px; box-sizing: border-box; }
             .label { flex: 1; min-width: 0; height: 20px; }",
        );

        let row = doc.create_node(Tag::View);
        doc.set_class_list(row, "row");
        doc.insert_node(doc.root, row, std::ptr::null_mut());
        let label = doc.create_node(Tag::View);
        doc.set_class_list(label, "label");
        doc.insert_node(row, label, std::ptr::null_mut());
        let sw = doc.create_node(Tag::Switch);
        doc.insert_node(row, sw, std::ptr::null_mut());

        // A role never changes the drawing.
        let with_roles = ["radio", "checkbox", "switch"].map(|role| {
            let sw = doc.create_node(Tag::Switch);
            doc.set_attr(sw, "role", Some(role));
            doc.insert_node(doc.root, sw, std::ptr::null_mut());
            (role, sw)
        });
        // A `.native` opt-out and a plain checkbox stay untouched, also one with the role of a switch.
        let native_sw = doc.create_node(Tag::Switch);
        doc.set_class_list(native_sw, "native");
        doc.insert_node(doc.root, native_sw, std::ptr::null_mut());
        let cb = doc.create_node(Tag::TextInput);
        doc.set_attr(cb, "type", Some("checkbox"));
        doc.insert_node(doc.root, cb, std::ptr::null_mut());
        let cb_switch = doc.create_node(Tag::TextInput);
        doc.set_attr(cb_switch, "type", Some("checkbox"));
        doc.set_attr(cb_switch, "role", Some("switch"));
        doc.insert_node(doc.root, cb_switch, std::ptr::null_mut());

        doc.commit(390.0, 844.0);

        // 340 - 32 (padding) - 16 (gap) - 51 (switch, margin: 0) = 241px (no -7px checkbox margin loss).
        assert_eq!((*label).applied.frame.unwrap().w, 241.0);
        let sw_f = (*sw).applied.frame.unwrap();
        assert_eq!((sw_f.w, sw_f.h), (51.0, 31.0));
        assert_eq!(sw_f.x, 16.0 + 241.0 + 16.0);
        // Shared controls.css Switch box rules must not set author paint props (like `border: 0`),
        // so native Switch keeps `native_appearance = true`.
        assert!((*sw).css_computed.as_ref().unwrap().native_appearance);

        for (role, sw) in with_roles {
            let f = (*sw).applied.frame.unwrap();
            assert_eq!((f.x, f.w, f.h), (0.0, 51.0, 31.0), "role {role}");
        }

        // A `.native` switch and raw checkboxes keep the UA checkbox margin (left 4px).
        assert_eq!((*native_sw).applied.frame.unwrap().x, 4.0);
        assert_eq!((*cb).applied.frame.unwrap().x, 4.0);
        assert_eq!((*cb_switch).applied.frame.unwrap().x, 4.0);
    }
}
