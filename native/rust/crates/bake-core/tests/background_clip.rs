//! `background-clip` from the cascade to the hosts (AppliedVisual::background_clip): what the
//! cascade computes is what CSS Backgrounds 3 says, and the hosts get it with the border it insets.
#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;

use bake_core::doc::{Doc, HostCallbacks};
use bake_core::tags::Tag;

use std::sync::atomic::{AtomicUsize, Ordering};

static NEXT: AtomicUsize = AtomicUsize::new(16);

unsafe extern "C" fn create_view(_ctx: *mut c_void, _kind: u32) -> *mut c_void {
    NEXT.fetch_add(16, Ordering::Relaxed) as *mut c_void
}

fn callbacks() -> HostCallbacks {
    HostCallbacks { create_view: Some(create_view), ..Default::default() }
}

/// (class list, background-clip the hosts get) for each case under `css`.
fn clips(css: &str, classes: &[&str]) -> Vec<(String, u8, f32, u8)> {
    let mut doc = Doc::new(callbacks(), 1 as *mut c_void);
    unsafe {
        doc.load_stylesheet(css);
        let nodes: Vec<_> = classes
            .iter()
            .map(|c| {
                let n = doc.create_node(Tag::Div);
                doc.set_class_list(n, c);
                doc.insert_node(doc.root, n, std::ptr::null_mut());
                n
            })
            .collect();
        doc.commit(390.0, 844.0);
        classes
            .iter()
            .zip(nodes)
            .map(|(c, n)| {
                let v = (*n).applied.visual.expect("applied visual");
                assert_eq!(v.background_clip, (*n).computed.background_clip);
                (c.to_string(), v.background_clip, v.border_width, v.border_style >> 4)
            })
            .collect()
    }
}

#[test]
fn background_clip_cascades_and_reaches_the_hosts() {
    let css = r#"
        div { height: 10px; background-color: rgb(0 0 255 / 0.5); border: 4px solid rgb(255 0 0 / 0.5); }
        .padding { background-clip: padding-box; }
        .border { background-clip: border-box; }
        .reset { background-clip: padding-box; background: red; }
        .shorthand { background: padding-box red; }
        .two-boxes { background: border-box padding-box red; }
        .one-side { border-width: 0 0 2px; background-clip: padding-box; }
    "#;
    let got = clips(css, &["plain", "padding", "border", "reset", "shorthand", "two-boxes", "one-side"]);
    let want: Vec<(String, u8, f32, u8)> = vec![
        ("plain".into(), 0, 4.0, 0x0F),
        ("padding".into(), 1, 4.0, 0x0F),
        ("border".into(), 0, 4.0, 0x0F),
        // The `background` shorthand resets the clip (CSS Backgrounds 3: an omitted <box> is
        // border-box), so a later shorthand without one undoes an earlier padding-box.
        ("reset".into(), 0, 4.0, 0x0F),
        // One <box> sets origin and clip; with two, the second is the clip.
        ("shorthand".into(), 1, 4.0, 0x0F),
        ("two-boxes".into(), 1, 4.0, 0x0F),
        // The hosts inset only the sides in the border's side mask (here the bottom).
        ("one-side".into(), 1, 2.0, 0x04),
    ];
    assert_eq!(got, want);
}

#[test]
fn background_clip_is_not_inherited() {
    let css = r#"
        .outer { background-clip: padding-box; border: 2px solid red; }
        .inner { border: 2px solid red; }
    "#;
    let mut doc = Doc::new(callbacks(), 1 as *mut c_void);
    unsafe {
        doc.load_stylesheet(css);
        let outer = doc.create_node(Tag::Div);
        doc.set_class_list(outer, "outer");
        doc.insert_node(doc.root, outer, std::ptr::null_mut());
        let inner = doc.create_node(Tag::Div);
        doc.set_class_list(inner, "inner");
        doc.insert_node(outer, inner, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        assert_eq!((*outer).computed.background_clip, 1);
        assert_eq!((*inner).computed.background_clip, 0);
    }
}

#[test]
fn spread_only_box_shadow_ring_sets_border_curve_ring_bit() {
    let css = r#"
        .ring { width: 100px; height: 40px; border-radius: 12px; box-shadow: 0 0 0 1px rgb(10 10 10 / 0.1); }
        .border { width: 100px; height: 40px; border-radius: 12px; border: 1px solid rgb(10 10 10 / 0.1); }
    "#;
    let mut doc = Doc::new(callbacks(), 1 as *mut c_void);
    unsafe {
        doc.load_stylesheet(css);
        let ring = doc.create_node(Tag::Div);
        doc.set_class_list(ring, "ring");
        doc.insert_node(doc.root, ring, std::ptr::null_mut());
        let border = doc.create_node(Tag::Div);
        doc.set_class_list(border, "border");
        doc.insert_node(doc.root, border, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        let rv = (*ring).applied.visual.expect("ring visual");
        let bv = (*border).applied.visual.expect("border visual");
        assert_ne!(rv.border_curve & 0x02, 0, "spread-only ring must set bit 1 of AppliedVisual::border_curve");
        assert_eq!(rv.border_width, 1.0);
        assert_eq!(bv.border_curve & 0x02, 0, "normal CSS border must NOT set bit 1 of AppliedVisual::border_curve");
        assert_eq!(bv.border_width, 1.0);
    }
}

#[test]
fn pointer_events_pass_through_sets_border_curve_bit() {
    let css = r#"
        .auto { width: 100px; height: 40px; pointer-events: auto; }
        .none { width: 100px; height: 40px; pointer-events: none; }
    "#;
    let mut doc = Doc::new(callbacks(), 1 as *mut c_void);
    unsafe {
        doc.load_stylesheet(css);
        let auto_node = doc.create_node(Tag::Div);
        doc.set_class_list(auto_node, "auto");
        doc.insert_node(doc.root, auto_node, std::ptr::null_mut());
        let none_node = doc.create_node(Tag::Div);
        doc.set_class_list(none_node, "none");
        doc.insert_node(doc.root, none_node, std::ptr::null_mut());
        let auto_child = doc.create_node(Tag::Div);
        doc.set_class_list(auto_child, "auto");
        doc.insert_node(none_node, auto_child, std::ptr::null_mut());
        let box_none_node = doc.create_node(Tag::Div);
        doc.set_class_list(box_none_node, "auto");
        doc.set_style(box_none_node, bake_core::style_keys::StyleKey::PointerEvents, 2.0, 0);
        doc.insert_node(doc.root, box_none_node, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        let av = (*auto_node).applied.visual.expect("auto visual");
        let nv = (*none_node).applied.visual.expect("none visual");
        let cv = (*auto_child).applied.visual.expect("auto child visual");
        let bv = (*box_none_node).applied.visual.expect("box-none visual");
        assert_eq!(av.border_curve & 0x08, 0, "pointer-events: auto must clear pass-through bit");
        assert_ne!(nv.border_curve & 0x08, 0, "pointer-events: none must set pass-through bit");
        assert_eq!(cv.border_curve & 0x08, 0, "pointer-events: auto child under none must clear pass-through bit");
        assert_ne!(bv.border_curve & 0x08, 0, "pointer-events: box-none must set pass-through bit");
    }
}
