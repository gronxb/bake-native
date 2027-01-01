use super::*;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::{baked::encode_baked_from_doc, custom_view::*, tags::Tag};
use bake_host::{HostCall, HostNodeKind, MockHostConfig};
use std::ptr::null;

// The Swift tests assert the same layout against the Clang importer.
#[test]
#[cfg(target_pointer_width = "64")]
fn apple_payload_layout() {
    use crate::prefetch::{Callbacks, Head, Request};
    use bake_host::*;
    assert_eq!(size_of::<HostNodeKind>(), 1);
    assert_eq!(size_of::<ControlKind>(), 1);
    assert_eq!(size_of::<Transform2D>(), 24);
    assert_eq!(size_of::<ShadowSpec>(), 24);
    assert_eq!(size_of::<GradientSpec>(), 40);
    assert_eq!(size_of::<StickyConstraint>(), 52);
    assert_eq!(size_of::<ResolvedVisual>(), 156);
    assert_eq!(size_of::<ResolvedTextRun>(), 56);
    assert_eq!(size_of::<ResolvedTextRuns>(), 40);
    assert_eq!(size_of::<ResolvedImage>(), 56);
    assert_eq!(size_of::<ControlPatch>(), 88);
    assert_eq!(size_of::<CustomPayload>(), 48);
    assert_eq!(size_of::<ListConfig>(), 24);
    assert_eq!(size_of::<ResolvedA11y>(), 72);
    assert_eq!(size_of::<TextMeasureReq>(), 56);
    assert_eq!(size_of::<HttpReq>(), 80);
    assert_eq!(size_of::<ModuleCall>(), 56);
    assert_eq!(size_of::<CHostVTable>(), 232);
    assert_eq!(size_of::<Request>(), 120);
    assert_eq!(size_of::<Head>(), 48);
    assert_eq!(size_of::<Callbacks>(), 48);
}

// A pointer and a length take 4 bytes each. u64 and f64 keep an alignment of 8 on 32-bit ARM.
// Constants, so `cargo check --tests` for a 32-bit target proves them without a device.
#[cfg(target_pointer_width = "32")]
const _: () = {
    use crate::prefetch::{Callbacks, Head, Request};
    use bake_host::*;
    assert!(align_of::<u64>() == 8);
    assert!(align_of::<f64>() == 8);
    assert!(size_of::<HostNodeKind>() == 1);
    assert!(size_of::<ControlKind>() == 1);
    assert!(size_of::<Transform2D>() == 24);
    assert!(size_of::<ShadowSpec>() == 24);
    assert!(size_of::<GradientSpec>() == 40);
    assert!(size_of::<StickyConstraint>() == 52);
    assert!(size_of::<ResolvedVisual>() == 156);
    assert!(size_of::<ResolvedTextRun>() == 40);
    assert!(size_of::<ResolvedTextRuns>() == 32);
    assert!(size_of::<ResolvedImage>() == 44);
    assert!(size_of::<ControlPatch>() == 64);
    assert!(size_of::<CustomPayload>() == 24);
    assert!(size_of::<ListConfig>() == 24);
    assert!(size_of::<ResolvedA11y>() == 40);
    assert!(size_of::<TextMeasureReq>() == 36);
    assert!(size_of::<HttpReq>() == 48);
    assert!(size_of::<ModuleCall>() == 32);
    assert!(size_of::<CHostVTable>() == 116);
    assert!(size_of::<Request>() == 64);
    assert!(size_of::<Head>() == 24);
    assert!(size_of::<Callbacks>() == 24);
};

unsafe fn append(doc: *mut NativeDoc, tag: Tag) -> *mut Node {
    let node = (*doc).create_baked_node(tag);
    (*doc).insert_node(bake_native_doc_root(doc), node, null_mut());
    node
}

#[test]
fn direct_writes_and_list_scroll_reach_the_native_view_without_layout() {
    let mut mock = MockHostConfig::new();
    let root = mock.root_view().0 as *mut c_void;
    mock.with_c_vtable(|table| unsafe {
        let doc = bake_native_doc_new(table, root);
        let view = append(doc, Tag::View);
        let list = append(doc, Tag::List);
        let deferred = Transform2D {
            a: 2.,
            ..Transform2D::IDENTITY
        };
        bake_native_node_set_transform_direct(doc, view, &deferred, 31., 72.);
        (*doc).set_style(list, StyleKey::ListItemCount, 24., UNIT_POINT);
        (*doc).set_style(list, StyleKey::ListItemHeight, 32., UNIT_POINT);
        assert!(bake_native_doc_commit(doc, 320., 640.).host_calls > 0);
        assert_eq!(
            (*view).computed.transform_origin_pct(320., 640.),
            (31., 72.)
        );
        let layouts = (*doc).core.layout_runs;
        let t = Transform2D {
            a: 2.,
            tx: 17.,
            ..Transform2D::IDENTITY
        };
        bake_native_node_set_transform_direct(doc, view, &t, 10., 90.);
        bake_native_node_set_transform_direct(doc, view, &t, 20., 90.);
        bake_native_node_set_opacity_direct(doc, view, 0.4);
        bake_native_node_list_scroll_to(doc, list, 45., 1);
        bake_native_node_list_scroll_to(doc, view, 90., 0);
        assert_eq!(bake_native_doc_commit(doc, 320., 640.).layout_ms, 0.);
        assert_eq!((*doc).core.layout_runs, layouts);
        bake_native_doc_free(doc);
    });
    assert_eq!(mock.direct_gpu_calls, 3);
    assert!(
        mock.calls
            .iter()
            .any(|c| matches!(c, HostCall::SetListConfig { cfg, .. }
        if cfg.item_count == 24 && cfg.item_height == 32.))
    );
    assert!(mock.calls.iter().any(|c| matches!(c, HostCall::SetTransformDirect { transform, ox: 20., oy: 90., .. } if transform.tx == 17.)));
    assert!(
        mock.calls
            .iter()
            .any(|c| matches!(c, HostCall::SetOpacityDirect { opacity: 0.4, .. }))
    );
    let scrolls: Vec<_> = mock
        .calls
        .iter()
        .filter_map(|c| match c {
            HostCall::ListScrollTo {
                offset, animated, ..
            } => Some((*offset, *animated)),
            _ => None,
        })
        .collect();
    assert_eq!(scrolls, [(45., true)]);
    assert_eq!(mock.views_created, mock.views_released);
}

#[test]
fn public_snapshot_handles_drive_gpu_and_recycler_callbacks() {
    use bake_core::baked::{BAKED_MAGIC, BAKED_VERSION, HEADER_SIZE, NO_PARENT, NODE_ROW_SIZE};
    use bake_core::{style_keys::STYLE_SCHEMA_VERSION, tags::KIND_TABLE_VERSION};
    // A list and its pressable slot. Build the wire fixture without touching a Doc.
    const END: usize = HEADER_SIZE + 2 * NODE_ROW_SIZE;
    let mut bytes = [0u8; END];
    bytes[..4].copy_from_slice(&BAKED_MAGIC.to_le_bytes());
    bytes[4..6].copy_from_slice(&BAKED_VERSION.to_le_bytes());
    bytes[8..12].copy_from_slice(&2u32.to_le_bytes());
    bytes[12..14].copy_from_slice(&STYLE_SCHEMA_VERSION.to_le_bytes());
    bytes[14..16].copy_from_slice(&KIND_TABLE_VERSION.to_le_bytes());
    bytes[32..36].copy_from_slice(&(HEADER_SIZE as u32).to_le_bytes());
    for offset in [36, 40, 48] {
        bytes[offset..offset + 4].copy_from_slice(&(END as u32).to_le_bytes());
    }
    bytes[HEADER_SIZE] = Tag::List as u8;
    bytes[HEADER_SIZE + 4..HEADER_SIZE + 8].copy_from_slice(&NO_PARENT.to_le_bytes());
    bytes[HEADER_SIZE + NODE_ROW_SIZE] = Tag::View as u8;
    bytes[HEADER_SIZE + NODE_ROW_SIZE + 2] = 1;

    thread_local! {
        static IDS: std::cell::Cell<[u64; 2]> = const { std::cell::Cell::new([0; 2]) };
    }
    unsafe extern "C" fn bind(_: *mut c_void, _: *mut c_void, id: bake_host::NodeId, mask: u32) {
        let mut ids = IDS.get();
        ids[(mask & 1) as usize] = id.bits();
        IDS.set(ids);
    }
    let mut mock = MockHostConfig::new();
    let root = mock.root_view().0 as *mut c_void;
    mock.with_c_vtable(|table| unsafe {
        table.set_handlers = Some(bind);
        let doc = bake_native_doc_new(table, root);
        table.set_handlers = None;
        assert_eq!(bake_native_doc_load_baked(doc, bytes.as_ptr(), END), 0);
        bake_native_doc_commit(doc, 320., 480.);
        let [list_id, child_id] = IDS.take();
        let list = bake_native_doc_node_by_id(doc, list_id);
        let child = bake_native_doc_node_by_id(doc, child_id);
        assert!(!child.is_null() && !list.is_null() && list != child);
        assert!(bake_native_doc_node_by_id(doc, child_id ^ (1 << 32)).is_null());
        let t = Transform2D {
            tx: 11.,
            ..Transform2D::IDENTITY
        };
        bake_native_node_set_transform_direct(doc, child, &t, 17., 70.);
        bake_native_node_set_opacity_direct(doc, child, 0.25);
        bake_native_node_list_scroll_to(doc, list, 62., 1);
        bake_native_doc_free(doc);
    });
    assert!(
        mock.calls
            .iter()
            .any(|c| matches!(c, HostCall::SetTransformDirect {
        transform, ox: 17., oy: 70., .. } if transform.tx == 11.))
    );
    assert!(
        mock.calls
            .iter()
            .any(|c| matches!(c, HostCall::SetOpacityDirect { opacity: 0.25, .. }))
    );
    assert!(mock.calls.iter().any(|c| matches!(
        c,
        HostCall::ListScrollTo {
            offset: 62.,
            animated: true,
            ..
        }
    )));
    assert_eq!(mock.views_released, 2);
}

#[test]
fn feedback_matches_only_a_live_list_and_its_slot() {
    let mut mock = MockHostConfig::new();
    let root = mock.root_view().0 as *mut c_void;
    mock.with_c_vtable(|table| unsafe {
        let doc = bake_native_doc_new(table, root);
        let list = append(doc, Tag::List);
        let slot = (*doc).create_baked_node(Tag::View);
        (*doc).insert_node(list, slot, null_mut());
        bake_native_doc_commit(doc, 320., 480.);
        bake_native_doc_set_scroll_offset(doc, list, 4., 5.);
        bake_native_doc_set_scroll_offset(doc, list, f32::NAN, 0.);
        bake_native_doc_set_list_content_size(doc, list, 320., 990.);
        bake_native_doc_set_list_slot_layout(doc, list, (*slot).view, 3, 9., 100.);
        bake_native_doc_set_list_slot_layout(doc, list, root, 7, 0., 0.);
        assert_eq!(((*list).scroll_x, (*list).scroll_y), (4., 5.));
        assert_eq!((*list).list_content_extent, Some((320., 990.)));
        assert_eq!((*slot).list_slot_row(), Some(3));
        assert_eq!(bake_core::node::list_slot_offset(slot), (9., 100.));
        let next = append(doc, Tag::List);
        bake_native_node_insert(next, slot, null_mut());
        // A late report from the first recycler must not restore its row or offset.
        bake_native_doc_set_list_slot_layout(doc, list, (*slot).view, 3, 9., 100.);
        assert_eq!(
            (*slot).list_slot_binding,
            bake_core::node::ListSlotBinding::Default
        );
        bake_native_doc_set_list_slot_layout(doc, next, (*slot).view, -1, 0., 0.);
        assert!(bake_core::node::is_list_slot_unbound(slot));
        bake_native_doc_free(doc);
    });
}

#[test]
fn document_hooks_share_services_context_and_copy_completions_before_removal() {
    use bake_core::style::AppliedBgImageSpec;
    #[derive(Default)]
    struct Log {
        images: Vec<(usize, String, bool)>,
        ended: Vec<(*mut Node, u8, String, f64)>,
        fonts: usize,
    }
    unsafe extern "C" fn metrics(
        ctx: *mut c_void,
        _: f32,
        _: u16,
        a: *mut f32,
        d: *mut f32,
        h: *mut f32,
    ) -> u8 {
        (*ctx.cast::<Log>()).fonts += 1;
        (*a, *d, *h) = (12., 4., 16.);
        1
    }
    unsafe extern "C" fn image(
        ctx: *mut c_void,
        view: *mut c_void,
        p: *const u8,
        len: usize,
        spec: *const AppliedBgImageSpec,
    ) {
        (*ctx.cast::<Log>()).images.push((
            view as usize,
            String::from_utf8_lossy(borrowed(p, len).unwrap()).into_owned(),
            !spec.is_null(),
        ));
    }
    unsafe extern "C" fn end(
        ctx: *mut c_void,
        node: *mut Node,
        animation: u8,
        p: *const u8,
        len: usize,
        ms: f64,
    ) {
        (*ctx.cast::<Log>()).ended.push((
            node,
            animation,
            String::from_utf8_lossy(borrowed(p, len).unwrap()).into_owned(),
            ms,
        ));
    }
    let mut log = Log::default();
    let mut mock = MockHostConfig::new();
    let root = mock.root_view().0 as *mut c_void;
    mock.with_c_vtable(|table| unsafe {
        let doc = bake_native_doc_new(table, root);
        bake_native_doc_set_hooks(
            doc,
            std::ptr::from_mut(&mut log).cast(),
            Some(metrics),
            Some(end),
            Some(image),
        );
        assert_eq!((*doc).font_metrics(16., 400).unwrap().ascent, 12.);
        assert_eq!(log.fonts, 1);
        let view = append(doc, Tag::View);
        let text = append(doc, Tag::Text);
        bake_native_node_set_text(text, c"123".as_ptr(), 3);
        let css = "@keyframes fade { from { opacity:1 } to { opacity:0 } }
            bake-container { transition:opacity 100ms linear }
            bake-text { animation:fade 200ms linear forwards }
            bake-container, bake-text { background-image:url(first.png) }";
        (*doc).set_stylesheet("test", css);
        (*doc).set_style(view, StyleKey::Opacity, 0.25, UNIT_POINT);
        bake_native_doc_commit(doc, 320., 480.);
        (*doc).set_style(view, StyleKey::Opacity, 0.75, UNIT_POINT);
        bake_native_doc_commit(doc, 320., 480.);
        bake_native_doc_tick_motion(doc, 0.);
        bake_native_doc_tick_motion(doc, 250.);
        assert_eq!(log.ended.len(), 2);
        assert!(
            log.ended.contains(&(view, 0, "opacity".into(), 100.)),
            "{:?}",
            log.ended
        );
        assert!(
            log.ended.contains(&(text, 1, "fade".into(), 200.)),
            "{:?}",
            log.ended
        );
        (*doc).set_stylesheet("test", &css.replace("first.png", "second.png"));
        bake_native_doc_commit(doc, 320., 480.);
        (*doc).set_stylesheet("test", "");
        bake_native_doc_commit(doc, 320., 480.);
        for n in [view, text] {
            let images: Vec<_> = log
                .images
                .iter()
                .filter(|e| e.0 == (*n).view as usize)
                .map(|e| (e.1.as_str(), e.2))
                .collect();
            assert_eq!(
                images,
                [("first.png", true), ("second.png", true), ("", false)]
            );
        }
        for (node, ..) in log.ended.drain(..) {
            bake_native_node_remove(bake_native_doc_root(doc), node);
        }
        bake_native_doc_commit(doc, 320., 480.);
        assert!(bake_native_node_first_child(bake_native_doc_root(doc)).is_null());
        bake_native_doc_free(doc);
    });
}

#[test]
fn a_motion_tick_says_when_an_observed_box_changed() {
    let mut mock = MockHostConfig::new();
    let root = mock.root_view().0 as *mut c_void;
    mock.with_c_vtable(|table| unsafe {
        let doc = bake_native_doc_new(table, root);
        let view = append(doc, Tag::View);
        (*doc).set_handlers(view, bake_core::style_keys::HANDLER_LAYOUT);
        for (from, to, report) in [
            ("opacity: 0.2", "opacity: 0.8", 0),
            ("transform: translateX(0px)", "transform: translateX(40px)", 0),
            ("height: 20px", "height: 120px", MOTION_LAYOUT_REPORT),
        ] {
            (*doc).set_attr(view, "style", Some(from));
            bake_native_doc_commit(doc, 320., 480.);
            (*doc).set_attr(view, "style", Some(&format!("{to}; transition: all 200ms linear")));
            bake_native_doc_commit(doc, 320., 480.);
            bake_native_doc_take_layout_report(doc);
            // The first tick starts the clock, the last one ends the transition.
            bake_native_doc_tick_motion(doc, 0.);
            bake_native_doc_take_layout_report(doc);
            assert_eq!(bake_native_doc_tick_motion(doc, 100.), 1 | report, "{to}");
            assert_eq!(
                bake_native_doc_take_layout_report(doc) != 0,
                report != 0,
                "{to}"
            );
            assert_eq!(
                bake_native_doc_tick_motion(doc, 200.),
                report,
                "the end of {to}"
            );
            bake_native_doc_take_layout_report(doc);
            assert_eq!(bake_native_doc_tick_motion(doc, 300.), 0, "after {to}");
            (*doc).set_attr(view, "style", None);
            bake_native_doc_commit(doc, 320., 480.);
        }
        bake_native_doc_free(doc);
    });
}

#[test]
fn binary_snapshot_mounts_and_font_invalidation_remeasures() {
    let mut mock = MockHostConfig::new();
    let root = mock.root_view().0 as *mut c_void;
    mock.with_c_vtable(|table| unsafe {
        let source = bake_native_doc_new(table, root);
        let text = append(source, Tag::Text);
        (*source).set_text(text, "Hello");
        let bytes = encode_baked_from_doc(&*source, "", 0, 0, 320., 480.);
        bake_native_doc_free(source);

        let doc = bake_native_doc_new(table, root);
        assert_eq!(
            bake_native_doc_load_baked(doc, null(), 0),
            BakedError::TooShort as i32
        );
        assert_eq!(
            bake_native_doc_load_baked(doc, bytes.as_ptr(), usize::MAX),
            BakedError::NullArg as i32
        );
        assert_eq!(
            bake_native_doc_load_baked(doc, null(), 1),
            BakedError::NullArg as i32
        );
        assert_eq!(
            bake_native_doc_load_baked(doc, bytes.as_ptr(), 3),
            BakedError::TooShort as i32
        );
        assert_eq!(
            bake_native_doc_load_baked(doc, bytes.as_ptr(), bytes.len()),
            0
        );
        bake_native_doc_set_environment(doc, 1, 3., 1, c"ar-EG".as_ptr(), 5);
        bake_native_doc_set_environment(doc, 0, 1., 0, [255u8].as_ptr().cast(), 1);
        assert!((*doc).core.dark_mode && (*doc).core.rtl);
        assert_eq!((*doc).core.dpr, 3.);
        assert_eq!((*doc).core.locale, "ar-EG");
        bake_native_doc_commit(doc, 320., 480.);
        let layouts = (*doc).core.layout_runs;
        bake_native_doc_invalidate_font_metrics(doc);
        assert!((*doc).layout_dirty());
        bake_native_doc_commit(doc, 320., 480.);
        assert_eq!((*doc).core.layout_runs, layouts + 1);
        bake_native_doc_free(doc);
    });
    assert!(mock.calls.iter().any(|c| matches!(
        c,
        HostCall::CreateView {
            kind: HostNodeKind::Text,
            ..
        }
    )));
    assert!(
        mock.calls
            .iter()
            .any(|c| matches!(c, HostCall::SetText { runs, .. }
        if runs.runs.iter().any(|r| r.text == "Hello")))
    );
    assert!(
        mock.calls
            .iter()
            .filter(|c| matches!(c, HostCall::MeasureText { .. }))
            .count()
            >= 2
    );
    assert!(mock.commit_ends >= 2);
    assert_eq!(mock.views_created, mock.views_released);
}

#[test]
fn null_and_foreign_handles_are_ignored() {
    unsafe {
        assert!(bake_native_doc_new(null(), null_mut()).is_null());
        assert!(bake_native_doc_root(null_mut()).is_null());
        assert_eq!(bake_native_doc_commit(null_mut(), 1., 1.).nodes_visited, 0);
        bake_native_doc_free(null_mut());
        let a = bake_native_doc_new(&CHostVTable::default(), null_mut());
        let b = bake_native_doc_new(&CHostVTable::default(), null_mut());
        let node = append(a, Tag::View);
        bake_native_node_set_opacity_direct(b, node, 0.2);
        assert!((*node).direct_opacity.is_none());
        let id = u64::from((*node).layout_id);
        assert_eq!(bake_native_doc_node_by_id(a, id), node);
        assert!(bake_native_doc_node_by_id(b, id).is_null());
        (*a).remove_node(bake_native_doc_root(a), node);
        let replacement = append(a, Tag::View);
        let next = u64::from((*replacement).layout_id);
        assert_ne!(id, next);
        assert!(bake_native_doc_node_by_id(a, id).is_null());
        assert_eq!(bake_native_doc_node_by_id(a, next), replacement);
        bake_native_doc_free(a);
        bake_native_doc_free(b);
    }
}

#[test]
fn checked_snapshot_rejects_mismatched_identity_before_substituting_parameters() {
    unsafe {
        let host = CHostVTable::default();
        let source = bake_native_doc_new(&host, null_mut());
        let text = append(source, Tag::Text);
        (*source).set_text(text, "\x1ebn:param:title\x1ffallback\x1e");
        let bytes = encode_baked_from_doc(&*source, "", 0, 42, 320., 480.);
        bake_native_doc_free(source);
        let doc = bake_native_doc_new(&host, null_mut());
        let params = br#"{"title":"Welcome"}"#;
        let load = |id| {
            bake_native_doc_load_baked_with_params(
                doc,
                bytes.as_ptr(),
                bytes.len(),
                id,
                params.as_ptr().cast(),
                params.len(),
            )
        };
        assert_eq!(load(43), BakedError::HbcMismatch as i32);
        let root = bake_native_doc_root(doc);
        assert!(bake_native_node_first_child(root).is_null());
        assert_eq!(load(42), 0);
        let child = bake_native_node_first_child(root);
        assert!(!child.is_null());
        assert_eq!((*child).text.as_deref(), Some("Welcome"));
        bake_native_doc_set_viewport(doc, 360., 700.);
        bake_native_doc_set_font_scale(doc, 1.25);
        bake_native_doc_set_root_insets(doc, 4., 0., 8., 0.);
        bake_native_doc_commit_current(doc, null_mut());
        bake_native_doc_set_scroll_offset(doc, root, 0., 15.);
        assert_eq!((*root).scroll_y, 15.);
        assert_eq!((*doc).core.viewport_w, 360.);
        assert_eq!(bake_native_doc_has_modal(doc), 0);
        for json in [
            bake_native_doc_a11y_json(doc),
            bake_native_doc_layout_dump_json(doc),
        ] {
            assert!(!json.is_null());
            bake_core::ffi::bake_core_string_free(json);
        }
        bake_native_doc_drain_release_queue(doc);
        bake_native_doc_free(doc);
    }
}

#[test]
fn primitive_ids_are_distinct_from_callback_view_kinds() {
    unsafe {
        let doc = bake_native_doc_new(&CHostVTable::default(), null_mut());
        for (id, tag) in [
            (0, Tag::View), (1, Tag::Text), (2, Tag::Image), (3, Tag::ScrollView),
            (4, Tag::List), (5, Tag::TextInput), (6, Tag::Switch), (7, Tag::Slider),
            (8, Tag::ActivityIndicator), (9, Tag::Modal), (10, Tag::Svg),
            (11, Tag::WebView), (12, Tag::Custom),
        ] {
            let node = bake_native_node_create(doc, id);
            assert_eq!(node.as_ref().map(|n| n.kind), Some(tag));
        }
        assert_eq!((*bake_native_doc_root(doc)).kind, Tag::Root);
        for id in [13, 14, 66, u32::MAX] {
            assert!(bake_native_node_create(doc, id).is_null());
        }
        bake_native_doc_free(doc);
    }
}

#[test]
fn native_chrome_keeps_its_view_kind_on_custom_nodes() {
    use bake_core::tags::{VIEW_KIND_HEADER, VIEW_KIND_TABBAR};
    unsafe {
        let doc = bake_native_doc_new(&CHostVTable::default(), null_mut());
        let header = (*doc).create_custom_node(CUSTOM_TYPE_HEADER);
        let bar = (*doc).create_custom_node(CUSTOM_TYPE_TABBAR);
        for node in [header, bar] {
            bake_native_node_insert(bake_native_doc_root(doc), node, null_mut());
        }
        assert_eq!(bake_native_node_view_kind(header), VIEW_KIND_HEADER);
        assert_eq!(bake_native_node_view_kind(bar), VIEW_KIND_TABBAR);
        bake_native_doc_free(doc);
    }
}

#[test]
fn native_control_subtypes_survive_generic_host_patches() {
    use bake_core::controls::ControlKind;
    unsafe {
        let doc = bake_native_doc_new(&CHostVTable::default(), null_mut());
        for (id, kind) in [
            (CUSTOM_TYPE_SELECT, ControlKind::Select),
            (CUSTOM_TYPE_PROGRESS, ControlKind::Progress),
            (CUSTOM_TYPE_METER, ControlKind::Meter),
        ] {
            let node = (*doc).create_custom_node(id);
            assert_eq!(bake_native_node_control_kind(node), kind as u8);
        }
        assert_eq!(bake_native_node_control_kind(append(doc, Tag::View)), ControlKind::None as u8);
        bake_native_doc_free(doc);
    }
}

#[test]
fn scroll_snap_reads_the_current_drag_options() {
    unsafe {
        let doc = bake_native_doc_new(&CHostVTable::default(), null_mut());
        let scroll = append(doc, Tag::ScrollView);
        let read = || {
            let (mut interval, mut paging, mut horizontal, mut events) = (1., true, true, true);
            let view = bake_native_node_scroll_view(scroll, &mut interval, &mut paging, &mut horizontal, &mut events);
            assert_eq!(view, bake_native_node_view(scroll));
            (interval, paging, horizontal, events)
        };
        assert_eq!(read(), (0., false, false, false));
        (*doc).set_attr(scroll, "data-bake-snap-interval", Some("72.5"));
        (*doc).set_attr(scroll, "data-bake-paging", Some("true"));
        (*doc).set_attr(scroll, "data-bake-scroll-horizontal", Some("true"));
        (*doc).set_attr(scroll, "data-bake-scroll-drag", Some("true"));
        assert_eq!(read(), (72.5, true, true, true));
        (*doc).set_attr(scroll, "data-bake-scroll-horizontal", None);
        (*doc).set_attr(scroll, "data-bake-scroll-drag", Some("false"));
        for invalid in ["-10", "NaN", "inf", "2px"] {
            (*doc).set_attr(scroll, "data-bake-snap-interval", Some(invalid));
            assert_eq!(read(), (0., true, false, false));
        }
        bake_native_doc_free(doc);
    }
}

#[path = "../../bake-core/tests/support/main_pointer.rs"]
mod main_pointer;

#[test]
fn an_iphone_answers_for_touch() {
    let mut mock = MockHostConfig::new();
    let root = mock.root_view().0 as *mut c_void;
    mock.with_c_vtable(|table| {
        let table = *table;
        main_pointer::check(|| NativeDoc::new_with_host(table, root), false);
    });
}
