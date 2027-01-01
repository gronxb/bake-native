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

/// A box in plain wrappers and a later sibling that overlaps it, as measured in Chromium 159.0.8154.6.
struct Lifts {
    doc: Box<Doc>,
    page: *mut Node,
    wraps: Vec<*mut Node>,
    boxed: *mut Node,
    later: *mut Node,
}

const LIFTS: &str = "body { margin: 0 }
    .b { width: 100px; height: 60px; background: blue }
    .l { width: 100px; height: 60px; margin-top: -50px; background: red }
    .o99 { opacity: .99 } .o5 { opacity: .5 } .o1 { opacity: 1 } .blur { filter: blur(0) } .iso { isolation: isolate }
    .tr { transform: translateX(3px) } .bd { backdrop-filter: blur(2px) } .rel { position: relative }
    .hid { overflow: hidden } .scr { overflow: auto } .op { opacity: .9 }
    .t { transition: opacity 100ms linear }
    .press:active { opacity: .5 } .hov:hover { opacity: .5 } .foc:focus { opacity: .5 }
    .gap:active { transform: scale(.9) } .group:hover .in-group { opacity: .8 }
    .vars:hover { --o: .5 } .var { opacity: var(--o, 1) }
    .gen::before { content: ''; width: 10px; height: 10px; opacity: .5 }";

impl Lifts {
    unsafe fn new(wraps: &[&str], class: &str) -> Lifts {
        let mut doc = mock_doc();
        doc.load_stylesheet(LIFTS);
        let root = doc.root;
        let page = div(&mut doc, root, "");
        let mut at = page;
        let wraps = wraps.iter().map(|class| { at = div(&mut doc, at, class); at }).collect();
        let boxed = div(&mut doc, at, &format!("b {class}"));
        let later = div(&mut doc, page, "l");
        doc.commit(240., 200.);
        doc.host.calls.clear();
        Lifts { doc, page, wraps, boxed, later }
    }

    unsafe fn commit(&mut self) {
        self.doc.commit(240., 200.);
    }

    unsafe fn class(&mut self, node: *mut Node, class: &str) {
        self.doc.set_class_list(node, class);
        self.commit();
    }

    unsafe fn host(&self) -> *mut c_void {
        parent(&self.doc, (*self.boxed).view).unwrap()
    }

    /// The view hangs outside of the wrappers, and paint order, hit order and view order agree.
    unsafe fn assert_lifted(&self, what: &str) {
        assert_eq!(hit_test(self.doc.root, &self.doc.overlays, 50., 30.), self.boxed, "{what}: hit");
        assert!(self.wraps.iter().all(|&w| (*w).view != self.host()), "{what}: host parent");
        self.assert_painted_once(what);
    }

    unsafe fn assert_inside(&self, what: &str) {
        let wrap = *self.wraps.last().unwrap();
        assert_eq!(self.host(), (*wrap).view, "{what}: host parent");
        assert!(paint_children(wrap, &self.doc.overlays).contains(&self.boxed), "{what}: paint list");
        self.assert_painted_once(what);
    }

    /// The box is in one paint list, that of its host parent.
    unsafe fn assert_painted_once(&self, what: &str) {
        let all = [self.doc.root, self.page].into_iter().chain(self.wraps.iter().copied());
        let painted: Vec<_> = all.filter(|&n| paint_children(n, &self.doc.overlays).contains(&self.boxed)).collect();
        assert_eq!(painted.len(), 1, "{what}: paint lists");
        let host = if painted[0] == self.doc.root { ROOT } else { (*painted[0]).view };
        assert_eq!(host, self.host(), "{what}: the paint list is that of the host parent");
    }

    /// How often a view got a place in a view, and how many calls there were. Clears the log.
    fn inserts(&mut self) -> (usize, usize) {
        let calls = std::mem::take(&mut self.doc.host.calls);
        (calls.iter().filter(|call| matches!(call, bake_host::HostCall::InsertChild { .. })).count(), calls.len())
    }

    /// How often the box moved to another parent or place since the log was cleared.
    fn moves(&mut self) -> usize {
        let view = unsafe { (*self.boxed).view as usize };
        let calls = std::mem::take(&mut self.doc.host.calls);
        calls.iter().filter(|call| matches!(call, bake_host::HostCall::InsertChild { child, .. } if child.0 == view)).count()
    }
}

const LIFTING: [&str; 6] = ["o99", "o5", "blur", "iso", "tr", "bd"];

#[test]
fn a_static_stacking_context_paints_and_hits_above_a_later_sibling_through_plain_wrappers() {
    unsafe {
        for wraps in [&[""][..], &["", ""]] {
            for class in LIFTING {
                let s = Lifts::new(wraps, class);
                s.assert_lifted(&format!("{class} in {wraps:?}"));
            }
            for class in ["", "o1"] {
                let s = Lifts::new(wraps, class);
                s.assert_inside(&format!("{class:?} in {wraps:?}"));
                assert_eq!(hit_test(s.doc.root, &s.doc.overlays, 50., 30.), s.later);
            }
        }
    }
}

/// Chromium paints the box above the later sibling here too. Outside of the wrapper nothing would clip or
/// scroll it, so it stays: a known limit.
#[test]
fn a_static_stacking_context_stays_in_a_wrapper_that_clips_scrolls_or_isolates() {
    unsafe {
        for wrap in ["hid", "scr", "op", "rel", "iso", "tr"] {
            for class in LIFTING {
                Lifts::new(&[wrap], class).assert_inside(&format!("{class} in {wrap}"));
            }
        }
        let s = Lifts::new(&["hid", ""], "o5");
        assert_eq!(s.host(), (*s.wraps[0]).view, "it leaves the plain wrapper, not the clip");
        s.assert_painted_once("plain in hidden");
        Lifts::new(&["", "hid"], "o5").assert_inside("hidden in plain");
    }
}

#[test]
fn a_changed_style_at_rest_moves_the_view_once() {
    unsafe {
        let mut s = Lifts::new(&["", ""], "");
        let boxed = s.boxed;
        s.class(boxed, "b o5");
        s.assert_lifted("opacity .5");
        assert_eq!(s.moves(), 1);
        s.class(boxed, "b o99");
        assert_eq!(s.moves(), 0);
        s.class(boxed, "b");
        s.assert_inside("opacity 1");
        assert_eq!(s.moves(), 1);
        s.doc.set_style(boxed, StyleKey::Opacity, 0.8, UNIT_POINT);
        s.commit();
        s.assert_lifted("inline opacity");
        s.doc.set_style(boxed, StyleKey::Opacity, 0.0, UNIT_UNSET);
        s.commit();
        s.assert_inside("no inline opacity");
    }
}

#[test]
fn a_pressed_hovered_or_focused_look_moves_no_view_in_either_direction() {
    unsafe {
        for (class, state) in [("press", 0), ("hov", 1), ("foc", 2), ("var", 1)] {
            for wrap in ["", "vars"] {
                let mut s = Lifts::new(&[wrap, ""], class);
                let (host, boxed) = (s.host(), s.boxed);
                for target in [boxed, null_mut()] {
                    match state {
                        0 => s.doc.input.set_active(target),
                        1 => s.doc.input.set_hover(target),
                        _ => { s.doc.input.set_focus(target, true); }
                    }
                    s.commit();
                    assert_eq!(s.host(), host, "{class} in {wrap:?}");
                    s.assert_painted_once(class);
                }
            }
        }
        // The pressed look ends the stacking context. The style at rest keeps it lifted.
        let mut s = Lifts::new(&[""], "o5");
        s.doc.load_stylesheet(&format!("{LIFTS} .o5:active {{ opacity: 1 }}"));
        s.commit();
        s.doc.host.calls.clear();
        let (host, boxed) = (s.host(), s.boxed);
        for target in [boxed, null_mut()] {
            s.doc.input.set_active(target);
            s.commit();
            assert_eq!(s.host(), host);
        }
        s.assert_lifted("released");
    }
}

/// Equal to the counts before static boxes were lifted: one new place among its siblings for each change.
#[test]
fn a_press_and_a_direct_setter_cost_what_they_did() {
    unsafe {
        for wraps in [&[""][..], &["", ""]] {
            let mut s = Lifts::new(wraps, "press");
            let boxed = s.boxed;
            s.doc.input.set_active(boxed);
            s.commit();
            s.doc.input.set_active(null_mut());
            s.commit();
            assert_eq!(s.inserts(), (2, 4));

            let mut s = Lifts::new(wraps, "");
            for opacity in [0.9, 1.] {
                let boxed = s.boxed;
                s.doc.set_opacity_direct(boxed, opacity);
                s.commit();
                assert_eq!(s.inserts(), (0, 1), "opacity {opacity}");
                s.assert_inside("direct opacity");
            }
        }
    }
}

#[test]
fn a_translucent_icon_stays_in_a_button_with_a_pressed_look() {
    unsafe {
        for wrap in ["press", "gap", "hov", "foc", "in-group", "var", "t"] {
            let mut s = Lifts::new(&["group vars", wrap], "o5");
            let wrapper = s.wraps[1];
            s.assert_inside(wrap);
            for target in [wrapper, null_mut()] {
                s.doc.input.set_active(target);
                s.doc.input.set_hover(target);
                s.commit();
                s.assert_inside(wrap);
            }
            assert_eq!(s.moves(), 0, "{wrap}");
        }
        // A rule that comes later counts from then on, and so does its end.
        let mut s = Lifts::new(&[""], "o5");
        let wrapper = s.wraps[0];
        s.class(wrapper, "press");
        s.assert_inside("the wrapper got a pressed look");
        s.class(wrapper, "");
        s.assert_lifted("the wrapper lost its pressed look");
    }
}

#[test]
fn a_transition_moves_no_view_while_it_runs() {
    unsafe {
        let mut s = Lifts::new(&[""], "t");
        let boxed = s.boxed;
        // The style at rest changed, so the one move is in the commit that starts the transition.
        for (class, start) in [("b t o5", 0.), ("b t", 1000.)] {
            s.class(boxed, class);
            assert_eq!(s.moves(), 1, "{class}");
            let host = s.host();
            for t in [0., 25., 50., 75., 100., 150.] {
                s.doc.tick_motion_and_flush(start + t);
                assert_eq!(s.host(), host, "{class} at {t}");
                s.assert_painted_once(class);
            }
            s.commit();
            assert_eq!(s.host(), host, "{class} at its end");
        }
        s.assert_inside("opacity 1 again");

        // A wrapper that fades holds its translucent child, and no tick needs a commit.
        let mut s = Lifts::new(&["t"], "o99");
        let wrapper = s.wraps[0];
        s.class(wrapper, "t o5");
        s.doc.tick_motion_and_flush(0.);
        s.doc.host.calls.clear();
        for t in [25., 50., 75.] {
            assert!(s.doc.tick_motion_and_flush(t), "no commit at {t}");
            assert_eq!(s.inserts(), (0, 0));
        }
        s.doc.tick_motion_and_flush(150.);
        s.assert_inside("after the fade");
    }
}

#[test]
fn a_direct_fade_of_a_plain_wrapper_moves_its_lifted_child_once() {
    unsafe {
        let mut s = Lifts::new(&[""], "o5");
        let wrapper = s.wraps[0];
        for tick in 1..=60 {
            s.doc.set_opacity_direct(wrapper, 1. - tick as f32 / 100.);
            s.commit();
            s.assert_inside("fading");
        }
        for tick in 1..=60 {
            s.doc.set_opacity_direct(wrapper, 0.4 + tick as f32 / 100.);
            s.commit();
        }
        s.doc.set_opacity_direct(wrapper, 1.);
        s.commit();
        s.assert_inside("the setter that ends the fade");
        assert_eq!(s.moves(), 1);

        let wrapper = s.wraps[0];
        s.class(wrapper, "calm");
        s.assert_lifted("the next ordinary commit");
        assert_eq!(s.moves(), 1);
        for tx in [1., 2., 3.] {
            s.doc.set_transform_direct(wrapper, Transform2D { tx, ..Transform2D::IDENTITY });
            s.commit();
            s.assert_inside("moving");
        }
        assert_eq!(s.moves(), 1);
    }
}

#[test]
fn a_style_that_changes_under_a_touch_moves_the_view_after_the_touch() {
    use bake_core::doc::TouchFacts;
    unsafe {
        let mut s = Lifts::new(&[""], "");
        let boxed = s.boxed;
        // No rule tests `:active` on this box.
        s.doc.load_stylesheet("body { margin: 0 } .b { width: 100px; height: 60px } .o5 { opacity: .5 }
            .l { width: 100px; height: 60px; margin-top: -10px }");
        s.doc.set_handlers(boxed, HANDLER_PRESS);
        s.commit();
        s.doc.host.calls.clear();
        s.doc.touch_down(10., 10., 1, 1000, TouchFacts { mouse: false, stopped_scroll: false, host_can_scroll: false });
        s.class(boxed, "b o5");
        s.assert_inside("under the touch");
        let end = s.doc.touch_lift(10., 10., 1010);
        assert!(end.commit, "the end of the touch asks for the commit that moves it");
        s.commit();
        s.assert_lifted("after the touch");
    }
}

#[test]
fn a_style_at_rest_that_changes_under_the_pointer_is_found_without_the_pointer() {
    unsafe {
        let mut s = Lifts::new(&["vars", ""], "hov");
        let boxed = s.boxed;
        s.doc.input.set_hover(boxed);
        s.commit();
        s.assert_inside("hovered");
        s.class(boxed, "b hov o5");
        s.assert_lifted("translucent at rest too");
        // Chromium paints it on top while the pointer makes it translucent. It goes back once after that.
        s.doc.host.calls.clear();
        s.class(boxed, "b hov");
        s.assert_lifted("only hovered");
        assert_eq!(s.moves(), 0);
        s.doc.input.set_hover(null_mut());
        s.commit();
        s.assert_inside("the pointer left");
        assert_eq!(s.moves(), 1);
    }
}

#[test]
fn a_generated_box_lifts_like_an_element() {
    unsafe {
        let s = Lifts::new(&["", "gen"], "");
        let before = *(*s.wraps[1]).children.iter().find(|&&c| (*c).is_generated()).expect("::before");
        assert_ne!(parent(&s.doc, (*before).view), Some((*s.wraps[1]).view));
    }
}

/// Only boxes that are a stacking context at rest pay for this.
#[test]
fn a_page_without_such_boxes_makes_the_same_calls() {
    unsafe {
        let mut s = Lifts::new(&["", ""], "");
        let (wrapper, boxed) = (s.wraps[1], s.boxed);
        s.class(wrapper, "calm");
        s.class(boxed, "b calm");
        assert_eq!(s.inserts().0, 0);
        assert!([s.page, s.wraps[0], wrapper].iter().all(|&n| !(*n).applied.has_lift_candidate));
    }
}

/// The style at rest is kept for a look that was seen before. What else changes meanwhile still counts.
#[test]
fn a_known_hovered_look_does_not_hide_a_change_of_the_style_at_rest() {
    unsafe {
        let hovered = |class: &str, css: &str| {
            let mut s = Lifts::new(&["", ""], class);
            if !css.is_empty() {
                s.doc.load_stylesheet(&format!("{LIFTS} {css}"));
                s.commit();
            }
            // The second time the look is known.
            for target in [s.boxed, null_mut(), s.boxed] {
                s.doc.input.set_hover(target);
                s.commit();
                s.assert_inside("only hovered");
            }
            s
        };
        let mut s = hovered("hov", "");
        let boxed = s.boxed;
        s.class(boxed, "b hov o5");
        s.assert_lifted("a class");
        s.class(boxed, "b hov");
        s.doc.input.set_hover(null_mut());
        s.commit();
        s.assert_inside("the class is gone");

        let mut s = hovered("hov", "");
        s.doc.set_style(s.boxed, StyleKey::Opacity, 0.8, UNIT_POINT);
        s.commit();
        s.assert_lifted("an inline style");

        let mut s = hovered("hov", "");
        s.doc.set_attr(s.boxed, "style", Some("opacity: .8"));
        s.commit();
        s.assert_lifted("a style attribute");

        let mut s = hovered("hov", "");
        s.doc.load_stylesheet(&format!("{LIFTS} .b {{ opacity: .9 }}"));
        s.commit();
        s.assert_lifted("a sheet");

        // A rule that matches only at rest: the hovered look is the same with and without it.
        let mut s = hovered("hov", ".calm:not(:hover) { opacity: .5 }");
        let boxed = s.boxed;
        s.class(boxed, "b hov calm");
        s.assert_lifted("a rule for the rest only");
    }
}

/// As Chromium 159.0.8154.6 paints and hits it: above its sibling, and nothing of it outside of the clip. Chromium
/// shows the box past an axis that is `visible` beside a clip. Core hit testing clips both axes there, with a
/// lifted box or without, so those two points are not checked.
#[test]
fn a_translucent_box_in_a_plain_wrapper_stays_in_a_holder_that_clips_or_scrolls() {
    unsafe {
        for (style, clips_right, clips_below) in [
            ("overflow: clip", true, true),
            ("overflow-x: clip", true, false),
            ("overflow-y: clip", false, true),
            ("overflow: auto", true, true),
            ("overflow-x: clip; overflow-y: auto", true, true),
            ("overflow: hidden", true, true),
        ] {
            let mut doc = mock_doc();
            doc.load_stylesheet(&format!("body {{ margin: 0 }} .h {{ width: 60px; height: 40px; {style} }} .w {{ flex-shrink: 0 }}
                .b {{ width: 100px; height: 60px; flex-shrink: 0; background: blue; opacity: .9 }}
                .l {{ width: 100px; height: 60px; flex-shrink: 0; margin-top: -60px; background: red }}"));
            let root = doc.root;
            let holder = div(&mut doc, root, "h");
            let wrap = div(&mut doc, holder, "w");
            let boxed = div(&mut doc, wrap, "b");
            let later = div(&mut doc, holder, "l");
            doc.commit(240., 200.);
            let host = parent(&doc, (*boxed).view).unwrap();
            assert!(host == (*holder).view || host == (*wrap).view, "{style}: it left the holder");
            for (at, _) in [((80., 20.), clips_right), ((30., 50.), clips_below)].into_iter().filter(|point| point.1) {
                let hit = hit_test(doc.root, &doc.overlays, at.0, at.1);
                assert!(hit != boxed && hit != later, "{style}: the clip at {at:?}");
            }
            assert_eq!(hit_test(doc.root, &doc.overlays, 30., 20.), boxed, "{style}: above its sibling");
            assert_eq!(host, (*holder).view, "{style}: in the holder itself");
        }
    }
}

/// A lifted box gets a frame of its own when its wrapper moves, and only then.
#[test]
fn only_a_lifted_box_whose_wrapper_moves_costs_one_more_frame() {
    unsafe {
        let frames = |wrap: &str, class: &str, moves: bool| {
            let mut s = Lifts::new(&[wrap], class);
            let (wrapper, later) = (s.wraps[0], s.later);
            let (node, key) = if moves { (wrapper, StyleKey::MarginTop) } else { (later, StyleKey::Width) };
            s.doc.set_style(node, key, 7., UNIT_POINT);
            s.commit();
            s.doc.host.calls.iter().filter(|call| matches!(call, bake_host::HostCall::SetFrame { .. })).count()
        };
        assert_eq!(frames("", "o5", true), frames("", "", true) + 1, "lifted, and the wrapper moves");
        assert_eq!(frames("", "o5", false), frames("", "", false), "the wrapper does not move");
        assert_eq!(frames("hid", "o5", true), frames("hid", "", true), "not lifted");
    }
}
