//! CSS 2.2 Appendix E Step 8 painting order, hit-testing, and host view hierarchy for
//! `position: relative` / `position: absolute` elements nested inside static wrappers.
#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::doc::{Doc, HostCallbacks};
use bake_core::events::{hit_test, paint_children};
use bake_core::node::Node;
use bake_core::style::Transform2D;
use bake_core::style_keys::{HANDLER_PRESS, StyleKey, UNIT_POINT, UNIT_UNSET};
use bake_core::tags::Tag;
use std::collections::HashMap;
use std::ffi::c_void;
use std::ptr::null_mut;

type View = *mut c_void;

#[derive(Default)]
struct Views {
    next: usize,
    children: HashMap<View, Vec<View>>,
    parents: HashMap<View, View>,
    origins: HashMap<View, (f32, f32)>,
    visuals: HashMap<View, bake_core::style::AppliedVisual>,
    sticky_active: HashMap<View, bool>,
    sticky_at_visual: HashMap<View, bool>,
    removed: Vec<(View, View)>,
}

unsafe extern "C" fn create(ctx: View, _: u32) -> View {
    let views = &mut *ctx.cast::<Views>();
    views.next += 1;
    views.next as View
}

unsafe extern "C" fn insert(ctx: View, parent: View, child: View, index: i32) {
    let views = &mut *ctx.cast::<Views>();
    if let Some(prev) = views.parents.insert(child, parent) {
        if let Some(list) = views.children.get_mut(&prev) {
            list.retain(|&v| v != child);
        }
    }
    let list = views.children.entry(parent).or_default();
    let idx = (index.max(0) as usize).min(list.len());
    list.insert(idx, child);
}

unsafe extern "C" fn remove(ctx: View, parent: View, child: View) {
    let views = &mut *ctx.cast::<Views>();
    views.removed.push((parent, child));
    if let Some(list) = views.children.get_mut(&parent) {
        list.retain(|&v| v != child);
    }
    if views.parents.get(&child) == Some(&parent) {
        views.parents.remove(&child);
    }
}

unsafe extern "C" fn set_frame(ctx: View, view: View, x: f32, y: f32, _: f32, _: f32) {
    (*ctx.cast::<Views>()).origins.insert(view, (x, y));
}

unsafe extern "C" fn set_visual(ctx: View, view: View, vis: *const bake_core::style::AppliedVisual) {
    if !vis.is_null() {
        let views = &mut *ctx.cast::<Views>();
        views.visuals.insert(view, *vis);
        views.sticky_at_visual.insert(view, views.sticky_active.get(&view).copied().unwrap_or(false));
    }
}

unsafe extern "C" fn set_sticky(ctx: View, view: View, sc: *const bake_core::sticky::StickyConstraint) {
    let views = &mut *ctx.cast::<Views>();
    let active = !sc.is_null();
    views.sticky_active.insert(view, active);
}

fn new_host_doc(views: &mut Views) -> (Box<Doc>, View) {
    let cb = HostCallbacks {
        ctx: std::ptr::from_mut(views).cast(),
        create_view: Some(create),
        insert_child: Some(insert),
        remove_child: Some(remove),
        set_frame: Some(set_frame),
        set_visual: Some(set_visual),
        set_sticky: Some(set_sticky),
        ..Default::default()
    };
    let root = 999 as View;
    (Doc::new(cb, root), root)
}

unsafe fn div(doc: &mut Doc, parent: *mut Node, class: &str) -> *mut Node {
    let n = doc.create_node(Tag::Div);
    if !class.is_empty() {
        doc.set_class_list(n, class);
    }
    doc.insert_node(parent, n, null_mut());
    n
}

#[test]
fn nested_relative_in_static_wrapper_paints_and_hits_above_earlier_absolute_sibling_under_root() {
    let mut views = Views::default();
    let (mut doc, root_view) = new_host_doc(&mut views);
    unsafe {
        doc.load_stylesheet(
            "body { margin: 0 }
             .abs { position: absolute; left: 0; top: 0; width: 200px; height: 100px; background: red }
             .wrap { padding-top: 20px; padding-left: 10px }
             .inner { position: relative; width: 100px; height: 40px; background: blue }",
        );
        let root = doc.root;
        let abs = div(&mut doc, root, "abs");
        let wrap = div(&mut doc, root, "wrap");
        let inner = div(&mut doc, wrap, "inner");
        doc.commit(390.0, 844.0);

        let order = paint_children(doc.root, &doc.overlays);
        let abs_pos = order.iter().position(|&n| n == abs).expect("abs in paint_children");
        let wrap_pos = order.iter().position(|&n| n == wrap).expect("wrap in paint_children");
        let inner_pos = order.iter().position(|&n| n == inner).expect("inner in paint_children");
        assert!(wrap_pos < abs_pos, "normal flow wrapper must paint before absolute sibling");
        assert!(
            abs_pos < inner_pos,
            "later nested position:relative must paint above earlier position:absolute sibling"
        );
        assert!(
            paint_children(wrap, &doc.overlays).is_empty(),
            "lifted inner node must not paint twice under static wrapper"
        );

        // Hit inside overlap (10..110, 20..60) hits inner; hit outside inner (150, 50) hits abs.
        assert_eq!(hit_test(doc.root, &doc.overlays, 50.0, 40.0), inner);
        assert_eq!(hit_test(doc.root, &doc.overlays, 150.0, 50.0), abs);

        // Native host views: inner lifts to root after abs with root-relative origin (10, 20).
        let host_kids = &views.children[&root_view];
        let host_abs = host_kids.iter().position(|&v| v == (*abs).view).unwrap();
        let host_inner = host_kids.iter().position(|&v| v == (*inner).view).unwrap();
        assert_eq!(views.parents[&(*inner).view], root_view);
        assert!(host_abs < host_inner, "host subview order must put inner after abs");
        assert_eq!(views.origins[&(*inner).view], (10.0, 20.0));
    }
}

#[test]
fn nested_relative_paints_above_earlier_absolute_inside_intermediate_stacking_contexts() {
    for sc_class in ["sc-rel", "sc-z1", "sc-opacity", "sc-isolate", "sc-transform"] {
        let mut views = Views::default();
        let (mut doc, _root_view) = new_host_doc(&mut views);
        unsafe {
            doc.load_stylesheet(
                "body { margin: 0 }
                 .sc-rel { position: relative; margin-left: 30px; margin-top: 40px; width: 200px; height: 120px }
                 .sc-z1 { position: relative; z-index: 1; margin-left: 30px; margin-top: 40px; width: 200px; height: 120px }
                 .sc-opacity { position: relative; opacity: 0.9; margin-left: 30px; margin-top: 40px; width: 200px; height: 120px }
                 .sc-isolate { position: relative; isolation: isolate; margin-left: 30px; margin-top: 40px; width: 200px; height: 120px }
                 .sc-transform { position: relative; transform: translateX(0px); margin-left: 30px; margin-top: 40px; width: 200px; height: 120px }
                 .abs { position: absolute; inset: 0; background: red }
                 .wrap { padding-left: 15px; padding-top: 25px }
                 .inner { position: relative; width: 80px; height: 40px; background: blue }",
            );
            let root = doc.root;
            let sc = div(&mut doc, root, sc_class);
            let abs = div(&mut doc, sc, "abs");
            let wrap = div(&mut doc, sc, "wrap");
            let inner = div(&mut doc, wrap, "inner");
            doc.commit(390.0, 844.0);

            let order = paint_children(sc, &doc.overlays);
            let abs_pos = order.iter().position(|&n| n == abs).expect("abs in sc paint_children");
            let wrap_pos = order.iter().position(|&n| n == wrap).expect("wrap in sc paint_children");
            let inner_pos = order.iter().position(|&n| n == inner).expect("inner in sc paint_children");
            assert!(wrap_pos < abs_pos, "{sc_class}: wrap before abs");
            assert!(abs_pos < inner_pos, "{sc_class}: inner above abs");

            // Hit inside inner: sc=(30,40) + wrap=(15,25) => inner rect [45..125, 65..105]
            assert_eq!(hit_test(doc.root, &doc.overlays, 60.0, 80.0), inner, "{sc_class}: hit inner");
            // Hit inside abs outside inner: (35, 50)
            assert_eq!(hit_test(doc.root, &doc.overlays, 35.0, 50.0), abs, "{sc_class}: hit abs");

            // Host view lifts to `sc` (NOT root!) with `sc`-relative origin (15, 25).
            assert_eq!(views.parents[&(*inner).view], (*sc).view, "{sc_class}: lifted to sc");
            assert_eq!(views.origins[&(*inner).view], (15.0, 25.0), "{sc_class}: sc-relative origin");
            let host_kids = &views.children[&(*sc).view];
            let host_abs = host_kids.iter().position(|&v| v == (*abs).view).unwrap();
            let host_inner = host_kids.iter().position(|&v| v == (*inner).view).unwrap();
            assert!(host_abs < host_inner, "{sc_class}: host order puts inner after abs");

            // Removing wrapper cleans up the lifted inner view from `sc`.
            let inner_view = (*inner).view;
            doc.remove_node(sc, wrap);
            assert!(!views.parents.contains_key(&inner_view), "{sc_class}: inner view detached on remove");
            assert!(
                views.removed.contains(&((*sc).view, inner_view)),
                "{sc_class}: inner view removed from sc"
            );
        }
    }
}

#[test]
fn nested_relative_before_later_absolute_sibling_stays_underneath_in_tree_order() {
    let mut views = Views::default();
    let (mut doc, _root_view) = new_host_doc(&mut views);
    unsafe {
        doc.load_stylesheet(
            "body { margin: 0 }
             .box { position: relative; width: 200px; height: 100px }
             .wrap { padding: 10px }
             .inner { position: relative; width: 100px; height: 40px; background: blue }
             .later-abs { position: absolute; inset: 0; background: red }",
        );
        let root = doc.root; let container = div(&mut doc, root, "box");
        let wrap = div(&mut doc, container, "wrap");
        let inner = div(&mut doc, wrap, "inner");
        let later_abs = div(&mut doc, container, "later-abs");
        doc.commit(390.0, 844.0);

        let order = paint_children(container, &doc.overlays);
        let inner_pos = order.iter().position(|&n| n == inner).unwrap();
        let abs_pos = order.iter().position(|&n| n == later_abs).unwrap();
        assert!(inner_pos < abs_pos, "earlier nested relative must paint before later absolute");
        assert_eq!(hit_test(doc.root, &doc.overlays, 30.0, 30.0), later_abs);

        let host_kids = &views.children[&(*container).view];
        let host_inner = host_kids.iter().position(|&v| v == (*inner).view).unwrap();
        let host_abs = host_kids.iter().position(|&v| v == (*later_abs).view).unwrap();
        assert!(host_inner < host_abs, "host subview order must keep earlier inner before later abs");
    }
}

#[test]
fn static_child_inside_static_wrapper_stays_underneath_earlier_absolute_sibling() {
    let mut views = Views::default();
    let (mut doc, _root_view) = new_host_doc(&mut views);
    unsafe {
        doc.load_stylesheet(
            "body { margin: 0 }
             .box { position: relative; width: 200px; height: 100px }
             .abs { position: absolute; inset: 0; background: red }
             .wrap { padding: 10px }
             .inner-static { width: 100px; height: 40px; background: green }",
        );
        let root = doc.root; let container = div(&mut doc, root, "box");
        let abs = div(&mut doc, container, "abs");
        let wrap = div(&mut doc, container, "wrap");
        let inner = div(&mut doc, wrap, "inner-static");
        doc.commit(390.0, 844.0);

        let order = paint_children(container, &doc.overlays);
        assert!(order.iter().position(|&n| n == wrap).unwrap() < order.iter().position(|&n| n == abs).unwrap());
        assert!(!order.contains(&inner), "static child must remain under static wrapper");
        assert_eq!(views.parents[&(*inner).view], (*wrap).view);
        assert_eq!(hit_test(doc.root, &doc.overlays, 30.0, 30.0), abs);
    }
}

#[test]
fn clipping_and_scrolling_wrappers_do_not_lift_relative_descendants_past_overflow_clip() {
    for overflow_class in ["clip", "scroll"] {
        let mut views = Views::default();
        let (mut doc, _root_view) = new_host_doc(&mut views);
        unsafe {
            doc.load_stylesheet(
                "body { margin: 0 }
                 .box { position: relative; width: 200px; height: 200px }
                 .clip { width: 100px; height: 40px; overflow: hidden }
                 .scroll { width: 100px; height: 40px; overflow: auto }
                 .inner { position: relative; width: 100px; height: 120px; background: blue }",
            );
            let root = doc.root; let container = div(&mut doc, root, "box");
            let wrap = div(&mut doc, container, overflow_class);
            let inner = div(&mut doc, wrap, "inner");
            doc.commit(390.0, 844.0);

            assert_eq!(
                views.parents[&(*inner).view],
                (*wrap).view,
                "{overflow_class}: inner must stay inside clipping wrapper"
            );
            // Inside clip (50, 20) hits inner; below clip (50, 80) is clipped and hits container, not inner.
            assert_eq!(hit_test(doc.root, &doc.overlays, 50.0, 20.0), inner, "{overflow_class}: inside clip");
            assert_eq!(hit_test(doc.root, &doc.overlays, 50.0, 80.0), container, "{overflow_class}: clipped outside");
        }
    }
}

#[test]
fn dynamic_barrier_toggle_and_position_toggle_keep_host_hierarchy_in_sync() {
    let mut views = Views::default();
    let (mut doc, _root_view) = new_host_doc(&mut views);
    unsafe {
        doc.load_stylesheet(
            "body { margin: 0 }
             .box { position: relative; width: 200px; height: 120px }
             .abs { position: absolute; inset: 0; background: red }
             .wrap { padding: 10px }
             .fade { opacity: 0.9 }
             .inner { width: 100px; height: 40px; background: blue }
             .rel { position: relative }",
        );
        let root = doc.root; let container = div(&mut doc, root, "box");
        let abs = div(&mut doc, container, "abs");
        let wrap = div(&mut doc, container, "wrap fade");
        let inner = div(&mut doc, wrap, "inner rel");
        doc.commit(390.0, 844.0);

        // Initially wrapper has opacity: 0.9, so inner stays inside wrapper (behind abs? Wait: wrapper itself paints above flow!).
        assert_eq!(views.parents[&(*inner).view], (*wrap).view);
        assert_eq!(views.origins[&(*inner).view], (10.0, 10.0));

        // Removing opacity barrier (layout_ran = false!) lifts inner to container.
        doc.set_class_list(wrap, "wrap");
        doc.commit(390.0, 844.0);
        assert_eq!(views.parents[&(*inner).view], (*container).view);
        assert_eq!(views.origins[&(*inner).view], (10.0, 10.0));
        assert_eq!(hit_test(doc.root, &doc.overlays, 30.0, 30.0), inner);

        // Re-adding opacity barrier drops inner back into wrapper.
        doc.set_class_list(wrap, "wrap fade");
        doc.commit(390.0, 844.0);
        assert_eq!(views.parents[&(*inner).view], (*wrap).view);

        // Static wrapper + toggling inner between static and relative keeps tree order.
        doc.set_class_list(wrap, "wrap");
        doc.set_class_list(inner, "inner");
        doc.commit(390.0, 844.0);
        assert_eq!(views.parents[&(*inner).view], (*wrap).view);
        assert_eq!(hit_test(doc.root, &doc.overlays, 30.0, 30.0), abs);

        doc.set_class_list(inner, "inner rel");
        doc.commit(390.0, 844.0);
        assert_eq!(views.parents[&(*inner).view], (*container).view);
        let host_kids = &views.children[&(*container).view];
        let host_abs = host_kids.iter().position(|&v| v == (*abs).view).unwrap();
        let host_inner = host_kids.iter().position(|&v| v == (*inner).view).unwrap();
        assert!(host_abs < host_inner);
        assert_eq!(hit_test(doc.root, &doc.overlays, 30.0, 30.0), inner);
    }
}

#[test]
fn interactive_button_wrapper_retains_zero_level_relative_child() {
    let mut views = Views::default();
    let (mut doc, _root_view) = new_host_doc(&mut views);
    unsafe {
        doc.load_stylesheet(
            "body { margin: 0 }
             .box { position: relative; width: 200px; height: 100px }
             .btn { width: 120px; height: 40px }
             .label { position: relative; width: 80px; height: 20px }",
        );
        let root = doc.root; let container = div(&mut doc, root, "box");
        let btn = doc.create_node(Tag::Button);
        doc.set_class_list(btn, "btn");
        doc.insert_node(container, btn, null_mut());
        let label = doc.create_node(Tag::Span);
        doc.set_class_list(label, "label");
        doc.insert_node(btn, label, null_mut());
        doc.commit(390.0, 844.0);

        assert_eq!(
            views.parents[&(*label).view],
            (*btn).view,
            "button must retain its z-index:auto relative child for native gesture & a11y ownership"
        );
    }
}

#[test]
fn list_slots_are_stacking_barriers_for_positioned_descendants() {
    let mut views = Views::default();
    let (mut doc, _root_view) = new_host_doc(&mut views);
    unsafe {
        doc.load_stylesheet(
            "body { margin: 0 }
             .list { width: 300px; height: 200px }
             .slot { width: 300px; height: 60px }
             .abs { position: absolute; inset: 0; background: red }
             .wrap { padding: 8px }
             .inner { position: relative; width: 100px; height: 30px; background: blue }",
        );
        let root = doc.root;
        let list = doc.create_node(Tag::List);
        doc.set_class_list(list, "list");
        doc.insert_node(root, list, null_mut());
        let slot = div(&mut doc, list, "slot");
        let abs = div(&mut doc, slot, "abs");
        let wrap = div(&mut doc, slot, "wrap");
        let inner = div(&mut doc, wrap, "inner");
        doc.commit(390.0, 844.0);

        // `inner` lifts to `slot` (above `abs`), NEVER past `slot` to `list` or `root`.
        assert_eq!(views.parents[&(*inner).view], (*slot).view);
        assert_eq!(views.origins[&(*inner).view], (8.0, 8.0));
        let slot_order = paint_children(slot, &doc.overlays);
        assert!(slot_order.iter().position(|&n| n == abs).unwrap() < slot_order.iter().position(|&n| n == inner).unwrap());
        let list_order = paint_children(list, &doc.overlays);
        assert_eq!(list_order, vec![slot]);
    }
}

#[test]
fn scroll_view_is_a_stacking_barrier_for_nested_relative_descendants() {
    let mut views = Views::default();
    let (mut doc, _root_view) = new_host_doc(&mut views);
    unsafe {
        doc.load_stylesheet(
            "body { margin: 0 }
             .sv { width: 200px; height: 100px }
             .spacer { height: 80px; flex-shrink: 0 }
             .wrap { padding-left: 10px; flex-shrink: 0 }
             .inner { position: relative; width: 80px; height: 40px; background: blue }",
        );
        let root = doc.root;
        let sv = doc.create_node(Tag::ScrollView);
        doc.set_class_list(sv, "sv");
        doc.insert_node(root, sv, null_mut());
        let _spacer = div(&mut doc, sv, "spacer");
        let wrap = div(&mut doc, sv, "wrap");
        let inner = div(&mut doc, wrap, "inner");
        doc.commit(390.0, 844.0);

        // Tag::ScrollView has default overflow == 0, yet must retain `inner` inside `sv`.
        assert_eq!(views.parents[&(*inner).view], (*sv).view);
        assert_eq!(views.origins[&(*inner).view], (10.0, 80.0));

        // Scrolling `sv` by 60px moves `inner` from y=80..120 up to y=20..60.
        doc.set_scroll_offset(sv, 0.0, 60.0);
        assert_eq!(hit_test(doc.root, &doc.overlays, 30.0, 35.0), inner);
        assert_ne!(hit_test(doc.root, &doc.overlays, 30.0, 90.0), inner);
    }
}

#[test]
fn recreating_host_view_on_view_kind_change_reattaches_lifted_descendants() {
    let mut views = Views::default();
    let (mut doc, _root_view) = new_host_doc(&mut views);
    unsafe {
        doc.load_stylesheet(
            "body { margin: 0 }
             .box { position: relative; width: 200px; height: 120px; overflow: hidden }
             .scroll { overflow: auto }
             .abs { position: absolute; inset: 0; background: red }
             .wrap { padding: 10px }
             .inner { position: relative; width: 80px; height: 40px; background: blue }",
        );
        let root = doc.root;
        let container = div(&mut doc, root, "box");
        let abs = div(&mut doc, container, "abs");
        let wrap = div(&mut doc, container, "wrap");
        let inner = div(&mut doc, wrap, "inner");
        doc.commit(390.0, 844.0);

        let old_view = (*container).view;
        assert_eq!(views.parents[&(*inner).view], old_view);

        // Switching `overflow: hidden` -> `overflow: auto` recreates container's view (VIEW -> SCROLL).
        doc.set_class_list(container, "box scroll");
        doc.commit(390.0, 844.0);
        let new_view = (*container).view;
        assert_ne!(new_view, old_view, "container view must recreate on VIEW -> SCROLL");
        assert_eq!(views.parents[&(*inner).view], new_view, "lifted inner must reattach to recreated view");
        assert_eq!(views.parents[&(*abs).view], new_view);
        assert_eq!(views.parents[&(*wrap).view], new_view);
        let host_kids = &views.children[&new_view];
        assert!(
            host_kids.iter().position(|&v| v == (*abs).view).unwrap()
                < host_kids.iter().position(|&v| v == (*inner).view).unwrap()
        );
    }
}

#[test]
fn direct_transform_and_motion_opacity_update_lifted_host_hierarchy() {
    let mut views = Views::default();
    let (mut doc, _root_view) = new_host_doc(&mut views);
    unsafe {
        doc.load_stylesheet(
            "body { margin: 0 }
             .box { position: relative; width: 200px; height: 120px }
             .abs { position: absolute; inset: 0; background: red }
             .wrap { padding: 10px; opacity: 1; transition: opacity 200ms linear }
             .fade { opacity: 0.5 }
             .inner { position: relative; width: 80px; height: 40px; background: blue }",
        );
        let root = doc.root;
        let container = div(&mut doc, root, "box");
        let _abs = div(&mut doc, container, "abs");
        let wrap = div(&mut doc, container, "wrap");
        let inner = div(&mut doc, wrap, "inner");
        doc.commit(390.0, 844.0);
        assert_eq!(views.parents[&(*inner).view], (*container).view);

        // Back-to-back `set_transform_direct` calls before `commit` on a wrapper with lift
        // candidates must both defer to commit so `DIRTY_TRANSFORM` is not cleared prematurely.
        let fast = doc.set_transform_direct(wrap, Transform2D { tx: 10.0, ..Transform2D::IDENTITY });
        assert!(!fast, "initial direct transform on wrapper with lift candidate must not skip commit");
        let fast_before_commit =
            doc.set_transform_direct(wrap, Transform2D { tx: 15.0, ..Transform2D::IDENTITY });
        assert!(
            !fast_before_commit,
            "second direct transform before commit must stay deferred until commit re-evaluates lifts"
        );
        doc.commit(390.0, 844.0);
        assert_eq!(views.parents[&(*inner).view], (*wrap).view);

        // Subsequent direct transform frames after commit keep the zero-commit fast path.
        let fast2 = doc.set_transform_direct(wrap, Transform2D { tx: 20.0, ..Transform2D::IDENTITY });
        assert!(fast2);

        // Clearing transform via style re-lifts `inner` back to `container`.
        doc.set_style(wrap, StyleKey::TranslateX, 0.0, UNIT_UNSET);
        doc.commit(390.0, 844.0);
        assert_eq!(views.parents[&(*inner).view], (*container).view);

        // Opacity transition ticked via `tick_motion_and_flush` must run full commit and un-lift `inner`,
        // then re-lift `inner` when transitioning back to opacity: 1.
        doc.set_class_list(wrap, "wrap fade");
        doc.commit(390.0, 844.0);
        doc.tick_motion_and_flush(0.0);
        doc.tick_motion_and_flush(100.0);
        assert!((*wrap).computed.opacity < 1.0);
        assert_eq!(views.parents[&(*inner).view], (*wrap).view);

        doc.set_class_list(wrap, "wrap");
        doc.commit(390.0, 844.0);
        doc.tick_motion_and_flush(1000.0);
        doc.tick_motion_and_flush(1300.0);
        assert_eq!((*wrap).computed.opacity, 1.0);
        assert_eq!(views.parents[&(*inner).view], (*container).view);
    }
}

#[test]
fn inline_z_index_zero_isolates_and_clickable_static_div_does_not_trap_relative_child() {
    let mut views = Views::default();
    let (mut doc, _root_view) = new_host_doc(&mut views);
    unsafe {
        doc.load_stylesheet(
            "body { margin: 0 }
             .box { position: relative; width: 200px; height: 120px }
             .abs { position: absolute; inset: 0; background: red }
             .wrap { padding: 10px }
             .inner { position: relative; width: 80px; height: 40px; background: blue }",
        );
        let root = doc.root;
        let container = div(&mut doc, root, "box");
        let abs = div(&mut doc, container, "abs");
        let wrap = div(&mut doc, container, "wrap");
        doc.set_handlers(wrap, HANDLER_PRESS);
        let inner = div(&mut doc, wrap, "inner");
        doc.commit(390.0, 844.0);

        // A clickable static `<div>` must NOT trap `inner` behind `abs`.
        assert_eq!(views.parents[&(*inner).view], (*container).view);
        assert_eq!(hit_test(doc.root, &doc.overlays, 30.0, 30.0), inner);

        // Inline `zIndex: 0` establishes a stacking barrier just like stylesheet `z-index: 0`.
        doc.set_style(wrap, StyleKey::ZIndex, 0.0, UNIT_POINT);
        doc.commit(390.0, 844.0);
        assert_eq!(views.parents[&(*inner).view], (*wrap).view);
        // Unsetting inline `zIndex` lifts `inner` back above `abs`.
        doc.set_style(wrap, StyleKey::ZIndex, 0.0, UNIT_UNSET);
        doc.commit(390.0, 844.0);
        assert_eq!(views.parents[&(*inner).view], (*container).view);
        assert_eq!(hit_test(doc.root, &doc.overlays, 30.0, 30.0), inner);
        assert_eq!(hit_test(doc.root, &doc.overlays, 150.0, 50.0), abs);
    }
}

unsafe fn text_run(doc: &mut Doc, parent: *mut Node, content: &str) -> *mut Node {
    let n = doc.create_node(Tag::Text);
    doc.set_attr(n, "data-bake-text", Some("1"));
    doc.set_text(n, content);
    doc.insert_node(parent, n, null_mut());
    n
}

#[test]
fn z_index_auto_absolute_paints_and_hits_above_following_text_runs_and_blocks() {
    let mut views = Views::default();
    let (mut doc, _) = new_host_doc(&mut views);
    unsafe {
        doc.load_stylesheet(
            "body { margin: 0 }
             .stage { position: relative; width: 240px; height: 60px }
             .abs { position: absolute; left: 0; top: 0; width: 240px; height: 60px; background: #2563eb }
             .under { width: 240px; height: 60px }
             .p-under { margin: 0; width: 240px; height: 30px }
             .btn-under { width: 240px; height: 30px }",
        );
        let root = doc.root;
        let stage = div(&mut doc, root, "stage");
        let abs = div(&mut doc, stage, "abs");
        let _abs_label = text_run(&mut doc, abs, "Abs overlay");
        // Following normal-flow elements overlapping `abs`:
        // 1) A static `<div>` containing a `#text` run (`data-bake-text="1"`)
        let under_div = div(&mut doc, stage, "under");
        let under_div_text = text_run(&mut doc, under_div, "Under div text");
        // 2) A `<p>` containing mixed `#text` + `<span>`
        let under_p = doc.create_node(Tag::P);
        doc.set_class_list(under_p, "p-under");
        doc.insert_node(stage, under_p, null_mut());
        let under_p_text = text_run(&mut doc, under_p, "Under p ");
        let under_span = doc.create_node(Tag::Span);
        doc.set_text(under_span, "span");
        doc.insert_node(under_p, under_span, null_mut());
        // 3) A direct `#text` sibling of `abs`
        let direct_text = text_run(&mut doc, stage, "Direct sibling text");
        // 4) A normal-flow `<button>` containing `#text`
        let under_btn = doc.create_node(Tag::Button);
        doc.set_class_list(under_btn, "btn-under");
        doc.insert_node(stage, under_btn, null_mut());
        let under_btn_text = text_run(&mut doc, under_btn, "Under button");

        doc.commit(390.0, 844.0);

        // Anonymous `#text` runs must NEVER inherit RN `position: relative` or lift out of parents.
        for run in [under_div_text, under_p_text, direct_text, under_btn_text] {
            assert_eq!((*run).computed.position, bake_core::sticky::POSITION_STATIC);
            assert_eq!(
                views.visuals[&(*run).view].border_curve & 0x04,
                0,
                "anonymous #text run must not set paints_above_flow bit"
            );
        }
        assert_eq!(views.parents[&(*under_div_text).view], (*under_div).view);
        assert_eq!(views.parents[&(*under_p_text).view], (*under_p).view);
        assert_eq!(views.parents[&(*under_btn_text).view], (*under_btn).view);
        assert_ne!(
            views.visuals[&(*abs).view].border_curve & 0x04,
            0,
            "z-index: auto position:absolute must set paints_above_flow bit"
        );

        let order = paint_children(stage, &doc.overlays);
        let abs_pos = order.iter().position(|&n| n == abs).unwrap();
        for under in [under_div, under_p, direct_text, under_btn] {
            let pos = order.iter().position(|&n| n == under).unwrap();
            assert!(pos < abs_pos, "normal-flow sibling must paint before z-index:auto absolute");
        }
        assert!(!order.contains(&under_div_text), "nested #text run must not lift into stage");
        assert!(!order.contains(&under_p_text), "nested #text run inside <p> must not lift");

        // Hit-testing inside the overlap region must hit `abs` (or its own label), NEVER following text.
        let hit = hit_test(doc.root, &doc.overlays, 40.0, 15.0);
        assert!(
            hit == abs || (!hit.is_null() && (*hit).parent == abs),
            "hit must land on absolute overlay, got {:?}",
            if hit.is_null() { None } else { Some((*hit).kind) }
        );
    }
}

#[test]
fn z_index_auto_fixed_paints_and_hits_above_following_text_runs_and_nested_blocks() {
    let mut views = Views::default();
    let (mut doc, root_view) = new_host_doc(&mut views);
    unsafe {
        doc.load_stylesheet(
            "body { margin: 0 }
             .page { width: 320px }
             .fixed-box { position: fixed; left: 0; top: 0; width: 220px; height: 50px; background: #16a34a }
             .after-wrap { width: 220px; height: 50px }",
        );
        let root = doc.root;
        let page = div(&mut doc, root, "page");
        let fixed_box = div(&mut doc, page, "fixed-box");
        let after_wrap = div(&mut doc, page, "after-wrap");
        let after_text = text_run(&mut doc, after_wrap, "Following text under fixed");
        doc.commit(390.0, 844.0);

        // `fixed_box` lifts to root with above-flow flag; `after_text` stays static inside `after_wrap`.
        assert_eq!(views.parents[&(*fixed_box).view], root_view);
        assert_eq!(views.parents[&(*after_text).view], (*after_wrap).view);
        assert_eq!((*after_text).computed.position, bake_core::sticky::POSITION_STATIC);
        assert_eq!(views.visuals[&(*after_text).view].border_curve & 0x04, 0);
        assert_ne!(views.visuals[&(*fixed_box).view].border_curve & 0x04, 0);

        let root_order = paint_children(root, &doc.overlays);
        assert!(
            root_order.iter().position(|&n| n == page).unwrap()
                < root_order.iter().position(|&n| n == fixed_box).unwrap(),
            "normal-flow page subtree must paint before lifted position:fixed overlay"
        );
        assert!(!root_order.contains(&after_text), "#text run must never lift into root");

        assert_eq!(hit_test(doc.root, &doc.overlays, 30.0, 10.0), fixed_box);
    }
}

#[test]
fn zero_css_text_is_static_and_only_explicit_text_can_be_positioned() {
    let mut views = Views::default();
    let (mut doc, _root_view) = new_host_doc(&mut views);
    unsafe {
        let root = doc.root;
        let wrap = div(&mut doc, root, "");
        let run = text_run(&mut doc, wrap, "Zero CSS text");
        doc.commit(390.0, 844.0);
        assert_eq!((*run).computed.position, bake_core::sticky::POSITION_STATIC);
        assert_eq!(views.parents[&(*run).view], (*wrap).view);
        doc.set_attr(run, "data-bake-text", None);
        doc.commit(390.0, 844.0);
        assert_eq!((*run).computed.position, bake_core::sticky::POSITION_STATIC);
        doc.set_style(run, StyleKey::Position, bake_core::sticky::POSITION_RELATIVE as f64, UNIT_POINT);
        doc.commit(390.0, 844.0);
        assert_eq!((*run).computed.position, bake_core::sticky::POSITION_RELATIVE);
        doc.set_attr(run, "data-bake-text", Some("1"));
        doc.commit(390.0, 844.0);
        assert_eq!((*run).computed.position, bake_core::sticky::POSITION_STATIC);
    }
}

#[test]
fn fixed_to_static_clears_sticky_before_resetting_the_host_paint_level() {
    let mut views = Views::default();
    let (mut doc, _) = new_host_doc(&mut views);
    unsafe {
        let root = doc.root;
        doc.load_stylesheet(
            "body { margin: 0 }
             .toggle-fixed { position: fixed; left: 0; top: 0; width: 120px; height: 40px }
             .toggle-static { position: static; width: 120px; height: 40px }",
        );
        let toggle = div(&mut doc, root, "toggle-fixed");
        doc.commit(390.0, 844.0);

        assert_eq!(views.sticky_active.get(&(*toggle).view), Some(&true));
        assert_ne!(views.visuals[&(*toggle).view].border_curve & 0x04, 0);
        doc.set_class_list(toggle, "toggle-static");
        doc.commit(390.0, 844.0);
        assert_eq!(views.sticky_active.get(&(*toggle).view), Some(&false));
        assert!(!views.sticky_at_visual[&(*toggle).view], "sticky must clear before host visual reset");
        assert_eq!(views.visuals[&(*toggle).view].border_curve & 0x04, 0);
    }
}
