//! C entry points for the native host. All calls are serialized on the document thread.
//! The caller owns the root view and context through free. Nodes are borrowed from this
//! document and must never be used with legacy document/node entry points.
#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::baked::{BakedError, load_baked};
use bake_core::doc::{CommitStats, VNextDoc};
use bake_core::node::Node;
use bake_core::tags::{VIEW_KIND_LIST, VIEW_KIND_SCROLL};
use bake_host::{CHostVTable, Transform2D};
use std::ffi::{c_char, c_void};
use std::ptr::null_mut;

#[cfg(feature = "hermes")]
use bake_jsi::{BakeJsiRuntimeRaw, JsiDocHandle, JsiEnvC, bake_jsi_runtime_new_with_ops};

/// # Safety
/// Pass a live vNext document or null and a readable environment or null. Serialize
/// calls on the document thread. Keep the document and callback contexts alive
/// until bake_jsi_runtime_free returns. Callbacks must not unwind or reenter.
#[cfg(feature = "hermes")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_vnext_jsi_runtime_new(
    doc: *mut VNextDoc, env: *const JsiEnvC, w: f32, h: f32, dpr: f32,
) -> *mut BakeJsiRuntimeRaw {
    bake_jsi_runtime_new_with_ops(JsiDocHandle::new(doc), env, w, h, dpr)
}

/// # Safety
/// A non-null table must be aligned and readable. Keep callbacks, context and root valid
/// through doc_free. Serialize calls on the document thread. Callbacks must not unwind,
/// reenter or retain borrowed payloads. Created views must remain valid until released.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_vnext_doc_new(
    table: *const CHostVTable,
    root_view: *mut c_void,
) -> *mut VNextDoc {
    let Some(&host) = table.as_ref() else {
        return null_mut();
    };
    Box::into_raw(VNextDoc::new_with_host(host, root_view))
}

/// # Safety
/// Pass null or a live owned doc exactly once, after all other calls and node uses.
/// Keep the context, root and callbacks alive during synchronous view releases. Do not reenter.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_vnext_doc_free(doc: *mut VNextDoc) {
    if !doc.is_null() {
        drop(Box::from_raw(doc));
    }
}

/// # Safety
/// Use a live doc or null. Serialize calls without reentry and keep the host alive through free.
/// The result is borrowed until document teardown.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_vnext_doc_root(doc: *mut VNextDoc) -> *mut Node {
    doc.as_ref().map_or(null_mut(), |doc| doc.root)
}

/// # Safety
/// Use a live doc or null. Serialize calls without reentry and keep the host alive through free.
/// The result is borrowed until node removal or document teardown.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_vnext_doc_node_by_id(doc: *mut VNextDoc, id: u64) -> *mut Node {
    doc.as_ref().map_or(null_mut(), |d| d.node_by_id(id))
}

/// # Safety
/// Use a live doc or null. Serialize calls without reentry and keep the host alive through free.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_vnext_doc_commit(doc: *mut VNextDoc, w: f32, h: f32) -> CommitStats {
    doc.as_mut()
        .map_or_else(CommitStats::default, |doc| doc.commit(w, h))
}

/// # Safety
/// Use a live doc or null. Serialize calls without reentry and keep the host alive through free.
/// Nonempty bytes must be readable and immutable for len bytes during this call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_vnext_doc_load_baked(
    doc: *mut VNextDoc,
    bytes: *const u8,
    len: usize,
) -> i32 {
    let Some(doc) = doc.as_mut() else {
        return BakedError::NullArg as i32;
    };
    let Some(bytes) = borrowed(bytes, len) else {
        return BakedError::NullArg as i32;
    };
    load_baked(doc, bytes, None).err().unwrap_or(BakedError::Ok) as i32
}

pub(crate) unsafe fn borrowed<'a, T>(ptr: *const T, len: usize) -> Option<&'a [T]> {
    if len == 0 {
        Some(&[])
    } else if ptr.is_null() || len > isize::MAX as usize / size_of::<T>() {
        None
    } else {
        Some(std::slice::from_raw_parts(ptr, len))
    }
}

/// # Safety
/// Use a live doc or null. Serialize calls without reentry and keep the host alive through free.
/// A nonempty locale must be readable and immutable for locale_len bytes during this call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_vnext_doc_set_environment(
    doc: *mut VNextDoc,
    dark_mode: u8,
    dpr: f32,
    rtl: u8,
    locale: *const c_char,
    locale_len: usize,
) {
    let Some(doc) = doc.as_mut() else { return };
    let Some(locale) =
        borrowed(locale.cast(), locale_len).and_then(|s| std::str::from_utf8(s).ok())
    else {
        return;
    };
    doc.set_environment(dark_mode != 0, dpr, rtl != 0, locale);
}

/// # Safety
/// Use a live doc or null. Serialize calls without reentry and keep the host alive through free.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_vnext_doc_invalidate_font_metrics(doc: *mut VNextDoc) {
    if let Some(doc) = doc.as_mut() {
        doc.invalidate_font_metrics();
    }
}

unsafe fn belongs_to(doc: *mut VNextDoc, node: *mut Node) -> bool {
    !node.is_null() && doc.as_ref().is_some_and(|d| d.owns_node(node)) && !(*node).removed
}

/// # Safety
/// Use a live doc and borrowed node or null. Serialize without reentry and keep the host alive through free.
/// A non-null matrix must be aligned and readable for the call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_vnext_node_set_transform_direct(
    doc: *mut VNextDoc,
    node: *mut Node,
    t: *const Transform2D,
    ox: f32,
    oy: f32,
) {
    let Some(&t) = t.as_ref() else { return };
    if belongs_to(doc, node) {
        (*doc).set_transform_direct_with_origin(node, t.into(), ox, oy);
    }
}

/// # Safety
/// Use a live doc and borrowed node or null. Serialize without reentry and keep the host alive through free.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_vnext_node_set_opacity_direct(
    doc: *mut VNextDoc,
    node: *mut Node,
    opacity: f32,
) {
    if belongs_to(doc, node) && opacity.is_finite() {
        (*doc).set_opacity_direct(node, opacity);
    }
}

/// # Safety
/// Use a live doc and borrowed node or null. Serialize without reentry and keep the host alive through free.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_vnext_node_list_scroll_to(
    doc: *mut VNextDoc,
    node: *mut Node,
    offset: f32,
    animated: u8,
) {
    if belongs_to(doc, node) && offset.is_finite() {
        (*doc).list_scroll_to(node, offset, animated != 0);
    }
}

/// # Safety
/// Use a live doc and borrowed node or null. Serialize without reentry and keep the host alive through free.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_vnext_doc_set_scroll_offset(
    doc: *mut VNextDoc,
    node: *mut Node,
    x: f32,
    y: f32,
) {
    if belongs_to(doc, node)
        && x.is_finite()
        && y.is_finite()
        && matches!(
            (*node).effective_view_kind(),
            VIEW_KIND_SCROLL | VIEW_KIND_LIST
        )
    {
        (*doc).set_scroll_offset(node, x, y);
    }
}

/// # Safety
/// Use a live doc and borrowed node or null. Serialize without reentry and keep the host alive through free.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_vnext_doc_set_list_content_size(
    doc: *mut VNextDoc,
    list: *mut Node,
    width: f32,
    height: f32,
) {
    if belongs_to(doc, list) && (*list).effective_view_kind() == VIEW_KIND_LIST {
        (*doc).set_list_content_size(list, width, height);
    }
}

/// # Safety
/// Use a live doc and borrowed node or null. Serialize without reentry and keep the host alive through free.
/// Pass the slot view handle supplied by this host. It is compared by identity only.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_vnext_doc_set_list_slot_layout(
    doc: *mut VNextDoc,
    list: *mut Node,
    slot_view: *mut c_void,
    row: i32,
    x: f32,
    y: f32,
) {
    if slot_view.is_null()
        || !belongs_to(doc, list)
        || (*list).effective_view_kind() != VIEW_KIND_LIST
    {
        return;
    }
    // The recycler reports a view, including for slots without a handler ID.
    for &slot in &(*list).children {
        if (*slot).view == slot_view {
            (*doc).set_list_slot_layout(slot, row.try_into().ok(), x, y);
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_core::style_keys::{StyleKey, UNIT_POINT};
    use bake_core::{baked::encode_baked_from_doc, tags::Tag};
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
        assert_eq!(size_of::<ListConfig>(), 16);
        assert_eq!(size_of::<ResolvedA11y>(), 72);
        assert_eq!(size_of::<TextMeasureReq>(), 56);
        assert_eq!(size_of::<HttpReq>(), 80);
        assert_eq!(size_of::<ModuleCall>(), 56);
        assert_eq!(size_of::<CHostVTable>(), 208);
        assert_eq!(size_of::<Request>(), 120);
        assert_eq!(size_of::<Head>(), 48);
        assert_eq!(size_of::<Callbacks>(), 48);
    }

    unsafe fn append(doc: *mut VNextDoc, tag: Tag) -> *mut Node {
        let node = (*doc).create_baked_node(tag);
        (*doc).insert_node(bake_vnext_doc_root(doc), node, null_mut());
        node
    }

    #[test]
    fn direct_writes_and_list_scroll_reach_the_native_view_without_layout() {
        let mut mock = MockHostConfig::new();
        let root = mock.root_view().0 as *mut c_void;
        mock.with_c_vtable(|table| unsafe {
            let doc = bake_vnext_doc_new(table, root);
            let view = append(doc, Tag::View);
            let list = append(doc, Tag::List);
            let deferred = Transform2D {
                a: 2.,
                ..Transform2D::IDENTITY
            };
            bake_vnext_node_set_transform_direct(doc, view, &deferred, 31., 72.);
            (*doc).set_style(list, StyleKey::ListItemCount, 24., UNIT_POINT);
            (*doc).set_style(list, StyleKey::ListItemHeight, 32., UNIT_POINT);
            assert!(bake_vnext_doc_commit(doc, 320., 640.).host_calls > 0);
            assert_eq!(
                (*view).computed.transform_origin_pct(320., 640.),
                (31., 72.)
            );
            let layouts = (*doc).layout_runs;
            let t = Transform2D {
                a: 2.,
                tx: 17.,
                ..Transform2D::IDENTITY
            };
            bake_vnext_node_set_transform_direct(doc, view, &t, 10., 90.);
            bake_vnext_node_set_transform_direct(doc, view, &t, 20., 90.);
            bake_vnext_node_set_opacity_direct(doc, view, 0.4);
            bake_vnext_node_list_scroll_to(doc, list, 45., 1);
            bake_vnext_node_list_scroll_to(doc, view, 90., 0);
            assert_eq!(bake_vnext_doc_commit(doc, 320., 640.).layout_ms, 0.);
            assert_eq!((*doc).layout_runs, layouts);
            bake_vnext_doc_free(doc);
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
        unsafe extern "C" fn bind(
            _: *mut c_void,
            _: *mut c_void,
            id: bake_host::NodeId,
            mask: u32,
        ) {
            let mut ids = IDS.get();
            ids[(mask & 1) as usize] = id.0 as u64;
            IDS.set(ids);
        }
        let mut mock = MockHostConfig::new();
        let root = mock.root_view().0 as *mut c_void;
        mock.with_c_vtable(|table| unsafe {
            table.set_handlers = Some(bind);
            let doc = bake_vnext_doc_new(table, root);
            table.set_handlers = None;
            assert_eq!(bake_vnext_doc_load_baked(doc, bytes.as_ptr(), END), 0);
            bake_vnext_doc_commit(doc, 320., 480.);
            let [list_id, child_id] = IDS.take();
            let list = bake_vnext_doc_node_by_id(doc, list_id);
            let child = bake_vnext_doc_node_by_id(doc, child_id);
            assert!(!child.is_null() && !list.is_null() && list != child);
            assert!(bake_vnext_doc_node_by_id(doc, child_id ^ (1 << 32)).is_null());
            let t = Transform2D {
                tx: 11.,
                ..Transform2D::IDENTITY
            };
            bake_vnext_node_set_transform_direct(doc, child, &t, 17., 70.);
            bake_vnext_node_set_opacity_direct(doc, child, 0.25);
            bake_vnext_node_list_scroll_to(doc, list, 62., 1);
            bake_vnext_doc_free(doc);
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
            let doc = bake_vnext_doc_new(table, root);
            let list = append(doc, Tag::List);
            let slot = (*doc).create_baked_node(Tag::View);
            (*doc).insert_node(list, slot, null_mut());
            bake_vnext_doc_commit(doc, 320., 480.);
            bake_vnext_doc_set_scroll_offset(doc, list, 4., 5.);
            bake_vnext_doc_set_scroll_offset(doc, list, f32::NAN, 0.);
            bake_vnext_doc_set_list_content_size(doc, list, 320., 990.);
            bake_vnext_doc_set_list_slot_layout(doc, list, (*slot).view, 3, 9., 100.);
            bake_vnext_doc_set_list_slot_layout(doc, list, root, 7, 0., 0.);
            assert_eq!(((*list).scroll_x, (*list).scroll_y), (4., 5.));
            assert_eq!((*list).list_content_extent, Some((320., 990.)));
            assert_eq!((*slot).list_slot_row(), Some(3));
            assert_eq!(bake_core::node::list_slot_offset(slot), (9., 100.));
            bake_vnext_doc_set_list_slot_layout(doc, list, (*slot).view, -1, 0., 0.);
            assert!(bake_core::node::is_list_slot_unbound(slot));
            bake_vnext_doc_free(doc);
        });
    }

    #[test]
    fn binary_snapshot_mounts_and_font_invalidation_remeasures() {
        let mut mock = MockHostConfig::new();
        let root = mock.root_view().0 as *mut c_void;
        mock.with_c_vtable(|table| unsafe {
            let source = bake_vnext_doc_new(table, root);
            let text = append(source, Tag::Text);
            (*source).set_text(text, "Hello");
            let bytes = encode_baked_from_doc(&*source, "", 0, 0, 320., 480.);
            bake_vnext_doc_free(source);

            let doc = bake_vnext_doc_new(table, root);
            assert_eq!(
                bake_vnext_doc_load_baked(doc, null(), 0),
                BakedError::TooShort as i32
            );
            assert_eq!(
                bake_vnext_doc_load_baked(doc, bytes.as_ptr(), usize::MAX),
                BakedError::NullArg as i32
            );
            assert_eq!(
                bake_vnext_doc_load_baked(doc, null(), 1),
                BakedError::NullArg as i32
            );
            assert_eq!(
                bake_vnext_doc_load_baked(doc, bytes.as_ptr(), 3),
                BakedError::TooShort as i32
            );
            assert_eq!(
                bake_vnext_doc_load_baked(doc, bytes.as_ptr(), bytes.len()),
                0
            );
            bake_vnext_doc_set_environment(doc, 1, 3., 1, c"ar-EG".as_ptr(), 5);
            bake_vnext_doc_set_environment(doc, 0, 1., 0, [255u8].as_ptr().cast(), 1);
            assert!((*doc).dark_mode && (*doc).rtl);
            assert_eq!((*doc).dpr, 3.);
            assert_eq!((*doc).locale, "ar-EG");
            bake_vnext_doc_commit(doc, 320., 480.);
            let layouts = (*doc).layout_runs;
            bake_vnext_doc_invalidate_font_metrics(doc);
            assert!((*doc).layout_dirty());
            bake_vnext_doc_commit(doc, 320., 480.);
            assert_eq!((*doc).layout_runs, layouts + 1);
            bake_vnext_doc_free(doc);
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
            assert!(bake_vnext_doc_new(null(), null_mut()).is_null());
            assert!(bake_vnext_doc_root(null_mut()).is_null());
            assert_eq!(bake_vnext_doc_commit(null_mut(), 1., 1.).nodes_visited, 0);
            bake_vnext_doc_free(null_mut());
            let a = bake_vnext_doc_new(&CHostVTable::default(), null_mut());
            let b = bake_vnext_doc_new(&CHostVTable::default(), null_mut());
            let node = append(a, Tag::View);
            bake_vnext_node_set_opacity_direct(b, node, 0.2);
            assert!((*node).direct_opacity.is_none());
            let id = u64::from((*node).layout_id);
            assert_eq!(bake_vnext_doc_node_by_id(a, id), node);
            assert!(bake_vnext_doc_node_by_id(b, id).is_null());
            (*a).remove_node(bake_vnext_doc_root(a), node);
            let replacement = append(a, Tag::View);
            let next = u64::from((*replacement).layout_id);
            assert_ne!(id, next);
            assert!(bake_vnext_doc_node_by_id(a, id).is_null());
            assert_eq!(bake_vnext_doc_node_by_id(a, next), replacement);
            bake_vnext_doc_free(a);
            bake_vnext_doc_free(b);
        }
    }
}
