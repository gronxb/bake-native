//! CSS 2.2 Appendix E Step 8 painting order, hit-testing, and host view hierarchy for
//! `position: relative` / `position: absolute` elements nested inside static wrappers.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use support::mock_doc;
use support::MockDoc as Doc;
use bake_core::events::{hit_test, paint_children};
use bake_core::node::Node;
use bake_core::style::Transform2D;
use bake_core::style_keys::{HANDLER_PRESS, StyleKey, UNIT_POINT, UNIT_UNSET};
use bake_core::tags::Tag;
use std::ffi::c_void;
use std::ptr::null_mut;

#[path = "support/hierarchy.rs"]
mod hierarchy;
use hierarchy::{ROOT, origin, parent, removals};

fn children(doc: &Doc, parent: *mut c_void) -> Vec<*mut c_void> {
    doc.host.views[&bake_host::MockViewId(parent as usize)].children.iter()
        .map(|id| id.0 as *mut c_void).collect()
}

fn sticky(doc: &Doc, target: *mut c_void) -> Option<bool> {
    doc.host.calls.iter().rev().find_map(|call| match call {
        bake_host::HostCall::SetSticky { view, sticky } if view.0 == target as usize => Some(sticky.is_some()),
        _ => None,
    })
}

unsafe fn div(doc: &mut Doc, parent: *mut Node, class: &str) -> *mut Node {
    let n = doc.create_node(Tag::View);
    if !class.is_empty() {
        doc.set_class_list(n, class);
    }
    doc.insert_node(parent, n, null_mut());
    n
}

unsafe fn assert_order<const N: usize>(doc: &Doc, parent: *mut Node, order: [*mut Node; N]) {
    assert_eq!(paint_children(parent, &doc.overlays), order);
    assert_eq!(children(doc, (*parent).view), order.map(|n| (*n).view));
}

#[test]
fn nested_relative_in_static_wrapper_paints_and_hits_above_earlier_absolute_sibling_under_root() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet("body { margin: 0 }
             .abs { position: absolute; left: 0; top: 0; width: 200px; height: 100px; background: red }
             .wrap { padding-top: 20px; padding-left: 10px }
             .inner { position: relative; width: 100px; height: 40px; background: blue }");
        let root = doc.root;
        let abs = div(&mut doc, root, "abs");
        let wrap = div(&mut doc, root, "wrap");
        let inner = div(&mut doc, wrap, "inner");
        doc.commit(390.0, 844.0);

        assert_order(&doc, root, [wrap, abs, inner]);
        assert!(paint_children(wrap, &doc.overlays).is_empty());

        // Hit inside overlap (10..110, 20..60) hits inner; hit outside inner (150, 50) hits abs.
        assert_eq!(hit_test(doc.root, &doc.overlays, 50.0, 40.0), inner);
        assert_eq!(hit_test(doc.root, &doc.overlays, 150.0, 50.0), abs);

        // Native host views: inner lifts to root after abs with root-relative origin (10, 20).
        assert_eq!(parent(&doc, (*inner).view).unwrap(), ROOT);
        assert_eq!(origin(&doc, (*inner).view), (10.0, 20.0));
    }
}

#[test]
fn nested_relative_paints_above_earlier_absolute_inside_intermediate_stacking_contexts() {
    for sc_class in ["sc-rel", "sc-z1", "sc-opacity", "sc-isolate", "sc-transform"] {
        let mut doc = mock_doc();
        unsafe {
            doc.load_stylesheet("body { margin: 0 }
                 .sc-rel { position: relative; margin-left: 30px; margin-top: 40px; width: 200px; height: 120px }
                 .sc-z1 { position: relative; z-index: 1; margin-left: 30px; margin-top: 40px; width: 200px; height: 120px }
                 .sc-opacity { position: relative; opacity: 0.9; margin-left: 30px; margin-top: 40px; width: 200px; height: 120px }
                 .sc-isolate { position: relative; isolation: isolate; margin-left: 30px; margin-top: 40px; width: 200px; height: 120px }
                 .sc-transform { position: relative; transform: translateX(0px); margin-left: 30px; margin-top: 40px; width: 200px; height: 120px }
                 .abs { position: absolute; inset: 0; background: red }
                 .wrap { padding-left: 15px; padding-top: 25px }
                 .inner { position: relative; width: 80px; height: 40px; background: blue }");
            let root = doc.root;
            let sc = div(&mut doc, root, sc_class);
            let abs = div(&mut doc, sc, "abs");
            let wrap = div(&mut doc, sc, "wrap");
            let inner = div(&mut doc, wrap, "inner");
            doc.commit(390.0, 844.0);

            assert_order(&doc, sc, [wrap, abs, inner]);

            // Hit inside inner: sc=(30,40) + wrap=(15,25) => inner rect [45..125, 65..105]
            assert_eq!(hit_test(doc.root, &doc.overlays, 60.0, 80.0), inner, "{sc_class}: hit inner");
            // Hit inside abs outside inner: (35, 50)
            assert_eq!(hit_test(doc.root, &doc.overlays, 35.0, 50.0), abs, "{sc_class}: hit abs");

            // Host view lifts to `sc` (NOT root!) with `sc`-relative origin (15, 25).
            assert_eq!(parent(&doc, (*inner).view).unwrap(), (*sc).view, "{sc_class}: lifted to sc");
            assert_eq!(origin(&doc, (*inner).view), (15.0, 25.0), "{sc_class}: sc-relative origin");

            // Removing wrapper cleans up the lifted inner view from `sc`.
            let inner_view = (*inner).view;
            doc.remove_node(sc, wrap);
            assert!(parent(&doc, inner_view).is_none(), "{sc_class}: inner view detached on remove");
            assert!(
                removals(&doc).any(|pair| pair == ((*sc).view, inner_view)),
                "{sc_class}: inner view removed from sc"
            );
        }
    }
}

#[test]
fn nested_relative_before_later_absolute_sibling_stays_underneath_in_tree_order() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet("body { margin: 0 }
             .box { position: relative; width: 200px; height: 100px }
             .wrap { padding: 10px }
             .inner { position: relative; width: 100px; height: 40px; background: blue }
             .later-abs { position: absolute; inset: 0; background: red }");
        let root = doc.root; let container = div(&mut doc, root, "box");
        let wrap = div(&mut doc, container, "wrap");
        let inner = div(&mut doc, wrap, "inner");
        let later_abs = div(&mut doc, container, "later-abs");
        doc.commit(390.0, 844.0);

        assert_order(&doc, container, [wrap, inner, later_abs]);
        assert_eq!(hit_test(doc.root, &doc.overlays, 30.0, 30.0), later_abs);
    }
}

#[test]
fn static_child_inside_static_wrapper_stays_underneath_earlier_absolute_sibling() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet("body { margin: 0 }
             .box { position: relative; width: 200px; height: 100px }
             .abs { position: absolute; inset: 0; background: red }
             .wrap { padding: 10px }
             .inner-static { width: 100px; height: 40px; background: green }");
        let root = doc.root; let container = div(&mut doc, root, "box");
        let abs = div(&mut doc, container, "abs");
        let wrap = div(&mut doc, container, "wrap");
        let inner = div(&mut doc, wrap, "inner-static");
        doc.commit(390.0, 844.0);

        assert_order(&doc, container, [wrap, abs]);
        assert_eq!(parent(&doc, (*inner).view).unwrap(), (*wrap).view);
        assert_eq!(hit_test(doc.root, &doc.overlays, 30.0, 30.0), abs);
    }
}

#[test]
fn clipping_and_scrolling_wrappers_do_not_lift_relative_descendants_past_overflow_clip() {
    for overflow_class in ["clip", "scroll"] {
        let mut doc = mock_doc();
        unsafe {
            doc.load_stylesheet("body { margin: 0 }
                 .box { position: relative; width: 200px; height: 200px }
                 .clip { width: 100px; height: 40px; overflow: hidden }
                 .scroll { width: 100px; height: 40px; overflow: auto }
                 .inner { position: relative; width: 100px; height: 120px; background: blue }");
            let root = doc.root; let container = div(&mut doc, root, "box");
            let wrap = div(&mut doc, container, overflow_class);
            let inner = div(&mut doc, wrap, "inner");
            doc.commit(390.0, 844.0);

            assert_eq!(parent(&doc, (*inner).view).unwrap(), (*wrap).view, "{overflow_class}");
            // Inside clip (50, 20) hits inner; below clip (50, 80) is clipped and hits container, not inner.
            assert_eq!(hit_test(doc.root, &doc.overlays, 50.0, 20.0), inner, "{overflow_class}: inside clip");
            assert_eq!(hit_test(doc.root, &doc.overlays, 50.0, 80.0), container, "{overflow_class}: clipped outside");
        }
    }
}

#[test]
fn dynamic_barrier_toggle_and_position_toggle_keep_host_hierarchy_in_sync() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet("body { margin: 0 }
             .box { position: relative; width: 200px; height: 120px }
             .abs { position: absolute; inset: 0; background: red }
             .wrap { padding: 10px }
             .fade { opacity: 0.9 }
             .inner { width: 100px; height: 40px; background: blue }
             .rel { position: relative }");
        let root = doc.root; let container = div(&mut doc, root, "box");
        let abs = div(&mut doc, container, "abs");
        let wrap = div(&mut doc, container, "wrap fade");
        let inner = div(&mut doc, wrap, "inner rel");
        doc.commit(390.0, 844.0);

        // Initially wrapper has opacity: 0.9, so inner stays inside wrapper (behind abs? Wait: wrapper itself paints above flow!).
        assert_eq!(parent(&doc, (*inner).view).unwrap(), (*wrap).view);
        assert_eq!(origin(&doc, (*inner).view), (10.0, 10.0));

        // Removing opacity barrier (layout_ran = false!) lifts inner to container.
        doc.set_class_list(wrap, "wrap");
        doc.commit(390.0, 844.0);
        assert_eq!(parent(&doc, (*inner).view).unwrap(), (*container).view);
        assert_eq!(origin(&doc, (*inner).view), (10.0, 10.0));
        assert_eq!(hit_test(doc.root, &doc.overlays, 30.0, 30.0), inner);

        // Re-adding opacity barrier drops inner back into wrapper.
        doc.set_class_list(wrap, "wrap fade");
        doc.commit(390.0, 844.0);
        assert_eq!(parent(&doc, (*inner).view).unwrap(), (*wrap).view);

        // Static wrapper + toggling inner between static and relative keeps tree order.
        doc.set_class_list(wrap, "wrap");
        doc.set_class_list(inner, "inner");
        doc.commit(390.0, 844.0);
        assert_eq!(parent(&doc, (*inner).view).unwrap(), (*wrap).view);
        assert_eq!(hit_test(doc.root, &doc.overlays, 30.0, 30.0), abs);

        doc.set_class_list(inner, "inner rel");
        doc.commit(390.0, 844.0);
        assert_eq!(parent(&doc, (*inner).view).unwrap(), (*container).view);
        assert_order(&doc, container, [wrap, abs, inner]);
        assert_eq!(hit_test(doc.root, &doc.overlays, 30.0, 30.0), inner);
    }
}

#[test]
fn interactive_button_wrapper_retains_zero_level_relative_child() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet("body { margin: 0 }
             .box { position: relative; width: 200px; height: 100px }
             .btn { width: 120px; height: 40px }
             .label { position: relative; width: 80px; height: 20px }");
        let root = doc.root; let container = div(&mut doc, root, "box");
        let btn = div(&mut doc, container, "btn");
        doc.set_attr(btn, "role", Some("button"));
        let label = doc.create_node(Tag::Text);
        doc.set_class_list(label, "label");
        doc.insert_node(btn, label, null_mut());
        doc.commit(390.0, 844.0);

        assert_eq!(parent(&doc, (*label).view).unwrap(), (*btn).view);
    }
}

#[test]
fn list_slots_are_stacking_barriers_for_positioned_descendants() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet("body { margin: 0 }
             .list { width: 300px; height: 200px }
             .slot { width: 300px; height: 60px }
             .abs { position: absolute; inset: 0; background: red }
             .wrap { padding: 8px }
             .inner { position: relative; width: 100px; height: 30px; background: blue }");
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
        assert_eq!(parent(&doc, (*inner).view).unwrap(), (*slot).view);
        assert_eq!(origin(&doc, (*inner).view), (8.0, 8.0));
        assert_order(&doc, slot, [wrap, abs, inner]);
        assert_eq!(paint_children(list, &doc.overlays), [slot]);
    }
}

#[test]
fn scroll_view_is_a_stacking_barrier_for_nested_relative_descendants() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet("body { margin: 0 }
             .sv { width: 200px; height: 100px }
             .spacer { height: 80px; flex-shrink: 0 }
             .wrap { padding-left: 10px; flex-shrink: 0 }
             .inner { position: relative; width: 80px; height: 40px; background: blue }");
        let root = doc.root;
        let sv = doc.create_node(Tag::ScrollView);
        doc.set_class_list(sv, "sv");
        doc.insert_node(root, sv, null_mut());
        let _spacer = div(&mut doc, sv, "spacer");
        let wrap = div(&mut doc, sv, "wrap");
        let inner = div(&mut doc, wrap, "inner");
        doc.commit(390.0, 844.0);

        // Tag::ScrollView has default overflow == 0, yet must retain `inner` inside `sv`.
        assert_eq!(parent(&doc, (*inner).view).unwrap(), (*sv).view);
        assert_eq!(origin(&doc, (*inner).view), (10.0, 80.0));

        // Scrolling `sv` by 60px moves `inner` from y=80..120 up to y=20..60.
        doc.set_scroll_offset(sv, 0.0, 60.0);
        assert_eq!(hit_test(doc.root, &doc.overlays, 30.0, 35.0), inner);
        assert_ne!(hit_test(doc.root, &doc.overlays, 30.0, 90.0), inner);
    }
}

#[test]
fn recreating_host_view_on_view_kind_change_reattaches_lifted_descendants() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet("body { margin: 0 }
             .box { position: relative; width: 200px; height: 120px; overflow: hidden }
             .scroll { overflow: auto }
             .abs { position: absolute; inset: 0; background: red }
             .wrap { padding: 10px }
             .inner { position: relative; width: 80px; height: 40px; background: blue }");
        let root = doc.root;
        let container = div(&mut doc, root, "box");
        let abs = div(&mut doc, container, "abs");
        let wrap = div(&mut doc, container, "wrap");
        let inner = div(&mut doc, wrap, "inner");
        doc.commit(390.0, 844.0);

        let old_view = (*container).view;
        assert_eq!(parent(&doc, (*inner).view).unwrap(), old_view);

        // Switching `overflow: hidden` -> `overflow: auto` recreates container's view (VIEW -> SCROLL).
        doc.set_class_list(container, "box scroll");
        doc.commit(390.0, 844.0);
        let new_view = (*container).view;
        assert_ne!(new_view, old_view, "container view must recreate on VIEW -> SCROLL");
        assert_eq!(parent(&doc, (*inner).view).unwrap(), new_view, "lifted inner must reattach to recreated view");
        assert_eq!(parent(&doc, (*abs).view).unwrap(), new_view);
        assert_eq!(parent(&doc, (*wrap).view).unwrap(), new_view);
        assert_order(&doc, container, [wrap, abs, inner]);
    }
}

#[test]
fn direct_transform_and_motion_opacity_update_lifted_host_hierarchy() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet("body { margin: 0 }
             .box { position: relative; width: 200px; height: 120px }
             .abs { position: absolute; inset: 0; background: red }
             .wrap { padding: 10px; opacity: 1; transition: opacity 200ms linear }
             .fade { opacity: 0.5 }
             .inner { position: relative; width: 80px; height: 40px; background: blue }");
        let root = doc.root;
        let container = div(&mut doc, root, "box");
        let _abs = div(&mut doc, container, "abs");
        let wrap = div(&mut doc, container, "wrap");
        let inner = div(&mut doc, wrap, "inner");
        doc.commit(390.0, 844.0);
        assert_eq!(parent(&doc, (*inner).view).unwrap(), (*container).view);

        // Back-to-back `set_transform_direct` calls before `commit` on a wrapper with lift
        // candidates must both defer to commit so `DIRTY_TRANSFORM` is not cleared prematurely.
        for tx in [10., 15.] {
            let t = Transform2D { tx, ..Transform2D::IDENTITY };
            assert!(!doc.set_transform_direct(wrap, t), "defer transform until commit");
        }
        doc.commit(390.0, 844.0);
        assert_eq!(parent(&doc, (*inner).view).unwrap(), (*wrap).view);

        // Subsequent direct transform frames after commit keep the zero-commit fast path.
        assert!(doc.set_transform_direct(wrap, Transform2D { tx: 20., ..Transform2D::IDENTITY }));

        // Clearing transform via style re-lifts `inner` back to `container`.
        doc.set_style(wrap, StyleKey::TranslateX, 0.0, UNIT_UNSET);
        doc.commit(390.0, 844.0);
        assert_eq!(parent(&doc, (*inner).view).unwrap(), (*container).view);

        // Opacity transition ticked via `tick_motion_and_flush` must run full commit and un-lift `inner`,
        // then re-lift `inner` when transitioning back to opacity: 1.
        doc.set_class_list(wrap, "wrap fade");
        doc.commit(390.0, 844.0);
        doc.tick_motion_and_flush(0.0);
        doc.tick_motion_and_flush(100.0);
        assert!((*wrap).computed.opacity < 1.0);
        assert_eq!(parent(&doc, (*inner).view).unwrap(), (*wrap).view);

        doc.set_class_list(wrap, "wrap");
        doc.commit(390.0, 844.0);
        doc.tick_motion_and_flush(1000.0);
        doc.tick_motion_and_flush(1300.0);
        assert_eq!((*wrap).computed.opacity, 1.0);
        assert_eq!(parent(&doc, (*inner).view).unwrap(), (*container).view);
    }
}

#[test]
fn inline_z_index_zero_isolates_and_clickable_static_div_does_not_trap_relative_child() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet("body { margin: 0 }
             .box { position: relative; width: 200px; height: 120px }
             .abs { position: absolute; inset: 0; background: red }
             .wrap { padding: 10px }
             .inner { position: relative; width: 80px; height: 40px; background: blue }");
        let root = doc.root;
        let container = div(&mut doc, root, "box");
        let abs = div(&mut doc, container, "abs");
        let wrap = div(&mut doc, container, "wrap");
        doc.set_handlers(wrap, HANDLER_PRESS);
        let inner = div(&mut doc, wrap, "inner");
        doc.commit(390.0, 844.0);

        // A clickable static `<div>` must NOT trap `inner` behind `abs`.
        assert_eq!(parent(&doc, (*inner).view).unwrap(), (*container).view);
        assert_eq!(hit_test(doc.root, &doc.overlays, 30.0, 30.0), inner);

        // Inline `zIndex: 0` establishes a stacking barrier just like stylesheet `z-index: 0`.
        doc.set_style(wrap, StyleKey::ZIndex, 0.0, UNIT_POINT);
        doc.commit(390.0, 844.0);
        assert_eq!(parent(&doc, (*inner).view).unwrap(), (*wrap).view);
        // Unsetting inline `zIndex` lifts `inner` back above `abs`.
        doc.set_style(wrap, StyleKey::ZIndex, 0.0, UNIT_UNSET);
        doc.commit(390.0, 844.0);
        assert_eq!(parent(&doc, (*inner).view).unwrap(), (*container).view);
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
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet("body { margin: 0 }
             .stage { position: relative; width: 240px; height: 60px }
             .abs { position: absolute; left: 0; top: 0; width: 240px; height: 60px; background: #2563eb }
             .under { width: 240px; height: 60px }
             .p-under { margin: 0; width: 240px; height: 30px }
             .btn-under { width: 240px; height: 30px }");
        let root = doc.root;
        let stage = div(&mut doc, root, "stage");
        let abs = div(&mut doc, stage, "abs");
        text_run(&mut doc, abs, "Abs overlay");
        // 1) A static `<div>` containing a `#text` run (`data-bake-text="1"`)
        let under_div = div(&mut doc, stage, "under");
        let under_div_text = text_run(&mut doc, under_div, "Under div text");
        // 2) A `<p>` containing mixed `#text` + `<span>`
        let under_p = doc.create_node(Tag::Text);
        doc.set_class_list(under_p, "p-under");
        doc.insert_node(stage, under_p, null_mut());
        let under_p_text = text_run(&mut doc, under_p, "Under p ");
        let under_span = doc.create_node(Tag::Text);
        doc.set_text(under_span, "span");
        doc.insert_node(under_p, under_span, null_mut());
        // 3) A direct `#text` sibling of `abs`
        let direct_text = text_run(&mut doc, stage, "Direct sibling text");
        // 4) A normal-flow `<button>` containing `#text`
        let under_btn = div(&mut doc, stage, "btn-under");
        doc.set_attr(under_btn, "role", Some("button"));
        let under_btn_text = text_run(&mut doc, under_btn, "Under button");

        doc.commit(390.0, 844.0);

        // Anonymous `#text` runs must NEVER inherit RN `position: relative` or lift out of parents.
        for run in [under_div_text, under_p, direct_text, under_btn_text] {
            assert_eq!((*run).computed.position, bake_core::sticky::POSITION_STATIC);
            assert_eq!(
                doc.host.views[&bake_host::MockViewId((*run).view as usize)].visual.unwrap().border_curve & 0x04,
                0,
                "anonymous #text run must not set paints_above_flow bit"
            );
        }
        assert_eq!(parent(&doc, (*under_div_text).view).unwrap(), (*under_div).view);
        assert_eq!((*under_p_text).computed.position, bake_core::sticky::POSITION_STATIC);
        assert!((*under_p_text).view.is_null());
        let paragraph = &doc.host.views[&bake_host::MockViewId((*under_p).view as usize)];
        assert_eq!(paragraph.text_runs.as_ref().unwrap().runs[0].text, "Under p ");
        assert_eq!(parent(&doc, (*under_btn_text).view).unwrap(), (*under_btn).view);
        assert_ne!(
            doc.host.views[&bake_host::MockViewId((*abs).view as usize)].visual.unwrap().border_curve & 0x04,
            0,
            "z-index: auto position:absolute must set paints_above_flow bit"
        );

        assert_eq!(paint_children(stage, &doc.overlays), [under_div, under_p, direct_text, under_btn, abs]);

        // Hit-testing inside the overlap region must hit `abs` (or its own label), NEVER following text.
        let hit = hit_test(doc.root, &doc.overlays, 40.0, 15.0);
        assert!(hit == abs || (!hit.is_null() && (*hit).parent == abs), "overlay missed {hit:p}");
    }
}

#[test]
fn z_index_auto_fixed_paints_and_hits_above_following_text_runs_and_nested_blocks() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet("body { margin: 0 }
             .page { width: 320px }
             .fixed-box { position: fixed; left: 0; top: 0; width: 220px; height: 50px; background: #16a34a }
             .after-wrap { width: 220px; height: 50px }");
        let root = doc.root;
        let page = div(&mut doc, root, "page");
        let fixed_box = div(&mut doc, page, "fixed-box");
        let after_wrap = div(&mut doc, page, "after-wrap");
        let after_text = text_run(&mut doc, after_wrap, "Following text under fixed");
        doc.commit(390.0, 844.0);

        // `fixed_box` lifts to root with above-flow flag; `after_text` stays static inside `after_wrap`.
        assert_eq!(parent(&doc, (*fixed_box).view).unwrap(), ROOT);
        assert_eq!(parent(&doc, (*after_text).view).unwrap(), (*after_wrap).view);
        assert_eq!((*after_text).computed.position, bake_core::sticky::POSITION_STATIC);
        assert_eq!(doc.host.views[&bake_host::MockViewId((*after_text).view as usize)].visual.unwrap().border_curve & 0x04, 0);
        assert_ne!(doc.host.views[&bake_host::MockViewId((*fixed_box).view as usize)].visual.unwrap().border_curve & 0x04, 0);

        assert_order(&doc, root, [page, fixed_box]);

        assert_eq!(hit_test(doc.root, &doc.overlays, 30.0, 10.0), fixed_box);
    }
}

#[test]
fn zero_css_text_is_static_and_only_explicit_text_can_be_positioned() {
    let mut doc = mock_doc();
    unsafe {
        let root = doc.root;
        let wrap = div(&mut doc, root, "");
        let run = text_run(&mut doc, wrap, "Zero CSS text");
        doc.commit(390.0, 844.0);
        assert_eq!((*run).computed.position, bake_core::sticky::POSITION_STATIC);
        assert_eq!(parent(&doc, (*run).view).unwrap(), (*wrap).view);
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
    let mut doc = mock_doc();
    unsafe {
        let root = doc.root;
        doc.load_stylesheet("body { margin: 0 }
             .toggle-fixed { position: fixed; left: 0; top: 0; width: 120px; height: 40px }
             .toggle-static { position: static; width: 120px; height: 40px }");
        let toggle = div(&mut doc, root, "toggle-fixed");
        doc.commit(390.0, 844.0);

        assert_eq!(sticky(&doc, (*toggle).view), Some(true));
        assert_ne!(doc.host.views[&bake_host::MockViewId((*toggle).view as usize)].visual.unwrap().border_curve & 0x04, 0);
        doc.set_class_list(toggle, "toggle-static");
        doc.commit(390.0, 844.0);
        assert_eq!(sticky(&doc, (*toggle).view), Some(false));
        let id = bake_host::MockViewId((*toggle).view as usize);
        let calls = &doc.host.calls;
        let clear = calls.iter().rposition(|c| matches!(c, bake_host::HostCall::SetSticky { view, sticky: None } if *view == id)).unwrap();
        let reset = calls.iter().rposition(|c| matches!(c, bake_host::HostCall::SetVisual { view, .. } if *view == id)).unwrap();
        assert!(clear < reset, "sticky must clear before host visual reset");
        assert_eq!(doc.host.views[&bake_host::MockViewId((*toggle).view as usize)].visual.unwrap().border_curve & 0x04, 0);
    }
}


// E2. For every sibling permutation, CSS 2.2 Appendix E and Chromium put
// negative levels before flow, then positioned zero, then positive levels.
// The last overlapping box wins. Equal levels keep order-modified tree order. An absolutely
// positioned child of a flex box is painted as with `order: 0` (CSS Display 3 §3).
#[test]
fn e2_stack_and_hit() {
    for shift in 0..5 {
        let mut doc = mock_doc();
        unsafe {
            doc.load_stylesheet("body {margin:0;display:flex}
                .item {width:80px;height:80px;margin-bottom:-80px}
                .stage {display:flex;isolation:isolate;width:300px;height:200px}
                .earlier {order:-1}
                .low {position:absolute;z-index:-1}
                .zero {position:relative}
                .high {position:absolute;z-index:2;left:0;top:0}
                .flow {position:relative;z-index:2}");
            let root = doc.root;
            let mut nodes = [null_mut(); 5];
            let mut ties = Vec::new();
            for i in 0..5 {
                let j = (i + shift) % 5;
                nodes[j] = div(&mut doc, root, ["item high","item zero","item","item low","item high"][j]);
                if j == 0 || j == 4 { ties.push(nodes[j]); }
            }
            doc.commit(300., 200.);
            let order = [nodes[3], nodes[2], nodes[1], ties[0], ties[1]];
            let check = |actual: &[*mut c_void]| actual == order.map(|n| (*n).view);
            let mut swapped = order.map(|n| (*n).view);
            swapped.swap(3,4);
            assert!(!check(&swapped));
            assert_eq!(paint_children(root,&doc.overlays), order);
            assert_eq!(hit_test(root,&doc.overlays,20.,20.), ties[1]);
            assert!(check(&children(&doc, ROOT)), "host order disagrees with Appendix E at rotation {shift}");
            let stage = div(&mut doc, root, "stage");
            for i in 0..5 { doc.insert_node(stage, nodes[(i + shift) % 5], null_mut()); }
            doc.commit(300., 200.);
            assert!(check(&children(&doc, (*stage).view)));
            doc.set_class_list(ties[1], "item high earlier");
            doc.commit(300., 200.);
            assert_eq!((*ties[1]).computed.order, -1);
            assert_eq!((*stage).computed.display, bake_core::tags::DISPLAY_FLEX);
            assert!(check(&children(&doc, (*stage).view)), "order moved an absolute box at rotation {shift}");
            assert_eq!(hit_test(root,&doc.overlays,20.,20.), ties[1]);
            doc.set_class_list(ties[0], "item flow");
            doc.set_class_list(ties[1], "item flow earlier");
            doc.commit(300., 200.);
            assert_eq!(children(&doc, (*stage).view), swapped);
            assert_eq!(hit_test(root,&doc.overlays,20.,20.), ties[0]);
        }
    }
}

// E2. For every reparent, currentColor comes from the new parent. Walking
// the unchanged branch for layout does not authorize recording its paint.
#[test]
fn e2_inherited_paint_and_dirty_work() {
    let mut doc = mock_doc();
    unsafe {
        let root = doc.root;
        doc.load_stylesheet(".red { color: red } .blue { color: blue }
            .ink { width: 30px; height: 30px; background-color: currentColor }");
        let a = div(&mut doc, root, "red");
        let b = div(&mut doc, root, "blue");
        let ink = div(&mut doc, a, "ink");
        let other = div(&mut doc, root, "ink");
        doc.commit(240.,240.);
        let stable = (*other).paint_records;
        let id = bake_host::MockViewId((*ink).view.addr());
        for (parent, color) in [(b,0xff0000ffu32), (a,0xffff0000)] {
            doc.insert_node(parent, ink, null_mut());
            doc.commit(240.,240.);
            let check = |fill, work| fill == color && work == stable;
            assert!(!check(color ^ 0xff00ff,stable));
            assert!(!check(color,stable+1));
            assert!(check(doc.host.paint[&id][24], (*other).paint_records));
        }
    }
}

// E3. For every boundary toggle, only an inert View flattens (P1).
// CSS Backgrounds and Borders 3 section 5.5, Chromium: use the largest
// common factor for which every adjacent pair fits.
#[test]
fn e3_boundaries_and_corners() {
    let mut doc = mock_doc();
    unsafe {
        let root = doc.root;
        doc.load_stylesheet(".box {width:100px;height:80px;border-top-left-radius:70px}
            .overlap {border-bottom-left-radius:90px}
            .clip {overflow:hidden} .group {opacity:.5} .move {transform:translateX(3px)}");
        let n = div(&mut doc,root,"box");
        doc.commit(240.,240.);
        let slot = (*n).view;
        let id = bake_host::MockViewId(slot.addr());
        for (class, flat, tl, bl) in [
            ("box",true,70.,0.), ("box overlap",true,35.,45.),
            ("box clip",false,70.,0.), ("box group",false,70.,0.),
            ("box move",false,70.,0.), ("box",true,70.,0.)
        ] {
            doc.set_class_list(n,class);
            doc.commit(240.,240.);
            assert_eq!((*n).view,slot);
            assert_eq!((*n).paint_span.flat,flat,"{class}");
            let words = &doc.host.paint[&id];
            assert_eq!(words.len(), 32, "only clip and fill for {class}");
            let fits = |r| r == tl;
            assert!(!fits(40.));
            assert!(fits(f32::from_bits(words[8])));
            assert_eq!(f32::from_bits(words[14]), bl);
        }
        for (attr,value) in [("aria-label","button"), ("tabindex","0"), ("aria-controls","panel"),
                             ("role","presentation"), ("tabindex","invalid")] {
            doc.set_attr(n,attr,Some(value));
            doc.commit(240.,240.);
            assert!(!(*n).paint_span.flat, "{attr}");
            assert_eq!((*n).view,slot);
            doc.set_attr(n,attr,None);
            doc.commit(240.,240.);
            assert!((*n).paint_span.flat);
        }
        doc.set_attr(n, "data-id", Some("plain"));
        doc.commit(240.,240.);
        assert!((*n).paint_span.flat);
        doc.set_handlers(n,HANDLER_PRESS);
        doc.commit(240.,240.);
        assert!(!(*n).paint_span.flat);
        assert_eq!((*n).view,slot);
        assert_eq!(hit_test(root,&doc.overlays,40.,40.),n);
        doc.set_handlers(n, 0);
        div(&mut doc, n, "");
        doc.commit(240., 240.);
        assert!((*n).paint_span.flat);
        text_run(&mut doc, n, "native child");
        doc.commit(240., 240.);
        assert!(!(*n).paint_span.flat);
    }
}

#[test]
fn e2_static_stacking_contexts_paint_after_flow() {
    for css in ["opacity:.5", "transform:translateX(3px)", "isolation:isolate"] {
        let mut doc = mock_doc();
        unsafe {
            let root = doc.root;
            doc.load_stylesheet(&format!(".context {{ {css} }}"));
            let context = div(&mut doc, root, "context");
            let flow = div(&mut doc, root, "");
            doc.commit(240., 240.);
            assert_order(&doc, root, [flow, context]);
        }
    }
}

const STATIC_LAYERS: [&str; 7] = ["opacity:.5", "transform:translateX(3px)", "filter:blur(0)", "isolation:isolate",
    "backdrop-filter:blur(2px)", "z-index:0", "z-index:1"];

/// `depth` plain Views in each other, and the innermost one.
unsafe fn plain_views(doc: &mut Doc, depth: usize) -> *mut Node {
    let root = doc.root;
    (0..depth).fold(root, |parent, _| div(doc, parent, ""))
}

/// Whether the host draws `a` after `b`, wherever the two views are.
unsafe fn drawn_after(doc: &Doc, a: *mut Node, b: *mut Node) -> bool {
    unsafe fn walk(doc: &Doc, view: *mut c_void, order: &mut Vec<*mut c_void>) {
        order.push(view);
        for child in children(doc, view) { walk(doc, child, order) }
    }
    let mut order = vec![];
    walk(doc, (*doc.root).view, &mut order);
    let at = |node: *mut Node| order.iter().position(|&view| view == (*node).view).unwrap();
    at(a) > at(b)
}

/// The limit that the support list names under "Which box is in front", and its workaround.
/// Chromium 159 paints and hits `layer` in front of `other` in every case here.
#[test]
fn a_static_layer_box_stays_in_a_plain_wrapper_without_position_relative() {
    #[derive(Clone, Copy, Debug)]
    enum Is { Role(&'static str), Keyboard(u8) }
    // What a `KeyboardAvoidingView` binds, by its behavior.
    const PADDING: Option<Is> = Some(Is::Keyboard(1));
    const HEIGHT: Option<Is> = Some(Is::Keyboard(2));
    const BUTTON: Option<Is> = Some(Is::Role("button"));
    const LINK: Option<Is> = Some(Is::Role("link"));
    let others = ["later", "first", "first-layer"];
    let scenes = STATIC_LAYERS.iter().flat_map(|css| others.iter().flat_map(move |other| (0..3).map(move |depth| (*css, *other, depth))));
    for (css, other_class, depth) in scenes {
        for (tag, wrap_class, is, box_class, in_front) in [
            (Tag::View, "", None, "", false),
            (Tag::View, "", None, "rel", true),
            // These keep what is in them, but can come to the front themselves.
            (Tag::View, "clip", None, "rel", false),
            (Tag::View, "scroll", None, "rel", false),
            (Tag::ScrollView, "", None, "rel", false),
            (Tag::View, "", PADDING, "rel", false),
            (Tag::View, "", HEIGHT, "rel", false),
            (Tag::Custom, "", None, "rel", false),
            (Tag::View, "clip rel", None, "", true),
            (Tag::View, "scroll rel", None, "", true),
            (Tag::ScrollView, "rel", None, "", true),
            (Tag::View, "rel", PADDING, "", true),
            (Tag::View, "rel", HEIGHT, "", true),
            (Tag::Custom, "rel", None, "", true),
            (Tag::View, "rel", BUTTON, "", true),
            (Tag::View, "rel", LINK, "", true),
            // A button or a link lets only a positioned box with a `z-index` above 0 out.
            (Tag::View, "", BUTTON, "rel", css == "z-index:1"),
            (Tag::View, "", LINK, "rel", css == "z-index:1"),
        ] {
            let mut doc = mock_doc();
            unsafe {
                doc.load_stylesheet(&format!("body {{ margin: 0 }} .box {{ {css}; width: 100px; height: 60px }}
                     .first {{ position: absolute; left: 0; top: 0; width: 100px; height: 60px }}
                     .first-layer {{ opacity: .5; width: 100px; height: 60px; margin-bottom: -60px }}
                     .later {{ width: 100px; height: 60px; margin-top: -60px }}
                     .rel {{ position: relative }} .clip {{ overflow: hidden }} .scroll {{ overflow: auto }}"));
                let root = doc.root;
                let outer = plain_views(&mut doc, depth);
                let first = (other_class != "later").then(|| div(&mut doc, outer, other_class));
                let wrap = doc.create_node(tag);
                doc.set_class_list(wrap, wrap_class);
                doc.insert_node(outer, wrap, null_mut());
                match is {
                    Some(Is::Role(role)) => doc.set_attr(wrap, "role", Some(role)),
                    Some(Is::Keyboard(kind)) => doc.bind_keyboard(wrap, kind, 0., 0.),
                    None => {}
                }
                let layer = div(&mut doc, wrap, &format!("box {box_class}"));
                let other = first.unwrap_or_else(|| div(&mut doc, outer, other_class));
                doc.commit(240., 200.);

                let case = format!("{css} {box_class:?} in {tag:?} {wrap_class:?} {is:?}, {depth} Views around, other: {other_class}");
                if depth == 0 {
                    let order = match (in_front, box_class) {
                        (true, "rel") => vec![wrap, other, layer],
                        (true, _) => vec![other, wrap],
                        (false, _) => vec![wrap, other],
                    };
                    assert_eq!(paint_children(root, &doc.overlays), order, "{case}");
                    assert_eq!(children(&doc, (*root).view), order.iter().map(|&n| (*n).view).collect::<Vec<_>>(), "{case}");
                }
                assert_eq!(drawn_after(&doc, layer, other), in_front, "{case}");
                assert_eq!(hit_test(root, &doc.overlays, 50., 30.), if in_front { layer } else { other }, "{case}");
            }
        }
    }
}

/// The third row of the support list: a later layer box needs the workaround too, beside a box with `position`.
/// Chromium 159 has `later` in front in every case.
#[test]
fn a_later_static_layer_box_beside_a_positioned_one_needs_position_relative() {
    let styles = STATIC_LAYERS.iter().flat_map(|css| ["rel", "abs", "fixed"].map(|position| (css, position)));
    for ((css, position), depth) in styles.flat_map(|scene| (0..3).map(move |depth| (scene, depth))) {
        for first_style in ["", "opacity:.5"] {
            for (later_class, later_in_front) in [("", false), ("rel", true)] {
                // Directly in the page some of them are in front without it: the list says "can".
                if depth == 0 && !later_in_front { continue }
                let mut doc = mock_doc();
                unsafe {
                    doc.load_stylesheet(&format!("body {{ margin: 0 }} .first {{ {first_style}; width: 100px; height: 60px }}
                         .later {{ {css}; width: 100px; height: 60px }} .up {{ margin-top: -60px }} .rel {{ position: relative }}
                         .abs {{ position: absolute; left: 0; top: 0 }} .fixed {{ position: fixed; left: 0; top: 0 }}"));
                    let root = doc.root;
                    let outer = plain_views(&mut doc, depth);
                    let first = div(&mut doc, outer, &format!("first {position}"));
                    let up = if position == "rel" { "up" } else { "" };
                    let later = div(&mut doc, outer, &format!("later {later_class} {up}"));
                    doc.commit(240., 200.);

                    let case = format!("{css}, first {position} {first_style:?}, later {later_class:?}, {depth} Views around");
                    assert_eq!(drawn_after(&doc, later, first), later_in_front, "{case}");
                    assert_eq!(hit_test(root, &doc.overlays, 50., 30.), if later_in_front { later } else { first }, "{case}");
                }
            }
        }
    }
}

/// Where the support list says that `position: relative` can fail. Chromium 159 has `layer` in front in every case.
#[test]
fn a_box_around_both_or_a_later_keyboard_view_keeps_a_relative_box_behind() {
    #[derive(Clone, Copy, Debug)]
    enum Around { Class(&'static str), Role(&'static str), Keyboard(u8) }
    use Around::*;
    for (around, first, layer_in_front) in [
        (Class(""), "abs", true),
        (Class(""), "fixed", true),
        (Class("clip"), "rel", true),
        (Class("clip"), "abs", false),
        (Class("clip"), "fixed", false),
        (Class("scroll"), "abs", false),
        (Class("scroll"), "fixed", false),
        (Keyboard(1), "abs", false),
        (Keyboard(2), "fixed", false),
        (Class("rel"), "abs", true),
        (Class("rel"), "fixed", false),
        (Class("abs"), "fixed", false),
        (Role("button"), "fixed", false),
        (Role("link"), "fixed", false),
    ] {
        let mut doc = mock_doc();
        unsafe {
            doc.load_stylesheet("body { margin: 0 } .box { width: 100px; height: 60px } .layer { opacity: .5; position: relative }
                 .rel { position: relative; margin-bottom: -60px } .abs { position: absolute; left: 0; top: 0 }
                 .fixed { position: fixed; left: 0; top: 0 } .clip { overflow: hidden } .scroll { overflow: auto }");
            let root = doc.root;
            let outer = div(&mut doc, root, if let Class(class) = around { class } else { "" });
            match around {
                Role(role) => doc.set_attr(outer, "role", Some(role)),
                Keyboard(kind) => doc.bind_keyboard(outer, kind, 0., 0.),
                Class(_) => {}
            }
            let first_box = div(&mut doc, outer, &format!("box {first}"));
            let wrap = div(&mut doc, outer, "");
            let layer = div(&mut doc, wrap, "box layer");
            doc.commit(240., 200.);
            assert_eq!(drawn_after(&doc, layer, first_box), layer_in_front, "{first} in {around:?}");
            assert_eq!(hit_test(root, &doc.overlays, 50., 30.), if layer_in_front { layer } else { first_box }, "{first} in {around:?}");
        }
    }
    // Also a box after it, which the `z-index` of the box, or of the `List` it is in, does not pass.
    for (around, list, layer_in_front) in [("", "", true), ("", "list", true), ("clip", "", false), ("clip", "list", false), ("scroll", "list", false)] {
        let mut doc = mock_doc();
        unsafe {
            doc.load_stylesheet("body { margin: 0 } .box { width: 100px; height: 60px } .layer { position: relative; z-index: 1 } .list { position: relative; height: 60px }
                 .row { position: absolute; left: 0; top: 0 } .abs { position: absolute; left: 0; top: 0 } .clip { overflow: hidden } .scroll { overflow: auto }");
            let root = doc.root;
            let outer = div(&mut doc, root, around);
            let wrap = div(&mut doc, outer, list);
            let row = div(&mut doc, wrap, if list.is_empty() { "" } else { "row" });
            let layer = div(&mut doc, row, "box layer");
            let after = div(&mut doc, outer, "box abs");
            doc.commit(240., 200.);
            assert_eq!(drawn_after(&doc, layer, after), layer_in_front, "before an absolute box in {around:?} {list:?}");
            assert_eq!(hit_test(root, &doc.overlays, 50., 30.), if layer_in_front { layer } else { after }, "before an absolute box in {around:?} {list:?}");
        }
    }
    // `padding`, `height` and `position` of a `KeyboardAvoidingView`, and a `KeyboardStickyView`. React and Octane
    // put the one that moves for `position` in a View. The last stays in front only directly in the page and without
    // a `z-index` above 0 at the layer box.
    let scenes = [(0, ""), (0, "; z-index: 1"), (1, ""), (2, "")];
    for (kind, (depth, z)) in (1..=4).flat_map(|kind| scenes.map(|scene| (kind, scene))) {
        let layer_in_front = kind != 4 || depth > 0 || !z.is_empty();
        let mut doc = mock_doc();
        unsafe {
            doc.load_stylesheet(&format!("body {{ margin: 0 }} .box {{ width: 100px; height: 60px }} .up {{ margin-top: -60px }}
                 .layer {{ opacity: .5; position: relative{z} }}"));
            let root = doc.root;
            let outer = plain_views(&mut doc, depth);
            let wrap = div(&mut doc, outer, "");
            let layer = div(&mut doc, wrap, "box layer");
            let later = if kind == 3 {
                let still = div(&mut doc, outer, "up");
                div(&mut doc, still, "box")
            } else {
                div(&mut doc, outer, "box up")
            };
            doc.bind_keyboard(later, kind, 0., 0.);
            doc.commit(240., 200.);
            assert_eq!(drawn_after(&doc, layer, later), layer_in_front, "later keyboard view {kind}, {depth} Views around{z}");
            assert_eq!(hit_test(root, &doc.overlays, 50., 30.), if layer_in_front { layer } else { later }, "later keyboard view {kind}, {depth} Views around{z}");
        }
    }
}

/// The workaround goes on each box of these that overlaps. Chromium 159 has `later` in front in every case.
#[test]
fn a_later_static_layer_box_needs_position_relative_too() {
    let styles = STATIC_LAYERS.iter().filter(|css| **css != "z-index:1");
    for (css, depth) in styles.flat_map(|css| (1..4).map(move |depth| (css, depth))) {
        for (box_class, later_wrap, later_class, later_in_front) in [
            ("", None, "", true),
            ("rel", None, "", false),
            ("rel", None, "rel", true),
            ("rel", Some(""), "", false),
            ("rel", Some(""), "rel", true),
            ("rel", Some("clip"), "rel", false),
            ("rel", Some("clip rel"), "", true),
        ] {
            let mut doc = mock_doc();
            unsafe {
                doc.load_stylesheet(&format!("body {{ margin: 0 }} .box {{ {css}; width: 100px; height: 60px }}
                     .up {{ margin-top: -60px }} .rel {{ position: relative }} .clip {{ overflow: hidden }}"));
                let root = doc.root;
                let outer = plain_views(&mut doc, depth);
                let wrap = div(&mut doc, outer, "");
                let layer = div(&mut doc, wrap, &format!("box {box_class}"));
                let later = match later_wrap {
                    Some(class) => {
                        let wrap = div(&mut doc, outer, &format!("up {class}"));
                        div(&mut doc, wrap, &format!("box {later_class}"))
                    }
                    None => div(&mut doc, outer, &format!("up box {later_class}")),
                };
                doc.commit(240., 200.);

                let case = format!("{css} {box_class:?}, {depth} Views around, later {later_class:?} in {later_wrap:?}");
                assert_eq!(drawn_after(&doc, later, layer), later_in_front, "{case}");
                assert_eq!(hit_test(root, &doc.overlays, 50., 30.), if later_in_front { later } else { layer }, "{case}");
            }
        }
    }
}

/// A sticky box cannot become relative: the box around both, or its own wrapper, holds the order instead.
/// Chromium 159 has `sticky` in front in every case.
#[test]
fn a_sticky_box_stays_in_front_when_the_box_around_both_or_its_wrapper_changes() {
    for depth in 1..4 {
        for (sticky_class, around, wrapper, box_class, in_front) in [
            ("", "", None, "", true),
            ("", "", None, "rel", false),
            ("", "rel z0", None, "rel", true),
            ("z9", "", None, "rel", false),
            ("z9", "rel z0", None, "rel", true),
            ("", "", Some(""), "rel", false),
            ("", "", Some("rel"), "rel", true),
            ("z9", "", Some(""), "rel", false),
            ("z9", "", Some("rel z9"), "rel", true),
        ] {
            // With a `z-index`, the sticky box is also in front when it comes first.
            for sticky_first in [false, true] {
                if sticky_first && sticky_class.is_empty() { continue }
                let mut doc = mock_doc();
                unsafe {
                    doc.load_stylesheet("body { margin: 0 } .box { width: 100px; height: 60px } .layer { opacity: .5 } .up { margin-top: -60px }
                         .rel { position: relative } .sticky { position: sticky; top: 0 } .z0 { z-index: 0 } .z9 { z-index: 9 }");
                    let parent = plain_views(&mut doc, depth - 1);
                    let outer = div(&mut doc, parent, around);
                    let add_sticky = |doc: &mut Doc, up: &str| match wrapper {
                        Some(class) => {
                            let wrap = div(doc, outer, &format!("{class} {up}"));
                            div(doc, wrap, &format!("box sticky {sticky_class}"))
                        }
                        None => div(doc, outer, &format!("box sticky {sticky_class} {up}")),
                    };
                    let first = sticky_first.then(|| add_sticky(&mut doc, ""));
                    let wrap = div(&mut doc, outer, if sticky_first { "up" } else { "" });
                    let layer = div(&mut doc, wrap, &format!("box layer {box_class}"));
                    let sticky = first.unwrap_or_else(|| add_sticky(&mut doc, "up"));
                    doc.commit(240., 200.);

                    let case = format!("sticky {sticky_class:?} in {wrapper:?}, first: {sticky_first}, around {around:?}, box {box_class:?}, {depth} Views");
                    assert_eq!(drawn_after(&doc, sticky, layer), in_front, "{case}");
                    assert_eq!(hit_test(doc.root, &doc.overlays, 50., 30.), if in_front { sticky } else { layer }, "{case}");
                }
            }
        }
    }
}

/// Chromium 159 has `first` in front in every case, by its `z-index`.
#[test]
fn an_earlier_static_box_with_a_z_index_needs_position_relative_too() {
    for depth in 1..4 {
        for (first_class, box_class, first_in_front) in [("", "", true), ("", "rel", false), ("rel", "rel", true)] {
            let mut doc = mock_doc();
            unsafe {
                doc.load_stylesheet("body { margin: 0 } .box { width: 100px; height: 60px } .z1 { z-index: 1 } .layer { opacity: .5 }
                     .up { margin-top: -60px } .rel { position: relative }");
                let root = doc.root;
                let outer = plain_views(&mut doc, depth);
                let first = div(&mut doc, outer, &format!("box z1 {first_class}"));
                let wrap = div(&mut doc, outer, "up");
                let layer = div(&mut doc, wrap, &format!("box layer {box_class}"));
                doc.commit(240., 200.);

                let case = format!("{first_class:?} {box_class:?}, {depth} Views around");
                assert_eq!(drawn_after(&doc, first, layer), first_in_front, "{case}");
                assert_eq!(hit_test(root, &doc.overlays, 50., 30.), if first_in_front { first } else { layer }, "{case}");
            }
        }
    }
}

/// Chromium 159 has the box with `z-index: 1` in front of the later positioned box in every case.
#[test]
fn a_wrapper_that_keeps_its_children_needs_the_z_index_of_its_box() {
    for (wrap_class, depth) in ["clip", "scroll"].iter().flat_map(|class| (0..3).map(move |depth| (class, depth))) {
        for (raised, in_front) in [("rel", false), ("rel z1", true)] {
            let mut doc = mock_doc();
            unsafe {
                doc.load_stylesheet("body { margin: 0 } .box { width: 100px; height: 60px } .z1 { z-index: 1 }
                     .up { margin-top: -60px } .rel { position: relative } .clip { overflow: hidden } .scroll { overflow: auto }");
                let root = doc.root;
                let outer = plain_views(&mut doc, depth);
                let wrap = div(&mut doc, outer, &format!("{wrap_class} {raised}"));
                let layer = div(&mut doc, wrap, "box z1");
                let later = div(&mut doc, outer, "up box rel");
                doc.commit(240., 200.);

                let case = format!("{wrap_class} {raised}, {depth} Views around");
                assert_eq!(drawn_after(&doc, layer, later), in_front, "{case}");
                assert_eq!(hit_test(root, &doc.overlays, 50., 30.), if in_front { layer } else { later }, "{case}");
            }
        }
    }
}

/// Chromium 159 paints and hits `layer` in front of `next` only in the cases with a `z-index` above 0.
/// The two trees are those that `List` makes on native targets, in React and in Octane.
#[test]
fn a_box_in_a_list_row_comes_in_front_of_the_next_row_only_in_a_list_without_style() {
    let front = ["z-index:1; position:relative", "z-index:1; position:absolute; left:0; right:0; top:0"];
    let behind = ["opacity:.5", "opacity:.5; position:relative", "z-index:0; position:relative", "z-index:1"];
    for (css, keeps) in front.iter().chain(&behind).map(|css| (*css, "")).chain([(front[0], "clip")]) {
        for native_list in [true, false] {
            let mut doc = mock_doc();
            unsafe {
                doc.load_stylesheet(&format!("body {{ margin: 0 }} .list {{ width: 100px; height: 200px }} .plain {{ position: relative }}
                     .row {{ width: 100%; height: 64px }} .plain > .row {{ position: absolute; left: 0; right: 0; top: 0 }}
                     .plain > .second {{ top: 64px }} .clip {{ overflow: hidden }}
                     .box {{ {css}; height: 100px }} .next {{ height: 64px }}"));
                let root = doc.root;
                let list = doc.create_node(if native_list { Tag::List } else { Tag::View });
                doc.set_class_list(list, if native_list { "list" } else { "list plain" });
                doc.insert_node(root, list, null_mut());
                let row = div(&mut doc, list, "row");
                let wrap = div(&mut doc, row, keeps);
                let layer = div(&mut doc, wrap, "box");
                let second = div(&mut doc, list, "row second");
                let next = div(&mut doc, second, "next");
                doc.commit(240., 200.);
                if native_list {
                    doc.set_list_slot_layout(row, Some(0), 0., 0.);
                    doc.set_list_slot_layout(second, Some(1), 0., 64.);
                }

                let in_front = !native_list && front.contains(&css) && keeps.is_empty();
                let case = format!("{css} in a wrapper {keeps:?}, native list: {native_list}");
                if native_list { assert_order(&doc, list, [row, second]) }
                assert_eq!(drawn_after(&doc, layer, next), in_front, "{case}");
                assert_eq!(hit_test(root, &doc.overlays, 50., 32.), layer, "{case}: in its own row");
                assert_eq!(hit_test(root, &doc.overlays, 50., 80.), if in_front { layer } else { next }, "{case}: over the next row");
            }
        }
    }
}

/// Chromium 159 has the row's box, by its `z-index`, in front of the box after the list in every case.
#[test]
fn a_box_in_a_list_row_needs_a_z_index_on_the_list_to_pass_a_box_after_it() {
    let scenes = ["", "position:relative", "position:absolute; top:34px; margin:0", "opacity:.5", "transform:translateX(3px)"];
    for (css, depth) in scenes.iter().flat_map(|css| (0..3).map(move |depth| (css, depth))) {
        for (native_list, list_class, box_class, in_front) in [
            (true, "", "", false),
            (true, "", "rel", false),
            (true, "rel z1", "", true),
            (false, "rel", "", false),
            (false, "rel", "rel", true),
            (false, "rel", "abs", true),
        ] {
            let mut doc = mock_doc();
            unsafe {
                doc.load_stylesheet(&format!("body {{ margin: 0 }} .list {{ width: 100px; height: 64px }} .row {{ width: 100%; height: 64px }}
                     .abs {{ position: absolute; left: 0; right: 0; top: 0 }} .box {{ height: 64px }} .after {{ width: 100px; height: 60px; margin-top: -30px; {css} }}
                     .rel {{ position: relative }} .z1 {{ z-index: 1 }}"));
                let root = doc.root;
                let outer = plain_views(&mut doc, depth);
                let list = doc.create_node(if native_list { Tag::List } else { Tag::View });
                doc.set_class_list(list, &format!("list {list_class}"));
                doc.insert_node(outer, list, null_mut());
                let row = div(&mut doc, list, if native_list { "row" } else { "row abs" });
                let wrap = div(&mut doc, row, "");
                let layer = div(&mut doc, wrap, &format!("box z1 {box_class}"));
                let after = div(&mut doc, outer, "after");
                doc.commit(240., 200.);
                if native_list { doc.set_list_slot_layout(row, Some(0), 0., 0.) }

                // A box with neither stays behind. In a plain View, one without `position` stays there itself, and the list comes out.
                let in_front = in_front || css.is_empty() || (depth > 0 && !css.starts_with("position"));
                let case = format!("{css}, native list: {native_list} {list_class:?}, box {box_class:?}, {depth} Views around");
                assert_eq!(drawn_after(&doc, layer, after), in_front, "{case}");
                assert_eq!(hit_test(root, &doc.overlays, 50., 50.), if in_front { layer } else { after }, "{case}");
            }
        }
    }
}

/// A `KeyboardStickyView` keeps its children too. Chromium 159 has `layer` in front in every case.
#[test]
fn a_box_in_a_sticky_keyboard_view_needs_position_relative_on_the_wrapper() {
    for (wrap_class, sticky_class, box_class, other_class, in_front) in [
        ("", "", "layer rel", "", false),
        ("rel", "", "layer", "", true),
        ("", "rel", "layer", "", true),
        ("", "", "z1 rel", "rel", false),
        ("", "rel z1", "z1", "rel", true),
        ("rel z1", "", "z1", "rel", true),
    ] {
        let mut doc = mock_doc();
        unsafe {
            doc.load_stylesheet("body { margin: 0 } .box { width: 100px; height: 60px } .up { margin-top: -60px }
                 .layer { opacity: .5 } .rel { position: relative } .z1 { z-index: 1 }");
            let root = doc.root;
            let outer = plain_views(&mut doc, 1);
            let wrap = div(&mut doc, outer, wrap_class);
            let sticky = div(&mut doc, wrap, sticky_class);
            doc.bind_keyboard(sticky, 4, 0., 0.);
            let layer = div(&mut doc, sticky, &format!("box {box_class}"));
            let other = div(&mut doc, outer, &format!("box up {other_class}"));
            doc.commit(240., 200.);

            let case = format!("{wrap_class:?} > sticky {sticky_class:?} > {box_class:?}, later {other_class:?}");
            assert_eq!(drawn_after(&doc, layer, other), in_front, "{case}");
            assert_eq!(hit_test(root, &doc.overlays, 50., 30.), if in_front { layer } else { other }, "{case}");
        }
    }
}

#[test]
fn e3_each_side_constrains_all_four_corners() {
    let mut doc = mock_doc();
    unsafe {
        let root = doc.root;
        let n = div(&mut doc, root, "");
        // Rotate the unique 160px pair around an 80px square. Even the
        // opposite, non-overlapping pair must shrink by exactly half.
        let mut radii = [90, 70, 6, 10];
        for _ in 0..4 {
            let [a, b, c, d] = radii;
            let css = format!("width:80px;height:80px;border-radius:{a}px {b}px {c}px {d}px");
            doc.set_attr(n, "style", Some(&css));
            doc.commit(240., 240.);
            let words = &doc.host.paint[&bake_host::MockViewId((*n).view.addr())];
            for (pair, radius) in words[8..16].chunks_exact(2).zip(radii) {
                assert_eq!(pair, [(radius as f32 / 2.).to_bits(); 2], "{css}");
            }
            radii.rotate_right(1);
        }
    }
}

#[test]
fn e3_decorated_box_records() {
    use bake_host::paint::*;
    let mut doc = mock_doc();
    unsafe {
        let root = doc.root;
        doc.load_stylesheet(".box { box-sizing:border-box; width:100px; height:60px;
            border:2px dashed #123456; box-shadow:3px -5px 12px #abcdef;
            background-color:#456789; background-image:linear-gradient(135deg, red 0%, blue 100%) }");
        let n = div(&mut doc, root, "box");
        doc.commit(240., 240.);
        let id = bake_host::MockViewId((*n).view.addr());
        let span = (*n).paint_span;
        assert_eq!((span.count, span.content_bytes, (*n).paint_records), (5, 16, 1));
        let (items, content) = span.split(doc.host.paint.get_mut(&id).unwrap()).unwrap();
        let tags = [CLIP_RECT, BOX_SHADOW, FILL, GRADIENT, BORDER];
        for (item, tag) in items.iter().zip(tags) {
            assert_eq!(item.tag, tag);
            let [lo, hi] = item.node_id;
            assert_eq!(u64::from(lo) | (u64::from(hi) << 32), u64::from((*n).layout_id));
            assert_eq!(item.xywh, [0., 0., 100., 60.]);
        }
        assert_eq!(items[1].payload, [0xffabcdef, 3f32.to_bits(), (-5f32).to_bits(),
            6f32.to_bits(), 0, 0, 1f32.to_bits(), 0]);
        assert_eq!(items[2].payload[0], 0xff456789);
        // The 135 degree line through (50,30) projects the opposite corners
        // to (10,-10) and (90,70), irrespective of the border thickness.
        for (&bits, x) in items[3].payload.iter().zip([10., -10., 90., 70.]) {
            assert!((f32::from_bits(bits) - x).abs() < 0.0001);
        }
        assert_eq!(items[3].stops(content).unwrap(), [0, 0xffff0000, 1f32.to_bits(), 0xff0000ff]);
        assert_eq!(items[4].flags, 0x01010101);
        assert_eq!(items[4].payload[..4], [0xff123456; 4]);
        assert_eq!(items[4].payload[4..], [2f32.to_bits(); 4]);
    }
}

// E3. An empty edge with two zero radii already fits. Repainting it must
// not evaluate 0/0, even when the final corner words hide the invalid op.
#[cfg(all(target_os = "windows", target_env = "msvc", target_arch = "x86_64"))]
#[test]
fn e3_empty_box_repaint_avoids_invalid_arithmetic() {
    unsafe extern "C" { fn _clearfp() -> u32; }
    const SW_INVALID: u32 = 0x10;
    let mut doc = mock_doc();
    unsafe {
        let root = doc.root;
        let n = div(&mut doc, root, "");
        doc.set_attr(n, "style", Some("width:0;height:0"));
        doc.commit(240., 240.);
        let before = (*n).paint_records;
        _clearfp();
        doc.set_style(n, StyleKey::BackgroundColor, 0xff123456u32 as f64, UNIT_POINT);
        let status = _clearfp();
        assert_eq!((*n).paint_records, before + 1);
        assert_eq!(status & SW_INVALID, 0);
    }
}

#[test]
fn rounded_border_records_the_padding_contour_and_stroke() {
    use bake_host::paint::*;
    let mut doc = mock_doc();
    unsafe {
        let root = doc.root;
        doc.load_stylesheet(".box {box-sizing:border-box;width:60px;height:40px;border:solid blue;
            border-width:2px 8px;border-radius:10px;background-clip:padding-box}");
        let node = div(&mut doc, root, "box");
        doc.commit(240., 240.);
        let id = bake_host::MockViewId((*node).view.addr());
        let (items, _) = (*node).paint_span.split_ref(&doc.host.paint[&id]).unwrap();
        let fill = items.iter().find(|item| item.tag == FILL).unwrap();
        assert_eq!(fill.flags, 0xf003);
        assert_eq!(f32::from_bits(fill.payload[7]), 8.);
        assert_eq!(fill.payload[1..5], [6f32.to_bits(); 4]);
        let edge = items.iter().find(|item| item.tag == BORDER_CONTOUR).unwrap();
        assert_eq!(edge.payload.map(f32::from_bits), [2., 8., 2., 8., 2., 8., 2., 8.]);
    }
}

#[test]
fn padding_clip_is_suppressed_for_empty_borders_and_spread_rings() {
    use bake_host::paint::*;
    let mut doc = mock_doc();
    unsafe {
        let root = doc.root;
        doc.load_stylesheet(".box {width:60px;height:40px;border-radius:10px;background-clip:padding-box}
            .ring {box-shadow:0 0 0 2px blue}");
        let empty = div(&mut doc, root, "box");
        let ring = div(&mut doc, root, "box ring");
        doc.commit(240., 240.);
        for node in [empty, ring] {
            let id = bake_host::MockViewId((*node).view.addr());
            let (items, _) = (*node).paint_span.split_ref(&doc.host.paint[&id]).unwrap();
            let fill = items.iter().find(|item| item.tag == FILL).unwrap();
            assert_eq!(fill.flags & 2, 0);
            let edge = items.iter().find(|item| item.tag == BORDER_CONTOUR);
            if node == ring {
                assert_eq!(edge.unwrap().payload.map(f32::from_bits), [12.; 8]);
            } else {
                assert!(edge.is_none());
            }
        }
    }
}

#[test]
fn changing_only_a_spread_ring_updates_its_contour_without_replacing_the_border() {
    use bake_core::paint_effects::display::PaintList;
    let mut doc = mock_doc();
    unsafe {
        let root = doc.root;
        doc.load_stylesheet(".box {width:60px;height:40px;border:1px solid red;border-radius:10px}
            .thin {box-shadow:0 0 0 2px blue} .wide {box-shadow:0 0 0 5px green}");
        let node = div(&mut doc, root, "box thin");
        for (classes, width, color, radius) in [
            ("box thin", 2., 0xff0000ff, 12.),
            ("box wide", 5., 0xff008000, 15.),
            ("box", 0., 0, 0.),
        ] {
            doc.set_attr(node, "class", Some(classes));
            doc.commit(240., 240.);
            let id = bake_host::MockViewId((*node).view.addr());
            let paint = PaintList::borrow((*node).paint_span, &doc.host.paint[&id]).unwrap().box_paint().unwrap();
            assert_eq!(paint.widths, [1.; 4]);
            assert_eq!(paint.colors, [0xffff0000; 4]);
            assert_eq!((paint.ring_width, paint.ring_color), (width, color));
            assert_eq!(paint.outer_radii(false), [radius; 4]);
        }
    }
}
