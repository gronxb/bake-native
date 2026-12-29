//! Exercise the retained desktop target without a GPUI window or a callback table.
use bake_core::{
    baked::{encode_baked_from_doc, load_baked_with_params},
    doc::Doc,
    node::Node,
    sticky::{POSITION_STATIC, POSITION_STICKY},
    style::Transform2D,
    style_keys::{HANDLER_PRESS, StyleKey, UNIT_POINT},
    tags::Tag,
};
use bake_host_gpui::scene::retained::build_scene;
use bake_host::{Frame, HostNodeKind, ListConfig, NativeHostConfig};
use bake_host_gpui::host::BakeDesktopHost;
use bake_host_gpui::native_host::{GpuiNativeHost, GpuiRetainedView, GpuiViewId};
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

// Count only this thread, so parallel tests and desktop background tasks cannot
// contaminate the hot-path measurement.
thread_local! {
    static ALLOCATIONS: Cell<usize> = const { Cell::new(0) };
}

#[global_allocator]
static ALLOCATOR: CountingAllocator = CountingAllocator;
struct CountingAllocator;

// SAFETY: All allocations and deallocations use the system allocator with the
// original pointer and layout. The thread-local counter requires no allocation.
unsafe impl GlobalAlloc for CountingAllocator {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        ALLOCATIONS.with(|n| n.set(n.get().wrapping_add(1)));
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        unsafe { System.dealloc(ptr, layout) }
    }
}

type DesktopDoc = Doc<GpuiNativeHost>;
const ROOT: GpuiViewId = GpuiNativeHost::ROOT_ID;

fn desktop() -> Box<DesktopDoc> {
    Doc::new_with_host(GpuiNativeHost::new(), ROOT)
}

// SAFETY: each test uses only live node pointers from the same document.
unsafe fn append(doc: &mut DesktopDoc, parent: *mut Node, tag: Tag) -> *mut Node {
    unsafe {
        let node = doc.create_baked_node(tag);
        doc.insert_node(parent, node, std::ptr::null_mut());
        node
    }
}

fn view(doc: &DesktopDoc, id: GpuiViewId) -> &GpuiRetainedView {
    doc.host.view(id).unwrap()
}

#[test]
fn focus_transfer_leaves_only_the_core_target_focused() {
    let mut doc = desktop();
    unsafe {
        let root = doc.root;
        let a = append(&mut doc, root, Tag::View);
        let b = append(&mut doc, root, Tag::View);
        for button in [a, b] {
            doc.set_handlers(button, HANDLER_PRESS);
            doc.set_attr(button, "tabindex", Some("0"));
        }
        doc.commit(360., 720.);
        let [pressed, target] = [a, b].map(|node| GpuiNativeHost::view_from_raw((*node).view));
        doc.focus_node(a, false);
        assert!(view(&doc, pressed).focused);
        doc.focus_node(b, false);
        doc.commit(360., 720.);
        assert!(!view(&doc, pressed).focused);
        assert!(view(&doc, target).focused);
    }
}

#[test]
fn retained_tree_tracks_child_order_payloads_focus_and_release() {
    use HostNodeKind::*;
    let mut doc = desktop();
    unsafe {
        let root = doc.root;
        let panel = append(&mut doc, root, Tag::View);
        doc.set_attr(panel, "aria-label", Some("Settings"));
        doc.set_handlers(panel, HANDLER_PRESS);
        doc.set_style(panel, StyleKey::Opacity, 0.75, UNIT_POINT);
        let scroll = append(&mut doc, panel, Tag::ScrollView);
        doc.set_style(scroll, StyleKey::Height, 64., UNIT_POINT);
        let title = append(&mut doc, scroll, Tag::Text);
        doc.set_style(
            title,
            StyleKey::Position,
            POSITION_STICKY.into(),
            UNIT_POINT,
        );
        doc.set_style(title, StyleKey::Top, 2., UNIT_POINT);
        doc.set_text(title, "Profile");
        let image = append(&mut doc, scroll, Tag::Image);
        doc.set_image_source(image, "avatar.png");
        doc.set_style(image, StyleKey::Height, 240., UNIT_POINT);
        doc.set_style(image, StyleKey::FlexShrink, 0., UNIT_POINT);
        doc.set_style(image, StyleKey::Width, 120., UNIT_POINT);
        let input = append(&mut doc, panel, Tag::TextInput);
        doc.set_attr(input, "value", Some("Alice"));
        let toggle = append(&mut doc, panel, Tag::Switch);
        doc.set_attr(toggle, "checked", Some("true"));
        let custom = append(&mut doc, panel, Tag::Custom);
        doc.set_custom_type(custom, 501);
        doc.set_custom_payload(custom, "sparkline");
        doc.set_custom_floats(custom, &[2., 5.]);
        doc.commit(360., 720.);
        assert_eq!(doc.host.commit_count(), 1);
        let p = view(&doc, ROOT).children[0];
        assert_eq!(p, GpuiNativeHost::view_from_raw((*panel).view));
        let retained = view(&doc, p);
        assert_eq!(retained.kind, View);
        assert_eq!(retained.layer.opacity, 0.75);
        assert_eq!(retained.handlers.unwrap().1, HANDLER_PRESS);
        assert_eq!(retained.a11y.as_ref().unwrap().label, "Settings");
        let [s, i, t, c] = retained.children[..] else {
            panic!("expected four children")
        };
        assert_eq!(
            [s, i, t, c].map(|id| view(&doc, id).kind),
            [ScrollView, TextInput, Switch, Custom]
        );
        // CSS 2.2 Appendix E: in-flow Image paints before positioned sticky Text.
        let [avatar, label] = view(&doc, s).children[..] else {
            panic!("expected scroll contents")
        };
        assert_eq!(view(&doc, label).kind, Text);
        assert_eq!(view(&doc, label).sticky.unwrap().inset_top, 2.);
        assert_eq!(view(&doc, avatar).kind, Image);
        assert_eq!(view(&doc, avatar).image.as_ref().unwrap().src, "avatar.png");
        assert_eq!(view(&doc, i).control.as_ref().unwrap().value, "Alice");
        assert_eq!(view(&doc, t).control.as_ref().unwrap().checked, 1);
        let payload = view(&doc, c).custom.as_ref().unwrap();
        assert_eq!(payload.custom_type_id, 501);
        assert_eq!(payload.utf8, "sparkline");
        assert_eq!(payload.floats, [2., 5.]);

        doc.focus_node(input, true);
        doc.scroll_to(scroll, 0., 16., true);
        doc.commit(360., 720.); // The focus has moved, so the scroll waits for the commit.
        let scene = build_scene(&doc.host);
        let find = |id| scene.nodes.iter().find(|node| node.id == id).unwrap();
        assert_eq!(scene.view(find(p)).a11y.as_ref().unwrap().label, "Settings");
        assert_eq!(find(s).scroll, (0., 16.));
        assert_eq!(scene.view(find(label)).sticky.unwrap().inset_top, 2.);
        assert_eq!(scene.view(find(avatar)).image.as_ref().unwrap().src, "avatar.png");
        assert_eq!(find(avatar).clip, Some(find(s).bounds));
        assert_eq!(scene.view(find(i)).control.as_ref().unwrap().value, "Alice");
        assert!(scene.view(find(i)).focused);
        assert_eq!(scene.view(find(t)).control.as_ref().unwrap().checked, 1);
        assert_eq!(scene.view(find(c)).custom.as_ref().unwrap().floats, [2., 5.]);
        assert!(view(&doc, i).focused);
        assert_eq!(view(&doc, s).scroll_to, Some((0., 16., true)));
        doc.insert_node(panel, custom, input);
        doc.commit(360., 720.);
        assert_eq!(view(&doc, p).children, [s, c, i, t]);
        doc.remove_node(panel, scroll);
        doc.commit(360., 720.);
        assert_eq!(view(&doc, p).children, [c, i, t]);
        for removed in [s, label, avatar] {
            assert!(doc.host.view(removed).is_none());
        }
        doc.clear_children(root);
        assert_eq!(doc.host.render_state().iter().flatten().count(), 1);
        assert!(view(&doc, ROOT).children.is_empty());
    }
}

#[test]
fn direct_gpu_writes_are_visible_before_commit_without_layout() {
    let mut doc = desktop();
    unsafe {
        let root = doc.root;
        let panel = append(&mut doc, root, Tag::View);
        doc.set_style(panel, StyleKey::Width, 100., UNIT_POINT);
        doc.set_style(panel, StyleKey::Height, 60., UNIT_POINT);
        doc.set_style(panel, StyleKey::BackgroundColor, 0xFF123456u32 as f64, UNIT_POINT);
        // A static leaf can cross full opacity without changing stacking order.
        doc.set_style(
            panel,
            StyleKey::Position,
            POSITION_STATIC.into(),
            UNIT_POINT,
        );
        doc.commit(320., 480.);
        let id = view(&doc, ROOT).children[0];
        let before = doc.layout_runs;
        let recorded = doc.paint_records;
        assert!(recorded > 0);
        let arena = view(&doc, id).paint_list().unwrap().items.as_ptr();
        assert!(before > 0);
        assert!(doc.host.legacy_callbacks().is_none());
        for (tx, opacity) in [(8., 0.25), (-2., 0.), (0., 1.)] {
            let allocations = ALLOCATIONS.get();
            assert!(doc.set_transform_direct(
                panel,
                Transform2D {
                    tx,
                    ..Default::default()
                }
            ));
            doc.set_opacity_direct(panel, opacity);
            assert_eq!(ALLOCATIONS.get(), allocations);
            let state = doc.host.render_state()[id.0].as_ref().unwrap();
            assert_eq!(state.transform_direct.unwrap().matrix.tx, tx);
            assert_eq!(state.opacity_direct, Some(opacity));
            assert_eq!(state.paint_transform().matrix.tx, tx);
            assert_eq!(state.paint_opacity(), opacity);
            let scene = build_scene(&doc.host);
            let node = &scene.nodes[1];
            assert_eq!(node.id, id);
            assert_eq!(scene.view(node).frame, Frame::new(0., 0., 100., 60.));
            assert_eq!(scene.view(node).paint_list().unwrap().box_paint().unwrap().fill, 0xFF123456);
            assert_eq!(node.transform.matrix.tx, tx);
            assert_eq!((node.bounds.x, node.bounds.y, node.bounds.w, node.bounds.h), (tx, 0., 100., 60.));
            assert_eq!(node.opacity, opacity);
            assert_eq!(node.world_opacity, opacity);
            let frame = bake_host_gpui::scene::build_scene_frame(&doc, &Default::default());
            if opacity == 0. {
                assert!(frame.records.is_empty());
            } else {
                assert_eq!(frame.records.len(), 1);
                let record = &frame.records[0];
                assert_eq!(record.bounds, node.bounds);
                assert_eq!(record.opacity, node.world_opacity);
                assert_eq!(record.bg_argb, scene.view(node).paint_list().unwrap().box_paint().unwrap().fill);
            }
            assert_eq!(doc.layout_runs, before);
            assert_eq!(doc.paint_records, recorded);
            assert_eq!(doc.commit(320., 480.).layout_ms, 0.);
            assert_eq!(doc.commit(320., 480.).layout_ms, 0.);
            assert_eq!(doc.paint_records, recorded);
            assert_eq!(view(&doc, id).paint_list().unwrap().items.as_ptr(), arena);
            assert_eq!(doc.layout_runs, before);
        }
    }
}

#[test]
fn fixed_box_text_replaces_owned_runs_without_relayout() {
    let mut doc = desktop();
    unsafe {
        let root = doc.root;
        let text = append(&mut doc, root, Tag::Text);
        doc.set_style(text, StyleKey::Width, 120., UNIT_POINT);
        doc.set_style(text, StyleKey::Height, 30., UNIT_POINT);
        doc.set_text(text, "start");
        doc.commit(320., 480.);
        let before = doc.layout_runs;
        let id = view(&doc, ROOT).children[0];
        for value in ["next", "a line much longer than the available width", ""] {
            doc.set_text(text, value);
            assert_eq!(doc.commit(320., 480.).layout_ms, 0.);
            assert_eq!(doc.layout_runs, before);
            let label = view(&doc, id);
            assert_eq!((label.frame.w, label.frame.h), (120., 30.));
            assert_eq!(label.text_runs.as_ref().unwrap().runs[0].text, value);
            let scene = build_scene(&doc.host);
            let runs = scene.view(&scene.nodes[1]).text_runs.as_ref().unwrap();
            assert_eq!(runs.runs[0].text, value);
            assert!(std::ptr::eq(runs, label.text_runs.as_ref().unwrap()));
        }
    }
}

#[test]
fn list_config_and_programmatic_scroll_are_retained() {
    let mut doc = desktop();
    unsafe {
        let root = doc.root;
        let list = append(&mut doc, root, Tag::List);
        let config = ListConfig {
            item_count: 150,
            item_height: 34.,
            horizontal: 0,
            flags: 1,
            column_gap: 0.,
            row_gap: 0.,
        };
        doc.set_style(list, StyleKey::Width, 200., UNIT_POINT);
        doc.set_style(list, StyleKey::Height, 68., UNIT_POINT);
        doc.set_list_config(list, &config);
        for _ in 0..8 {
            let slot = append(&mut doc, list, Tag::View);
            doc.set_style(slot, StyleKey::Height, 34., UNIT_POINT);
        }
        doc.commit(360., 720.);
        let id = view(&doc, ROOT).children[0];
        assert_eq!(view(&doc, id).kind, HostNodeKind::List);
        assert_eq!(view(&doc, id).list_config, Some(config));
        let runs = doc.layout_runs;
        doc.list_scroll_to(list, 102., true);
        let scene = build_scene(&doc.host);
        let node = &scene.nodes[1];
        assert_eq!(node.scroll, (0., 102.));
        let geometry = scene.list(node).unwrap();
        assert_eq!(geometry.config, config);
        assert_eq!(geometry.content_size, (200., 5100.));
        assert_eq!(geometry.row_frame(3), Some(Frame::new(0., 0., 200., 34.)));
        assert_eq!(geometry.row_frame(149).unwrap().y, 4964.);
        assert_eq!(geometry.row_frame(150), None);
        let row = scene.nodes.iter().find(|n| n.row == Some(4)).unwrap();
        assert_eq!((row.bounds.x, row.bounds.y), (0., 34.));
        assert_eq!(row.clip, Some(node.bounds));
        assert_eq!(doc.layout_runs, runs);
        assert_eq!(view(&doc, id).list_scroll_to, Some((102., true)));
    }
}

#[test]
fn binary_snapshot_loads_into_the_retained_host() {
    let bytes = unsafe {
        let mut source = desktop();
        let root = source.root;
        let panel = append(&mut source, root, Tag::View);
        source.set_handlers(panel, HANDLER_PRESS);
        let text = append(&mut source, panel, Tag::Text);
        source.set_text(text, "\x1ebn:param:title\x1fdefault\x1e");
        encode_baked_from_doc(&source, "", 0, 42, 320., 480.)
    };
    let mut doc = desktop();
    load_baked_with_params(&mut doc, &bytes, Some(42), Some(r#"{"title":"Welcome"}"#)).unwrap();
    drop(bytes);
    // SAFETY: the freshly loaded tree and host belong to this document.
    unsafe { doc.commit(320., 480.) };
    let panel = view(&doc, view(&doc, ROOT).children[0]);
    assert_eq!(panel.handlers.unwrap().1, HANDLER_PRESS);
    let text = view(&doc, panel.children[0]);
    assert_eq!(text.text_runs.as_ref().unwrap().runs[0].text, "Welcome");
}

#[test]
fn warmed_label_reuses_run_and_string_buffers() {
    use bake_host::{ResolvedTextRun, ResolvedTextRuns};
    let mut host = GpuiNativeHost::new();
    let id = host.create_view(HostNodeKind::Text, 0);
    let mut update = |text: &str, size: f32| {
        let run = ResolvedTextRun::from_str(text, "Inter", 0xff112233, size, 500, 0, 0, 0., 20.);
        host.set_text(id, &ResolvedTextRuns::from_slice(&[run], 1, 0, 0, 0, 0, [size; 4]));
    };
    update("00:00", 12.);
    let before = ALLOCATIONS.get();
    update("00:01", 14.);
    update("0:02", 16.);
    assert_eq!(ALLOCATIONS.get(), before);
    let label = host.view(id).unwrap().text_runs.as_ref().unwrap();
    assert_eq!(label.runs[0].text, "0:02");
    assert_eq!(label.runs[0].font_size, 16.);
    assert_eq!(label.insets, [16.; 4]);
}

#[path = "native_host_contract/perf.rs"]
mod perf;

#[test]
fn fractional_layout_is_reported_while_retained_paint_stays_pixel_aligned() {
    let mut host = bake_host_gpui::host::BakeDesktopHost::new(406.5, 844., 1.);
    unsafe {
        let doc = host.document_mut();
        doc.load_stylesheet(
            "body { margin: 0 }
             .todo { position: absolute; left: 162.609375px; top: 61px;
                     width: 64.796875px; height: 34px }
             .row { display: flex; flex-direction: row; width: 406.5px }
             .cell { flex: 1; height: 10px }",
        );
        let root = doc.root;
        let todo = append(doc, root, Tag::Text);
        doc.set_class_list(todo, "todo");
        doc.set_text(todo, "Todo");
        let row = append(doc, root, Tag::View);
        doc.set_class_list(row, "row");
        let cells = [(); 5].map(|_| {
            let cell = append(doc, row, Tag::View);
            doc.set_class_list(cell, "cell");
            cell
        });
        doc.commit(406.5, 844.);
        let paint = view(doc, GpuiNativeHost::view_from_raw((*todo).view)).frame;
        assert_eq!(paint, Frame::new(163., 61., 64., 34.));
        let measured = doc.node_rect(todo);
        assert_eq!(measured.x.to_bits(), 162.609375_f32.to_bits());
        assert_eq!(measured.w.to_bits(), 64.796875_f32.to_bits());
        let x = f64::from(doc.node_rect(cells[2]).x);
        assert_eq!(x, f64::from(162.6_f32));
        let dump: serde_json::Value = serde_json::from_str(&host.layout_dump_json()).unwrap();
        assert_eq!(dump["nodes"][4]["rect"][0].as_f64(), Some(x));
        let rect = &dump["nodes"][0]["rect"];
        assert_ne!(rect[0].as_f64().unwrap() as f32, paint.x);
        assert_eq!(rect, &serde_json::json!([162.609375, 61, 64.796875, 34]));
    }
}

/// A page that scrolls asks for a frame in each step.
#[test]
fn asking_for_a_frame_allocates_nothing() {
    let mut host = BakeDesktopHost::new(400., 600., 1.);
    let mut step = || {
        // SAFETY: Nothing moves the document, and no JavaScript runs.
        unsafe { host.document_mut() }.host.request_frame();
        assert_eq!(host.flush_rafs(), 1);
    };
    step();
    step();
    let before = ALLOCATIONS.get();
    (0..10).for_each(|_| step());
    assert_eq!(ALLOCATIONS.get() - before, 0);
}
