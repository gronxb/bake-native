//! Read literal wire words independently of the recorder.
use bake_core::{doc::Doc, events::hit_test, node::Node, style_keys::{HANDLER_LAYOUT, HANDLER_PARENT_LAYOUT, HANDLER_PRESS}, tags::Tag};
use bake_host::{
    NativeHostConfig,
    paint::{PaintItem, PaintSpan},
};
use bake_host_gpui::{
    native_host::{GpuiNativeHost, GpuiViewId, PaintList},
    scene::{build_scene_frame, retained::build_scene},
};
use std::{
    mem::{align_of, size_of},
    ptr::null_mut,
};

#[test]
fn all_wire_items_and_content_are_borrowed_at_the_in_document_stride() {
    assert_eq!((size_of::<PaintItem>(), align_of::<PaintItem>()), (64, 4));
    let mut words = Vec::new();
    for tag in [3, 4, 1, 0xfe, 5, 2, 6, 7, 8] {
        let payload = match tag {
            1 => [0xff112233, 0, 0, 0, 0, 0, 0, 0],
            2 => [
                11,
                22,
                33,
                44,
                1f32.to_bits(),
                2f32.to_bits(),
                3f32.to_bits(),
                4f32.to_bits(),
            ],
            3 => [70., 70., 3., 4., 5., 6., 7., 8.].map(f32::to_bits),
            4 => [
                0xff445566,
                1f32.to_bits(),
                2f32.to_bits(),
                3f32.to_bits(),
                4f32.to_bits(),
                1,
                0.5f32.to_bits(),
                7f32.to_bits(),
            ],
            5 => [0, 0, 100f32.to_bits(), 0, 4, 2, 0, 0],
            _ => [9, 8, 0, 0, 0, 0, 0, 0],
        };
        words.extend([tag, if tag == 2 { 0x03020100 } else { 0 }, 17, 29]);
        words.extend([0., 0., 100., 80.].map(f32::to_bits));
        words.extend(payload);
    }
    words.extend([0xdeadbeef, 0, 0xff000000, 1f32.to_bits(), 0xffffffff]);
    let span = PaintSpan {
        count: 9,
        content_bytes: 20,
        flat: false,
    };
    let list = PaintList::borrow(span, &words).unwrap();
    for (i, item) in list.items.iter().enumerate() {
        let raw = &words[16 * i..][..16];
        assert_eq!(std::ptr::from_ref(item).cast::<u32>(), raw.as_ptr());
        assert_eq!(
            [item.tag, item.flags, item.node_id[0], item.node_id[1]],
            raw[..4]
        );
        assert_eq!(item.xywh.map(f32::to_bits), raw[4..8]);
        assert_eq!(item.payload, raw[8..]);
    }
    let p = list.box_paint().unwrap();
    assert_eq!(p.radii, [[70., 70.], [3., 4.], [5., 6.], [7., 8.]]);
    assert_eq!(p.fill, 0xff112233);
    assert_eq!(p.colors, [11, 22, 33, 44]);
    assert_eq!(p.widths, [1., 2., 3., 4.]);
    assert_eq!(p.styles, [0, 1, 2, 3]);
    assert_eq!(p.shadow.color_argb, 0xff445566);
    assert_eq!(
        (
            p.shadow.offset_x,
            p.shadow.offset_y,
            p.shadow.radius,
            p.spread,
            p.inset,
            p.shadow.opacity,
            p.shadow.elevation
        ),
        (1., 2., 6., 4., true, 0.5, 7.)
    );
    assert_eq!(p.gradient.angle_deg, 90.);
    assert_eq!(p.gradient.stop_count, 2);
    assert_eq!(p.gradient.stops[..2], [0., 1.]);
    assert_eq!(p.gradient.colors[..2], [0xff000000, 0xffffffff]);
    for link in &list.items[6..] {
        assert_eq!(
            GpuiViewId::from_link(link),
            Some(GpuiViewId((8usize << 32) | 9))
        );
    }
    assert_eq!(GpuiViewId::from_link(&list.items[3]), None);
    for len in 0..words.len() {
        assert!(PaintList::borrow(span, &words[..len]).is_none());
    }
    for (off, count) in [(1, 2), (8, 2), (4, u32::MAX), (u32::MAX - 3, 2)] {
        words[4 * 16 + 12..4 * 16 + 14].copy_from_slice(&[off, count]);
        assert!(
            PaintList::borrow(span, &words)
                .unwrap()
                .box_paint()
                .is_none()
        );
    }
}

type Desktop = Doc<GpuiNativeHost>;

#[test]
fn window_uses_span_edges_and_elliptical_clip_instead_of_visual_defaults() {
    let mut d = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
    unsafe {
        d.load_stylesheet(".box {width:100px;height:80px}");
        let root = d.root;
        let node = append(&mut d, root, "box");
        d.commit(300., 240.);
        let id = GpuiNativeHost::view_from_raw((*node).view);
        let layer = bake_host::ResolvedVisual {
            background_clip: 1,
            bg_argb: 0xffff0000,
            ..Default::default()
        };
        let span = PaintSpan {
            count: 4,
            content_bytes: 0,
            flat: false,
        };
        let words = d.host.reserve_paint(id, &layer, span).unwrap();
        words.fill(0);
        let (items, _) = span.split(words).unwrap();
        for item in &mut *items {
            item.xywh = [0., 0., 100., 80.];
        }
        items[0].tag = 3;
        items[0].payload = [70., 50., 10., 12., 10., 10., 10., 10.].map(f32::to_bits);
        items[1].tag = 0xff;
        items[2].tag = 1;
        items[2].payload[0] = 0xff123456;
        items[3].tag = 2;
        items[3].flags = 0x03020100;
        items[3].payload[..4].fill(0xff000000);
        items[3].payload[4..].copy_from_slice(&[1., 2., 3., 4.].map(f32::to_bits));
        let scene = build_scene_frame(&d, &Default::default());
        let rec = &scene.records[0];
        assert_eq!(rec.bg_argb, 0xff123456);
        assert_eq!(rec.border_styles, [0, 1, 2, 3]);
        assert_eq!(rec.border.uniform, None);
        assert_eq!(rec.border.padding.unwrap().1[0], [66., 49.]);
    }
}

unsafe fn append(d: &mut Desktop, parent: *mut Node, class: &str) -> *mut Node {
    unsafe {
        let n = d.create_node(Tag::View);
        d.set_class_list(n, class);
        d.insert_node(parent, n, null_mut());
        n
    }
}

/// Measured in Chromium 159.0.8154.6: a box without a height or a width shows nothing of its child when its `overflow`
/// clips, and all of it when it is visible. The touch goes where the picture is.
#[test]
fn an_empty_box_that_clips_shows_and_hits_no_child() {
    for (class, shown) in [
        ("flat", 800.),
        ("thin", 800.),
        ("flat hidden", 0.),
        ("thin hidden", 0.),
        ("flat round hidden", 0.),
        ("flat scroll", 0.),
    ] {
        let mut d = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
        unsafe {
            d.load_stylesheet("body {margin:0} .flat {width:60px;height:0} .thin {width:0;height:60px} .round {border-radius:8px}
                .hidden {overflow:hidden} .scroll {overflow:scroll} .child {width:40px;height:20px;flex-shrink:0;background:red}");
            let root = d.root;
            let panel = append(&mut d, root, class);
            let child = append(&mut d, panel, "child");
            d.set_handlers(child, HANDLER_PRESS);
            d.commit(300., 240.);
            let frame = (*child).applied.frame.unwrap();
            assert_eq!((frame.w, frame.h), (40., 20.), "SETUP {class}");
            let scene = build_scene_frame(&d, &Default::default());
            let seen: f32 = scene
                .records
                .iter()
                .filter(|r| r.bg_argb == 0xffff0000)
                .map(|r| {
                    let (b, c) = (r.bounds, r.clip_rect.unwrap_or(r.bounds));
                    let w = (b.x + b.w).min(c.x + c.w) - b.x.max(c.x);
                    let h = (b.y + b.h).min(c.y + c.h) - b.y.max(c.y);
                    w.max(0.) * h.max(0.)
                })
                .sum();
            assert_eq!(seen, shown, "{class}: the child's visible area");
            assert_eq!(hit_test(root, &d.overlays, 10., 10.) == child, shown > 0., "{class}: the touch");
        }
    }
}

#[test]
fn flattened_slots_keep_their_offsets_clips_focus_and_hit_target() {
    let mut d = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
    unsafe {
        d.load_stylesheet("body {margin:0} .box {width:100px;height:80px;border-top-left-radius:70px;margin-left:10px;background:red}
            .clip {overflow:hidden} .target {width:120px;height:60px;margin-left:15px;flex-shrink:0}");
        let root = d.root;
        let panel = append(&mut d, root, "box");
        let target = append(&mut d, panel, "target");
        d.set_handlers(target, HANDLER_PRESS);
        d.set_attr(target, "aria-label", Some("Action"));
        d.set_attr(target, "tabindex", Some("0"));
        d.commit(300., 240.);
        d.focus_node(target, true);
        let ids = [panel, target].map(|n| GpuiNativeHost::view_from_raw((*n).view));
        for (class, flat) in [("box", true), ("box clip", false), ("box", true)] {
            d.set_class_list(panel, class);
            d.commit(300., 240.);
            assert_eq!(
                ids,
                [panel, target].map(|n| GpuiNativeHost::view_from_raw((*n).view))
            );
            assert_eq!(d.host.view(ids[0]).unwrap().is_flat(), flat);
            let button = d.host.view(ids[1]).unwrap();
            assert!(!button.is_flat());
            assert!(button.focused);
            assert_eq!(button.a11y.as_ref().unwrap().label, "Action");
            let scene = build_scene_frame(&d, &Default::default());
            let [a, b] = scene.records.as_slice() else {
                panic!("expected panel and button")
            };
            assert_eq!((a.bounds.x, b.bounds.x), (10., 25.));
            assert_eq!(a.radius, [70., 0., 0., 0.]);
            assert_ne!(a.radius[0], 40.);
            assert_eq!(a.content_clip.is_none(), flat);
            assert_eq!(b.clip_rect.unwrap().w, if flat { 300. } else { 100. });
            assert_eq!(hit_test(root, &d.overlays, 60., 40.), target);
            assert_eq!(hit_test(root, &d.overlays, 120., 40.) == target, flat);
        }
    }
}

/// `onLayout` hears no input, so it does not cost the box a paint node of its own (#901).
#[test]
fn a_box_that_only_onlayout_observes_stays_flat() {
    let mut d = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
    unsafe {
        d.load_stylesheet("body {margin:0} .box {width:100px;height:80px;background:red}");
        let root = d.root;
        let panel = append(&mut d, root, "box");
        for (handlers, flat) in [
            (0, true),
            (HANDLER_LAYOUT, true),
            (HANDLER_PRESS, false),
            (HANDLER_PARENT_LAYOUT, true),
            (HANDLER_PARENT_LAYOUT | HANDLER_PRESS, false),
            (HANDLER_LAYOUT | HANDLER_PARENT_LAYOUT, true),
            (HANDLER_LAYOUT | HANDLER_PRESS, false),
            (HANDLER_LAYOUT, true),
        ] {
            d.set_handlers(panel, handlers);
            d.commit(300., 240.);
            let id = GpuiNativeHost::view_from_raw((*panel).view);
            assert_eq!(d.host.view(id).unwrap().is_flat(), flat, "handlers {handlers}");
        }
    }
}

#[test]
fn retained_and_window_order_follow_core_links_after_flex_reordering() {
    // `order` moves a box that is in the flow. A box out of the flow is painted as with `order: 0`
    // (CSS Display 3 §3), so there the later box stays on top.
    for (out_of_flow, order_moves) in [("", true), ("position:absolute;left:0;top:0", false)] {
        let mut d = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
        unsafe {
            // In a row, the negative margin puts the boxes of the flow on each other.
            d.load_stylesheet(&format!(
                "body {{margin:0}} .parent {{display:flex;flex-direction:row;isolation:isolate;width:100px;height:80px}}
                .item {{width:100px;height:80px;flex-shrink:0;margin-right:-100px;z-index:2;{out_of_flow}}}
                .first {{order:-1}} .low {{z-index:-1}}",
            ));
            let root = d.root;
            let parent = append(&mut d, root, "parent");
            let a = append(&mut d, parent, "item");
            let b = append(&mut d, parent, "item");
            let low = append(&mut d, parent, "item low");
            let first = if order_moves {
                [low, b, a]
            } else {
                [low, a, b]
            };
            for (class, order) in [("item", [low, a, b]), ("item first", first)] {
                d.set_class_list(b, class);
                d.commit(300., 240.);
                let scene = build_scene_frame(&d, &Default::default());
                let slots = build_scene(&d.host);
                for (i, n) in order.into_iter().enumerate() {
                    assert_eq!(
                        scene.records[i + 1].node_ptr,
                        n as usize,
                        "{class} {out_of_flow}"
                    );
                    assert_eq!(
                        slots.nodes[i + 2].id,
                        GpuiNativeHost::view_from_raw((*n).view),
                        "{class} {out_of_flow}"
                    );
                }
                assert_eq!(
                    hit_test(root, &d.overlays, 20., 20.),
                    order[2],
                    "{class} {out_of_flow}"
                );
            }
        }
    }
}

#[test]
fn slot_links_select_the_live_resource_and_properties_keep_the_arena() {
    use bake_host::paint::{DRAW_VIEW, IMAGE, TEXT};
    use bake_host_gpui::scene::PaintContent;
    let mut d = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
    unsafe {
        d.load_stylesheet(
            ".panel {width:120px;height:120px;background:blue}
            .fade {opacity:.5; filter:blur(2px)}",
        );
        let root = d.root;
        let panel = append(&mut d, root, "panel");
        let text = d.create_node(Tag::Text);
        d.set_text(text, "Text resource");
        let image = d.create_node(Tag::Image);
        d.set_image_source(image, "photo.png");
        for child in [text, image] {
            d.insert_node(panel, child, null_mut());
        }
        d.commit(300., 240.);
        for (node, tag) in [(panel, DRAW_VIEW), (text, TEXT), (image, IMAGE)] {
            let id = GpuiNativeHost::view_from_raw((*node).view);
            let slot = d.host.view(id).unwrap();
            let link = slot.paint_link();
            assert_eq!(link.tag, tag);
            assert_eq!(GpuiViewId::from_link(link), Some(id));
            let f = slot.frame;
            assert_eq!(link.xywh, [f.x, f.y, f.w, f.h]);
            assert_eq!(
                u64::from(link.node_id[0]) | (u64::from(link.node_id[1]) << 32),
                u64::from((*node).layout_id)
            );
        }
        let id = GpuiNativeHost::view_from_raw((*panel).view);
        let before = (*panel).paint_records;
        let arena = d
            .host
            .view(id)
            .unwrap()
            .paint_list()
            .unwrap()
            .items
            .as_ptr();
        d.set_class_list(panel, "panel fade");
        d.commit(300., 240.);
        let v = d.host.view(id).unwrap();
        assert_eq!(v.paint_list().unwrap().items.as_ptr(), arena);
        assert_eq!(v.layer.filter_blur, 2.);
        assert_eq!(v.paint_opacity(), 0.5);
        assert_eq!((*panel).paint_records, before);
        let scene = build_scene_frame(&d, &Default::default());
        assert!(
            matches!(&scene.records[1].content,PaintContent::Text{text,..} if text=="Text resource")
        );
        assert!(
            matches!(&scene.records[2].content,PaintContent::Image{src,..} if src=="photo.png")
        );
    }
}
