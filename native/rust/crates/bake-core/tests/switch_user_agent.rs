//! A native Switch is the web's `<input type="checkbox" role="switch">`, so it gets the
//! user-agent styles of a checkbox (no padding, no border, no field background, margin
//! 3px 3px 3px 4px) and none of a text field's (`padding: 1px 2px`, a 2px inset border,
//! `background-color: field`).
#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;
use std::sync::atomic::{AtomicUsize, Ordering};

use bake_core::doc::{Doc, HostCallbacks};
use bake_core::node::Node;
use bake_core::tags::Tag;

static NEXT: AtomicUsize = AtomicUsize::new(16);

unsafe extern "C" fn create_view(_ctx: *mut c_void, _kind: u32) -> *mut c_void {
    NEXT.fetch_add(16, Ordering::Relaxed) as *mut c_void
}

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
    let mut doc = Doc::new(HostCallbacks { create_view: Some(create_view), ..Default::default() }, 1 as *mut c_void);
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
    let cb = make(Tag::Input, Some("checkbox"));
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
            Doc::new(HostCallbacks { create_view: Some(create_view), ..Default::default() }, 1 as *mut c_void);
        doc.load_stylesheet("input[type=\"checkbox\"] { width: 20px } input[type=\"text\"] { width: 70px }");
        let a = doc.create_node(Tag::Switch);
        let b = doc.create_node(Tag::Switch);
        doc.set_attr(b, "type", Some("text"));
        doc.insert_node(doc.root, a, std::ptr::null_mut());
        doc.insert_node(doc.root, b, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        assert_eq!((*a).applied.frame.unwrap().w, 20.0);
        assert_eq!((*b).applied.frame.unwrap().w, 70.0);
    }
}
