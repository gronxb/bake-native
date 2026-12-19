//! C entry points for the native host. All calls are serialized on the document thread.
//! The caller owns the root view and context through free. Nodes are borrowed from this
//! document and must never be used with legacy document/node entry points.
#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::baked::{BakedError, load_baked};
use bake_core::doc::{CommitStats, VNextDoc};
use bake_core::node::Node;
use bake_host::{CHostVTable, Transform2D};
use std::ffi::{c_char, c_void};
use std::ptr::null_mut;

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

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_vnext_doc_free(doc: *mut VNextDoc) {
    if !doc.is_null() {
        drop(Box::from_raw(doc));
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_vnext_doc_root(doc: *mut VNextDoc) -> *mut Node {
    doc.as_ref().map_or(null_mut(), |doc| doc.root)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_vnext_doc_commit(doc: *mut VNextDoc, w: f32, h: f32) -> CommitStats {
    doc.as_mut()
        .map_or_else(CommitStats::default, |doc| doc.commit(w, h))
}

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

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_vnext_doc_invalidate_font_metrics(doc: *mut VNextDoc) {
    if let Some(doc) = doc.as_mut() {
        doc.invalidate_font_metrics();
    }
}

unsafe fn belongs_to(doc: *mut VNextDoc, node: *mut Node) -> bool {
    !doc.is_null() && !node.is_null() && (*node).doc == doc.cast() && !(*node).removed
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_vnext_node_set_transform_direct(
    doc: *mut VNextDoc,
    node: *mut Node,
    t: *const Transform2D,
    ox: f32,
    oy: f32,
) {
    let Some(&t) = t.as_ref() else { return };
    if !belongs_to(doc, node)
        || ![t.a, t.b, t.c, t.d, t.tx, t.ty, ox, oy]
            .into_iter()
            .all(f32::is_finite)
    {
        return;
    }
    // The core compares matrices, while the ABI also permits a pivot-only update.
    let n = &mut *node;
    let style = &mut n.computed;
    if (
        style.transform_origin_x,
        style.transform_origin_y,
        style.transform_origin_px_x,
        style.transform_origin_px_y,
    ) != (ox, oy, 0., 0.)
    {
        style.transform_origin_x = ox;
        style.transform_origin_y = oy;
        style.transform_origin_px_x = 0.;
        style.transform_origin_px_y = 0.;
        if !t.is_identity() {
            n.applied.transform = None;
        }
    }
    (*doc).set_transform_direct(node, t.into());
}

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
            (*doc).set_style(list, StyleKey::ListItemCount, 24., UNIT_POINT);
            (*doc).set_style(list, StyleKey::ListItemHeight, 32., UNIT_POINT);
            assert!(bake_vnext_doc_commit(doc, 320., 640.).host_calls > 0);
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
            bake_vnext_doc_free(a);
            bake_vnext_doc_free(b);
        }
    }
}
