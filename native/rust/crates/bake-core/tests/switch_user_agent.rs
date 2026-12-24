//! A native Switch is the web's `<input type="checkbox" role="switch">`, so it gets the
//! user-agent styles of a checkbox (no padding, no border, no field background, margin
//! 3px 3px 3px 4px) and none of a text field's (`padding: 1px 2px`, a 2px inset border,
//! `background-color: field`).
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use support::mock_doc;
use bake_core::doc::SwitchSizeFn;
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

/// UISwitch on iOS 26, as drawn in a parity5 picture. Before iOS 26 it is 51×31, like the web's.
const IOS_26: (f32, f32) = (63.0, 28.0);

unsafe extern "C" fn ios_26(w: *mut f32, h: *mut f32) -> bool {
    ASKED.set(ASKED.get() + 1);
    (*w, *h) = IOS_26;
    true
}

thread_local! {
    static ASKED: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

/// The frames of a label and of a switch beside it, in a 340 px row, and of a switch alone in a column,
/// with controls.css, a host whose switch has the size `host`, and `author` on both switches.
unsafe fn placed(host: Option<SwitchSizeFn>, author: &str) -> [(f32, f32, f32, f32); 3] {
    let mut doc = mock_doc();
    doc.set_switch_size_hook(host);
    doc.load_stylesheet(include_str!("../../../../../packages/core/src/controls.css"));
    doc.load_stylesheet(
        "body { margin: 0; } .label { flex: 1; min-width: 0; height: 20px; }
         .row { display: flex; flex-direction: row; align-items: center; gap: 16px; width: 340px; height: 50px; }",
    );
    let mut add = |parent: *mut Node, tag: Tag, class: &str| {
        let n = doc.create_node(tag);
        doc.set_class_list(n, class);
        doc.insert_node(if parent.is_null() { doc.root } else { parent }, n, std::ptr::null_mut());
        n
    };
    let row = add(std::ptr::null_mut(), Tag::View, "row");
    let label = add(row, Tag::View, "label");
    let beside = add(row, Tag::Switch, "");
    let alone = add(std::ptr::null_mut(), Tag::Switch, "");
    for sw in [beside, alone] {
        doc.set_attr(sw, "style", Some(author));
    }
    doc.commit(390.0, 844.0);
    [label, beside, alone].map(|n| look(n).frame)
}

#[test]
fn a_switch_without_an_author_size_reserves_what_the_platform_draws() {
    let (w, h) = IOS_26;
    for author in ["", "width: auto; height: auto"] {
        let [label, beside, alone] = unsafe { placed(Some(ios_26), author) };
        assert_eq!(beside, (340.0 - w, (50.0 - h) / 2.0, w, h), "{author:?}: beside a label");
        assert_eq!(label.2, 340.0 - 16.0 - w, "{author:?}: the label ends before the switch");
        assert_eq!(alone, (0.0, 50.0, w, h), "{author:?}: a column does not stretch it");
    }
}

/// The size belongs to the host, not to each switch, and a page without a switch does not pay for it.
#[test]
fn the_host_is_asked_for_the_switch_size_once_and_only_for_a_switch() {
    unsafe {
        let mut doc = mock_doc();
        doc.set_switch_size_hook(Some(ios_26));
        ASKED.set(0);
        let checkbox = doc.create_node(Tag::TextInput);
        doc.set_attr(checkbox, "type", Some("checkbox"));
        doc.insert_node(doc.root, checkbox, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        assert_eq!(ASKED.get(), 0, "no switch");
        for width in [390.0, 320.0] {
            for _ in 0..3 {
                let sw = doc.create_node(Tag::Switch);
                doc.insert_node(doc.root, sw, std::ptr::null_mut());
            }
            doc.commit(width, 844.0);
        }
        assert_eq!(ASKED.get(), 1, "six switches, two layouts");
    }
}

/// Control: an author's size wins, and a host that gives no size keeps the size of the web's switch.
#[test]
fn an_author_size_and_a_host_without_a_size_keep_the_switch_as_it_is() {
    let size = |f: (f32, f32, f32, f32)| (f.2, f.3);
    for (host, author, want) in [
        (Some(ios_26 as SwitchSizeFn), "width: 80px; height: 40px", (80.0, 40.0)),
        (Some(ios_26 as SwitchSizeFn), "width: 80px", (80.0, IOS_26.1)),
        (None, "", (51.0, 31.0)),
        (None, "width: 80px; height: 40px", (80.0, 40.0)),
    ] {
        let [_, beside, alone] = unsafe { placed(host, author) };
        assert_eq!([beside, alone].map(size), [want; 2], "host {}, author {author:?}", host.is_some());
    }
}
