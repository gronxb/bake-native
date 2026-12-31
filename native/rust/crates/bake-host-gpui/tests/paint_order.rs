use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host_gpui::BakeDesktopHost;

#[test]
fn nested_relative_in_static_wrapper_paints_after_earlier_absolute_in_scene_frame() {
    let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 }
         .card { position: relative; margin: 20px; width: 200px; height: 120px }
         .abs { position: absolute; inset: 0; background-color: #ff0000 }
         .wrap { padding-top: 15px; padding-left: 10px }
         .inner { position: relative; width: 80px; height: 40px; background-color: #0000ff }",
    );
    let (abs, wrap, inner) = unsafe {
        let doc = host.document_mut();
        let root = doc.root;
        let mut add = |parent, class| {
            let n = doc.create_node(Tag::View);
            doc.set_class_list(n, class);
            doc.insert_node(parent, n, std::ptr::null_mut());
            n
        };
        let card = add(root, "card");
        let abs = add(card, "abs");
        let wrap = add(card, "wrap");
        let inner = add(wrap, "inner");
        (abs, wrap, inner)
    };
    host.commit_current();
    let scene = host.build_scene(390.0, 844.0, 1.0);
    let at = |node| scene.records.iter().position(|r| r.node_ptr == node as usize).unwrap();
    assert!(at(wrap) < at(abs), "normal flow wrapper must paint before absolute sibling");
    assert!(at(abs) < at(inner), "nested relative must paint after earlier absolute sibling");
    assert_eq!(scene.records.iter().filter(|r| r.node_ptr == inner as usize).count(), 1);
    let rec = &scene.records[at(inner)];
    assert_eq!((rec.bounds.x, rec.bounds.y, rec.bounds.w, rec.bounds.h), (30.0, 35.0, 80.0, 40.0));
}

#[test]
fn lifted_relative_inside_scaled_stacking_context_composes_parent_transform() {
    let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 }
         .scaled { position: relative; width: 100px; height: 100px; transform: scale(2); transform-origin: 0 0 }
         .abs { position: absolute; inset: 0; background-color: #ff0000 }
         .wrap { padding-left: 10px; padding-top: 20px }
         .inner { position: relative; width: 30px; height: 15px; background-color: #0000ff }",
    );
    let (abs, inner) = unsafe {
        let doc = host.document_mut();
        let root = doc.root;
        let mut add = |parent, class| {
            let n = doc.create_node(Tag::View);
            doc.set_class_list(n, class);
            doc.insert_node(parent, n, std::ptr::null_mut());
            n
        };
        let scaled = add(root, "scaled");
        let abs = add(scaled, "abs");
        let wrap = add(scaled, "wrap");
        let inner = add(wrap, "inner");
        (abs, inner)
    };
    host.commit_current();
    let scene = host.build_scene(390.0, 844.0, 1.0);
    let at = |node| scene.records.iter().position(|r| r.node_ptr == node as usize).unwrap();
    assert!(at(abs) < at(inner));
    let rec = &scene.records[at(inner)];
    // Local (10, 20, 30, 15) under scale(2) around (0, 0) => world (20, 40, 60, 30).
    assert_eq!((rec.bounds.x, rec.bounds.y, rec.bounds.w, rec.bounds.h), (20.0, 40.0, 60.0, 30.0));
}

#[test]
fn positioned_child_inside_list_slot_paints_inside_slot_at_bound_offset() {
    let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 }
         .list { width: 300px; height: 200px }
         .slot { width: 300px; height: 60px }
         .abs { position: absolute; inset: 0; background-color: #ff0000 }
         .wrap { padding: 8px }
         .inner { position: relative; width: 100px; height: 30px; background-color: #0000ff }",
    );
    let (list, abs, inner) = unsafe {
        let doc = host.document_mut();
        let root = doc.root;
        let list = doc.create_node(Tag::List);
        doc.set_class_list(list, "list");
        doc.set_style(list, StyleKey::ListItemCount, 10.0, UNIT_POINT);
        doc.set_style(list, StyleKey::ListItemHeight, 60.0, UNIT_POINT);
        doc.insert_node(root, list, std::ptr::null_mut());
        let mut add = |parent, class| {
            let n = doc.create_node(Tag::View);
            doc.set_class_list(n, class);
            doc.insert_node(parent, n, std::ptr::null_mut());
            n
        };
        let _slot0 = add(list, "slot");
        let slot1 = add(list, "slot");
        let abs = add(slot1, "abs");
        let wrap = add(slot1, "wrap");
        let inner = add(wrap, "inner");
        (list, abs, inner)
    };
    host.commit_current();
    let _ = list;

    let scene = host.build_scene(390.0, 844.0, 1.0);
    let at = |node| {
        scene
            .records
            .iter()
            .position(|r| r.node_ptr == node as usize)
            .expect("node must appear in scene")
    };
    assert!(at(abs) < at(inner), "inner relative must paint above earlier abs inside list slot");
    let rec = &scene.records[at(inner)];
    assert_eq!((rec.bounds.x, rec.bounds.y, rec.bounds.w, rec.bounds.h), (8.0, 68.0, 100.0, 30.0));
}

#[test]
fn nested_relative_inside_scroll_view_scrolls_and_clips_with_scrollport() {
    let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 }
         .sv { width: 200px; height: 100px }
         .spacer { height: 80px; flex-shrink: 0 }
         .wrap { padding-left: 10px; flex-shrink: 0 }
         .inner { position: relative; width: 80px; height: 40px; background-color: #0000ff }",
    );
    let (sv, inner) = unsafe {
        let doc = host.document_mut();
        let root = doc.root;
        let sv = doc.create_node(Tag::ScrollView);
        doc.set_class_list(sv, "sv");
        doc.insert_node(root, sv, std::ptr::null_mut());
        let mut add = |parent, class| {
            let n = doc.create_node(Tag::View);
            doc.set_class_list(n, class);
            doc.insert_node(parent, n, std::ptr::null_mut());
            n
        };
        let _spacer = add(sv, "spacer");
        let wrap = add(sv, "wrap");
        let inner = add(wrap, "inner");
        (sv, inner)
    };
    host.commit_current();
    unsafe { host.document_mut().set_scroll_offset(sv, 0.0, 50.0) };

    let scene = host.build_scene(390.0, 844.0, 1.0);
    let rec = scene
        .records
        .iter()
        .find(|r| r.node_ptr == inner as usize)
        .expect("inner must paint inside ScrollView");
    // Unscrolled y=80 minus scroll_y=50 => y=30!
    assert_eq!((rec.bounds.x, rec.bounds.y, rec.bounds.w, rec.bounds.h), (10.0, 30.0, 80.0, 40.0));
}

#[test]
fn z_index_auto_fixed_and_absolute_paint_and_hit_above_following_text_runs() {
    let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 }
         .page { width: 300px }
         .fixed-overlay { position: fixed; left: 0; top: 0; width: 220px; height: 48px; background-color: #16a34a }
         .fixed-under { width: 220px; height: 48px; font-size: 16px }
         .abs-stage { position: relative; width: 220px; height: 48px }
         .abs-overlay { position: absolute; left: 0; top: 0; width: 220px; height: 48px; background-color: #2563eb }
         .abs-under { width: 220px; height: 48px; font-size: 16px }",
    );
    let (fixed_overlay, fixed_under, fixed_text, abs_overlay, abs_under, abs_text) = unsafe {
        let doc = host.document_mut();
        let root = doc.root;
        let mut add_div = |parent, class| {
            let n = doc.create_node(Tag::View);
            doc.set_class_list(n, class);
            doc.insert_node(parent, n, std::ptr::null_mut());
            n
        };
        let page = add_div(root, "page");
        let fixed_overlay = add_div(page, "fixed-overlay");
        let fixed_under = add_div(page, "fixed-under");
        let abs_stage = add_div(page, "abs-stage");
        let abs_overlay = add_div(abs_stage, "abs-overlay");
        let abs_under = add_div(abs_stage, "abs-under");
        let mut add_text_run = |parent, s: &str| {
            let n = doc.create_node(Tag::Text);
            doc.set_attr(n, "data-bake-text", Some("1"));
            doc.set_text(n, s);
            doc.insert_node(parent, n, std::ptr::null_mut());
            n
        };
        let fixed_text = add_text_run(fixed_under, "Following fixed text");
        let abs_text = add_text_run(abs_under, "Following abs text");
        (fixed_overlay, fixed_under, fixed_text, abs_overlay, abs_under, abs_text)
    };
    host.commit_current();
    let scene = host.build_scene(390.0, 844.0, 1.0);
    let at = |node| {
        scene
            .records
            .iter()
            .position(|r| r.node_ptr == node as usize)
            .expect("node must appear in scene")
    };
    assert!(
        at(fixed_under) < at(fixed_overlay) && at(fixed_text) < at(fixed_overlay),
        "z-index: auto position:fixed overlay must paint AFTER following normal-flow block and #text run"
    );
    assert!(
        at(abs_under) < at(abs_overlay) && at(abs_text) < at(abs_overlay),
        "z-index: auto position:absolute overlay must paint AFTER following normal-flow block and #text run"
    );

    // Hit-testing inside both overlap boxes must hit the positioned overlays, never the following text.
    assert_eq!(unsafe { host.document().hit_test(30.0, 12.0) }, fixed_overlay);
    assert_eq!(unsafe { host.document().hit_test(30.0, 60.0) }, abs_overlay);
}

#[test]
fn a_new_z_index_alone_changes_the_order_of_fixed_siblings() {
    let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 }
         .scrim { position: fixed; inset: 0; background-color: #00000080 }
         .still, .moving { position: fixed; left: 0; top: 0; width: 160px; height: 80px }
         .still { z-index: 2; background-color: #ff0000 }
         .moving { background-color: #0000ff }
         .z3 { z-index: 3 } .z1 { z-index: 1 } .behind { z-index: -1 }",
    );
    let [scrim, still, moving] = unsafe {
        let doc = host.document_mut();
        let root = doc.root;
        ["scrim", "still", "moving z3"].map(|class| {
            let n = doc.create_node(Tag::View);
            doc.set_class_list(n, class);
            doc.insert_node(root, n, std::ptr::null_mut());
            n
        })
    };
    for (class, order) in [
        ("moving z3", [scrim, still, moving]),
        ("moving z1", [scrim, moving, still]),
        ("moving behind", [moving, scrim, still]),
        ("moving z3", [scrim, still, moving]),
    ] {
        unsafe { host.document_mut().set_class_list(moving, class) };
        host.commit_current();
        let scene = host.build_scene(390.0, 844.0, 1.0);
        let painted: Vec<usize> = scene
            .records
            .iter()
            .map(|r| r.node_ptr)
            .filter(|&ptr| order.contains(&(ptr as *mut _)))
            .collect();
        assert_eq!(painted, order.map(|n| n as usize), "{class}");
        assert_eq!(unsafe { host.document().hit_test(30.0, 12.0) }, order[2], "{class}");
    }
}

#[path = "paint_order/display_list.rs"]
mod display_list;
