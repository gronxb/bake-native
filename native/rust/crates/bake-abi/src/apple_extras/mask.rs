//! Cached CSS `mask-image` diffing and emission for Apple hosts (`bake_native_doc_sync_masks`).

use std::collections::{HashMap, HashSet};
use std::ffi::c_void;
use std::os::raw::c_char;

use bake_core::node::Node;
use bake_core::paint_effects::{
    MAX_MASK_BITMAP_DIM, compute_mask_tile_layout, extract_mask_spec, mask_gradient_fingerprint,
    raster_mask_gradient_straight_rgba,
};
use bake_core::style::AppliedBgImageSpec;
use bake_core::tags::{
    DISPLAY_NONE, VIEW_KIND_INPUT, VIEW_KIND_SCROLL, VIEW_KIND_TEXT, VIEW_KIND_VIEW,
};

use super::cache::{DocExtrasCache, prune_stale_keys};
use super::{BakeAppleMaskCb, BakeAppleMaskSpec};

#[derive(Clone, PartialEq)]
pub(super) struct CachedMaskKey {
    pub url: Option<String>,
    pub layout: AppliedBgImageSpec,
    pub use_luminance: bool,
    pub has_gradient: bool,
    pub grad_key: Option<(u32, u32, u64)>,
}

fn is_mask_eligible_view(vk: u32) -> bool {
    matches!(
        vk,
        VIEW_KIND_VIEW | VIEW_KIND_TEXT | VIEW_KIND_SCROLL | VIEW_KIND_INPUT
    )
}

pub(super) unsafe fn sync_masks(
    cache: &mut DocExtrasCache,
    ctx: *mut c_void,
    root: *const Node,
    dpr: f32,
    cb: BakeAppleMaskCb,
) {
    let mut visited: HashSet<usize> = HashSet::new();
    walk_masks(&mut cache.masks, &mut visited, ctx, root, dpr, cb);
    prune_stale_keys(&mut cache.masks, &visited);
}

unsafe fn walk_masks(
    cache: &mut HashMap<usize, CachedMaskKey>,
    visited: &mut HashSet<usize>,
    ctx: *mut c_void,
    node: *const Node,
    dpr: f32,
    cb: BakeAppleMaskCb,
) {
    if node.is_null() || (*node).removed {
        return;
    }
    let n = &*node;
    if !n.is_root && n.computed.display == DISPLAY_NONE {
        return;
    }

    if !n.is_root && !n.view.is_null() {
        let view_key = n.view as usize;
        visited.insert(view_key);
        let eligible = is_mask_eligible_view(n.effective_view_kind());
        let hidden = n.computed.inherited.visibility == 1 || n.computed.clip_path_empty;
        let extracted = if eligible && !hidden {
            n.css_computed.as_deref().and_then(extract_mask_spec)
        } else {
            None
        };

        if let Some(spec) = extracted {
            let css_mask = &n.css_computed.as_deref().unwrap().bg.mask;
            let frame = n
                .applied
                .snapped_frame
                .or(n.applied.frame)
                .unwrap_or_default();
            let (grad_dims, grad_key) = if spec.has_gradient && frame.w > 0.0 && frame.h > 0.0 {
                let tile =
                    compute_mask_tile_layout(frame.w, frame.h, frame.w, frame.h, &spec.layout);
                let (gw, gh) = match tile {
                    Some(t) => (
                        ((t.draw_w * dpr).round().max(1.0) as u32).min(MAX_MASK_BITMAP_DIM),
                        ((t.draw_h * dpr).round().max(1.0) as u32).min(MAX_MASK_BITMAP_DIM),
                    ),
                    None => (
                        ((frame.w * dpr).round().max(1.0) as u32).min(MAX_MASK_BITMAP_DIM),
                        ((frame.h * dpr).round().max(1.0) as u32).min(MAX_MASK_BITMAP_DIM),
                    ),
                };
                let fp = mask_gradient_fingerprint(css_mask);
                (Some((gw, gh)), Some((gw, gh, fp)))
            } else {
                (None, None)
            };

            let key = CachedMaskKey {
                url: spec.url.clone(),
                layout: spec.layout,
                use_luminance: spec.use_luminance,
                has_gradient: spec.has_gradient,
                grad_key,
            };

            if cache.get(&view_key) != Some(&key) {
                let grad_rgba = grad_dims
                    .map(|(gw, gh)| raster_mask_gradient_straight_rgba(css_mask, gw, gh, dpr));
                let (gw, gh, gptr, glen) = match (&grad_dims, &grad_rgba) {
                    (Some((w, h)), Some(buf)) => (*w, *h, buf.as_ptr(), buf.len()),
                    _ => (0, 0, std::ptr::null(), 0),
                };
                let url_bytes = spec.url.as_deref().unwrap_or("").as_bytes();
                let c_spec = BakeAppleMaskSpec {
                    url: if url_bytes.is_empty() {
                        std::ptr::null()
                    } else {
                        url_bytes.as_ptr() as *const c_char
                    },
                    url_len: url_bytes.len(),
                    size_mode: spec.layout.size_mode,
                    repeat_mode: spec.layout.repeat_mode,
                    width_auto: spec.layout.width_auto,
                    height_auto: spec.layout.height_auto,
                    width_pct: spec.layout.width_pct,
                    width_px: spec.layout.width_px,
                    height_pct: spec.layout.height_pct,
                    height_px: spec.layout.height_px,
                    pos_x_pct: spec.layout.pos_x_pct,
                    pos_x_px: spec.layout.pos_x_px,
                    pos_y_pct: spec.layout.pos_y_pct,
                    pos_y_px: spec.layout.pos_y_px,
                    mask_mode: u8::from(spec.use_luminance),
                    has_gradient: u8::from(grad_rgba.is_some()),
                    grad_width: gw,
                    grad_height: gh,
                    grad_rgba: gptr,
                    grad_rgba_len: glen,
                };
                cb(ctx, n.view, &c_spec);
                cache.insert(view_key, key);
            }
        } else if cache.remove(&view_key).is_some() {
            cb(ctx, n.view, std::ptr::null());
        }
    }

    for &child in &n.children {
        walk_masks(cache, visited, ctx, child, dpr, cb);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::apple_extras::{bake_native_doc_release_extras, bake_native_doc_sync_masks};
    use bake_core::doc::NativeDoc as Doc;
    use bake_core::tags::Tag;
    use bake_host::CHostVTable;

    unsafe extern "C" fn create_view(
        _ctx: *mut c_void,
        _kind: bake_host::HostNodeKind,
        _custom: u32,
    ) -> *mut c_void {
        Box::into_raw(Box::new(1u8)) as *mut c_void
    }

    unsafe extern "C" fn release_view(_ctx: *mut c_void, view: *mut c_void) {
        if !view.is_null() {
            drop(Box::from_raw(view as *mut u8));
        }
    }

    #[test]
    fn sync_masks_emits_caches_and_clears_on_none() {
        #[derive(Default)]
        struct Seen {
            urls: Vec<Option<String>>,
            modes: Vec<u8>,
        }
        unsafe extern "C" fn on_mask(
            ctx: *mut c_void,
            _view: *mut c_void,
            spec: *const BakeAppleMaskSpec,
        ) {
            let seen = &mut *(ctx as *mut Seen);
            if spec.is_null() {
                seen.urls.push(None);
            } else {
                let s = &*spec;
                let url = if s.url.is_null() || s.url_len == 0 {
                    String::new()
                } else {
                    String::from_utf8_lossy(std::slice::from_raw_parts(
                        s.url as *const u8,
                        s.url_len,
                    ))
                    .into_owned()
                };
                seen.urls.push(Some(url));
                seen.modes.push(s.mask_mode);
            }
        }

        unsafe {
            let mut host = CHostVTable::default();
            host.create_view = Some(create_view);
            host.release_view = Some(release_view);
            let root_sentinel = Box::into_raw(Box::new(0u8)) as *mut c_void;
            let mut doc = Doc::new_with_host(host, root_sentinel);
            doc.dpr = 2.0;
            let icon = doc.create_node(Tag::Div);
            doc.set_attr(
                icon,
                "style",
                Some("width: 24px; height: 24px; background-color: #2563eb; mask-image: url(\"data:image/svg+xml,%3Csvg/%3E\"); mask-size: contain; mask-position: center; mask-repeat: no-repeat; mask-mode: alpha;"),
            );
            doc.insert_node(doc.root, icon, std::ptr::null_mut());
            doc.commit(200.0, 200.0);

            let mut seen = Seen::default();
            let doc_ptr: *const Doc = &*doc;
            bake_native_doc_sync_masks(
                doc_ptr,
                (&mut seen as *mut Seen) as *mut c_void,
                2.0,
                Some(on_mask),
            );
            assert_eq!(
                seen.urls,
                vec![Some("data:image/svg+xml,%3Csvg/%3E".into())]
            );
            assert_eq!(seen.modes, vec![0]);

            // Second sync with unchanged mask hits cache (no duplicate callback).
            bake_native_doc_sync_masks(
                doc_ptr,
                (&mut seen as *mut Seen) as *mut c_void,
                2.0,
                Some(on_mask),
            );
            assert_eq!(seen.urls.len(), 1);

            // Clearing mask-image to none emits NULL clear callback.
            doc.set_attr(
                icon,
                "style",
                Some("width: 24px; height: 24px; background-color: #2563eb; mask-image: none;"),
            );
            doc.commit(200.0, 200.0);
            bake_native_doc_sync_masks(
                doc_ptr,
                (&mut seen as *mut Seen) as *mut c_void,
                2.0,
                Some(on_mask),
            );
            assert_eq!(seen.urls.last(), Some(&None));
            bake_native_doc_release_extras(doc_ptr);
            drop(doc);
            drop(Box::from_raw(root_sentinel as *mut u8));
        }
    }

    #[test]
    fn sync_masks_emits_for_span_icon_and_text_nodes() {
        #[derive(Default)]
        struct Seen {
            events: Vec<(usize, Option<String>)>,
        }
        unsafe extern "C" fn on_mask(
            ctx: *mut c_void,
            view: *mut c_void,
            spec: *const BakeAppleMaskSpec,
        ) {
            let seen = &mut *(ctx as *mut Seen);
            if spec.is_null() {
                seen.events.push((view as usize, None));
            } else {
                let s = &*spec;
                let url = if s.url.is_null() || s.url_len == 0 {
                    String::new()
                } else {
                    String::from_utf8_lossy(std::slice::from_raw_parts(
                        s.url as *const u8,
                        s.url_len,
                    ))
                    .into_owned()
                };
                seen.events.push((view as usize, Some(url)));
            }
        }

        unsafe {
            let mut host = CHostVTable::default();
            host.create_view = Some(create_view);
            host.release_view = Some(release_view);
            let root_sentinel = Box::into_raw(Box::new(0u8)) as *mut c_void;
            let mut doc = Doc::new_with_host(host, root_sentinel);
            doc.dpr = 2.0;

            let icon = doc.create_node(Tag::Span);
            doc.set_attr(
                icon,
                "style",
                Some(
                    "display: inline-block; width: 24px; height: 24px; background-color: #2563eb; mask-image: url(\"data:image/svg+xml,%3Csvg/%3E\");",
                ),
            );
            doc.insert_node(doc.root, icon, std::ptr::null_mut());

            let labeled = doc.create_node(Tag::Span);
            doc.set_text(labeled, "Hi");
            doc.set_attr(
                labeled,
                "style",
                Some(
                    "display: inline-block; background-color: #2563eb; mask-image: url(\"data:image/svg+xml,%3Csvg/%3E\");",
                ),
            );
            doc.insert_node(doc.root, labeled, std::ptr::null_mut());
            doc.commit(200.0, 200.0);

            assert_eq!((*icon).effective_view_kind(), VIEW_KIND_TEXT);
            assert_eq!((*labeled).effective_view_kind(), VIEW_KIND_TEXT);

            let mut seen = Seen::default();
            let doc_ptr: *const Doc = &*doc;
            bake_native_doc_sync_masks(
                doc_ptr,
                (&mut seen as *mut Seen) as *mut c_void,
                2.0,
                Some(on_mask),
            );
            assert_eq!(
                seen.events,
                vec![
                    (
                        (*icon).view as usize,
                        Some("data:image/svg+xml,%3Csvg/%3E".into())
                    ),
                    (
                        (*labeled).view as usize,
                        Some("data:image/svg+xml,%3Csvg/%3E".into())
                    ),
                ]
            );

            // Clearing mask-image on icon emits NULL clear only for icon.
            doc.set_attr(
                icon,
                "style",
                Some("display: inline-block; width: 24px; height: 24px; background-color: #2563eb; mask-image: none;"),
            );
            doc.commit(200.0, 200.0);
            bake_native_doc_sync_masks(
                doc_ptr,
                (&mut seen as *mut Seen) as *mut c_void,
                2.0,
                Some(on_mask),
            );
            assert_eq!(seen.events.last(), Some(&((*icon).view as usize, None)));
            bake_native_doc_release_extras(doc_ptr);
            drop(doc);
            drop(Box::from_raw(root_sentinel as *mut u8));
        }
    }
}
