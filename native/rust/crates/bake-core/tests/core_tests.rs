#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;
use std::sync::atomic::{AtomicU32, Ordering};

use bake_core::a11y::{AxRole, BakeA11yProps, BAKE_A11Y_CHECKED, BAKE_A11Y_CLICKABLE, BAKE_A11Y_EXPANDED, BAKE_A11Y_MODAL};
use bake_core::baked::{
    compute_hbc_identity, encode_baked_from_doc, load_baked, BakedError, BAKED_MAGIC,
    BAKED_VERSION, HEADER_SIZE,
};
use bake_core::controls::ControlKind;
use bake_core::custom_view::CUSTOM_TYPE_CHART;
use bake_core::doc::{Doc, HostCallbacks};
use bake_core::motion::{ActiveTransition, Easing, MotionProp};
use bake_core::overlay::{position_anchored, CloseAction};
use bake_core::sticky::{StickyConstraint, POSITION_STICKY};
use bake_core::style::{AppliedBgImageSpec, AppliedTextMeta, AppliedVisual, Frame, Transform2D};
use bake_core::style_keys::{
    StyleKey, HANDLER_PRESS, HANDLER_TOUCH_ACTION_NONE, HANDLER_TOUCH_ACTION_PAN_X, UNIT_DEG,
    UNIT_PERCENT, UNIT_POINT, UNIT_UNSET,
};
use bake_core::tags::{
    Tag, DISPLAY_FLEX, DISPLAY_GRID, VIEW_KIND_CONTROL, VIEW_KIND_CUSTOM, VIEW_KIND_HEADER,
    VIEW_KIND_INPUT, VIEW_KIND_SCROLL, VIEW_KIND_SVG, VIEW_KIND_TABBAR, VIEW_KIND_VIDEO,
};

#[derive(Default)]
struct RecordingHost {
    next_id: usize,
    views_created: u32,
    views_released: u32,
    measure_calls: AtomicU32,
    text_calls: u32,
    custom_float_calls: u32,
    custom_payload_calls: u32,
    transform_calls: u32,
    last_transform: Option<Transform2D>,
    last_custom_type: u32,
    last_visual: Option<AppliedVisual>,
    last_sticky: Option<StickyConstraint>,
}

unsafe extern "C" fn rec_create_view(ctx: *mut c_void, _vk: u32) -> *mut c_void {
    let h = &mut *(ctx as *mut RecordingHost);
    h.next_id += 1;
    h.views_created += 1;
    h.next_id as *mut c_void
}

unsafe extern "C" fn rec_create_custom(
    ctx: *mut c_void,
    _vk: u32,
    custom_type_id: u32,
) -> *mut c_void {
    let h = &mut *(ctx as *mut RecordingHost);
    h.next_id += 1;
    h.views_created += 1;
    h.last_custom_type = custom_type_id;
    h.next_id as *mut c_void
}

unsafe extern "C" fn rec_release_view(ctx: *mut c_void, _v: *mut c_void) {
    let h = &mut *(ctx as *mut RecordingHost);
    h.views_released += 1;
}

unsafe extern "C" fn rec_set_visual(ctx: *mut c_void, _v: *mut c_void, vis: *const AppliedVisual) {
    let h = &mut *(ctx as *mut RecordingHost);
    h.last_visual = Some(*vis);
}

unsafe extern "C" fn rec_set_transform(
    ctx: *mut c_void,
    _v: *mut c_void,
    t: *const Transform2D,
    _ox: f32,
    _oy: f32,
) {
    let h = &mut *(ctx as *mut RecordingHost);
    h.transform_calls += 1;
    h.last_transform = Some(*t);
}

unsafe extern "C" fn rec_set_text(
    ctx: *mut c_void,
    _v: *mut c_void,
    _utf8: *const u8,
    _len: usize,
    _meta: *const AppliedTextMeta,
) {
    let h = &mut *(ctx as *mut RecordingHost);
    h.text_calls += 1;
}

unsafe extern "C" fn rec_set_custom_floats(
    ctx: *mut c_void,
    _v: *mut c_void,
    tid: u32,
    _data: *const f32,
    _n: usize,
    _accent: u32,
) {
    let h = &mut *(ctx as *mut RecordingHost);
    h.custom_float_calls += 1;
    h.last_custom_type = tid;
}

unsafe extern "C" fn rec_set_custom_payload(
    ctx: *mut c_void,
    _v: *mut c_void,
    tid: u32,
    _utf8: *const u8,
    _len: usize,
) {
    let h = &mut *(ctx as *mut RecordingHost);
    h.custom_payload_calls += 1;
    h.last_custom_type = tid;
}

unsafe extern "C" fn rec_set_sticky(
    ctx: *mut c_void,
    _v: *mut c_void,
    sc: *const StickyConstraint,
) {
    let h = &mut *(ctx as *mut RecordingHost);
    h.last_sticky = if sc.is_null() { None } else { Some(*sc) };
}

unsafe extern "C" fn rec_measure_text(
    ctx: *mut c_void,
    _utf8: *const u8,
    len: usize,
    font_size: f32,
    _weight: u16,
    _max_lines: u8,
    _max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    let h = &*(ctx as *const RecordingHost);
    h.measure_calls.fetch_add(1, Ordering::Relaxed);
    *out_w = (len as f32) * font_size * 0.6;
    *out_h = font_size * 1.25;
}

fn make_callbacks(host: &mut RecordingHost) -> HostCallbacks {
    HostCallbacks {
        ctx: host as *mut RecordingHost as *mut c_void,
        create_view: Some(rec_create_view),
        create_custom_view: Some(rec_create_custom),
        release_view: Some(rec_release_view),
        set_visual: Some(rec_set_visual),
        set_transform: Some(rec_set_transform),
        set_text: Some(rec_set_text),
        set_custom_floats: Some(rec_set_custom_floats),
        set_custom_payload: Some(rec_set_custom_payload),
        set_sticky: Some(rec_set_sticky),
        measure_text: Some(rec_measure_text),
        ..Default::default()
    }
}

#[test]
fn bound_translation_survives_restyle_and_yields_to_css_motion() {
    let mut rec = RecordingHost::default();
    let mut doc = Doc::new(make_callbacks(&mut rec), 9999 as *mut c_void);
    unsafe {
        let view = doc.create_node(Tag::View);
        doc.set_style(view, StyleKey::TranslateX, 0.0, UNIT_POINT);
        doc.set_style(view, StyleKey::TranslateY, 0.0, UNIT_POINT);
        doc.insert_node(doc.root, view, std::ptr::null_mut());
        doc.commit(320.0, 480.0);

        let calls = rec.transform_calls;
        assert!(doc.try_style_translate(view, 12.0, 24.0));
        assert_eq!(rec.transform_calls, calls + 1);
        assert_eq!(doc.commit(320.0, 480.0).nodes_visited, 0);
        doc.set_style(view, StyleKey::Width, 40.0, UNIT_POINT);
        assert!(!doc.try_style_translate(view, 3.0, 4.0));
        doc.commit(320.0, 480.0);
        assert_eq!((*view).computed.transform.tx, 12.0);
        assert_eq!((*view).computed.transform.ty, 24.0);

        doc.load_stylesheet(".moving { transition: transform 200ms linear; }");
        doc.set_class_list(view, "moving");
        doc.commit(320.0, 480.0);
        assert!(!doc.try_style_translate(view, 3.0, 4.0));
        assert_eq!((*view).style.get(StyleKey::TranslateX).unwrap().value, 12.0);
        doc.set_style(view, StyleKey::TranslateX, 3.0, UNIT_POINT);
        doc.commit(320.0, 480.0);
        let tr = &doc.motion.active_transforms[0];
        assert_eq!(tr.from.tx, 12.0);
        assert_eq!(tr.to.tx, 3.0);
    }
}

#[test]
fn window_insets_skip_layout_until_css_reads_them() {
    let mut rec = RecordingHost::default();
    let mut doc = Doc::new(make_callbacks(&mut rec), 9999 as *mut c_void);
    unsafe {
        doc.load_stylesheet(":root { --bottom: env(safe-area-inset-bottom) } .safe { padding: 0 0 var(--bottom) }");
        let page = doc.create_node(Tag::Div);
        doc.insert_node(doc.root, page, std::ptr::null_mut());
        doc.commit(390.0, 797.0);

        // Window attachment reports the home indicator after the first layout.
        doc.set_root_insets(0.0, 0.0, 34.0, 0.0);
        assert_eq!(doc.commit(390.0, 797.0).nodes_visited, 0);
        doc.set_class_list(page, "safe");
        doc.commit(390.0, 797.0);
        assert_eq!(doc.computed_style_prop(page, "padding-bottom"), "34px");
        doc.set_root_insets(0.0, 0.0, 20.0, 0.0);
        doc.commit(390.0, 797.0);
        assert_eq!(doc.computed_style_prop(page, "padding-bottom"), "20px");
    }
}

#[test]
fn window_insets_relayout_safe_area_views_without_css() {
    let mut rec = RecordingHost::default();
    let mut doc = Doc::new(make_callbacks(&mut rec), 9999 as *mut c_void);
    unsafe {
        let safe = doc.create_node(Tag::SafeAreaView);
        doc.insert_node(doc.root, safe, std::ptr::null_mut());
        doc.commit(390.0, 797.0);
        doc.set_root_insets(0.0, 0.0, 34.0, 0.0);
        doc.commit(390.0, 797.0);
        assert_eq!(doc.computed_style_prop(safe, "padding-bottom"), "34px");
    }
}

#[test]
fn fixed_box_text_skips_layout_and_measure() {
    let mut rec = RecordingHost::default();
    let mut doc = Doc::new(make_callbacks(&mut rec), 9999 as *mut c_void);
    unsafe {
        let txt = doc.create_node(Tag::Text);
        doc.set_style(txt, StyleKey::Width, 104.0, UNIT_POINT);
        doc.set_style(txt, StyleKey::Height, 20.0, UNIT_POINT);
        doc.set_text(txt, "$98,421.50");
        doc.insert_node(doc.root, txt, std::ptr::null_mut());
        let s1 = doc.commit(384.0, 832.0);
        assert!(s1.host_calls > 0);
        let measures_after_first = rec.measure_calls.load(Ordering::Relaxed);
        let text_calls_after_first = rec.text_calls;

        // Live-quote tick on fixed-box Text: MUST skip taffy layout and measure_text!
        doc.set_text(txt, "$98,510.25");
        let s2 = doc.commit(384.0, 832.0);
        assert_eq!(s2.layout_ms, 0.0, "fixed-box text update must skip layout");
        assert_eq!(
            rec.measure_calls.load(Ordering::Relaxed),
            measures_after_first,
            "fixed-box text update must skip measure_text"
        );
        assert_eq!(rec.text_calls, text_calls_after_first + 1);
    }
}

#[test]
fn rn_view_and_web_div_defaults_coexist_with_css_and_inline_override() {
    let mut rec = RecordingHost::default();
    let mut doc = Doc::new(make_callbacks(&mut rec), 9999 as *mut c_void);
    unsafe {
        doc.load_stylesheet(
            r#"
            .card { background-color: #112233; padding: 12px; border-radius: 8px; }
            .card:hover { background-color: #445566; }
            .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
            "#,
        );

        // RN View: display: flex, flexDirection: column, boxSizing: border-box
        let rn_view = doc.create_node(Tag::View);
        doc.set_style(rn_view, StyleKey::Width, 200.0, UNIT_POINT);
        doc.set_style(rn_view, StyleKey::PaddingLeft, 20.0, UNIT_POINT);
        doc.set_style(rn_view, StyleKey::PaddingRight, 20.0, UNIT_POINT);
        doc.insert_node(doc.root, rn_view, std::ptr::null_mut());

        // Web div with CSS class + inline override on backgroundColor
        let web_div = doc.create_node(Tag::Div);
        doc.set_class_list(web_div, "card");
        doc.set_style(web_div, StyleKey::BackgroundColor, 0xffff0000u32 as f64, UNIT_POINT);
        doc.set_style(web_div, StyleKey::Height, 50.0, UNIT_POINT);
        doc.insert_node(doc.root, web_div, std::ptr::null_mut());

        // Grid container
        let grid = doc.create_node(Tag::Div);
        doc.set_style(grid, StyleKey::Display, DISPLAY_GRID as f64, UNIT_POINT);
        doc.set_style(grid, StyleKey::GridColumns, 2.0, UNIT_POINT);
        doc.set_style(grid, StyleKey::Width, 200.0, UNIT_POINT);
        let g1 = doc.create_node(Tag::Div);
        let g2 = doc.create_node(Tag::Div);
        doc.set_style(g1, StyleKey::Height, 30.0, UNIT_POINT);
        doc.set_style(g2, StyleKey::Height, 30.0, UNIT_POINT);
        doc.insert_node(grid, g1, std::ptr::null_mut());
        doc.insert_node(grid, g2, std::ptr::null_mut());
        doc.insert_node(doc.root, grid, std::ptr::null_mut());

        doc.commit(400.0, 600.0);

        // RN View stays exact 200px wide because box-sizing is border-box
        assert_eq!((*rn_view).computed.box_sizing, 1);
        assert_eq!((*rn_view).computed.flex_direction, 1); // column
        assert!(((*rn_view).applied.frame.unwrap().w - 200.0).abs() < 0.01);

        // Web div took CSS padding (12) and radius (8), but inline red background WON!
        assert_eq!((*web_div).computed.background_color, 0xffff0000);
        assert!(((*web_div).computed.border_radius_tl - 8.0).abs() < 0.01);
        assert_eq!((*web_div).computed.padding_top, bake_core::style::Dim::Point(12.0));

        // Grid laid out two 100px columns side by side
        assert!(((*g1).applied.frame.unwrap().w - 100.0).abs() < 0.01);
        assert!(((*g2).applied.frame.unwrap().x - 100.0).abs() < 0.01);

        // Unset inline background -> CSS class background (#112233) takes over
        doc.set_style(web_div, StyleKey::BackgroundColor, 0.0, UNIT_UNSET);
        doc.commit(400.0, 600.0);
        assert_eq!((*web_div).computed.background_color, 0xff112233);

        // Hover state triggers :hover selector (#445566)
        doc.input.set_hover(web_div);
        doc.commit(400.0, 600.0);
        assert_eq!((*web_div).computed.background_color, 0xff445566);
    }
}

#[test]
fn baked_roundtrip_and_all_fail_closed_refusals() {
    let mut rec = RecordingHost::default();
    let mut doc = Doc::new(make_callbacks(&mut rec), 9999 as *mut c_void);
    let fake_hbc = vec![0xABu8; 64];
    let hbc_id = compute_hbc_identity(&fake_hbc);
    assert_ne!(hbc_id, 0);

    let css = ".hero { background-color: #223344; }";
    let bytes1 = unsafe {
        let box_n = doc.create_node(Tag::View);
        doc.set_class_list(box_n, "hero");
        doc.set_style(box_n, StyleKey::Width, 100.0, UNIT_PERCENT);
        doc.set_style(box_n, StyleKey::Height, 64.0, UNIT_POINT);
        doc.set_handlers(box_n, HANDLER_PRESS);

        let txt = doc.create_node(Tag::Text);
        doc.set_text(txt, "Hello Direct");
        doc.insert_node(box_n, txt, std::ptr::null_mut());

        let chart = doc.create_node(Tag::Chart);
        doc.set_custom_floats(chart, &[0.0, 10.0, 50.0, 20.0]);
        doc.insert_node(box_n, chart, std::ptr::null_mut());

        doc.insert_node(doc.root, box_n, std::ptr::null_mut());
        encode_baked_from_doc(&doc, css, 1, hbc_id, 390.0, 844.0)
    };

    // Decode into fresh doc and re-encode -> exact byte identity
    let mut rec2 = RecordingHost::default();
    let mut doc2 = Doc::new(make_callbacks(&mut rec2), 8888 as *mut c_void);
    let hdr = load_baked(&mut doc2, &bytes1, Some(hbc_id)).expect("valid baked payload should load");
    assert_eq!(hdr.node_count, 3);
    let bytes2 = encode_baked_from_doc(&doc2, css, 1, hbc_id, 390.0, 844.0);
    assert_eq!(bytes1, bytes2, "baked encode->decode->encode must be byte-identical");

    // Fail-closed refusals
    let mut rec3 = RecordingHost::default();
    let mut doc3 = Doc::new(make_callbacks(&mut rec3), 7777 as *mut c_void);
    assert_eq!(load_baked(&mut doc3, &[0u8; 10], None).unwrap_err(), BakedError::TooShort);

    let mut bad_magic = bytes1.clone();
    bad_magic[0..4].copy_from_slice(&(BAKED_MAGIC ^ 1).to_le_bytes());
    assert_eq!(load_baked(&mut doc3, &bad_magic, None).unwrap_err(), BakedError::BadMagic);

    let mut bad_ver = bytes1.clone();
    bad_ver[4..6].copy_from_slice(&(BAKED_VERSION + 1).to_le_bytes());
    assert_eq!(load_baked(&mut doc3, &bad_ver, None).unwrap_err(), BakedError::BadVersion);

    let mut bad_schema = bytes1.clone();
    bad_schema[12..14].copy_from_slice(&999u16.to_le_bytes());
    assert_eq!(load_baked(&mut doc3, &bad_schema, None).unwrap_err(), BakedError::BadStyleSchema);

    let mut bad_kind_tbl = bytes1.clone();
    bad_kind_tbl[14..16].copy_from_slice(&999u16.to_le_bytes());
    assert_eq!(load_baked(&mut doc3, &bad_kind_tbl, None).unwrap_err(), BakedError::BadKindTable);

    assert_eq!(load_baked(&mut doc3, &bytes1, Some(hbc_id ^ 0xFF)).unwrap_err(), BakedError::HbcMismatch);

    let mut bad_align = bytes1.clone();
    bad_align[32..36].copy_from_slice(&((HEADER_SIZE + 1) as u32).to_le_bytes());
    assert_eq!(load_baked(&mut doc3, &bad_align, None).unwrap_err(), BakedError::BadAlignment);

    let mut bad_parent = bytes1.clone();
    // Node 0 parent = 0 (parent >= self)
    bad_parent[HEADER_SIZE + 4..HEADER_SIZE + 8].copy_from_slice(&0u32.to_le_bytes());
    assert_eq!(load_baked(&mut doc3, &bad_parent, None).unwrap_err(), BakedError::BadParentOrder);

    let mut bad_kind = bytes1.clone();
    bad_kind[HEADER_SIZE] = 250;
    assert_eq!(load_baked(&mut doc3, &bad_kind, None).unwrap_err(), BakedError::BadKind);

    // Atomic: doc3 must still have 0 children after all failed loads
    unsafe {
        assert_eq!((*doc3.root).children.len(), 0);
        assert_eq!(doc3.live_nodes, 1);
    }
}

#[test]
fn layout_node_lifetime_across_finalizer_and_detach() {
    for gc_first in [true, false] {
        let mut rec = RecordingHost::default();
        let mut doc = Doc::new(make_callbacks(&mut rec), std::ptr::dangling_mut());
        unsafe {
            let text = doc.create_node(Tag::Text);
            doc.set_text(text, "measure me");
            doc.insert_node(doc.root, text, std::ptr::null_mut());

            // Transfer the JS handle to the finalizer thread while preserving pointer provenance.
            let handle = std::sync::atomic::AtomicPtr::new(text);
            let finalize = move || {
                std::thread::spawn(move || Doc::release_node_async(handle.into_inner()))
                    .join()
                    .unwrap();
            };

            if gc_first {
                finalize();
                assert_eq!(doc.drain_release_queue(), 0);
                doc.commit(400.0, 800.0);
                assert!(rec.measure_calls.load(Ordering::Relaxed) > 0);
                doc.remove_node(doc.root, text);
            } else {
                doc.commit(400.0, 800.0);
                doc.remove_node(doc.root, text);
                assert_eq!(doc.live_nodes, 2);
                finalize();
                assert_eq!(doc.drain_release_queue(), 1);
            }
            assert_eq!(doc.live_nodes, 1);
            assert_eq!(rec.views_released, 1);
            assert_eq!(doc.drain_release_queue(), 0);
            doc.commit(400.0, 800.0);
        }
    }
}

#[test]
fn cross_thread_release_queue_zero_leaks_10k_nodes() {
    let mut rec = RecordingHost::default();
    let mut doc = Doc::new(make_callbacks(&mut rec), 1 as *mut c_void);
    assert_eq!(doc.live_nodes, 1);

    let mut handles: Vec<usize> = Vec::with_capacity(10_000);
    unsafe {
        for _ in 0..10_000 {
            let n = doc.create_node(Tag::View);
            doc.insert_node(doc.root, n, std::ptr::null_mut());
            handles.push(n as usize);
        }
        doc.commit(400.0, 800.0);
        assert_eq!(doc.live_nodes, 10_001);
        doc.clear_children(doc.root);
    }

    // Simulate Hades GC finalizers releasing JS handles from a background thread
    let bg = std::thread::spawn(move || {
        for addr in handles {
            unsafe {
                Doc::release_node_async(addr as *mut bake_core::node::Node);
            }
        }
    });
    bg.join().unwrap();

    unsafe {
        let freed = doc.drain_release_queue();
        assert_eq!(freed, 10_000);
        assert_eq!(doc.live_nodes, 1);
    }
}

#[test]
fn custom_view_registry_controls_overlays_sticky_a11y_motion_hit_test() {
    let mut rec = RecordingHost::default();
    let mut doc = Doc::new(make_callbacks(&mut rec), 1 as *mut c_void);

    let swatch_id = doc.register_custom_view("Swatch");
    assert!(swatch_id >= 100);
    assert_eq!(doc.register_custom_view("Swatch"), swatch_id);
    assert_eq!(doc.custom_views.lookup_id("Chart"), Some(CUSTOM_TYPE_CHART));

    unsafe {
        // CustomView (alignSelf: flex-start so intrinsic width 80 is preserved instead of stretched)
        let swatch = doc.create_custom_node(swatch_id);
        doc.set_style(swatch, StyleKey::AlignSelf, 2.0, UNIT_POINT); // flex-start
        doc.set_intrinsic_size(swatch, 80.0, 40.0);
        doc.set_custom_payload(swatch, r##"{"color":"#ff00aa"}"##);
        doc.insert_node(doc.root, swatch, std::ptr::null_mut());

        // Control (Switch) + A11y label + Sticky
        let sw = doc.create_node(Tag::Switch);
        doc.set_attr(sw, "aria-label", Some("Dark mode"));
        doc.set_attr(sw, "checked", Some("true"));
        doc.set_style(sw, StyleKey::Position, POSITION_STICKY as f64, UNIT_POINT);
        doc.set_style(sw, StyleKey::Top, 8.0, UNIT_POINT);
        doc.insert_node(doc.root, sw, std::ptr::null_mut());

        // Button for focus + hit test + motion
        let btn = doc.create_node(Tag::Button);
        doc.set_style(btn, StyleKey::Width, 120.0, UNIT_POINT);
        doc.set_style(btn, StyleKey::Height, 44.0, UNIT_POINT);
        doc.set_attr(btn, "data-testid", Some("submit-btn"));
        doc.insert_node(doc.root, btn, std::ptr::null_mut());

        doc.commit(400.0, 800.0);

        assert_eq!(rec.custom_payload_calls, 1);
        assert_eq!(rec.last_custom_type, swatch_id);
        assert_eq!((*swatch).applied.frame.unwrap().w, 80.0);
        assert_eq!((*swatch).applied.frame.unwrap().h, 40.0);
        assert_eq!((*sw).control.as_ref().unwrap().kind, ControlKind::Toggle);
        assert!(rec.last_sticky.is_some());

        // Sticky offset computation
        let sc = rec.last_sticky.unwrap();
        let (_dx, dy) = sc.offset_for_scroll(0.0, 100.0, 400.0, 800.0);
        assert!(dy >= 0.0);

        // Hit-testing finds btn at its rect center
        let br = doc.node_rect(btn);
        assert_eq!(doc.hit_test(br.x + 10.0, br.y + 10.0), btn);

        // Focus traversal + A11y snapshot
        let f1 = doc.focus_next(false);
        assert_eq!(f1, sw);
        let f2 = doc.focus_next(false);
        assert_eq!(f2, btn);
        let ax = doc.a11y_snapshot().unwrap();
        assert_eq!(ax.children[1].role, AxRole::Switch);
        assert_eq!(ax.children[1].label, "Dark mode");
        assert_eq!(ax.children[1].checked, Some(true));
        assert_eq!(ax.children[2].test_id, "submit-btn");
        assert!(ax.children[2].focused);

        // Direct transform + motion transition
        doc.set_transform_direct(btn, Transform2D { tx: 12.0, ty: 4.0, ..Transform2D::IDENTITY });
        doc.commit(400.0, 800.0);
        assert_eq!(rec.transform_calls, 1);

        doc.start_transition(ActiveTransition {
            node: btn,
            prop: MotionProp::Opacity,
            prop_name: "opacity".into(),
            start_ms: 0.0,
            duration_ms: 200.0,
            delay_ms: 0.0,
            easing: Easing::Linear,
            from: 1.0,
            to: 0.0,
            from_color: 0,
            to_color: 0,
            is_animation: false,
            animation_name: String::new(),
        });
        assert!(doc.tick_motion(100.0).is_empty());
        assert!(((*btn).computed.opacity - 0.5).abs() < 0.01);
        let done = doc.tick_motion(200.0);
        assert_eq!(done.len(), 1);
        assert_eq!(done[0].name, "opacity");

        // Modal overlay + close watcher + anchor positioning
        let modal = doc.create_node(Tag::Modal);
        doc.insert_node(doc.root, modal, std::ptr::null_mut());
        doc.show_modal(modal);
        assert!(doc.overlays.has_modal());
        let act = doc.request_close();
        assert_eq!(act, CloseAction::DismissNode { node: modal, restore_focus: btn });
        assert_eq!(doc.input.focused, btn);

        let placed = position_anchored(
            Frame { x: 350.0, y: 760.0, w: 40.0, h: 30.0 },
            100.0,
            80.0,
            400.0,
            800.0,
            8.0,
            false,
        );
        assert!(placed.flipped_block);
        assert!(placed.flipped_inline);
    }
}

#[test]
fn rtl_layout_svg_and_c_abi_tables() {
    let mut rec = RecordingHost::default();
    let mut doc = Doc::new(make_callbacks(&mut rec), 1 as *mut c_void);

    unsafe {
        doc.set_environment(false, 2.0, true, "ar");
        let row = doc.create_node(Tag::View);
        doc.set_style(row, StyleKey::FlexDirection, 0.0, UNIT_POINT); // row
        doc.set_style(row, StyleKey::Width, 300.0, UNIT_POINT);
        doc.set_style(row, StyleKey::Height, 40.0, UNIT_POINT);

        let a = doc.create_node(Tag::View);
        doc.set_style(a, StyleKey::Width, 80.0, UNIT_POINT);
        doc.set_style(a, StyleKey::Height, 40.0, UNIT_POINT);
        let b = doc.create_node(Tag::View);
        doc.set_style(b, StyleKey::Width, 60.0, UNIT_POINT);
        doc.set_style(b, StyleKey::Height, 40.0, UNIT_POINT);

        doc.insert_node(row, a, std::ptr::null_mut());
        doc.insert_node(row, b, std::ptr::null_mut());
        doc.insert_node(doc.root, row, std::ptr::null_mut());

        // SVG node payload + bake-svg parse/raster smoke check
        let svg_xml = r##"<svg viewBox="0 0 24 24" width="24" height="24"><circle cx="12" cy="12" r="10" fill="#2563eb"/></svg>"##;
        let parsed = bake_svg::SvgElement::parse(svg_xml).expect("bake-svg parses inline SVG");
        let raster = bake_svg::rasterize(
            &parsed,
            bake_svg::Size { width: 24.0, height: 24.0 },
            24,
            24,
            bake_svg::Transform::IDENTITY,
            bake_svg::SvgRgba { r: 0.0, g: 0.0, b: 0.0, a: 1.0 },
        )
        .expect("bake-svg rasterizes inline SVG");
        assert_eq!(raster.width, 24);
        assert_eq!(raster.height, 24);

        let svg_node = doc.create_node(Tag::Svg);
        doc.set_custom_payload(svg_node, svg_xml);
        doc.set_intrinsic_size(svg_node, 24.0, 24.0);
        doc.insert_node(doc.root, svg_node, std::ptr::null_mut());

        doc.commit(300.0, 400.0);

        // Under RTL, child `a` starts on the right edge (x = 300 - 80 = 220), `b` to its left (x = 160)
        assert!(((*a).applied.frame.unwrap().x - 220.0).abs() < 0.01);
        assert!(((*b).applied.frame.unwrap().x - 160.0).abs() < 0.01);
    }

    // Verify C ABI style key & tag tables are contiguous and non-null
    let key_count = bake_core::ffi::bake_style_key_count();
    assert!(key_count >= 110);
    for i in 0..key_count {
        assert!(!bake_core::ffi::bake_style_key_name(i).is_null());
    }
    let tag_count = bake_core::ffi::bake_tag_count();
    assert!(tag_count >= 65);
    for i in 0..tag_count {
        assert!(!bake_core::ffi::bake_tag_name(i).is_null());
    }
}

#[test]
fn css_gradients_transforms_filters_safe_area_transitions_keyframes_and_content_height() {
    let mut rec = RecordingHost::default();
    let mut doc = Doc::new(make_callbacks(&mut rec), 1 as *mut c_void);

    unsafe {
        doc.load_stylesheet(
            r#"
            body { margin: 0 }
            @keyframes spin {
              from { transform: rotate(0deg); opacity: 0.4; }
              to { transform: rotate(360deg); opacity: 1.0; }
            }
            .hero {
              background-image: linear-gradient(135deg, #ff0000 0%, #0000ff 100%);
              border-width: 2px;
              border-style: dashed;
              border-color: #222222;
              filter: blur(6px);
              transform: translate(10px, 20px) scale(2);
              padding-top: env(safe-area-inset-top);
              height: 120px;
            }
            .pic {
              object-fit: contain;
              width: 80px;
              height: 80px;
            }
            .btn {
              background-color: #102030;
              opacity: 1;
              transform: translateX(0px);
              transition: opacity 200ms linear, background-color 200ms linear, transform 200ms linear;
              height: 44px;
            }
            .btn:hover {
              background-color: #306090;
              opacity: 0.5;
              transform: translateX(20px);
            }
            .spinner {
              width: 24px;
              height: 24px;
              animation: spin 1000ms linear infinite;
            }
            "#,
        );

        let doc_ptr: *mut Doc = &mut *doc;
        bake_core::ffi::bake_doc_set_root_insets(doc_ptr, 44.0, 0.0, 34.0, 0.0);
        assert_eq!(doc.safe_insets, [44.0, 0.0, 34.0, 0.0]);

        let hero = doc.create_node(Tag::Div);
        doc.set_class_list(hero, "hero");
        doc.insert_node(doc.root, hero, std::ptr::null_mut());

        let pic = doc.create_node(Tag::Img);
        doc.set_class_list(pic, "pic");
        doc.insert_node(doc.root, pic, std::ptr::null_mut());

        let btn = doc.create_node(Tag::Button);
        doc.set_class_list(btn, "btn");
        doc.insert_node(doc.root, btn, std::ptr::null_mut());

        let spinner = doc.create_node(Tag::Div);
        doc.set_class_list(spinner, "spinner");
        doc.insert_node(doc.root, spinner, std::ptr::null_mut());

        doc.commit(390.0, 844.0);

        // 1. Gradient, border-style, filter blur, transform, safe-area env(), object-fit
        let hc = (*hero).computed;
        assert!(hc.gradient.is_active());
        assert_eq!(hc.gradient.stop_count, 2);
        assert!((hc.gradient.angle_deg - 135.0).abs() < 0.1);
        assert_eq!(hc.gradient.colors[0], 0xffff0000);
        assert_eq!(hc.gradient.colors[1], 0xff0000ff);
        assert_eq!(hc.border_style, 1); // dashed
        assert!((hc.filter_blur - 6.0).abs() < 0.01);
        assert!((hc.transform.tx - 10.0).abs() < 0.01);
        assert!((hc.transform.ty - 20.0).abs() < 0.01);
        assert!((hc.transform.a - 2.0).abs() < 0.01);
        assert_eq!(hc.padding_top, bake_core::style::Dim::Point(44.0));
        assert_eq!((*pic).computed.object_fit, 1); // contain

        // AppliedVisual carries appended gradient / border_style / filter_blur
        let hero_vis = (*hero).applied.visual.expect("hero applied visual");
        assert_eq!(hero_vis.gradient.stop_count, 2);
        assert_eq!(hero_vis.border_style & 0x0F, 1);
        assert_eq!(hero_vis.border_style >> 4, 0x0F);
        assert!((hero_vis.filter_blur - 6.0).abs() < 0.01);

        // 2. Brownfield content height via C ABI (RC-14: root does NOT add double safe-area padding!):
        //    (120 + 44 padding-top + 4 border = 168 hero, content-box)
        //    + 80 (pic) + 44 (btn) + 24 (spinner) = 316.0
        let content_h = bake_core::ffi::bake_node_content_height(doc_ptr);
        assert!(
            (content_h - 316.0).abs() < 0.5,
            "expected content height 316.0, got {content_h}"
        );

        // 3. Infinite @keyframes spinner is already registered and advances smoothly on bake_doc_tick_motion
        assert_eq!(bake_core::ffi::bake_doc_has_active_motion(doc_ptr), 1);
        let rem1 = bake_core::ffi::bake_doc_tick_motion(doc_ptr, 1000.0); // binds start_ms = 1000
        assert!(rem1 >= 1);
        assert!(((*spinner).computed.opacity - 0.4).abs() < 0.02);
        let rem2 = bake_core::ffi::bake_doc_tick_motion(doc_ptr, 1500.0); // halfway -> 180deg, opacity 0.7
        assert!(rem2 >= 1);
        assert!(((*spinner).computed.opacity - 0.7).abs() < 0.02);
        assert!(((*spinner).computed.transform.a - (-1.0)).abs() < 0.05); // cos(180deg) = -1

        // 4. Hover on `.btn` triggers automatic CSS transitions in Doc::commit()!
        doc.input.set_hover(btn);
        doc.commit(390.0, 844.0);
        // Should still be at start value before ticking
        assert!(((*btn).computed.opacity - 1.0).abs() < 0.01);
        assert_eq!((*btn).computed.background_color, 0xff102030);
        // First tick binds start_ms = 2000; tick at 2100 is halfway through 200ms
        bake_core::ffi::bake_doc_tick_motion(doc_ptr, 2000.0);
        bake_core::ffi::bake_doc_tick_motion(doc_ptr, 2100.0);
        assert!(((*btn).computed.opacity - 0.75).abs() < 0.03);
        assert!(((*btn).computed.transform.tx - 10.0).abs() < 0.5);
        assert_eq!((*btn).computed.background_color, 0xff204060);
        // Complete at 2200ms
        bake_core::ffi::bake_doc_tick_motion(doc_ptr, 2200.0);
        assert!(((*btn).computed.opacity - 0.5).abs() < 0.01);
        assert!(((*btn).computed.transform.tx - 20.0).abs() < 0.1);
        assert_eq!((*btn).computed.background_color, 0xff306090);
    }
}

#[derive(Default)]
struct FullHost {
    next_id: usize,
    created_views: Vec<u32>,
    created_custom_views: Vec<(u32, u32)>,
    released_views: u32,
    text_max_lines: Vec<u8>,
    measure_calls: Vec<(u8, f32)>,
    svg_payload_colors: Vec<u32>,
    a11y_updates: Vec<(u8, u32, String, String, String)>,
    focus_events: Vec<(usize, u8)>,
    bg_images: Vec<(String, u8, u8)>,
    motion_ends: Vec<(bool, String)>,
    stickies: Vec<StickyConstraint>,
    scroll_tos: Vec<(f32, f32, bool)>,
}

unsafe extern "C" fn fh_create_view(ctx: *mut c_void, vk: u32) -> *mut c_void {
    let h = &mut *(ctx as *mut FullHost);
    h.next_id += 1;
    h.created_views.push(vk);
    h.next_id as *mut c_void
}
unsafe extern "C" fn fh_create_custom(ctx: *mut c_void, vk: u32, tid: u32) -> *mut c_void {
    let h = &mut *(ctx as *mut FullHost);
    h.next_id += 1;
    h.created_custom_views.push((vk, tid));
    h.next_id as *mut c_void
}
unsafe extern "C" fn fh_release_view(ctx: *mut c_void, _v: *mut c_void) {
    let h = &mut *(ctx as *mut FullHost);
    h.released_views += 1;
}
unsafe extern "C" fn fh_set_text(
    ctx: *mut c_void,
    _v: *mut c_void,
    _utf8: *const u8,
    _len: usize,
    meta: *const AppliedTextMeta,
) {
    let h = &mut *(ctx as *mut FullHost);
    if !meta.is_null() {
        h.text_max_lines.push((*meta).max_lines);
    }
}
unsafe extern "C" fn fh_measure_text(
    ctx: *mut c_void,
    _utf8: *const u8,
    len: usize,
    font_size: f32,
    _w: u16,
    max_lines: u8,
    max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    let h = &mut *(ctx as *mut FullHost);
    h.measure_calls.push((max_lines, max_w));
    *out_w = (len as f32) * font_size * 0.6;
    *out_h = font_size * 1.25;
}
unsafe extern "C" fn fh_set_custom_payload(
    ctx: *mut c_void,
    _v: *mut c_void,
    arg: u32,
    _utf8: *const u8,
    _len: usize,
) {
    let h = &mut *(ctx as *mut FullHost);
    h.svg_payload_colors.push(arg);
}
unsafe extern "C" fn fh_set_a11y(ctx: *mut c_void, _v: *mut c_void, a11y: *const BakeA11yProps) {
    let h = &mut *(ctx as *mut FullHost);
    let a = &*a11y;
    let lbl = std::str::from_utf8(std::slice::from_raw_parts(a.label, a.label_len)).unwrap_or("").to_owned();
    let val = std::str::from_utf8(std::slice::from_raw_parts(a.value, a.value_len)).unwrap_or("").to_owned();
    let tid = std::str::from_utf8(std::slice::from_raw_parts(a.test_id, a.test_id_len)).unwrap_or("").to_owned();
    h.a11y_updates.push((a.role, a.flags, lbl, val, tid));
}
unsafe extern "C" fn fh_set_focus(ctx: *mut c_void, v: *mut c_void, focused: u8) {
    let h = &mut *(ctx as *mut FullHost);
    h.focus_events.push((v as usize, focused));
}
unsafe extern "C" fn fh_set_bg_image(
    ctx: *mut c_void,
    _v: *mut c_void,
    url: *const u8,
    url_len: usize,
    spec: *const AppliedBgImageSpec,
) {
    let h = &mut *(ctx as *mut FullHost);
    let u = std::str::from_utf8(std::slice::from_raw_parts(url, url_len)).unwrap_or("").to_owned();
    let (sm, rm) = if spec.is_null() { (0, 0) } else { ((*spec).size_mode, (*spec).repeat_mode) };
    h.bg_images.push((u, sm, rm));
}
unsafe extern "C" fn fh_on_motion_end(
    ctx: *mut c_void,
    _node: *mut bake_core::node::Node,
    is_anim: u8,
    name: *const u8,
    name_len: usize,
    _elapsed: f64,
) {
    let h = &mut *(ctx as *mut FullHost);
    let n = std::str::from_utf8(std::slice::from_raw_parts(name, name_len)).unwrap_or("").to_owned();
    h.motion_ends.push((is_anim != 0, n));
}
unsafe extern "C" fn fh_set_sticky(ctx: *mut c_void, _v: *mut c_void, sc: *const StickyConstraint) {
    let h = &mut *(ctx as *mut FullHost);
    if !sc.is_null() {
        h.stickies.push(*sc);
    }
}
unsafe extern "C" fn fh_set_scroll_to(ctx: *mut c_void, _v: *mut c_void, x: f32, y: f32, animated: u8) {
    let h = &mut *(ctx as *mut FullHost);
    h.scroll_tos.push((x, y, animated != 0));
}

fn make_full_callbacks(host: &mut FullHost) -> HostCallbacks {
    HostCallbacks {
        ctx: host as *mut FullHost as *mut c_void,
        create_view: Some(fh_create_view),
        create_custom_view: Some(fh_create_custom),
        release_view: Some(fh_release_view),
        set_text: Some(fh_set_text),
        measure_text: Some(fh_measure_text),
        set_custom_payload: Some(fh_set_custom_payload),
        set_a11y: Some(fh_set_a11y),
        set_focus: Some(fh_set_focus),
        set_background_image: Some(fh_set_bg_image),
        on_motion_end: Some(fh_on_motion_end),
        set_sticky: Some(fh_set_sticky),
        set_scroll_to: Some(fh_set_scroll_to),
        ..Default::default()
    }
}

#[test]
fn rc5_rc7_rc10_rc11_view_kind_routing_recreation_and_intrinsic_sizing() {
    let mut fh = FullHost::default();
    let mut doc = Doc::new(make_full_callbacks(&mut fh), 9999 as *mut c_void);
    unsafe {
        doc.load_stylesheet(
            r#"
            body { margin: 0 }
            bake-header, bake-tabbar { display: none; }
            .scroller { overflow-y: auto; height: 200px; }
            "#,
        );

        let hdr = doc.create_node(Tag::NativeHeader);
        doc.set_custom_payload(hdr, r#"{"title":"Home"}"#);
        doc.insert_node(doc.root, hdr, std::ptr::null_mut());

        let tabs = doc.create_node(Tag::NativeTabBar);
        doc.set_custom_payload(tabs, r#"{"tabs":["A","B"]}"#);
        doc.insert_node(doc.root, tabs, std::ptr::null_mut());

        let sel = doc.create_node(Tag::Select);
        doc.set_custom_payload(sel, r#"{"options":["One","Two"]}"#);
        doc.insert_node(doc.root, sel, std::ptr::null_mut());

        let vid_row = doc.create_node(Tag::View); // flex column; alignSelf: flex-start preserves intrinsic width
        let vid = doc.create_node(Tag::Video);
        doc.set_style(vid, StyleKey::AlignSelf, 2.0, UNIT_POINT); // flex-start
        doc.set_custom_payload(vid, r#"{"src":"https://example.com/v.mp4"}"#);
        doc.insert_node(vid_row, vid, std::ptr::null_mut());
        doc.insert_node(doc.root, vid_row, std::ptr::null_mut());

        let range = doc.create_node(Tag::Input);
        doc.set_attr(range, "type", Some("range"));
        doc.insert_node(doc.root, range, std::ptr::null_mut());

        // Dynamic input type change after initial commit -> recreates INPUT as CONTROL!
        let dyn_input = doc.create_node(Tag::Input);
        doc.insert_node(doc.root, dyn_input, std::ptr::null_mut());

        // CSS overflow-y: auto -> VIEW_KIND_SCROLL
        let scroller = doc.create_node(Tag::Div);
        doc.set_class_list(scroller, "scroller");
        doc.insert_node(doc.root, scroller, std::ptr::null_mut());

        // True CustomView -> MUST call create_custom_view
        let chart = doc.create_node(Tag::Chart);
        doc.insert_node(doc.root, chart, std::ptr::null_mut());

        doc.commit(390.0, 844.0);

        // Only Chart used create_custom_view!
        assert_eq!(fh.created_custom_views, vec![(VIEW_KIND_CUSTOM, CUSTOM_TYPE_CHART)]);
        assert!(fh.created_views.contains(&VIEW_KIND_HEADER));
        assert!(fh.created_views.contains(&VIEW_KIND_TABBAR));
        assert!(fh.created_views.contains(&VIEW_KIND_CONTROL));
        assert!(fh.created_views.contains(&VIEW_KIND_VIDEO));
        assert!(fh.created_views.contains(&VIEW_KIND_INPUT));
        assert!(fh.created_views.contains(&VIEW_KIND_SCROLL));

        // NativeHeader & NativeTabBar were NOT hidden by CSS display:none; NativeTabBar height == 50
        assert_eq!((*hdr).applied.frame.unwrap().h, 44.0);
        assert_eq!((*tabs).applied.frame.unwrap().h, 50.0);
        assert_eq!((*tabs).applied.frame.unwrap().w, 390.0);

        // Video default intrinsic size (300, 150)
        assert_eq!((*vid).applied.frame.unwrap().w, 300.0);
        assert_eq!((*vid).applied.frame.unwrap().h, 150.0);

        // Range input created as VIEW_KIND_CONTROL
        assert_eq!((*range).applied.view_kind, Some(VIEW_KIND_CONTROL));
        assert_eq!((*dyn_input).applied.view_kind, Some(VIEW_KIND_INPUT));

        // Now switch dyn_input to checkbox -> view is cleanly recreated as VIEW_KIND_CONTROL
        let released_before = fh.released_views;
        doc.set_attr(dyn_input, "type", Some("checkbox"));
        doc.commit(390.0, 844.0);
        assert_eq!((*dyn_input).applied.view_kind, Some(VIEW_KIND_CONTROL));
        assert_eq!(fh.released_views, released_before + 1);
    }
}

#[test]
fn rc6_rc12_rc13_rc14_rc15_rc17_calc_sticky_fixed_a11y_focus_svg_bg_and_motion_end() {
    let mut fh = FullHost::default();
    let mut doc = Doc::new(make_full_callbacks(&mut fh), 9999 as *mut c_void);
    unsafe {
        doc.load_stylesheet(
            r#"
            body { margin: 0 }
            @keyframes fadeOut {
              from { opacity: 1; }
              to { opacity: 0; }
            }
            :root { --brand: #123456; }
            .calc-box { width: calc(100% - 10px); height: 40px; border-radius: 50%; }
            .banner { height: 52px; }
            .sec { height: 400px; }
            .sticky-hdr { position: sticky; top: 52px; height: 36px; }
            .fixed-bar { position: fixed; bottom: 0px; left: 0px; right: 0px; height: 50px; }
            .rel-host { position: relative; height: 120px; }
            .static-wrap { padding-top: 20px; }
            .abs-badge { position: absolute; top: 4px; right: 6px; width: 20px; height: 20px; }
            .nowrap-txt { white-space: nowrap; }
            .svg-wrap { color: #ff0088; }
            .bg-card { background-image: url("https://cdn.example.com/a.png"); background-size: cover; background-repeat: no-repeat; height: 60px; }
            .fader { height: 20px; animation: fadeOut 100ms linear 1 forwards; }
            "#,
        );

        let doc_ptr: *mut Doc = &mut *doc;
        bake_core::ffi::bake_doc_set_root_insets(doc_ptr, 47.0, 0.0, 34.0, 0.0);

        // 1. SafeAreaView gets safe_insets while doc.root does NOT
        assert_eq!((*doc.root).computed.padding_top, bake_core::style::Dim::Point(0.0));
        let sav = doc.create_node(Tag::SafeAreaView);
        doc.insert_node(doc.root, sav, std::ptr::null_mut());

        // 2. calc(100% - 10px) + border-radius: 50%
        let calc_box = doc.create_node(Tag::Div);
        doc.set_class_list(calc_box, "calc-box");
        doc.insert_node(doc.root, calc_box, std::ptr::null_mut());

        // 3. Sticky inside section below 52px banner (scrollport-relative coords!)
        let banner = doc.create_node(Tag::Div);
        doc.set_class_list(banner, "banner");
        doc.insert_node(doc.root, banner, std::ptr::null_mut());

        let sec = doc.create_node(Tag::Section);
        doc.set_class_list(sec, "sec");
        let sticky_hdr = doc.create_node(Tag::Div);
        doc.set_class_list(sticky_hdr, "sticky-hdr");
        doc.insert_node(sec, sticky_hdr, std::ptr::null_mut());

        // 4. position: fixed nested inside sec -> still lays out at viewport bottom (844 - 50 = 794)!
        let fixed_bar = doc.create_node(Tag::Div);
        doc.set_class_list(fixed_bar, "fixed-bar");
        doc.insert_node(sec, fixed_bar, std::ptr::null_mut());
        doc.insert_node(doc.root, sec, std::ptr::null_mut());

        // 5. position: static wrapper does NOT capture position: absolute child
        let rel_host = doc.create_node(Tag::Div);
        doc.set_class_list(rel_host, "rel-host");
        let static_wrap = doc.create_node(Tag::Div);
        doc.set_class_list(static_wrap, "static-wrap");
        let abs_badge = doc.create_node(Tag::Div);
        doc.set_class_list(abs_badge, "abs-badge");
        doc.insert_node(static_wrap, abs_badge, std::ptr::null_mut());
        doc.insert_node(rel_host, static_wrap, std::ptr::null_mut());
        doc.insert_node(doc.root, rel_host, std::ptr::null_mut());

        // 6. white-space: nowrap + <button> centering + inline style attr
        let nowrap = doc.create_node(Tag::Span);
        doc.set_class_list(nowrap, "nowrap-txt");
        doc.set_text(nowrap, "Long single line label");
        doc.insert_node(doc.root, nowrap, std::ptr::null_mut());

        let btn = doc.create_node(Tag::Button);
        doc.set_attr(btn, "aria-expanded", Some("true"));
        doc.set_attr(btn, "aria-checked", Some("true"));
        doc.set_attr(btn, "aria-modal", Some("true"));
        doc.set_attr(btn, "data-testid", Some("ok-btn"));
        doc.set_attr(btn, "style", Some("--local-token: 42px;"));
        let btn_txt = doc.create_node(Tag::Span);
        doc.set_text(btn_txt, "Save Changes");
        doc.insert_node(btn, btn_txt, std::ptr::null_mut());
        doc.insert_node(doc.root, btn, std::ptr::null_mut());

        // 7. SVG inherited color + background-image + finite animationend
        let svg_wrap = doc.create_node(Tag::Div);
        doc.set_class_list(svg_wrap, "svg-wrap");
        let svg = doc.create_node(Tag::Svg);
        doc.set_custom_payload(svg, "<svg></svg>");
        doc.insert_node(svg_wrap, svg, std::ptr::null_mut());
        doc.insert_node(doc.root, svg_wrap, std::ptr::null_mut());

        let bg = doc.create_node(Tag::Div);
        doc.set_class_list(bg, "bg-card");
        doc.insert_node(doc.root, bg, std::ptr::null_mut());

        let fader = doc.create_node(Tag::Div);
        doc.set_class_list(fader, "fader");
        doc.insert_node(doc.root, fader, std::ptr::null_mut());

        doc.commit(390.0, 844.0);

        // Verify SafeAreaView insets
        assert_eq!((*sav).computed.padding_top, bake_core::style::Dim::Point(47.0));
        assert_eq!((*sav).computed.padding_bottom, bake_core::style::Dim::Point(34.0));

        // Verify RC-6 calc(100% - 10px) = 380 and border-radius: 50% = 9999.0
        assert!(((*calc_box).applied.frame.unwrap().w - 380.0).abs() < 0.1);
        assert!(((*calc_box).computed.border_radius_tl - 9999.0).abs() < 0.1);

        // Verify RC-12 sticky scrollport-relative coords: flow_y == sec.y, dy == 0 at scrollY=0!
        let sticky_sc = (*sticky_hdr).applied.sticky.expect("sticky constraint");
        let sec_y = (*sec).applied.frame.unwrap().y;
        assert!((sticky_sc.flow_y - sec_y).abs() < 0.1, "flow_y={} vs sec_y={}", sticky_sc.flow_y, sec_y);
        assert_eq!(sticky_sc.offset_for_scroll(0.0, 0.0, 390.0, 844.0), (0.0, 0.0));

        // Verify RC-13 position: fixed at viewport bottom (y = 844 - 50 = 794)
        let fixed_rect = doc.node_rect(fixed_bar);
        assert!((fixed_rect.y - 794.0).abs() < 0.5, "fixed rect y={}", fixed_rect.y);
        assert!((fixed_rect.w - 390.0).abs() < 0.5);

        // Verify RC-13 position: static does NOT trap position: absolute
        let rel_rect = doc.node_rect(rel_host);
        let badge_rect = doc.node_rect(abs_badge);
        assert!((badge_rect.y - (rel_rect.y + 4.0)).abs() < 0.5);
        assert!((badge_rect.x - (rel_rect.x + 390.0 - 20.0 - 6.0)).abs() < 0.5);

        // Verify RC-15 nowrap + button centering + inline style custom prop
        assert!(fh.text_max_lines.contains(&1));
        assert!(fh.measure_calls.iter().any(|&(ml, mw)| ml == 1 && mw.is_infinite()));
        assert_eq!((*btn).computed.display, bake_core::tags::DISPLAY_INLINE_FLEX);
        assert_eq!((*btn).computed.align_items, 3);
        assert_eq!((*btn).computed.justify_content, 2);
        assert_eq!(doc.computed_style_prop(btn, "--brand"), "#123456");
        assert_eq!(doc.computed_style_prop(btn, "--local-token"), "42px");
        assert_eq!(doc.computed_style_prop(sav, "paddingTop"), "47px");
        assert_eq!(doc.computed_style_prop(fader, "animation-name"), "fadeOut");

        // Verify RC-17 SVG inherited color ARGB passed as 3rd arg of set_custom_payload
        assert_eq!((*svg).applied.view_kind, Some(VIEW_KIND_SVG));
        assert!(fh.svg_payload_colors.contains(&0xffff0088));

        // Verify RC-17 set_background_image
        assert!(fh.bg_images.contains(&("https://cdn.example.com/a.png".to_owned(), 1, 0)));

        // Verify RC-17 set_a11y with aggregated descendant text + ARIA flags
        assert!(fh.a11y_updates.iter().any(|(role, flags, lbl, _val, tid)| {
            *role == AxRole::Button as u8
                && (*flags & BAKE_A11Y_CLICKABLE) != 0
                && (*flags & BAKE_A11Y_EXPANDED) != 0
                && (*flags & BAKE_A11Y_CHECKED) != 0
                && (*flags & BAKE_A11Y_MODAL) != 0
                && lbl == "Save Changes"
                && tid == "ok-btn"
        }));

        // Verify RC-17 set_focus callback
        doc.focus_node(btn, true);
        assert!(fh.focus_events.contains(&((*btn).view as usize, 1)));
        doc.focus_node(std::ptr::null_mut(), false);
        assert!(fh.focus_events.contains(&((*btn).view as usize, 0)));

        // Verify animationend fired via bake_doc_tick_motion -> on_motion_end
        bake_core::ffi::bake_doc_tick_motion(doc_ptr, 1000.0);
        assert!(fh.motion_ends.is_empty());
        bake_core::ffi::bake_doc_tick_motion(doc_ptr, 1150.0);
        assert_eq!(fh.motion_ends, vec![(true, "fadeOut".to_owned())]);
        // Subsequent commit does NOT restart already-completed finite animation
        doc.commit(390.0, 844.0);
        assert_eq!(bake_core::ffi::bake_doc_has_active_motion(doc_ptr), 0);
    }
}

unsafe extern "C" fn multiline_measure_text(
    _ctx: *mut c_void,
    _utf8: *const u8,
    len: usize,
    font_size: f32,
    _w: u16,
    max_lines: u8,
    max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    // Simulate a platform text backend (UIKit/CoreText) whose natural single-line height is
    // 18.0px for 15px font (font_size * 1.2), wrapping at max_w.
    let single_h = font_size * 1.2;
    let raw_w = (len as f32) * font_size * 0.6;
    if max_w.is_finite() && max_w > 0.0 && raw_w > max_w {
        let mut lines = (raw_w / max_w).ceil().max(1.0);
        if max_lines > 0 {
            lines = lines.min(max_lines as f32);
        }
        *out_w = max_w;
        *out_h = lines * single_h;
    } else {
        *out_w = raw_w;
        *out_h = single_h;
    }
}

#[test]
fn round2_a11y_env_line_height_overlays_root_bg_and_sticky() {
    let mut fh = FullHost::default();
    let mut cb = make_full_callbacks(&mut fh);
    cb.measure_text = Some(multiline_measure_text);
    let mut doc = Doc::new(cb, 9999 as *mut c_void);
    unsafe {
        let doc_ptr: *mut Doc = &mut *doc;
        doc.load_stylesheet(
            r#"
            :root {
              --safe-top: env(safe-area-inset-top);
              --safe-bottom: env(safe-area-inset-bottom);
            }
            body { background: #0f172a; color: #e2e8f0; }
            .chat { font-size: 15px; line-height: 20px; width: 90px; }
            .chat-clamped { font-size: 15px; line-height: 20px; width: 90px; -webkit-line-clamp: 2; }
            [popover] { display: none; }
            [popover]:popover-open { display: block; height: 80px; box-sizing: border-box; }
            dialog.styled::backdrop { background: rgba(10, 20, 30, 0.5); }
            .strip { display: flex; gap: 8px; overflow-x: auto; height: 72px; width: 358px; }
            .strip-label { position: sticky; left: 0; flex: 0 0 72px; height: 64px; }
            .cell { flex: 0 0 120px; height: 64px; }
            .card { height: 96px; width: 358px; transform: translateX(0px); }
            .card-toast { position: fixed; right: 8px; bottom: 8px; width: 150px; height: 28px; }
            "#,
        );
        bake_core::ffi::bake_doc_set_root_insets(doc_ptr, 62.0, 0.0, 34.0, 0.0);

        // 1. Wrapping <label><input type="radio"/><span>Medium</span></label>
        let lbl = doc.create_node(Tag::Label);
        let radio = doc.create_node(Tag::Input);
        doc.set_attr(radio, "type", Some("radio"));
        doc.set_attr(radio, "checked", Some("true"));
        let lbl_txt = doc.create_node(Tag::Span);
        doc.set_text(lbl_txt, "Medium");
        doc.insert_node(lbl, radio, std::ptr::null_mut());
        doc.insert_node(lbl, lbl_txt, std::ptr::null_mut());
        doc.insert_node(doc.root, lbl, std::ptr::null_mut());

        // Plain leaf <label> stays AxRole::Text
        let leaf_lbl = doc.create_node(Tag::Label);
        doc.set_text(leaf_lbl, "Standalone");
        doc.insert_node(doc.root, leaf_lbl, std::ptr::null_mut());

        // id fallback for test_id + img alt
        let photo = doc.create_node(Tag::Img);
        doc.set_attr(photo, "id", Some("expanded-photo"));
        doc.set_attr(photo, "alt", Some("The Lighthouse"));
        doc.insert_node(doc.root, photo, std::ptr::null_mut());

        // aria-label takes precedence over alt on img
        let photo2 = doc.create_node(Tag::Img);
        doc.set_attr(photo2, "aria-label", Some("Explicit Aria"));
        doc.set_attr(photo2, "alt", Some("Ignored Alt"));
        doc.insert_node(doc.root, photo2, std::ptr::null_mut());

        // 2. Exact line-height measurement (3 lines at 90px width -> 3 * 20 = 60px; clamped to 2 -> 40px)
        let chat = doc.create_node(Tag::P);
        doc.set_class_list(chat, "chat");
        // 30 chars * 15 * 0.6 = 270px / 90px = 3 lines exactly
        doc.set_text(chat, "123456789012345678901234567890");
        doc.insert_node(doc.root, chat, std::ptr::null_mut());

        let chat_clamped = doc.create_node(Tag::P);
        doc.set_class_list(chat_clamped, "chat-clamped");
        doc.set_text(chat_clamped, "123456789012345678901234567890");
        doc.insert_node(doc.root, chat_clamped, std::ptr::null_mut());

        // 3. Popover + Modals
        let pop = doc.create_node(Tag::Div);
        doc.set_attr(pop, "popover", Some("auto"));
        doc.insert_node(doc.root, pop, std::ptr::null_mut());

        let manual_pop = doc.create_node(Tag::Div);
        doc.set_attr(manual_pop, "popover", Some("manual"));
        doc.insert_node(doc.root, manual_pop, std::ptr::null_mut());

        let styled_dlg = doc.create_node(Tag::Dialog);
        doc.set_class_list(styled_dlg, "styled");
        doc.insert_node(doc.root, styled_dlg, std::ptr::null_mut());

        let plain_dlg = doc.create_node(Tag::Dialog);
        doc.insert_node(doc.root, plain_dlg, std::ptr::null_mut());

        // 4. tests/sticky: horizontal scroll strip + transformed card with fixed toast
        let strip = doc.create_node(Tag::Div);
        doc.set_class_list(strip, "strip");
        let strip_label = doc.create_node(Tag::Div);
        doc.set_class_list(strip_label, "strip-label");
        doc.insert_node(strip, strip_label, std::ptr::null_mut());
        for _ in 0..8 {
            let cell = doc.create_node(Tag::Div);
            doc.set_class_list(cell, "cell");
            doc.insert_node(strip, cell, std::ptr::null_mut());
        }
        doc.insert_node(doc.root, strip, std::ptr::null_mut());

        let card = doc.create_node(Tag::Div);
        doc.set_class_list(card, "card");
        let card_toast = doc.create_node(Tag::Div);
        doc.set_class_list(card_toast, "card-toast");
        doc.insert_node(card, card_toast, std::ptr::null_mut());
        doc.insert_node(doc.root, card, std::ptr::null_mut());

        doc.commit(390.0, 844.0);

        // Verify a11y fixes
        assert_eq!(AxRole::from_node(&*lbl), AxRole::Generic);
        assert_eq!((*lbl).applied.view_kind, Some(bake_core::tags::VIEW_KIND_VIEW));
        assert_eq!(AxRole::from_node(&*leaf_lbl), AxRole::Text);
        let radio_a11y = (*radio).applied.a11y.as_ref().expect("radio a11y");
        assert_eq!(radio_a11y.role, AxRole::Radio as u8);
        assert_eq!(radio_a11y.label, "Medium");
        let photo_a11y = (*photo).applied.a11y.as_ref().expect("photo a11y");
        assert_eq!(photo_a11y.role, AxRole::Image as u8);
        assert_eq!(photo_a11y.label, "The Lighthouse");
        assert_eq!(photo_a11y.test_id, "expanded-photo");
        let photo2_a11y = (*photo2).applied.a11y.as_ref().expect("photo2 a11y");
        assert_eq!(photo2_a11y.label, "Explicit Aria");

        // Verify env() substitution in computed_style_prop (both root & descendant)
        assert_eq!(doc.computed_style_prop(doc.root, "--safe-top"), "62px");
        assert_eq!(doc.computed_style_prop(chat, "--safe-bottom"), "34px");

        // Verify exact line-height measurement
        assert!(((*chat).applied.frame.unwrap().h - 60.0).abs() < 0.1);
        assert!(((*chat_clamped).applied.frame.unwrap().h - 40.0).abs() < 0.1);

        // Verify body background color propagation + C ABI
        assert_eq!(bake_core::ffi::bake_doc_root_bg_argb(doc_ptr), 0xff0f_172a);
        assert_eq!((*doc.root).computed.background_color, 0xff0f_172a);

        // Verify root scroll lock + overlay queries
        assert_eq!(bake_core::ffi::bake_doc_root_scroll_locked(doc_ptr), 0);
        assert_eq!(bake_core::ffi::bake_doc_overlay_backdrop_argb(doc_ptr), 0);
        assert!(bake_core::ffi::bake_doc_top_overlay_view(doc_ptr).is_null());

        // Open auto popover -> layout_dirty triggers re-layout to 80px height
        assert_eq!((*pop).applied.frame.unwrap().h, 0.0);
        doc.show_popover(pop, true);
        assert!(doc.layout_dirty());
        doc.commit(390.0, 844.0);
        assert!(
            ((*pop).applied.frame.unwrap().h - 80.0).abs() < 0.1,
            "pop frame={:?}, display={}",
            (*pop).applied.frame,
            (*pop).computed.display
        );
        assert_eq!(bake_core::ffi::bake_doc_top_overlay_view(doc_ptr), (*pop).view);
        assert_eq!(bake_core::ffi::bake_doc_root_scroll_locked(doc_ptr), 0);
        assert_eq!(bake_core::ffi::bake_doc_dismiss_top_overlay(doc_ptr), 1);
        doc.commit(390.0, 844.0);
        assert_eq!((*pop).applied.frame.unwrap().h, 0.0);

        // Manual popover is NOT dismissed by bake_doc_dismiss_top_overlay
        doc.show_popover(manual_pop, false);
        doc.commit(390.0, 844.0);
        assert_eq!(bake_core::ffi::bake_doc_dismiss_top_overlay(doc_ptr), 0);
        doc.hide_overlay(manual_pop);

        // A press light-dismisses an auto popover from outside it and outside the element that
        // showed it; inside either, it does not. A manual popover is never light-dismissed.
        doc.show_popover_from(pop, true, chat);
        doc.commit(390.0, 844.0);
        let target = |hit: *const bake_core::node::Node| bake_core::ffi::bake_doc_light_dismiss_target(doc_ptr, hit);
        assert!(target(pop).is_null(), "inside the popover");
        assert!(target(chat).is_null(), "on the element that showed it");
        assert_eq!(target(doc.root), pop, "outside both");
        assert_eq!(target(std::ptr::null()), pop, "on nothing");
        doc.hide_overlay(pop);
        doc.show_popover(manual_pop, false);
        assert!(target(doc.root).is_null(), "a manual popover");
        doc.hide_overlay(manual_pop);
        doc.commit(390.0, 844.0);

        // Modal with custom ::backdrop color + root scroll lock
        doc.show_modal(styled_dlg);
        doc.commit(390.0, 844.0);
        assert_eq!(bake_core::ffi::bake_doc_root_scroll_locked(doc_ptr), 1);
        assert_eq!(bake_core::ffi::bake_doc_overlay_backdrop_argb(doc_ptr), 0x800a_141e);
        assert_eq!(bake_core::ffi::bake_doc_top_overlay_view(doc_ptr), (*styled_dlg).view);
        doc.hide_overlay(styled_dlg);

        // Modal `<dialog>` without author ::backdrop rule resolves Chromium UA `dialog:modal::backdrop` (`rgba(0,0,0,0.1)` = 0x1A000000)
        doc.show_modal(plain_dlg);
        doc.commit(390.0, 844.0);
        assert_eq!(bake_core::ffi::bake_doc_overlay_backdrop_argb(doc_ptr), 0x1A00_0000);
        doc.hide_overlay(plain_dlg);
        assert_eq!(bake_core::ffi::bake_doc_root_scroll_locked(doc_ptr), 0);

        // Root overflow-y: hidden locks root scroll
        doc.set_style(doc.root, StyleKey::OverflowY, 1.0, UNIT_POINT);
        doc.commit(390.0, 844.0);
        assert_eq!(bake_core::ffi::bake_doc_root_scroll_locked(doc_ptr), 1);

        // Verify tests/sticky fixes:
        // 1. strip-label sticky limit_w spans scrollable content width (72 + 8*120 + 8*8 = 1096), not 358px!
        let strip_sc = (*strip_label).applied.sticky.expect("strip-label sticky");
        assert!(strip_sc.limit_w >= 1090.0, "strip limit_w={}", strip_sc.limit_w);
        assert_eq!(strip_sc.offset_for_scroll(500.0, 0.0, 358.0, 72.0), (500.0, 0.0));

        // 2. card with transform: translateX(0px) traps fixed card-toast inside card (bottom-right)
        //    and does NOT emit a viewport-fixed sticky constraint!
        let toast_frame = (*card_toast).applied.frame.unwrap();
        assert!((toast_frame.x - (358.0 - 150.0 - 8.0)).abs() < 0.5, "toast x={}", toast_frame.x);
        assert!((toast_frame.y - (96.0 - 28.0 - 8.0)).abs() < 0.5, "toast y={}", toast_frame.y);
        assert_eq!((*card_toast).applied.sticky, None);
    }
}

#[test]
fn responsive_image_auto_height_overrides_the_html_hint_when_width_is_constrained() {
    let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
    unsafe {
        doc.load_stylesheet("body { margin: 0 } img { display: block; max-width: 100% } .fluid { height: auto }");
        let img = doc.create_node(Tag::Img);
        doc.set_attr(img, "width", Some("120"));
        doc.set_attr(img, "height", Some("80"));
        doc.set_intrinsic_size(img, 120.0, 80.0);
        doc.insert_node(doc.root, img, std::ptr::null_mut());
        for (class, width, expected) in [
            ("", 90.0, (90.0, 80.0)),
            ("fluid", 90.0, (90.0, 60.0)),
            ("fluid", 180.0, (120.0, 80.0)),
            ("", 90.0, (90.0, 80.0)),
        ] {
            doc.set_class_list(img, class);
            doc.commit(width, 300.0);
            let frame = (*img).applied.frame.unwrap();
            assert_eq!((frame.w, frame.h), expected, "class={class}, viewport={width}");
        }
    }
}

#[test]
fn round3_grid_minmax_centered_dialog_inline_env_images_and_brand_min_content() {
    // 1. Grid `repeat(3, minmax(0, 1fr))` & `aspect-ratio: 1 / 1` (`e2e.screens` The Lighthouse)
    {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        unsafe {
            doc.load_stylesheet(
                r#"
                body { margin: 0 }
                .gallery-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 2px; }
                .gallery-tile { display: block; padding: 0; border: 0; }
                .gallery-thumbnail { display: block; width: 100%; aspect-ratio: 1 / 1; object-fit: cover; }
                .mixed-grid { display: grid; grid-template-columns: 100px minmax(0, 1fr); gap: 10px; }
                "#,
            );
            let grid = doc.create_node(Tag::Div);
            doc.set_class_list(grid, "gallery-grid");
            let mut tiles = Vec::new();
            let mut imgs = Vec::new();
            for _ in 0..3 {
                let tile = doc.create_node(Tag::Button);
                doc.set_class_list(tile, "gallery-tile");
                let img = doc.create_node(Tag::Img);
                doc.set_class_list(img, "gallery-thumbnail");
                doc.set_intrinsic_size(img, 800.0, 533.0);
                doc.insert_node(tile, img, std::ptr::null_mut());
                doc.insert_node(grid, tile, std::ptr::null_mut());
                tiles.push(tile);
                imgs.push(img);
            }
            doc.insert_node(doc.root, grid, std::ptr::null_mut());

            let mixed = doc.create_node(Tag::Div);
            doc.set_class_list(mixed, "mixed-grid");
            let m0 = doc.create_node(Tag::Div);
            let m1 = doc.create_node(Tag::Div);
            doc.set_style(m0, StyleKey::Height, 20.0, UNIT_POINT);
            doc.set_style(m1, StyleKey::Height, 20.0, UNIT_POINT);
            doc.insert_node(mixed, m0, std::ptr::null_mut());
            doc.insert_node(mixed, m1, std::ptr::null_mut());
            doc.insert_node(doc.root, mixed, std::ptr::null_mut());

            doc.commit(393.0, 852.0);

            let expected_col = (393.0 - 4.0) / 3.0;
            for (idx, (&tile, &img)) in tiles.iter().zip(imgs.iter()).enumerate() {
                let tf = (*tile).applied.frame.expect("tile frame");
                let imf = (*img).applied.frame.expect("img frame");
                let expected_x = (idx as f32) * (expected_col + 2.0);
                assert!(
                    (tf.x - expected_x).abs() < 0.5 && (tf.w - expected_col).abs() < 0.5,
                    "tile {idx} frame={tf:?} expected x={expected_x} w={expected_col}"
                );
                assert!(
                    (imf.w - expected_col).abs() < 0.5 && (imf.h - expected_col).abs() < 0.5,
                    "img {idx} should be 1:1 square ({expected_col}x{expected_col}), got {imf:?}"
                );
            }
            let f0 = (*m0).applied.frame.unwrap();
            let f1 = (*m1).applied.frame.unwrap();
            assert!((f0.w - 100.0).abs() < 0.5 && (f1.w - 283.0).abs() < 0.5, "m0={f0:?} m1={f1:?}");
        }
    }

    // 2. Centered top-layer `[popover]` Dialog (`e2e.shadcn` & `e2e.ui-sdk-showcase`)
    {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        unsafe {
            doc.load_stylesheet(
                r#"
                .shifted { margin-top: 80px; margin-left: 20px; transform: translateX(0px); }
                .dlg {
                  box-sizing: border-box;
                  margin: auto;
                  width: calc(100% - 2rem);
                  max-width: 24rem;
                  padding: 16px;
                  border: 1px solid rgba(0, 0, 0, 0.1);
                  display: none;
                }
                .dlg:popover-open {
                  display: flex;
                  flex-direction: column;
                  gap: 16px;
                }
                .dlg-body { height: 180px; }
                .scrim { position: fixed; inset: 0; }
                .centered-fixed { position: fixed; inset: 0; margin: auto; width: 200px; }
                .centered-fixed-body { height: 100px; }
                "#,
            );
            let shifted = doc.create_node(Tag::Div);
            doc.set_class_list(shifted, "shifted");
            let dlg = doc.create_node(Tag::Div);
            doc.set_attr(dlg, "popover", Some("auto"));
            doc.set_class_list(dlg, "dlg");
            let body = doc.create_node(Tag::Div);
            doc.set_class_list(body, "dlg-body");
            doc.insert_node(dlg, body, std::ptr::null_mut());
            doc.insert_node(shifted, dlg, std::ptr::null_mut());
            doc.insert_node(doc.root, shifted, std::ptr::null_mut());

            let scrim = doc.create_node(Tag::Div);
            doc.set_class_list(scrim, "scrim");
            doc.insert_node(doc.root, scrim, std::ptr::null_mut());

            let cfix = doc.create_node(Tag::Div);
            doc.set_class_list(cfix, "centered-fixed");
            let cfix_body = doc.create_node(Tag::Div);
            doc.set_class_list(cfix_body, "centered-fixed-body");
            doc.insert_node(cfix, cfix_body, std::ptr::null_mut());
            doc.insert_node(doc.root, cfix, std::ptr::null_mut());

            doc.show_popover(dlg, true);
            doc.commit(393.0, 852.0);

            let rect = doc.node_rect(dlg);
            // w = calc(100% - 2rem) = 361; h = 180 + 32 padding + 2 border = 214
            assert!((rect.w - 361.0).abs() < 0.5, "dlg rect={rect:?}");
            assert!((rect.h - 214.0).abs() < 0.5, "dlg should fit content height (~214), got {rect:?}");
            assert!((rect.x - 16.0).abs() < 0.5, "dlg should center horizontally at x=16, got {rect:?}");
            assert!((rect.y - 319.0).abs() < 0.5, "dlg should center vertically at y=319, got {rect:?}");

            // Non-top-layer fixed scrim without margin:auto still fills full viewport
            let sf = (*scrim).applied.frame.unwrap();
            assert!((sf.w - 393.0).abs() < 0.5 && (sf.h - 852.0).abs() < 0.5, "scrim={sf:?}");

            // Non-top-layer fixed with inset:0 + margin:auto sizes to content and centers
            let cf = (*cfix).applied.frame.unwrap();
            assert!((cf.w - 200.0).abs() < 0.5 && (cf.h - 100.0).abs() < 0.5, "cfix={cf:?}");
            assert!((cf.x - 96.5).abs() < 0.5 && (cf.y - 376.0).abs() < 0.5, "cfix={cf:?}");
        }
    }

    // 3. Inline `attr("style")` `env(safe-area-inset-*)` + `calc(...)` & `set_root_insets` re-evaluation
    {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        unsafe {
            let box1 = doc.create_node(Tag::Div);
            doc.set_attr(box1, "style", Some("padding-top: env(safe-area-inset-top)"));
            let c1 = doc.create_node(Tag::Div);
            doc.set_style(c1, StyleKey::Height, 20.0, UNIT_POINT);
            doc.insert_node(box1, c1, std::ptr::null_mut());
            doc.insert_node(doc.root, box1, std::ptr::null_mut());

            let box2 = doc.create_node(Tag::Div);
            doc.set_attr(box2, "style", Some("padding-top: calc(env(safe-area-inset-top) + 8px)"));
            let c2 = doc.create_node(Tag::Div);
            doc.set_style(c2, StyleKey::Height, 20.0, UNIT_POINT);
            doc.insert_node(box2, c2, std::ptr::null_mut());
            doc.insert_node(doc.root, box2, std::ptr::null_mut());

            doc.commit(393.0, 852.0);
            assert!(((*c1).applied.frame.unwrap().y - 0.0).abs() < 0.1);
            assert!(((*c2).applied.frame.unwrap().y - 8.0).abs() < 0.1);

            doc.set_root_insets(59.0, 0.0, 34.0, 0.0);
            doc.commit(393.0, 852.0);
            assert!(((*c1).applied.frame.unwrap().y - 59.0).abs() < 0.1, "c1={:?}", (*c1).applied.frame);
            assert!(((*c2).applied.frame.unwrap().y - 67.0).abs() < 0.1, "c2={:?}", (*c2).applied.frame);

            doc.set_root_insets(20.0, 0.0, 10.0, 0.0);
            doc.commit(393.0, 852.0);
            assert!(((*c1).applied.frame.unwrap().y - 20.0).abs() < 0.1, "c1={:?}", (*c1).applied.frame);
            assert!(((*c2).applied.frame.unwrap().y - 28.0).abs() < 0.1, "c2={:?}", (*c2).applied.frame);
        }
    }

    // 4. `tests/images` CSS parsing with `@font-face`, `:root`, `\3c` comment, and `<main class="page img-demo">`
    {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        unsafe {
            doc.load_stylesheet(
                r#"
                @font-face {
                  font-family: "Geist";
                  src: url("fonts/Geist-Variable.ttf") format("truetype");
                  font-weight: 100 900;
                  font-style: normal;
                }
                :root {
                  --font-sans: "Geist", system-ui, sans-serif;
                  font-family: var(--font-sans);
                }
                /* The scoped \3c style> of tests/images (src/App.tsrx), as the React screen's stylesheet. */
                .page { display: flex; flex-direction: column; padding: 16px; }
                .img-demo { gap: 8px; }
                "#,
            );
            let main = doc.create_node(Tag::Main);
            doc.set_class_list(main, "page img-demo");
            let c1 = doc.create_node(Tag::Div);
            doc.set_style(c1, StyleKey::Height, 20.0, UNIT_POINT);
            let c2 = doc.create_node(Tag::Div);
            doc.set_style(c2, StyleKey::Height, 20.0, UNIT_POINT);
            doc.insert_node(main, c1, std::ptr::null_mut());
            doc.insert_node(main, c2, std::ptr::null_mut());
            doc.insert_node(doc.root, main, std::ptr::null_mut());

            doc.commit(393.0, 852.0);
            assert_eq!((*main).computed.display, DISPLAY_FLEX);
            assert_eq!((*main).computed.padding_top, bake_core::style::Dim::Point(16.0));
            assert_eq!((*main).computed.padding_left, bake_core::style::Dim::Point(16.0));
            assert_eq!((*main).computed.row_gap, Some(8.0));
            let f1 = (*c1).applied.frame.unwrap();
            let f2 = (*c2).applied.frame.unwrap();
            assert!((f1.x - 16.0).abs() < 0.1 && (f1.y - 16.0).abs() < 0.1, "f1={f1:?}");
            assert!((f2.y - 44.0).abs() < 0.1, "f2={f2:?} (16 pad + 20 h + 8 gap)");
        }
    }

    // 5. `examples/showcase` `.brand` ("BakeNative") keeps 1 line via MinContent word width
    //    even with a UIKit-style measure_text that clamps max_w == 0.0 to 0.0!
    {
        unsafe extern "C" fn uikit_like_measure(
            _ctx: *mut c_void,
            utf8: *const u8,
            len: usize,
            font_size: f32,
            _weight: u16,
            _max_lines: u8,
            max_w: f32,
            out_w: *mut f32,
            out_h: *mut f32,
        ) {
            let s = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap_or("");
            // Approximate UIKit 20px 800-weight width: ~10.8px per char => "BakeNative" = 108px
            let raw_w = (s.chars().count() as f32) * (font_size * 0.54);
            let line_h = (font_size * 1.2).ceil();
            if max_w.is_finite() && max_w >= 0.0 {
                if max_w == 0.0 {
                    // Matches BakeUIKitHost.swift: min(ceil(rect.width), limitW=0) == 0!
                    *out_w = 0.0;
                    *out_h = line_h;
                } else if raw_w > max_w {
                    let lines = (raw_w / max_w).ceil();
                    *out_w = max_w;
                    *out_h = lines * line_h;
                } else {
                    *out_w = raw_w;
                    *out_h = line_h;
                }
            } else {
                *out_w = raw_w;
                *out_h = line_h;
            }
        }

        let cb = HostCallbacks {
            measure_text: Some(uikit_like_measure),
            ..Default::default()
        };
        let mut doc = Doc::new(cb, std::ptr::null_mut());
        unsafe {
            doc.load_stylesheet(
                r#"
                .top { display: flex; align-items: center; gap: 8px; padding: 14px 16px 10px; }
                .brand { font-size: 20px; font-weight: 800; flex: 1; margin: 0; }
                .tabs { position: relative; display: flex; width: 220px; height: 34px; }
                .tab { position: relative; flex: 1; height: 34px; display: flex; align-items: center; justify-content: center; font-size: 14px; }
                .live { width: 34px; height: 34px; display: flex; align-items: center; justify-content: center; }
                .live-dot { width: 10px; height: 10px; }
                .shrinkable { font-size: 20px; font-weight: 800; flex: 1; min-width: 0; margin: 0; }
                "#,
            );
            let top = doc.create_node(Tag::Div);
            doc.set_class_list(top, "top");
            let brand = doc.create_node(Tag::P);
            doc.set_class_list(brand, "brand");
            doc.set_text(brand, "BakeNative");
            let tabs = doc.create_node(Tag::Div);
            doc.set_class_list(tabs, "tabs");
            let t1 = doc.create_node(Tag::Div);
            doc.set_class_list(t1, "tab");
            let t2 = doc.create_node(Tag::Div);
            doc.set_class_list(t2, "tab");
            doc.insert_node(tabs, t1, std::ptr::null_mut());
            doc.insert_node(tabs, t2, std::ptr::null_mut());
            let live = doc.create_node(Tag::Div);
            doc.set_class_list(live, "live");
            let dot = doc.create_node(Tag::Div);
            doc.set_class_list(dot, "live-dot");
            doc.insert_node(live, dot, std::ptr::null_mut());
            doc.insert_node(top, brand, std::ptr::null_mut());
            doc.insert_node(top, tabs, std::ptr::null_mut());
            doc.insert_node(top, live, std::ptr::null_mut());
            doc.insert_node(doc.root, top, std::ptr::null_mut());

            // Row with explicit `min-width: 0` must still allow shrinking below word width
            let top2 = doc.create_node(Tag::Div);
            doc.set_class_list(top2, "top");
            let brand2 = doc.create_node(Tag::P);
            doc.set_class_list(brand2, "shrinkable");
            doc.set_text(brand2, "BakeNative");
            let tabs2 = doc.create_node(Tag::Div);
            doc.set_class_list(tabs2, "tabs");
            let live2 = doc.create_node(Tag::Div);
            doc.set_class_list(live2, "live");
            doc.insert_node(top2, brand2, std::ptr::null_mut());
            doc.insert_node(top2, tabs2, std::ptr::null_mut());
            doc.insert_node(top2, live2, std::ptr::null_mut());
            doc.insert_node(doc.root, top2, std::ptr::null_mut());

            doc.commit(393.0, 852.0);

            let bf = (*brand).applied.frame.unwrap();
            let tf = (*tabs).applied.frame.unwrap();
            assert!(bf.w >= 107.5, "brand must fit 'BakeNative' (108px) without mid-word wrap, got {bf:?}");
            assert!((bf.h - 24.0).abs() < 0.5, "brand must stay on 1 line (24px), got {bf:?}");
            assert!(tf.w < 220.0 && tf.w > 190.0, "tabs should flex-shrink to make room, got {tf:?}");

            let bf2 = (*brand2).applied.frame.unwrap();
            let tf2 = (*tabs2).applied.frame.unwrap();
            assert!((tf2.w - 220.0).abs() < 0.5, "with min-width:0 on brand, tabs stays 220px, got {tf2:?}");
            assert!(bf2.w < 100.0, "with min-width:0, brand shrinks to remaining space, got {bf2:?}");
        }
    }
}

#[test]
fn touch_action_images_text_insets_and_view_lookup() {
    let mut fh = FullHost::default();
    let mut doc = Doc::new(make_full_callbacks(&mut fh), 9999 as *mut c_void);
    unsafe {
        doc.load_stylesheet(
            r#"
            .stage { width: 200px; height: 200px; touch-action: none; }
            .panx { width: 100px; height: 40px; touch-action: pan-x; }
            .hero-img { width: 120px; height: 80px; padding: 6px; border: 2px solid #000; object-position: left top; }
            .pill { padding: 2px 6px; border: 1px solid #16a34a; text-transform: uppercase; }
            .bg-box { width: 160px; height: 100px; background-image: url("photo.jpg"); background-size: 60% auto; background-position: right 8px bottom 4px; background-repeat: no-repeat; }
            "#,
        );

        let stage = doc.create_node(Tag::Div);
        doc.set_attr(stage, "id", Some("stage-1"));
        doc.set_class_list(stage, "stage");
        doc.insert_node(doc.root, stage, std::ptr::null_mut());

        let panx = doc.create_node(Tag::Div);
        doc.set_class_list(panx, "panx");
        doc.insert_node(doc.root, panx, std::ptr::null_mut());

        let img = doc.create_node(Tag::Img);
        doc.set_class_list(img, "hero-img");
        doc.set_image_source(img, "pic.png");
        doc.insert_node(doc.root, img, std::ptr::null_mut());

        let pill = doc.create_node(Tag::Span);
        doc.set_class_list(pill, "pill");
        doc.set_text(pill, "up");
        doc.insert_node(doc.root, pill, std::ptr::null_mut());

        let bg_box = doc.create_node(Tag::Div);
        doc.set_class_list(bg_box, "bg-box");
        doc.insert_node(doc.root, bg_box, std::ptr::null_mut());

        doc.commit(390.0, 844.0);

        assert_eq!((*stage).applied.handlers, Some(HANDLER_TOUCH_ACTION_NONE));
        assert_eq!((*panx).applied.handlers, Some(HANDLER_TOUCH_ACTION_PAN_X));

        let img_spec = (*img).applied.image_spec.as_ref().unwrap().1;
        assert_eq!(img_spec.object_fit, 2); // Tag::Img default fill
        assert!((img_spec.pos_x_pct - 0.0).abs() < 1e-4);
        assert!((img_spec.pos_y_pct - 0.0).abs() < 1e-4);
        assert!((img_spec.inset_top - 8.0).abs() < 0.01);
        assert!((img_spec.inset_left - 8.0).abs() < 0.01);

        let tm = (*pill).applied.text_meta.unwrap();
        assert!((tm.inset_top - 3.0).abs() < 0.01);
        assert!((tm.inset_left - 7.0).abs() < 0.01);
        assert_eq!(tm.text_transform, 1);

        let (_, bg_spec) = (*bg_box).applied.background_image.as_ref().unwrap();
        assert_eq!(bg_spec.size_mode, 0);
        assert_eq!(bg_spec.width_auto, 0);
        assert!((bg_spec.width_pct - 0.6).abs() < 1e-4);
        assert_eq!(bg_spec.height_auto, 1);
        assert!((bg_spec.pos_x_pct - 1.0).abs() < 1e-4);
        assert!((bg_spec.pos_x_px + 8.0).abs() < 1e-4);

        assert_eq!(doc.view_by_id("stage-1"), (*stage).view);
        assert!(doc.view_by_id("missing").is_null());

        let before_scroll = doc.node_rect(pill);
        doc.set_scroll_offset(doc.root, 0.0, 50.0);
        let after_scroll = doc.node_rect(pill);
        assert!((after_scroll.y - (before_scroll.y - 50.0)).abs() < 0.01);
    }
}

#[test]
fn anchor_container_children_and_scrolled_fixed_hit_test() {
    let mut fh = FullHost::default();
    let mut doc = Doc::new(make_full_callbacks(&mut fh), 9999 as *mut c_void);
    unsafe {
        doc.load_stylesheet(
            r#"
            .link { display: block; padding: 16px; border: 1px solid #d4d4d8; }
            .link-title { display: block; font-size: 15px; font-weight: 600; }
            .link-body { display: block; font-size: 13px; margin-top: 4px; }
            .page { display: flex; flex-direction: column; min-height: 1500px; }
            .fixed-cta { position: fixed; left: 20px; bottom: 24px; width: 140px; height: 40px; }
            .flow-item { height: 200px; }
            "#,
        );

        let page = doc.create_node(Tag::Main);
        doc.set_class_list(page, "page");

        // <a class="link"><span class="link-title">Quick start</span><span class="link-body">Body copy</span></a>
        let link = doc.create_node(Tag::A);
        doc.set_class_list(link, "link");
        let title = doc.create_node(Tag::Span);
        doc.set_class_list(title, "link-title");
        doc.set_text(title, "Quick start");
        let body = doc.create_node(Tag::Span);
        doc.set_class_list(body, "link-body");
        doc.set_text(body, "Scaffold an app and mount a component.");
        doc.insert_node(link, title, std::ptr::null_mut());
        doc.insert_node(link, body, std::ptr::null_mut());
        doc.insert_node(page, link, std::ptr::null_mut());

        // Fixed button nested inside <main> while doc.root scrolls
        let flow = doc.create_node(Tag::Div);
        doc.set_class_list(flow, "flow-item");
        doc.insert_node(page, flow, std::ptr::null_mut());

        let fixed_btn = doc.create_node(Tag::Button);
        doc.set_class_list(fixed_btn, "fixed-cta");
        doc.insert_node(page, fixed_btn, std::ptr::null_mut());

        doc.insert_node(doc.root, page, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        assert_eq!((*link).applied.view_kind, Some(bake_core::tags::VIEW_KIND_VIEW));
        assert_eq!(AxRole::from_node(&*link), AxRole::Link);

        let lf = (*link).applied.frame.expect("link frame");
        let tf = (*title).applied.frame.expect("title frame");
        let bf = (*body).applied.frame.expect("body frame");
        assert!(tf.w > 40.0 && tf.h > 10.0, "link-title should have non-zero frame, got {tf:?}");
        assert!(bf.w > 40.0 && bf.h > 10.0, "link-body should have non-zero frame, got {bf:?}");
        assert!(lf.h >= tf.h + bf.h + 32.0, "link container should wrap child heights, got lf={lf:?} tf={tf:?} bf={bf:?}");

        // Viewport-fixed button hit-tests at fixed screen coords even when doc.root is scrolled down
        let btn_rect = doc.node_rect(fixed_btn);
        assert_eq!(doc.hit_test(btn_rect.x + 20.0, btn_rect.y + 20.0), fixed_btn);
        doc.set_scroll_offset(doc.root, 0.0, 420.0);
        let btn_rect_scrolled = doc.node_rect(fixed_btn);
        assert!((btn_rect_scrolled.y - btn_rect.y).abs() < 0.01);
        assert_eq!(
            doc.hit_test(btn_rect_scrolled.x + 20.0, btn_rect_scrolled.y + 20.0),
            fixed_btn,
            "position: fixed button must stay hit-testable at fixed viewport coords when root scrolls"
        );
    }
}

/// A scrolled box's children are reported where it shows them: their a11y frames move by its
/// scroll offset, as their client rects (and Chromium's AX bounds) do.
#[test]
fn a11y_frames_inside_a_scrolled_box_follow_its_scroll_offset_and_its_scroll_size() {
    let mut fh = FullHost::default();
    let mut doc = Doc::new(make_full_callbacks(&mut fh), 9999 as *mut c_void);
    unsafe {
        doc.load_stylesheet(
            r#"
            body { margin: 0 }
            .scroller { margin-top: 30px; height: 100px; overflow-y: auto; }
            .item { display: block; height: 50px; }
            "#,
        );
        let scroller = doc.create_node(Tag::Div);
        doc.set_class_list(scroller, "scroller");
        let mut items = Vec::new();
        for i in 0..6 {
            let item = doc.create_node(Tag::Button);
            doc.set_class_list(item, "item");
            doc.set_text(item, &format!("Item {i}"));
            doc.insert_node(scroller, item, std::ptr::null_mut());
            items.push(item);
        }
        doc.insert_node(doc.root, scroller, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        fn find(s: &bake_core::a11y::AxNodeSnapshot, label: &str) -> Option<bake_core::style::Frame> {
            if s.label == label {
                return Some(s.frame);
            }
            s.children.iter().find_map(|c| find(c, label))
        }
        // scrollWidth / scrollHeight (CSSOM View) and the reachable range: 6 x 50px in 100px.
        assert_eq!(doc.node_scroll_metrics(scroller), ((390.0, 300.0), (0.0, 200.0)));
        // A box with nothing past it: its client size (a button's 2px UA borders are not in it).
        // The button is as wide as its content (a block-level button fits its content).
        let border_box = doc.node_rect(items[0]);
        assert_eq!(doc.node_scroll_metrics(items[0]), ((border_box.w - 4.0, 46.0), (0.0, 0.0)));
        let before = find(&doc.a11y_snapshot().unwrap(), "Item 3").expect("item 3");
        assert_eq!(before.y, 30.0 + 150.0);
        doc.set_scroll_offset(scroller, 0.0, 120.0);
        let after = find(&doc.a11y_snapshot().unwrap(), "Item 3").expect("item 3");
        assert_eq!(after.y, 30.0 + 150.0 - 120.0, "the frame moves with the box's scroll");
        assert_eq!(after.y, doc.node_rect(items[3]).y, "as its client rect does");
        // The page's own scroll is the hosts' (frames stay in page coordinates).
        doc.set_scroll_offset(doc.root, 0.0, 10.0);
        let paged = find(&doc.a11y_snapshot().unwrap(), "Item 3").expect("item 3");
        assert_eq!(paged.y, after.y);
    }
}

#[test]
fn duplicate_stylesheet_load_is_noop() {
    let mut fh = FullHost::default();
    let mut doc = Doc::new(make_full_callbacks(&mut fh), 9999 as *mut c_void);
    unsafe {
        let scoped = ".card.tsrx-abc { padding: 12px; background: #112233; }";
        let combined = format!("body {{ margin: 0; }}\n{scoped}\n");
        doc.load_stylesheet(&combined);
        let box_node = doc.create_node(Tag::Div);
        doc.set_class_list(box_node, "card tsrx-abc");
        doc.insert_node(doc.root, box_node, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        assert_eq!((*box_node).dirty, 0);

        // Re-loading a scoped sheet already embedded in the baked stylesheet must not dirty nodes.
        doc.load_stylesheet(scoped);
        assert_eq!((*box_node).dirty, 0, "duplicate scoped stylesheet should not mark nodes dirty");

        // Loading a genuinely new stylesheet must still dirty nodes and apply.
        doc.load_stylesheet(".card.tsrx-abc { padding: 20px; }");
        assert_ne!((*box_node).dirty, 0, "new stylesheet should mark nodes dirty");
    }
}

#[test]
fn letter_spacing_measurement_and_layout_dump_json() {
    let mut fh = FullHost::default();
    let mut cb = make_full_callbacks(&mut fh);
    cb.measure_text = Some(multiline_measure_text);
    let mut doc = Doc::new(cb, 9999 as *mut c_void);
    unsafe {
        doc.set_environment(true, 2.0, false, "en-US");
        doc.load_stylesheet(
            r#"
            .hud-label { font-size: 10px; letter-spacing: 1px; font-weight: 700; color: #94a3b8; }
            .plain-label { font-size: 10px; font-weight: 700; color: #94a3b8; }
            .hidden { display: none; }
            .card { display: flex; flex-direction: column; align-items: flex-start; background-color: #1e293b; width: 200px; padding: 8px; }
            "#,
        );

        let card = doc.create_node(Tag::Div);
        doc.set_class_list(card, "card");

        // `display: none` sibling at DOM index 0 must still advance DOM child indices so `hud` is at `0/1`
        let hidden = doc.create_node(Tag::Div);
        doc.set_class_list(hidden, "hidden");
        doc.insert_node(card, hidden, std::ptr::null_mut());

        let hud = doc.create_node(Tag::Span);
        doc.set_class_list(hud, "hud-label");
        doc.set_text(hud, "VIEWS / FRAME");
        doc.insert_node(card, hud, std::ptr::null_mut());

        let plain = doc.create_node(Tag::Span);
        doc.set_class_list(plain, "plain-label");
        doc.set_text(plain, "VIEWS / FRAME");
        doc.insert_node(card, plain, std::ptr::null_mut());

        doc.insert_node(doc.root, card, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        let hud_f = (*hud).applied.frame.expect("hud frame");
        let plain_f = (*plain).applied.frame.expect("plain frame");
        // "VIEWS / FRAME" has 13 chars -> 13 * 1px = +13px wider with letter-spacing: 1px
        assert!(
            (hud_f.w - (plain_f.w + 13.0)).abs() < 0.25,
            "expected letter-spaced width (~{}), got hud={} plain={}",
            plain_f.w + 13.0,
            hud_f.w,
            plain_f.w
        );
        assert!(
            (hud_f.h - plain_f.h).abs() < 0.25,
            "letter-spaced label must stay single-line, got hud_h={} plain_h={}",
            hud_f.h,
            plain_f.h
        );

        let doc_ptr: *mut Doc = &mut *doc;
        let c_json = bake_core::ffi::bake_doc_layout_dump_json(doc_ptr);
        assert!(!c_json.is_null());
        let json_str = std::ffi::CStr::from_ptr(c_json).to_str().unwrap().to_owned();
        bake_core::ffi::bake_core_string_free(c_json);

        assert!(json_str.contains(r#""scheme":"dark""#), "expected dark scheme in dump: {json_str}");
        assert!(json_str.contains(r#""scale":2"#), "expected scale 2 in dump: {json_str}");
        assert!(json_str.contains(r#""path":"0""#), "expected card at path 0: {json_str}");
        assert!(json_str.contains(r#""path":"0/1""#), "expected hud at path 0/1 after display:none sibling: {json_str}");
        assert!(json_str.contains(r#""path":"0/2""#), "expected plain at path 0/2: {json_str}");
        assert!(json_str.contains(r#""text":"VIEWS / FRAME""#), "expected label text in dump: {json_str}");
        assert!(json_str.contains(r##""background":"#1e293bff""##), "expected card bg hex rgba in dump: {json_str}");
        assert!(json_str.contains(r##""color":"#94a3b8ff""##), "expected text color hex rgba in dump: {json_str}");
    }
}

#[test]
fn issue_235_modal_pseudo_viewport_safe_area_sheets_and_inert_hit_test() {
    let mut rec = RecordingHost::default();
    let host = make_callbacks(&mut rec);
    let mut doc = Doc::new(host, 1 as *mut c_void);
    let doc_ptr: *mut Doc = &mut *doc;

    unsafe {
        doc.load_stylesheet(
            r#"
            .page-box { width: 100vw; height: 100dvh; padding-top: env(safe-area-inset-top); box-sizing: border-box; }
            .page-btn { position: fixed; left: 10px; top: 10px; width: 80px; height: 40px; }
            .full-modal:modal {
                width: 100vw;
                height: 100dvh;
                max-width: none;
                max-height: none;
                margin: 0;
                padding: 0;
                border: 0;
                box-sizing: border-box;
            }
            .stretch-modal:modal {
                inset: 0;
                margin: 0;
                width: auto;
                height: auto;
                max-width: none;
                max-height: none;
                padding: 0;
                border: 0;
                box-sizing: border-box;
            }
            .modal-hdr {
                padding-top: env(safe-area-inset-top);
                height: 44px;
                box-sizing: content-box;
            }
            .modal-btn {
                width: 120px;
                height: 40px;
            }
            "#,
        );

        let page_box = doc.create_node(Tag::Div);
        doc.set_class_list(page_box, "page-box");
        doc.insert_node(doc.root, page_box, std::ptr::null_mut());

        let page_btn = doc.create_node(Tag::Button);
        doc.set_class_list(page_btn, "page-btn");
        doc.insert_node(doc.root, page_btn, std::ptr::null_mut());

        // 1. `<dialog open>` sheet vs `show_modal()` top-layer
        let sheet_dlg = doc.create_node(Tag::Dialog);
        doc.set_class_list(sheet_dlg, "full-modal");
        doc.set_attr(sheet_dlg, "open", Some(""));
        let modal_hdr = doc.create_node(Tag::Div);
        doc.set_class_list(modal_hdr, "modal-hdr");
        let modal_btn = doc.create_node(Tag::Button);
        doc.set_class_list(modal_btn, "modal-btn");
        doc.insert_node(sheet_dlg, modal_hdr, std::ptr::null_mut());
        doc.insert_node(sheet_dlg, modal_btn, std::ptr::null_mut());
        doc.insert_node(doc.root, sheet_dlg, std::ptr::null_mut());

        // Page viewport is 390x700 with page safe insets = 0 (e.g., chrome-inset page area)
        doc.set_root_insets(0.0, 0.0, 0.0, 0.0);
        doc.commit(390.0, 700.0);

        // Before show_modal: `<dialog open>` is detected as an open sheet, NOT a modal
        assert!(!doc.has_modal());
        assert_eq!(bake_core::ffi::bake_doc_has_modal(doc_ptr), 0);
        assert!(doc.top_modal_view().is_null());
        assert_eq!(bake_core::ffi::bake_doc_top_overlay_is_modal(doc_ptr), 0);
        assert_eq!(doc.open_sheet_view(), (*sheet_dlg).view);
        assert_eq!(bake_core::ffi::bake_doc_open_sheet_view(doc_ptr), (*sheet_dlg).view);
        assert!(!(*sheet_dlg).element_state.contains(bake_css::ElementState::MODAL));
        assert!(!(*sheet_dlg).element_state.contains(bake_css::ElementState::POPOVER_OPEN));

        // 2. Open modal with full-window modal viewport (390x844) & window safe insets (top=59, bottom=34)
        bake_core::ffi::bake_doc_set_modal_viewport(doc_ptr, 390.0, 844.0, 59.0, 0.0, 34.0, 0.0);
        doc.show_modal(sheet_dlg);
        assert!((*sheet_dlg).element_state.contains(bake_css::ElementState::MODAL));
        assert!(!(*sheet_dlg).element_state.contains(bake_css::ElementState::POPOVER_OPEN));
        doc.commit(390.0, 700.0);

        // Once :modal, open_sheet_view() returns null and modal queries report sheet_dlg
        assert!(doc.has_modal());
        assert_eq!(bake_core::ffi::bake_doc_has_modal(doc_ptr), 1);
        assert_eq!(doc.top_modal_view(), (*sheet_dlg).view);
        assert_eq!(bake_core::ffi::bake_doc_top_modal_view(doc_ptr), (*sheet_dlg).view);
        assert!(doc.top_overlay_is_modal());
        assert_eq!(bake_core::ffi::bake_doc_top_overlay_is_modal(doc_ptr), 1);
        assert!(doc.open_sheet_view().is_null());
        assert!(bake_core::ffi::bake_doc_open_sheet_view(doc_ptr).is_null());
        assert_eq!(bake_core::ffi::bake_doc_overlay_backdrop_argb(doc_ptr), 0x1A00_0000);

        // Modal fills 390x844 (100vw x 100dvh against modal_viewport) and hdr gets env(safe-area-inset-top)=59px
        let modal_f = (*sheet_dlg).applied.frame.expect("modal frame");
        assert!((modal_f.w - 390.0).abs() < 0.5 && (modal_f.h - 844.0).abs() < 0.5, "modal_f={modal_f:?}");
        let hdr_f = (*modal_hdr).applied.frame.expect("modal_hdr frame");
        assert!((hdr_f.h - (44.0 + 59.0)).abs() < 0.5, "modal_hdr should include 59px safe-area top inset: {hdr_f:?}");

        // Window safe-area changes can arrive without a resize. Replaying them must be idle.
        bake_core::ffi::bake_doc_set_modal_viewport(doc_ptr, 390.0, 844.0, 47.0, 0.0, 34.0, 0.0);
        doc.commit(390.0, 700.0);
        assert!(((*modal_hdr).applied.frame.unwrap().h - (44.0 + 47.0)).abs() < 0.5);
        bake_core::ffi::bake_doc_set_modal_viewport(doc_ptr, 390.0, 844.0, 47.0, 0.0, 34.0, 0.0);
        assert_eq!(doc.commit(390.0, 700.0).nodes_visited, 0);

        // Page node behind modal keeps page viewport (390x700) and page safe-area (0px)!
        let page_f = (*page_box).applied.frame.expect("page_box frame");
        assert!((page_f.w - 390.0).abs() < 0.5 && (page_f.h - 700.0).abs() < 0.5, "page_f={page_f:?}");
        assert_eq!((*page_box).computed.padding_top, bake_core::style::Dim::Point(0.0));

        // 3. Inert hit-testing: hitting modal_btn inside modal returns modal_btn; hitting page_btn coords returns modal (NOT page_btn)
        let btn_rect = doc.node_rect(modal_btn);
        assert_eq!(doc.hit_test(btn_rect.x + 10.0, btn_rect.y + 10.0), modal_btn);
        assert_eq!(doc.hit_test(20.0, 20.0), modal_hdr); // page_btn is at (10,10..90,50), covered by modal_hdr inside modal

        // 4. Popover stacked on top of modal: has_modal=true, top_modal_view=sheet_dlg, top_overlay_is_modal=false
        let pop = doc.create_node(Tag::Div);
        doc.set_attr(pop, "popover", Some("auto"));
        doc.insert_node(doc.root, pop, std::ptr::null_mut());
        doc.show_popover(pop, true);
        doc.commit(390.0, 700.0);
        assert!(doc.has_modal());
        assert_eq!(doc.top_modal_view(), (*sheet_dlg).view);
        assert!(!doc.top_overlay_is_modal());
        doc.hide_overlay(pop);

        // 5. Full-screen modal via `inset: 0; margin: 0; width: auto; height: auto` stretches to 390x844 (not clamped to fit-content)
        let stretch_dlg = doc.create_node(Tag::Dialog);
        doc.set_class_list(stretch_dlg, "stretch-modal");
        let small_child = doc.create_node(Tag::Div);
        doc.set_style(small_child, StyleKey::Width, 100.0, UNIT_POINT);
        doc.set_style(small_child, StyleKey::Height, 50.0, UNIT_POINT);
        doc.insert_node(stretch_dlg, small_child, std::ptr::null_mut());
        doc.insert_node(doc.root, stretch_dlg, std::ptr::null_mut());
        doc.show_modal(stretch_dlg);
        doc.commit(390.0, 700.0);
        let stretch_f = (*stretch_dlg).applied.frame.expect("stretch_dlg frame");
        assert!(
            (stretch_f.w - 390.0).abs() < 0.5 && (stretch_f.h - 844.0).abs() < 0.5,
            "inset:0 margin:0 width/height:auto modal must stretch full modal viewport: {stretch_f:?}"
        );

        // 6. Smaller centered modal still blocks hits on page_btn behind it (inert background)
        doc.hide_overlay(stretch_dlg);
        doc.hide_overlay(sheet_dlg);
        assert!(!(*sheet_dlg).element_state.contains(bake_css::ElementState::MODAL));
        let centered_dlg = doc.create_node(Tag::Dialog);
        let inner_box = doc.create_node(Tag::Div);
        doc.set_style(inner_box, StyleKey::Width, 120.0, UNIT_POINT);
        doc.set_style(inner_box, StyleKey::Height, 80.0, UNIT_POINT);
        doc.insert_node(centered_dlg, inner_box, std::ptr::null_mut());
        doc.insert_node(doc.root, centered_dlg, std::ptr::null_mut());
        doc.show_modal(centered_dlg);
        doc.commit(390.0, 700.0);
        // Click at (20, 20) over page_btn (outside centered_dlg): MUST hit centered_dlg, NEVER page_btn!
        assert_eq!(doc.hit_test(20.0, 20.0), centered_dlg);
        // Request close clears MODAL state
        let act = doc.request_close();
        assert!(matches!(act, CloseAction::DismissNode { node, .. } if node == centered_dlg));
        assert!(!(*centered_dlg).element_state.contains(bake_css::ElementState::MODAL));

        // 7. clear_modal_viewport reverts modal sizing back to page viewport (390x700) & page safe insets (0px)
        doc.show_modal(sheet_dlg);
        bake_core::ffi::bake_doc_clear_modal_viewport(doc_ptr);
        doc.commit(390.0, 700.0);
        let modal_f2 = (*sheet_dlg).applied.frame.expect("modal frame after clear");
        assert!((modal_f2.w - 390.0).abs() < 0.5 && (modal_f2.h - 700.0).abs() < 0.5, "modal_f2={modal_f2:?}");
        let hdr_f2 = (*modal_hdr).applied.frame.expect("modal_hdr frame after clear");
        assert!((hdr_f2.h - 44.0).abs() < 0.5, "modal_hdr should revert to 0px safe-area top inset: {hdr_f2:?}");

        // 8. RN Tag::Modal draws no backdrop (React Native and the web build draw none)
        let mut rn_doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        let rn_modal = rn_doc.create_node(Tag::Modal);
        rn_doc.insert_node(rn_doc.root, rn_modal, std::ptr::null_mut());
        rn_doc.show_modal(rn_modal);
        rn_doc.commit(390.0, 844.0);
        assert_eq!(rn_doc.overlay_backdrop_argb(), 0);
    }
}

#[test]
fn post_layout_percent_translate_and_enter_animation_restore() {
    let mut rec = RecordingHost::default();
    let mut doc = Doc::new(make_callbacks(&mut rec), 9999 as *mut c_void);

    unsafe {
        doc.load_stylesheet(
            r#"
            @keyframes dialogEnter {
              from { opacity: 0; transform: translate(0px, 12px) scale(0.95); }
              to { opacity: 0.5; transform: translate(20px, 40px) scale(0.8); }
            }
            .dlg-content {
              position: fixed;
              top: 50%;
              left: 50%;
              width: 100%;
              max-width: calc(100% - 32px);
              height: auto;
              translate: -50% -50%;
              opacity: 1;
              transition: transform 200ms linear;
            }
            .dlg-content.accent {
              background-color: #112233;
            }
            .dlg-content.entering {
              animation: dialogEnter 100ms linear 1;
            }
            .dlg-body {
              height: 200px;
            }
            .dlg-body.tall {
              height: 260px;
            }
            "#,
        );

        let dlg = doc.create_node(Tag::Div);
        doc.set_class_list(dlg, "dlg-content");
        let body = doc.create_node(Tag::Div);
        doc.set_class_list(body, "dlg-body");
        doc.insert_node(dlg, body, std::ptr::null_mut());
        doc.insert_node(doc.root, dlg, std::ptr::null_mut());

        // 1. Initial commit (400x800): width = 400 - 32 = 368, height = 200 (auto)
        doc.commit(400.0, 800.0);
        let f1 = (*dlg).applied.frame.expect("dlg frame");
        assert!((f1.w - 368.0).abs() < 0.5, "f1={f1:?}");
        assert!((f1.h - 200.0).abs() < 0.5, "f1={f1:?}");
        assert!(
            ((*dlg).computed.transform.tx - (-f1.w / 2.0)).abs() < 0.25,
            "initial tx={} expected {}",
            (*dlg).computed.transform.tx,
            -f1.w / 2.0
        );
        assert!(
            ((*dlg).computed.transform.ty - (-f1.h / 2.0)).abs() < 0.25,
            "initial ty={} expected {}",
            (*dlg).computed.transform.ty,
            -f1.h / 2.0
        );
        let emitted1 = rec.last_transform.expect("set_transform emitted");
        assert!((emitted1.tx - (-184.0)).abs() < 0.25 && (emitted1.ty - (-100.0)).abs() < 0.25);
        // Centered rect & hit-testing match visual position (left=16, top=300, 368x200)
        let r1 = doc.node_rect(dlg);
        assert!((r1.x - 16.0).abs() < 0.5 && (r1.y - 300.0).abs() < 0.5, "r1={r1:?}");
        assert_eq!(doc.hit_test(200.0, 400.0), body);

        // 2. Unrelated restyle on `.dlg-content` must NOT trigger a bogus transform transition
        doc.set_class_list(dlg, "dlg-content accent");
        doc.commit(400.0, 800.0);
        assert!(
            !doc.motion.is_transform_animated(dlg),
            "unrelated restyle must not start transform transition"
        );
        assert!(((*dlg).computed.transform.tx - (-184.0)).abs() < 0.25);
        assert!(((*dlg).computed.transform.ty - (-100.0)).abs() < 0.25);

        // 3. Content-height restyle (`height: auto` grows 200 -> 260) updates ty -> -130
        let calls_before_restyle = rec.transform_calls;
        doc.set_class_list(body, "dlg-body tall");
        doc.commit(400.0, 800.0);
        let f2 = (*dlg).applied.frame.expect("dlg frame after restyle");
        assert!((f2.w - 368.0).abs() < 0.5 && (f2.h - 260.0).abs() < 0.5, "f2={f2:?}");
        assert!(((*dlg).computed.transform.tx - (-f2.w / 2.0)).abs() < 0.25);
        assert!(((*dlg).computed.transform.ty - (-f2.h / 2.0)).abs() < 0.25);
        assert!(rec.transform_calls > calls_before_restyle);

        // 4. Viewport resize (layout-only change, no restyle on dlg): 600x900 -> w=568, h=260
        let calls_before_resize = rec.transform_calls;
        doc.commit(600.0, 900.0);
        let f3 = (*dlg).applied.frame.expect("dlg frame after resize");
        assert!((f3.w - 568.0).abs() < 0.5 && (f3.h - 260.0).abs() < 0.5, "f3={f3:?}");
        assert!(
            ((*dlg).computed.transform.tx - (-f3.w / 2.0)).abs() < 0.25,
            "resize tx={} expected {}",
            (*dlg).computed.transform.tx,
            -f3.w / 2.0
        );
        assert!(
            ((*dlg).computed.transform.ty - (-f3.h / 2.0)).abs() < 0.25,
            "resize ty={} expected {}",
            (*dlg).computed.transform.ty,
            -f3.h / 2.0
        );
        assert!(
            rec.transform_calls > calls_before_resize,
            "viewport resize must re-emit set_transform"
        );
        let emitted3 = rec.last_transform.expect("resize set_transform");
        assert!((emitted3.tx - (-284.0)).abs() < 0.25 && (emitted3.ty - (-130.0)).abs() < 0.25);

        // 5. Finite `@keyframes` with `fill: none` restores resolved percent translate + opacity on completion
        doc.set_class_list(dlg, "dlg-content accent entering");
        doc.commit(600.0, 900.0);
        assert!(doc.motion.is_transform_animated(dlg));
        doc.tick_motion_and_flush(1000.0); // t=0: opacity=0, translate(-50%,-50%) composed with translate(0,12) scale(0.95)
        assert!((*dlg).computed.opacity < 0.05);
        assert!(
            ((*dlg).computed.transform.ty - (-130.0 + 12.0)).abs() < 0.5
                && ((*dlg).computed.transform.a - 0.95).abs() < 0.02,
            "unexpected t=0 transform: {:?}",
            (*dlg).computed.transform
        );
        // Complete at 1150ms (> 100ms duration): must restore translate(-284, -130) scale(1) & opacity=1.0
        // (NOT the `to` keyframe's opacity=0.5 / translate(+20,+40) / scale(0.8)!)
        doc.tick_motion_and_flush(1150.0);
        assert!(!doc.motion.is_transform_animated(dlg));
        assert!(
            ((*dlg).computed.opacity - 1.0).abs() < 0.01,
            "expected opacity restored to 1.0, got {}",
            (*dlg).computed.opacity
        );
        assert!(
            ((*dlg).computed.transform.tx - (-284.0)).abs() < 0.25
                && ((*dlg).computed.transform.ty - (-130.0)).abs() < 0.25
                && ((*dlg).computed.transform.a - 1.0).abs() < 0.01,
            "expected transform restored to translate(-284, -130), got {:?}",
            (*dlg).computed.transform
        );
        let emitted_after = rec.last_transform.expect("restored set_transform");
        assert!(
            (emitted_after.tx - (-284.0)).abs() < 0.25
                && (emitted_after.ty - (-130.0)).abs() < 0.25
        );
        let vis_after = rec.last_visual.expect("restored set_visual");
        assert!((vis_after.opacity - 1.0).abs() < 0.01);
    }
}

#[test]
fn button_inside_flex_container_vertically_centers_text() {
    let mut rec = RecordingHost::default();
    let mut doc = Doc::new(make_callbacks(&mut rec), 9999 as *mut c_void);
    unsafe {
        doc.load_stylesheet(
            r#"
            .col {
              display: flex;
              flex-direction: column;
              width: 320px;
            }
            .cta {
              height: 44px;
              padding: 0 14px;
              border: 0;
              font-size: 16px;
            }
            "#,
        );

        let col = doc.create_node(Tag::Div);
        doc.set_class_list(col, "col");
        let btn = doc.create_node(Tag::Button);
        doc.set_class_list(btn, "cta");
        let lbl = doc.create_node(Tag::Span);
        doc.set_text(lbl, "Continue");
        doc.insert_node(btn, lbl, std::ptr::null_mut());
        doc.insert_node(col, btn, std::ptr::null_mut());
        doc.insert_node(doc.root, col, std::ptr::null_mut());

        doc.commit(390.0, 844.0);

        assert_eq!((*btn).computed.display, DISPLAY_FLEX);
        assert_eq!((*btn).computed.align_items, 3);
        assert_eq!((*btn).computed.justify_content, 2);

        let btn_frame = (*btn).applied.frame.expect("button frame");
        let text_frame = (*lbl).applied.frame.expect("button label frame");
        assert!((btn_frame.h - 44.0).abs() < 0.5, "btn_frame={btn_frame:?}");
        let expected_y = (btn_frame.h - text_frame.h) * 0.5;
        assert!(
            (text_frame.y - expected_y).abs() < 1.0,
            "expected button text centered vertically at y≈{expected_y}, got text_frame={text_frame:?} in btn_frame={btn_frame:?}"
        );
        let expected_x = (btn_frame.w - text_frame.w) * 0.5;
        assert!(
            (text_frame.x - expected_x).abs() < 1.0,
            "expected button text centered horizontally at x≈{expected_x}, got text_frame={text_frame:?} in btn_frame={btn_frame:?}"
        );
    }
}

#[test]
fn button_inside_flex_container_respects_text_align_left() {
    let mut rec = RecordingHost::default();
    let mut doc = Doc::new(make_callbacks(&mut rec), 9999 as *mut c_void);
    unsafe {
        doc.load_stylesheet(
            r#"
            .col {
              display: flex;
              flex-direction: column;
              width: 320px;
            }
            .left-btn {
              height: 44px;
              padding: 0 14px;
              border: 0;
              font-size: 16px;
              text-align: left;
            }
            "#,
        );

        let col = doc.create_node(Tag::Div);
        doc.set_class_list(col, "col");
        let btn = doc.create_node(Tag::Button);
        doc.set_class_list(btn, "left-btn");
        let lbl = doc.create_node(Tag::Span);
        doc.set_text(lbl, "Action");
        doc.insert_node(btn, lbl, std::ptr::null_mut());
        doc.insert_node(col, btn, std::ptr::null_mut());
        doc.insert_node(doc.root, col, std::ptr::null_mut());

        doc.commit(390.0, 844.0);

        assert_eq!((*btn).computed.display, DISPLAY_FLEX);
        assert_eq!((*btn).computed.align_items, 3);
        assert_eq!((*btn).computed.justify_content, 0);

        let btn_frame = (*btn).applied.frame.expect("button frame");
        let text_frame = (*lbl).applied.frame.expect("button label frame");
        assert!(
            (text_frame.x - 14.0).abs() < 0.5,
            "expected left-aligned button text at x=14.0 (padding-left), got text_frame={text_frame:?}"
        );
        let expected_y = (btn_frame.h - text_frame.h) * 0.5;
        assert!(
            (text_frame.y - expected_y).abs() < 1.0,
            "expected left-aligned button text vertically centered at y≈{expected_y}, got text_frame={text_frame:?} in btn_frame={btn_frame:?}"
        );
    }
}

#[test]
fn inline_transform_transition_interpolates_smoothly_and_cancels_on_transition_none() {
    let mut rec = RecordingHost::default();
    let mut doc = Doc::new(make_callbacks(&mut rec), 9999 as *mut c_void);
    unsafe {
        doc.load_stylesheet(
            r#"
            .card {
              width: 200px;
              height: 120px;
              transition: transform 260ms ease-out;
            }
            .card.dragging {
              transition: none;
            }
            .card.accent {
              border-width: 2px;
            }
            "#,
        );

        let card = doc.create_node(Tag::Div);
        doc.set_class_list(card, "card dragging");
        doc.set_style(card, StyleKey::TranslateX, 100.0, UNIT_POINT);
        doc.set_style(card, StyleKey::Rotate, 5.0, UNIT_DEG);
        doc.insert_node(doc.root, card, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        assert!(!doc.motion.is_transform_animated(card));
        assert!(((*card).computed.transform.tx - 100.0).abs() < 0.01);

        // 1. Snap-back: tx 100 -> 0, rot 5deg -> 0deg under `transition: transform 260ms ease-out`
        doc.set_class_list(card, "card");
        doc.set_style(card, StyleKey::TranslateX, 0.0, UNIT_POINT);
        doc.set_style(card, StyleKey::Rotate, 0.0, UNIT_DEG);
        doc.commit(390.0, 844.0);
        assert!(doc.motion.is_transform_animated(card));
        assert!(doc.motion.active_transforms[0].from_ops.is_none());
        assert!(doc.motion.active_transforms[0].to_ops.is_none());

        doc.tick_motion_and_flush(1000.0); // binds start_ms = 1000
        doc.tick_motion_and_flush(1130.0); // 130ms mid-transition
        let mid_snap = (*card).computed.transform;
        let mid_snap_rot_deg = mid_snap.b.atan2(mid_snap.a).to_degrees();
        assert!(
            mid_snap.tx > 1.0 && mid_snap.tx < 99.0,
            "snap-back mid-transition tx must be between 0 and 100 (not IDENTITY), got {mid_snap:?}"
        );
        assert!(
            mid_snap_rot_deg > 0.05 && mid_snap_rot_deg < 4.95,
            "snap-back mid-transition rot must be between 0deg and 5deg, got {mid_snap_rot_deg}deg"
        );

        // Unrelated commit while transition is running and still covered must NOT cancel or reset it
        doc.set_class_list(card, "card accent");
        doc.commit(390.0, 844.0);
        assert!(
            doc.motion.is_transform_animated(card),
            "unrelated commit with covering transition must preserve active transition"
        );
        assert!(
            ((*card).computed.transform.tx - mid_snap.tx).abs() < 0.01,
            "unrelated commit must preserve current mid-transition transform"
        );

        doc.tick_motion_and_flush(1300.0); // complete
        assert!(!doc.motion.is_transform_animated(card));
        assert!((*card).computed.transform.tx.abs() < 0.01);

        // 2. Fling: tx 150 -> 600, rot 7.5deg -> 30deg — scale magnitude must stay ≈ 1.0 (no shrinkage)
        doc.set_class_list(card, "card dragging");
        doc.set_style(card, StyleKey::TranslateX, 150.0, UNIT_POINT);
        doc.set_style(card, StyleKey::Rotate, 7.5, UNIT_DEG);
        doc.commit(390.0, 844.0);
        assert!(!doc.motion.is_transform_animated(card));

        doc.set_class_list(card, "card");
        doc.set_style(card, StyleKey::TranslateX, 600.0, UNIT_POINT);
        doc.set_style(card, StyleKey::Rotate, 30.0, UNIT_DEG);
        doc.commit(390.0, 844.0);
        assert!(doc.motion.is_transform_animated(card));

        doc.tick_motion_and_flush(2000.0); // binds start_ms = 2000
        doc.tick_motion_and_flush(2130.0); // 130ms mid-transition
        let mid_fling = (*card).computed.transform;
        let mid_fling_rot_deg = mid_fling.b.atan2(mid_fling.a).to_degrees();
        let mid_fling_scale_x = mid_fling.a.hypot(mid_fling.b);
        let mid_fling_scale_y = mid_fling.c.hypot(mid_fling.d);
        assert!(
            mid_fling.tx > 155.0 && mid_fling.tx < 595.0,
            "fling mid-transition tx must be between 150 and 600, got {mid_fling:?}"
        );
        assert!(
            mid_fling_rot_deg > 8.0 && mid_fling_rot_deg < 29.5,
            "fling mid-transition rot must be between 7.5deg and 30deg, got {mid_fling_rot_deg}deg"
        );
        assert!(
            (mid_fling_scale_x - 1.0).abs() < 1e-3 && (mid_fling_scale_y - 1.0).abs() < 1e-3,
            "decomposed rotation interpolation must preserve unit scale (no shrinkage), got sx={mid_fling_scale_x}, sy={mid_fling_scale_y}"
        );

        // 3. Grab mid-transition: `.dragging` (`transition: none`) + `tx = 42` cancels immediately
        doc.set_class_list(card, "card dragging");
        doc.set_style(card, StyleKey::TranslateX, 42.0, UNIT_POINT);
        doc.set_style(card, StyleKey::Rotate, 2.0, UNIT_DEG);
        doc.commit(390.0, 844.0);
        assert!(
            !doc.motion.is_transform_animated(card),
            "transition: none must cancel active transform transition immediately"
        );
        assert!(((*card).computed.transform.tx - 42.0).abs() < 0.01);

        // Ticking motion 16ms later must preserve tx == 42 instead of overwriting it
        doc.tick_motion_and_flush(2146.0);
        assert!(
            ((*card).computed.transform.tx - 42.0).abs() < 0.01,
            "post-cancellation tick must preserve tx=42, got {:?}",
            (*card).computed.transform
        );
    }
}

#[test]
fn ffi_bake_resolve_screen_baked_unbaked_and_not_found() {
    use std::ffi::{CStr, CString};
    use std::os::raw::c_char;

    let manifest = r#"{
      "defaultScreen": "login",
      "defaultGroup": "guest",
      "groups": {
        "guest": { "default": "login" },
        "auth": { "default": "main" },
        "live": { "default": "telemetry" }
      },
      "frame": { "file": "frame.baked", "format": "baked" },
      "notFound": { "file": "frames/__notFound.baked", "format": "baked" },
      "screens": {
        "photo": { "file": "frames/photo.baked", "format": "baked" },
        "login": { "file": "frames/login.baked", "group": "guest", "format": "baked" },
        "main": { "file": "frames/main.baked", "group": "auth", "format": "baked" },
        "telemetry": { "baked": false, "group": "live" }
      }
    }"#;

    let call = |explicit: Option<&str>, saved_group: Option<&str>| -> (i32, String, String, String) {
        let exp_c = explicit.map(|s| CString::new(s).unwrap());
        let grp_c = saved_group.map(|s| CString::new(s).unwrap());
        let mut out_screen = [0 as c_char; 128];
        let mut out_group = [0 as c_char; 128];
        let mut out_frame = [0 as c_char; 256];
        let mut out_params = [0 as c_char; 1024];
        let rc = unsafe {
            bake_core::ffi::bake_resolve_screen(
                manifest.as_ptr() as *const c_char,
                manifest.len(),
                exp_c.as_ref().map(|c| c.as_ptr()).unwrap_or(std::ptr::null()),
                grp_c.as_ref().map(|c| c.as_ptr()).unwrap_or(std::ptr::null()),
                std::ptr::null(),
                out_screen.as_mut_ptr(),
                out_screen.len(),
                out_group.as_mut_ptr(),
                out_group.len(),
                out_frame.as_mut_ptr(),
                out_frame.len(),
                out_params.as_mut_ptr(),
                out_params.len(),
            )
        };
        let screen = unsafe { CStr::from_ptr(out_screen.as_ptr()) }
            .to_string_lossy()
            .into_owned();
        let group = unsafe { CStr::from_ptr(out_group.as_ptr()) }
            .to_string_lossy()
            .into_owned();
        let frame = unsafe { CStr::from_ptr(out_frame.as_ptr()) }
            .to_string_lossy()
            .into_owned();
        (rc, screen, group, frame)
    };

    // Default group ("guest") -> `login`
    assert_eq!(call(None, None), (0, "login".into(), "guest".into(), "frames/login.baked".into()));
    // Saved group ("auth") -> `main`
    assert_eq!(call(None, Some("auth")), (0, "main".into(), "auth".into(), "frames/main.baked".into()));
    // Deep link to inactive group ("main" while "guest") -> terminal `__notFound`
    assert_eq!(
        call(Some("main"), Some("guest")),
        (0, "__notFound".into(), "guest".into(), "frames/__notFound.baked".into())
    );
    // Public top-level "photo" allowed from any group
    assert_eq!(
        call(Some("photo"), Some("guest")),
        (0, "photo".into(), "guest".into(), "frames/photo.baked".into())
    );
    // Group `bake: false` ("live") -> `telemetry` with empty frame path, rc = 0
    assert_eq!(call(None, Some("live")), (0, "telemetry".into(), "live".into(), "".into()));
}

// The root's handlers reach the host view the page is in (the document's pointerdown listeners
// give the root HANDLER_POINTER), as a node's handlers reach its view; once per change.
static ROOT_HANDLER_CALLS: std::sync::Mutex<Vec<(usize, u32)>> = std::sync::Mutex::new(Vec::new());
unsafe extern "C" fn rec_set_handlers_root(
    _ctx: *mut c_void,
    view: *mut c_void,
    node: *mut bake_core::node::Node,
    mask: u32,
) {
    if (*node).is_root {
        ROOT_HANDLER_CALLS.lock().unwrap().push((view as usize, mask));
    }
}

#[test]
fn root_handlers_reach_the_root_view() {
    let mut rec = RecordingHost::default();
    let mut cb = make_callbacks(&mut rec);
    cb.set_handlers = Some(rec_set_handlers_root);
    let mut doc = Doc::new(cb, 4242 as *mut c_void);
    unsafe {
        let view = doc.create_node(Tag::View);
        doc.insert_node(doc.root, view, std::ptr::null_mut());
        doc.commit(320.0, 480.0);
        assert!(ROOT_HANDLER_CALLS.lock().unwrap().is_empty(), "no handlers: no call");
        doc.set_handlers(doc.root, bake_core::style_keys::HANDLER_POINTER);
        doc.commit(320.0, 480.0);
        doc.commit(320.0, 480.0);
        doc.set_handlers(doc.root, 0);
        doc.commit(320.0, 480.0);
        assert_eq!(
            *ROOT_HANDLER_CALLS.lock().unwrap(),
            vec![(4242, bake_core::style_keys::HANDLER_POINTER), (4242, 0)]
        );
    }
}

/// RN `<Modal>` (`bake-modal`) is not an HTML `<dialog>`: the UA `dialog` / `dialog:modal` /
/// `dialog:modal::backdrop` rules (padding, border, canvas background, fit-content height,
/// auto margins, 10% black backdrop) never apply to it, and it draws no backdrop of its own,
/// like React Native and the web build (a plain absolute-fill box). Repro: rn-parity-suite
/// `modal-open` on mac painted the modal as a 390x195 fit-content dialog over a gray backdrop.
#[test]
fn rn_modal_is_not_a_ua_dialog_and_draws_no_backdrop() {
    let mut rec = RecordingHost::default();
    let host = make_callbacks(&mut rec);
    let mut doc = Doc::new(host, 1 as *mut c_void);
    let doc_ptr: *mut Doc = &mut *doc;
    unsafe {
        doc.load_stylesheet(".page { height: 491px; }");
        let page = doc.create_node(Tag::Div);
        doc.set_class_list(page, "page");
        doc.insert_node(doc.root, page, std::ptr::null_mut());
        let modal = doc.create_node(Tag::Modal);
        doc.set_style(modal, StyleKey::Position, 1.0, UNIT_POINT);
        for k in [StyleKey::Top, StyleKey::Right, StyleKey::Bottom, StyleKey::Left] {
            doc.set_style(modal, k, 0.0, UNIT_POINT);
        }
        let backdrop = doc.create_node(Tag::View);
        doc.set_style(backdrop, StyleKey::Flex, 1.0, UNIT_POINT);
        let sheet = doc.create_node(Tag::View);
        doc.set_style(sheet, StyleKey::Width, 260.0, UNIT_POINT);
        doc.set_style(sheet, StyleKey::Height, 99.0, UNIT_POINT);
        doc.insert_node(backdrop, sheet, std::ptr::null_mut());
        doc.insert_node(modal, backdrop, std::ptr::null_mut());
        doc.insert_node(page, modal, std::ptr::null_mut());
        bake_core::ffi::bake_doc_set_modal_viewport(doc_ptr, 390.0, 844.0, 0.0, 0.0, 0.0, 0.0);
        doc.show_modal(modal);
        doc.commit(390.0, 844.0);

        // In viewport coordinates: the page sits inside body's 8px margin, the modal does not.
        let mf = doc.node_rect(modal);
        assert_eq!((mf.x, mf.y, mf.w, mf.h), (0.0, 0.0, 390.0, 844.0), "modal fills the modal viewport");
        let bf = (*backdrop).applied.frame.expect("backdrop frame");
        assert_eq!((bf.x, bf.y, bf.w, bf.h), (0.0, 0.0, 390.0, 844.0), "no UA dialog padding/border inside the modal");
        if let Some(v) = (*modal).applied.visual {
            assert_eq!(v.bg_argb >> 24, 0, "no UA canvas background: {:#x}", v.bg_argb);
            assert_eq!(v.border_widths, [0.0; 4], "no UA dialog border");
        }
        assert_eq!(doc.overlay_backdrop_argb(), 0, "RN Modal draws no backdrop");
    }
}

/// A virtualized `<List>`'s slots are where their rows are: the hosts' recyclers place the slot
/// views, and page coordinates (client rects, accessibility frames, the layout dump) put slot i at
/// row i on the first frame (tests/rn-parity-suite: Chromium's 36px rows at 0, 36, 72 in the list)
/// and at the row a host binds it to, less the list's scroll, after.
#[test]
fn list_slots_are_where_their_rows_are() {
    let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
    unsafe {
        doc.load_stylesheet("body { margin: 0 }");
        let list = doc.create_node(Tag::List);
        doc.set_style(list, StyleKey::Height, 108.0, UNIT_POINT);
        doc.set_style(list, StyleKey::ListItemCount, 10.0, UNIT_POINT);
        doc.set_style(list, StyleKey::ListItemHeight, 36.0, UNIT_POINT);
        let mut slots = Vec::new();
        for i in 0..3 {
            let slot = doc.create_node(Tag::View);
            // packages/react/src/list.js: position absolute, left 0, right 0, top row * height.
            doc.set_style(slot, StyleKey::Position, 1.0, UNIT_POINT);
            doc.set_style(slot, StyleKey::Left, 0.0, UNIT_POINT);
            doc.set_style(slot, StyleKey::Right, 0.0, UNIT_POINT);
            doc.set_style(slot, StyleKey::Top, i as f64 * 36.0, UNIT_POINT);
            doc.set_style(slot, StyleKey::Height, 36.0, UNIT_POINT);
            let label = doc.create_node(Tag::Text);
            doc.set_text(label, &format!("Row {i}"));
            doc.insert_node(slot, label, std::ptr::null_mut());
            doc.insert_node(list, slot, std::ptr::null_mut());
            slots.push((slot, label));
        }
        doc.insert_node(doc.root, list, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        let ys: Vec<f32> = slots.iter().map(|&(s, _)| doc.node_rect(s).y).collect();
        assert_eq!(ys, vec![0.0, 36.0, 72.0]);
        assert_eq!(doc.node_rect(slots[2].1).y, 72.0, "a slot's content moves with it");
        let dump = doc.layout_dump_json();
        assert!(dump.contains("\"path\":\"0/2\",") && dump.contains("[0,72,390,36]"), "{dump}");
        // On the web a List is a plain <div> (packages/react/src/list.js), not a View's div.bake-view.
        assert!(dump.contains("\"path\":\"0\",\"tag\":\"div\""), "{dump}");
        fn find(s: &bake_core::a11y::AxNodeSnapshot, label: &str) -> Option<bake_core::style::Frame> {
            if s.label == label {
                return Some(s.frame);
            }
            s.children.iter().find_map(|c| find(c, label))
        }
        assert_eq!(find(&doc.a11y_snapshot().unwrap(), "Row 1").expect("row 1").y, 36.0);

        // The host binds slot 0 to row 5 and scrolls the list by 150.
        doc.set_list_slot_row(slots[0].0, Some(5));
        doc.set_scroll_offset(list, 0.0, 150.0);
        assert_eq!(doc.node_rect(slots[0].0).y, 5.0 * 36.0 - 150.0);
        assert_eq!(find(&doc.a11y_snapshot().unwrap(), "Row 0").expect("row 0").y, 30.0);
    }
}

/// A `<List>` is a scroll container (it scrolls its rows inside itself), so its automatic minimum
/// size is 0 (CSS Flexbox §4.5) and its rows don't make it taller: with `flex: 1` in a column
/// of auto height it is 0 tall, as in Chromium (examples/rn-migration: `<List style={{ flex: 1 }}>`
/// under an auto-height root is [8, 130, 374, 0]), and a declared height holds.
#[test]
fn a_list_is_a_scroll_container_for_layout() {
    let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
    unsafe {
        doc.load_stylesheet("body { margin: 0 }");
        let column = doc.create_node(Tag::View);
        let mk = |doc: &mut Doc, sized: bool| {
            let list = doc.create_node(Tag::List);
            if sized {
                doc.set_style(list, StyleKey::Height, 108.0, UNIT_POINT);
            } else {
                doc.set_style(list, StyleKey::Flex, 1.0, UNIT_POINT);
            }
            doc.set_style(list, StyleKey::ListItemCount, 10.0, UNIT_POINT);
            doc.set_style(list, StyleKey::ListItemHeight, 36.0, UNIT_POINT);
            // packages/react/src/list.js NativeSlot: width 100%, height itemHeight, in flow.
            for _ in 0..3 {
                let slot = doc.create_node(Tag::View);
                doc.set_style(slot, StyleKey::Height, 36.0, UNIT_POINT);
                doc.insert_node(list, slot, std::ptr::null_mut());
            }
            list
        };
        let flexed = mk(&mut doc, false);
        let sized = mk(&mut doc, true);
        doc.insert_node(column, flexed, std::ptr::null_mut());
        doc.insert_node(column, sized, std::ptr::null_mut());
        doc.insert_node(doc.root, column, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        assert_eq!(doc.node_rect(flexed).h, 0.0, "flex: 1 in an auto-height column");
        assert_eq!(doc.node_rect(sized).h, 108.0);
        assert_eq!(doc.node_rect(column).h, 108.0);

        // Like a View, a List doesn't shrink (flex-shrink: 0, div.bake-view on the web):
        // tests/rn-parity-suite's 108px List in a box with 106px inside stays 108 tall.
        doc.set_style(column, StyleKey::Height, 106.0, UNIT_POINT);
        doc.commit(390.0, 844.0);
        assert_eq!(doc.node_rect(sized).h, 108.0, "a List keeps its height in a shorter column");
        assert_eq!(doc.node_rect(flexed).h, 0.0);
    }
}

#[test]
fn list_dynamic_slot_layout_unbound_exclusion_hit_test_and_scroll_metrics() {
    use bake_core::style_keys::{
        BAKE_LIST_FLAG_ALIGN_END, BAKE_LIST_FLAG_DYNAMIC_HEIGHT, BAKE_LIST_FLAG_STICKY_BOTTOM,
    };
    let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
    unsafe {
        doc.load_stylesheet("body { margin: 0 }");
        let list = doc.create_node(Tag::List);
        doc.set_style(list, StyleKey::Height, 200.0, UNIT_POINT);
        doc.set_style(list, StyleKey::ListItemCount, 5.0, UNIT_POINT);
        doc.set_style(list, StyleKey::ListItemHeight, 50.0, UNIT_POINT);
        let flags = BAKE_LIST_FLAG_DYNAMIC_HEIGHT | BAKE_LIST_FLAG_STICKY_BOTTOM | BAKE_LIST_FLAG_ALIGN_END;
        doc.set_style(list, StyleKey::ListFlags, flags as f64, UNIT_POINT);

        let heights = [40.0, 90.0, 60.0];
        let mut slots = Vec::new();
        for (i, &h) in heights.iter().enumerate() {
            let slot = doc.create_node(Tag::View);
            doc.set_style(slot, StyleKey::Width, 390.0, UNIT_POINT);
            doc.set_style(slot, StyleKey::Height, h, UNIT_POINT);
            let label = doc.create_node(Tag::Text);
            doc.set_text(label, &format!("Msg {i}"));
            doc.insert_node(slot, label, std::ptr::null_mut());
            doc.insert_node(list, slot, std::ptr::null_mut());
            slots.push((slot, label));
        }
        doc.insert_node(doc.root, list, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        assert_eq!(doc.list_flags(list), flags);

        // Host reports exact dynamic content-space offsets for slots 0 & 1 and marks slot 2 unbound.
        doc.set_list_content_size(list, 390.0, 420.0);
        doc.set_list_slot_layout(slots[0].0, Some(2), 0.0, 120.0);
        doc.set_list_slot_layout(slots[1].0, Some(3), 0.0, 160.0);
        doc.set_list_slot_layout(slots[2].0, None, 0.0, 0.0);
        doc.scroll_to(list, 0.0, 9999.0, false); // Clamps to 420 - 200 = 220

        let ((sw, sh), (max_x, max_y)) = doc.node_scroll_metrics(list);
        assert_eq!((sw, sh), (390.0, 420.0));
        assert_eq!((max_x, max_y), (0.0, 220.0));
        assert_eq!((*list).scroll_y, 220.0);

        // Set scroll_y = 100 so slot 0 sits at y=20..60 and slot 1 at y=60..150.
        doc.scroll_to(list, 0.0, 100.0, false);
        assert_eq!(doc.node_rect(slots[0].0).y, 20.0);
        assert_eq!(doc.node_rect(slots[1].0).y, 60.0);

        // Layout dump and a11y snapshot reflect exact dynamic offsets and omit unbound slot 2.
        let dump = doc.layout_dump_json();
        assert!(dump.contains("[0,20,390,40]"), "slot 0 dynamic rect missing: {dump}");
        assert!(dump.contains("[0,60,390,90]"), "slot 1 dynamic rect missing: {dump}");
        assert!(!dump.contains("Msg 2"), "unbound slot 2 leaked into layout dump: {dump}");

        fn find_label(s: &bake_core::a11y::AxNodeSnapshot, label: &str) -> Option<bake_core::style::Frame> {
            if s.label == label {
                return Some(s.frame);
            }
            s.children.iter().find_map(|c| find_label(c, label))
        }
        let ax = doc.a11y_snapshot().unwrap();
        assert_eq!(find_label(&ax, "Msg 0").expect("Msg 0").y, 20.0);
        assert_eq!(find_label(&ax, "Msg 1").expect("Msg 1").y, 60.0);
        assert!(find_label(&ax, "Msg 2").is_none(), "unbound slot 2 leaked into a11y tree");

        // Hit-testing respects dynamic slot offsets, skips unbound slot 2, and clips to list viewport.
        let hit0 = doc.hit_test(10.0, 35.0);
        assert!(hit0 == slots[0].0 || hit0 == slots[0].1, "expected slot 0 hit at y=35");
        let hit1 = doc.hit_test(10.0, 100.0);
        assert!(hit1 == slots[1].0 || hit1 == slots[1].1, "expected slot 1 hit at y=100");
        // Above slot 0 (y=5) hits the list background, NOT unbound slot 2 stacked at (0, 0).
        assert_eq!(doc.hit_test(10.0, 5.0), list);
        // Below the list viewport (y=250) is clipped and must not hit slots.
        assert_ne!(doc.hit_test(10.0, 250.0), slots[1].0);

        // H6: Keyboard focus order, is_focusable, and view_by_id must skip unbound slots and their descendants.
        let btn_bound = doc.create_node(Tag::Button);
        doc.set_attr(btn_bound, "id", Some("btn-bound"));
        doc.insert_node(slots[0].0, btn_bound, std::ptr::null_mut());
        let btn_unbound = doc.create_node(Tag::Button);
        doc.set_attr(btn_unbound, "id", Some("btn-unbound"));
        doc.insert_node(slots[2].0, btn_unbound, std::ptr::null_mut());
        (*btn_bound).view = 101 as *mut c_void;
        (*btn_unbound).view = 102 as *mut c_void;
        doc.commit(390.0, 844.0);

        assert!(bake_core::events::is_focusable(btn_bound));
        assert!(!bake_core::events::is_focusable(btn_unbound));
        let focus_order = bake_core::events::collect_focus_order(doc.root);
        assert!(focus_order.contains(&btn_bound));
        assert!(!focus_order.contains(&btn_unbound));
        assert_eq!(doc.view_by_id("btn-bound"), 101 as *mut c_void);
        assert!(doc.view_by_id("btn-unbound").is_null());
    }
}

#[test]
fn list_item_count_shrinking_to_zero_notifies_host() {
    use std::sync::atomic::{AtomicU32, Ordering};
    static CALLS: AtomicU32 = AtomicU32::new(0);
    static LAST_COUNT: AtomicU32 = AtomicU32::new(u32::MAX);
    unsafe extern "C" fn on_list_cfg(
        _ctx: *mut c_void,
        _view: *mut c_void,
        item_count: u32,
        _item_height: f32,
        _horizontal: u8,
    ) {
        CALLS.fetch_add(1, Ordering::SeqCst);
        LAST_COUNT.store(item_count, Ordering::SeqCst);
    }
    unsafe extern "C" fn create_view(_ctx: *mut c_void, _kind: u32) -> *mut c_void {
        1 as *mut c_void
    }
    CALLS.store(0, Ordering::SeqCst);
    LAST_COUNT.store(u32::MAX, Ordering::SeqCst);
    let mut cb = HostCallbacks::default();
    cb.create_view = Some(create_view);
    cb.set_list_config = Some(on_list_cfg);
    let mut doc = Doc::new(cb, std::ptr::null_mut());
    unsafe {
        let list = doc.create_node(Tag::List);
        doc.set_style(list, StyleKey::Height, 120.0, UNIT_POINT);
        doc.set_style(list, StyleKey::ListItemCount, 10.0, UNIT_POINT);
        doc.set_style(list, StyleKey::ListItemHeight, 40.0, UNIT_POINT);
        doc.insert_node(doc.root, list, std::ptr::null_mut());
        doc.commit(320.0, 480.0);
        assert_eq!(LAST_COUNT.load(Ordering::SeqCst), 10);

        doc.set_style(list, StyleKey::ListItemCount, 0.0, UNIT_POINT);
        doc.commit(320.0, 480.0);
        assert_eq!(LAST_COUNT.load(Ordering::SeqCst), 0);
        assert_eq!(CALLS.load(Ordering::SeqCst), 2);
    }
}

#[test]
fn fractional_safe_area_matches_computed_padding() {
    let mut fh = FullHost::default();
    let mut doc = Doc::new(make_full_callbacks(&mut fh), 9999 as *mut c_void);
    unsafe {
        doc.load_stylesheet(":root { --safe-top: env(safe-area-inset-top); } .probe { padding-top: env(safe-area-inset-top); }");
        let probe = doc.create_node(Tag::Div);
        doc.set_attr(probe, "class", Some("probe"));
        doc.insert_node(doc.root, probe, std::ptr::null_mut());
        doc.set_root_insets(80.0 / 2.25, 0.0, 48.0, 0.0);
        doc.commit(480.0, 960.0);
        assert_eq!(doc.computed_style_prop(probe, "paddingTop"), "35.5556px");
        assert_eq!(doc.computed_style_prop(probe, "--safe-top"), doc.computed_style_prop(probe, "paddingTop"));
    }
}

#[test]
fn placed_popover_exposes_its_buttons_after_measurement() {
    use bake_core::a11y::BAKE_A11Y_HIDDEN;
    let mut fh = FullHost::default();
    let mut doc = Doc::new(make_full_callbacks(&mut fh), 9999 as *mut c_void);
    unsafe {
        doc.load_stylesheet(".popover { visibility: hidden; } .popover.placed { visibility: visible; }");
        let menu = doc.create_node(Tag::Div);
        let close = doc.create_node(Tag::Button);
        doc.set_attr(menu, "class", Some("popover"));
        doc.set_attr(close, "aria-label", Some("Close"));
        doc.insert_node(menu, close, std::ptr::null_mut());
        doc.insert_node(doc.root, menu, std::ptr::null_mut());
        for (class, hidden) in [("popover", true), ("popover placed", false), ("popover", true)] {
            doc.set_attr(menu, "class", Some(class));
            doc.commit(390.0, 844.0);
            let button = (*close).applied.a11y.as_ref().unwrap();
            assert_eq!(button.flags & BAKE_A11Y_HIDDEN != 0, hidden, "{class}");
        }
    }
}

#[test]
fn top_layer_anchor_keeps_inline_auto_over_the_popover_user_agent_insets() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet(
            ".trigger { position: fixed; top: 180px; left: 120px; width: 80px; height: 30px; anchor-name: --trigger; }
             .tip { margin: 0; padding: 0; border: none; width: 100px; height: 28px;
                    position-anchor: --trigger; bottom: anchor(top); right: anchor(left); }",
        );
        let trigger = doc.create_node(Tag::Div);
        doc.set_class_list(trigger, "trigger");
        doc.insert_node(doc.root, trigger, std::ptr::null_mut());
        let tip = doc.create_node(Tag::Div);
        doc.set_class_list(tip, "tip");
        doc.set_attr(tip, "popover", Some("manual"));
        doc.insert_node(doc.root, tip, std::ptr::null_mut());
        doc.show_popover(tip, true);
        // React sends anchor() through CSS, but the opposite insets through the numeric style API.
        for key in [StyleKey::Top, StyleKey::Left] {
            doc.set_style(tip, key, 0.0, bake_core::style_keys::UNIT_AUTO);
        }
        doc.commit(390.0, 844.0);
        let rect = doc.node_rect(tip);
        assert_eq!((rect.x + rect.w, rect.y + rect.h), (120.0, 180.0));
    }
}

#[test]
fn entering_dialog_paints_its_centered_first_keyframe_before_the_first_clock_tick() {
    unsafe {
        let mut rec = RecordingHost::default();
        let mut doc = Doc::new(make_callbacks(&mut rec), 1 as *mut c_void);
        doc.load_stylesheet(
            "@keyframes enter { from { opacity: 0; transform: scale(.95); } }
             .dialog { position: fixed; top: 50%; left: 50%; width: 300px; height: 160px;
                       translate: -50% -50%; animation: enter 100ms linear; }",
        );
        let dialog = doc.create_node(Tag::Div);
        doc.set_class_list(dialog, "dialog");
        doc.insert_node(doc.root, dialog, std::ptr::null_mut());
        doc.commit(400.0, 800.0);
        let first = &(*dialog).applied;
        assert_eq!(first.visual.unwrap().opacity, 0.0);
        assert_eq!(first.transform.unwrap().tx, -150.0);
        assert_eq!(first.transform.unwrap().ty, -80.0);
        doc.tick_motion_and_flush(1000.0);
        doc.tick_motion_and_flush(1050.0);
        let middle = &(*dialog).applied;
        assert_eq!(middle.visual.unwrap().opacity, 0.5);
        assert_eq!(middle.transform.unwrap().tx, -150.0);
        assert_eq!(middle.transform.unwrap().ty, -80.0);
    }
}

#[test]
fn rtl_root_shifts_left_overflow_and_starts_scrolled_to_right_edge() {
    unsafe {
        let mut rec = RecordingHost::default();
        let mut doc = Doc::new(make_callbacks(&mut rec), 1 as *mut c_void);
        doc.load_stylesheet(
            "html { direction: rtl; }
             body { margin: 0; }
             .app { width: 100%; }
             .wide { display: flex; width: 1000px; height: 40px; }",
        );
        let app = doc.create_node(Tag::Div);
        doc.set_class_list(app, "app");
        let wide = doc.create_node(Tag::Div);
        doc.set_class_list(wide, "wide");
        doc.insert_node(app, wide, std::ptr::null_mut());
        doc.insert_node(doc.root, app, std::ptr::null_mut());
        doc.commit(400.0, 800.0);

        // 1000px RTL row in a 400px viewport overflows 600px to the left.
        assert!((doc.root_rtl_shift - 600.0).abs() < 0.5, "shift={}", doc.root_rtl_shift);
        assert!(((*doc.root).scroll_x - 600.0).abs() < 0.5, "scroll_x={}", (*doc.root).scroll_x);
        let app_f = (*app).applied.frame.unwrap();
        assert!((app_f.x - 600.0).abs() < 0.5, "app.x={}", app_f.x);
        let dump = doc.layout_dump_json();
        assert!(dump.contains("\"document\":[1000,"), "dump={dump}");
    }
}

#[test]
fn text_child_inherits_parent_inline_font_size_under_css() {
    unsafe {
        let mut rec = RecordingHost::default();
        let mut doc = Doc::new(make_callbacks(&mut rec), 1 as *mut c_void);
        doc.load_stylesheet("article { font-size: 16px; }");
        let article = doc.create_node(Tag::Article);
        let p = doc.create_node(Tag::P);
        doc.set_style(p, StyleKey::FontSize, 14.0, UNIT_POINT);
        let txt = doc.create_node(Tag::Text);
        doc.set_attr(txt, "data-bake-text", Some("1"));
        doc.set_text(txt, "Type ");
        let code = doc.create_node(Tag::Code);
        doc.set_style(code, StyleKey::FontSize, 13.0, UNIT_POINT);
        doc.set_text(code, "/all");
        doc.insert_node(p, txt, std::ptr::null_mut());
        doc.insert_node(p, code, std::ptr::null_mut());
        doc.insert_node(article, p, std::ptr::null_mut());
        doc.insert_node(doc.root, article, std::ptr::null_mut());
        doc.commit(400.0, 400.0);

        assert_eq!((*p).computed.inherited.font_size, 14.0);
        assert_eq!((*txt).computed.inherited.font_size, 14.0);
        assert_eq!((*code).computed.inherited.font_size, 13.0);
    }
}

#[test]
fn scroll_to_clamps_scroll_container_offset_on_native_scroll_hosts() {
    unsafe {
        let mut fh = FullHost::default();
        let mut doc = Doc::new(make_full_callbacks(&mut fh), 1 as *mut c_void);
        doc.load_stylesheet(
            "body { margin: 0; }
             .scroller { width: 390px; height: 580px; overflow-y: auto; }
             .content { height: 200px; }
             .tall-scroller { width: 390px; height: 200px; overflow-y: auto; }
             .tall-content { height: 500px; }",
        );

        let scroller = doc.create_node(Tag::Div);
        doc.set_class_list(scroller, "scroller");
        let content = doc.create_node(Tag::Div);
        doc.set_class_list(content, "content");
        doc.insert_node(scroller, content, std::ptr::null_mut());
        doc.insert_node(doc.root, scroller, std::ptr::null_mut());

        let tall_scroller = doc.create_node(Tag::Div);
        doc.set_class_list(tall_scroller, "tall-scroller");
        let tall_content = doc.create_node(Tag::Div);
        doc.set_class_list(tall_content, "tall-content");
        doc.insert_node(tall_scroller, tall_content, std::ptr::null_mut());
        doc.insert_node(doc.root, tall_scroller, std::ptr::null_mut());

        doc.commit(390.0, 844.0);

        // Non-overflowing scroller (content 200 <= viewport 580): scrollTo(0, 580) clamps to 0.
        doc.scroll_to(scroller, 0.0, 580.0, false);
        assert_eq!((*scroller).scroll_y, 0.0);
        assert_eq!(doc.node_rect(content).y, 0.0);
        assert_eq!(fh.scroll_tos.last().copied(), Some((0.0, 0.0, false)));

        // Overflowing scroller (content 500 > viewport 200, max_y = 300): clamps to 300.
        doc.scroll_to(tall_scroller, -10.0, 999.0, true);
        assert_eq!((*tall_scroller).scroll_x, 0.0);
        assert!(((*tall_scroller).scroll_y - 300.0).abs() < 0.5, "scroll_y={}", (*tall_scroller).scroll_y);
        assert_eq!(fh.scroll_tos.last().copied(), Some((0.0, 300.0, true)));
    }
}

/// A styled measure whose width says which font it measured in: 10px a character in "Arial",
/// 7px in any other family; italic adds 1px.
unsafe fn family_width_measure(
    _ctx: *mut c_void,
    families: &[String],
    text: &str,
    _font_size: f32,
    _weight: u16,
    italic: bool,
    _max_lines: u8,
    _max_w: f32,
    _word_break: u8,
    _font_variant_numeric: u8,
) -> Option<(f32, f32)> {
    let per = if families.first().map(String::as_str) == Some("Arial") { 10.0 } else { 7.0 };
    Some((text.chars().count() as f32 * per + if italic { 1.0 } else { 0.0 }, 20.0))
}

#[test]
fn measure_font_text_measures_in_the_fonts_own_families() {
    let mut rec = RecordingHost::default();
    let mut doc = Doc::new(make_callbacks(&mut rec), 9999 as *mut c_void);
    unsafe {
        let default_w = doc.measure_text_raw("nice", 15.0, 400, 1, f32::INFINITY).0;
        // No styled measure: the host's default font.
        assert_eq!(doc.measure_font_text("Arial, sans-serif", false, "nice", 15.0, 400), default_w);
        doc.styled_measure = Some(family_width_measure);
        // Canvas measures with the family list the page lays the text out in.
        assert_eq!(doc.measure_font_text(" Arial, sans-serif", false, "nice", 15.0, 400), 40.0);
        assert_eq!(doc.measure_font_text("\"Helvetica Neue\", Arial", true, "nice", 15.0, 400), 29.0);
        // No family list: the default font.
        assert_eq!(doc.measure_font_text("", false, "nice", 15.0, 400), default_w);
    }
}

#[test]
fn view_lookup_scoped_to_a_page_finds_its_own_same_id_element() {
    let mut fh = FullHost::default();
    let mut doc = Doc::new(make_full_callbacks(&mut fh), 9999 as *mut c_void);
    unsafe {
        doc.load_stylesheet(".page { width: 200px; height: 200px; } .tile { width: 40px; height: 40px; }");
        let mut page = |key: &str| {
            let page = doc.create_node(Tag::Div);
            doc.set_attr(page, "id", Some(key));
            doc.set_class_list(page, "page");
            doc.insert_node(doc.root, page, std::ptr::null_mut());
            let tile = doc.create_node(Tag::Div);
            doc.set_attr(tile, "id", Some("tile-same"));
            doc.set_class_list(tile, "tile");
            doc.insert_node(page, tile, std::ptr::null_mut());
            let probe = doc.create_node(Tag::Div);
            doc.set_attr(probe, "data-testid", Some("probe"));
            doc.set_class_list(probe, "tile");
            doc.insert_node(page, probe, std::ptr::null_mut());
            (page, tile, probe)
        };
        let (_, lab_tile, lab_probe) = page("lab");
        let (detail, detail_tile, detail_probe) = page("detail");
        doc.commit(390.0, 844.0);

        // Document order: an unscoped lookup returns the source screen's element.
        assert_eq!(doc.view_by_id("tile-same"), (*lab_tile).view);
        assert_eq!(doc.view_by_id_within("lab", "tile-same"), (*lab_tile).view);
        assert_eq!(doc.view_by_id_within("detail", "tile-same"), (*detail_tile).view);
        assert_eq!(doc.view_by_id_within("lab", "probe"), (*lab_probe).view);
        assert_eq!(doc.view_by_id_within("detail", "probe"), (*detail_probe).view);
        assert_eq!(doc.view_by_id_within("detail", "detail"), (*detail).view);
        assert!(doc.view_by_id_within("missing", "tile-same").is_null());
        assert!(doc.view_by_id_within("detail", "missing").is_null());
    }
}

#[test]
fn inline_only_opacity_and_transform_transitions_hold_frame_zero_and_advance_to_target() {
    let mut fh = FullHost::default();
    let mut doc = Doc::new(make_full_callbacks(&mut fh), 9999 as *mut c_void);
    let doc_ptr: *mut Doc = &mut *doc;
    unsafe {
        doc.load_stylesheet(
            ".mover { width: 80px; height: 40px; transition: opacity 200ms linear, transform 200ms linear; }",
        );

        let class_node = doc.create_node(Tag::Div);
        doc.set_class_list(class_node, "mover");
        doc.set_style(class_node, StyleKey::Opacity, 0.2, UNIT_POINT);
        doc.set_style(class_node, StyleKey::TranslateX, 0.0, UNIT_POINT);
        doc.insert_node(doc.root, class_node, std::ptr::null_mut());

        let inline_node = doc.create_node(Tag::Div);
        doc.set_attr(
            inline_node,
            "style",
            Some("transition: opacity 200ms linear, transform 200ms linear;"),
        );
        doc.set_style(inline_node, StyleKey::Width, 80.0, UNIT_POINT);
        doc.set_style(inline_node, StyleKey::Height, 40.0, UNIT_POINT);
        doc.set_style(inline_node, StyleKey::Opacity, 0.25, UNIT_POINT);
        doc.set_style(inline_node, StyleKey::TranslateX, 0.0, UNIT_POINT);
        doc.insert_node(doc.root, inline_node, std::ptr::null_mut());

        let initial = doc.commit(390.0, 844.0);
        assert!(initial.host_calls > 0);
        assert_eq!(bake_core::ffi::bake_doc_has_active_motion(doc_ptr), 0);

        // Mutate ONLY inline opacity + translateX (no class/layout/attr change)
        doc.set_style(class_node, StyleKey::Opacity, 0.9, UNIT_POINT);
        doc.set_style(class_node, StyleKey::TranslateX, 40.0, UNIT_POINT);
        doc.set_style(inline_node, StyleKey::Opacity, 1.0, UNIT_POINT);
        doc.set_style(inline_node, StyleKey::TranslateX, 60.0, UNIT_POINT);

        let stats = doc.commit(390.0, 844.0);
        assert_eq!(stats.host_calls, 0, "Frame 0 holds previous applied values");
        assert_eq!(stats.layout_ms, 0.0, "inline opacity/transform does not dirty layout");
        assert_eq!(
            bake_core::ffi::bake_doc_has_active_motion(doc_ptr),
            1,
            "transitions must be active immediately after commit"
        );
        assert!(((*class_node).computed.opacity - 0.2).abs() < 1e-4);
        assert!(((*class_node).computed.transform.tx - 0.0).abs() < 1e-4);
        assert!(((*inline_node).computed.opacity - 0.25).abs() < 1e-4);
        assert!(((*inline_node).computed.transform.tx - 0.0).abs() < 1e-4);

        // First motion tick anchors start_ms at 1000ms
        bake_core::ffi::bake_doc_tick_motion(doc_ptr, 1000.0);
        assert_eq!(bake_core::ffi::bake_doc_has_active_motion(doc_ptr), 1);

        // Midpoint at 1100ms (t = 0.5 linear)
        bake_core::ffi::bake_doc_tick_motion(doc_ptr, 1100.0);
        assert!(((*class_node).computed.opacity - 0.55).abs() < 1e-3);
        assert!(((*class_node).computed.transform.tx - 20.0).abs() < 1e-2);
        assert!(((*inline_node).computed.opacity - 0.625).abs() < 1e-3);
        assert!(((*inline_node).computed.transform.tx - 30.0).abs() < 1e-2);
        assert_eq!(bake_core::ffi::bake_doc_has_active_motion(doc_ptr), 1);

        // Completion at 1200ms (t = 1.0)
        bake_core::ffi::bake_doc_tick_motion(doc_ptr, 1200.0);
        assert!(((*class_node).computed.opacity - 0.9).abs() < 1e-4);
        assert!(((*class_node).computed.transform.tx - 40.0).abs() < 1e-3);
        assert!(((*inline_node).computed.opacity - 1.0).abs() < 1e-4);
        assert!(((*inline_node).computed.transform.tx - 60.0).abs() < 1e-3);
        assert_eq!(bake_core::ffi::bake_doc_has_active_motion(doc_ptr), 0);
        assert!(fh.motion_ends.contains(&(false, "opacity".to_owned())));
        assert!(fh.motion_ends.contains(&(false, "transform".to_owned())));
    }
}
