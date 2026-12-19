//! Cached CSS `mask-image` diffing and JNI emission for Android `BakeViewHost`.

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::node::Node;
use bake_core::paint_effects::{
    MAX_MASK_BITMAP_DIM, compute_mask_tile_layout, extract_mask_spec, mask_gradient_fingerprint,
    raster_mask_gradient_straight_rgba,
};
use bake_core::style::AppliedBgImageSpec;
use bake_core::tags::{VIEW_KIND_SCROLL, VIEW_KIND_TEXT, VIEW_KIND_VIEW};
use jni::JNIEnv;
use jni::objects::{JObject, JValue};
use jni::signature::{Primitive, ReturnType};
use jni::sys::{JNI_FALSE, JNI_TRUE, jint};

use crate::host_jni::{AndroidDirectInstance, METHODS, view_obj};

#[derive(Clone, PartialEq)]
pub(crate) struct CachedMaskKey {
    pub url: Option<String>,
    pub layout: AppliedBgImageSpec,
    pub use_luminance: bool,
    pub has_gradient: bool,
    pub grad_key: Option<(u32, u32, u64)>,
}

/// Aligned with `BakeViewHostViews.applyMask`, which applies `BakeMaskDrawer` to `BakeView`
/// (`VIEW_KIND_VIEW` and `VIEW_KIND_SCROLL`) and `BakeText` (`VIEW_KIND_TEXT`).
pub(crate) fn is_mask_eligible_view(vk: u32) -> bool {
    matches!(vk, VIEW_KIND_VIEW | VIEW_KIND_TEXT | VIEW_KIND_SCROLL)
}

unsafe fn clear_cached_mask(
    inst: &AndroidDirectInstance,
    env: &mut JNIEnv,
    view_key: usize,
    view: *mut std::ffi::c_void,
) {
    if inst.mask_cache.borrow_mut().remove(&view_key).is_some() {
        let m = METHODS.get().unwrap();
        let v = JObject::from_raw(view_obj(view));
        let res = env.call_method_unchecked(
            inst.host_ref.as_obj(),
            m.clear_mask,
            ReturnType::Primitive(Primitive::Void),
            &[JValue::Object(&v).as_jni()],
        );
        if res.is_err() {
            let _ = env.exception_clear();
        }
        std::mem::forget(v);
    }
}

pub(crate) unsafe fn sync_mask(
    inst: &AndroidDirectInstance,
    env: &mut JNIEnv,
    node: *mut Node,
    dpr: f32,
) {
    let n = &*node;
    let view_key = n.view as usize;
    let eligible = is_mask_eligible_view(n.effective_view_kind());
    let hidden = n.computed.inherited.visibility == 1 || n.computed.clip_path_empty;
    let extracted = if eligible && !hidden {
        n.css_computed.as_deref().and_then(extract_mask_spec)
    } else {
        None
    };

    let Some(spec) = extracted else {
        clear_cached_mask(inst, env, view_key, n.view);
        return;
    };

    let css_mask = &n.css_computed.as_deref().unwrap().bg.mask;
    let frame = n.applied.snapped_frame.or(n.applied.frame).unwrap_or_default();
    let (grad_dims, grad_key) = if spec.has_gradient && frame.w > 0.0 && frame.h > 0.0 {
        let tile = compute_mask_tile_layout(frame.w, frame.h, frame.w, frame.h, &spec.layout);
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
    if inst.mask_cache.borrow().get(&view_key) == Some(&key) {
        return;
    }

    let mut grad_rgba = grad_dims
        .map(|(gw, gh)| raster_mask_gradient_straight_rgba(css_mask, gw, gh, dpr));
    let Ok(jurl) = env.new_string(spec.url.as_deref().unwrap_or("")) else {
        let _ = env.exception_clear();
        return;
    };
    let (gw, gh, jbuf_opt) = if let (Some((w, h)), Some(buf)) = (grad_dims, grad_rgba.as_mut()) {
        match env.new_direct_byte_buffer(buf.as_mut_ptr(), buf.len()) {
            Ok(jb) => (w as jint, h as jint, Some(jb)),
            Err(_) => {
                let _ = env.exception_clear();
                let _ = env.delete_local_ref(jurl);
                return;
            }
        }
    } else {
        (0, 0, None)
    };

    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(n.view));
    let null_obj = JObject::null();
    let buf_obj: &JObject = match jbuf_opt.as_ref() {
        Some(jb) => jb.as_ref(),
        None => &null_obj,
    };
    let call_res = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.apply_mask,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Object(&jurl).as_jni(),
            JValue::Int(spec.layout.size_mode as jint).as_jni(),
            JValue::Int(spec.layout.repeat_mode as jint).as_jni(),
            JValue::Bool(if spec.layout.width_auto != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
            JValue::Bool(if spec.layout.height_auto != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
            JValue::Float(spec.layout.width_pct).as_jni(),
            JValue::Float(spec.layout.width_px).as_jni(),
            JValue::Float(spec.layout.height_pct).as_jni(),
            JValue::Float(spec.layout.height_px).as_jni(),
            JValue::Float(spec.layout.pos_x_pct).as_jni(),
            JValue::Float(spec.layout.pos_x_px).as_jni(),
            JValue::Float(spec.layout.pos_y_pct).as_jni(),
            JValue::Float(spec.layout.pos_y_px).as_jni(),
            JValue::Int(if spec.use_luminance { 1 } else { 0 }).as_jni(),
            JValue::Int(gw).as_jni(),
            JValue::Int(gh).as_jni(),
            JValue::Object(buf_obj).as_jni(),
        ],
    );
    if call_res.is_err() {
        let _ = env.exception_clear();
    } else {
        inst.mask_cache.borrow_mut().insert(view_key, key);
    }
    if let Some(jb) = jbuf_opt {
        let _ = env.delete_local_ref(jb);
    }
    let _ = env.delete_local_ref(jurl);
    std::mem::forget(v);
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_core::doc::{Doc, HostCallbacks};
    use bake_core::tags::{Tag, VIEW_KIND_INPUT};

    #[test]
    fn mask_eligibility_matches_bake_view_and_text_kinds() {
        assert!(is_mask_eligible_view(VIEW_KIND_VIEW));
        assert!(is_mask_eligible_view(VIEW_KIND_TEXT));
        assert!(is_mask_eligible_view(VIEW_KIND_SCROLL));
        assert!(!is_mask_eligible_view(VIEW_KIND_INPUT));
        assert!(!is_mask_eligible_view(999));
    }

    #[test]
    fn span_icon_and_text_nodes_are_mask_eligible() {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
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
            assert!(is_mask_eligible_view((*icon).effective_view_kind()));
            assert!(
                (*icon)
                    .css_computed
                    .as_deref()
                    .and_then(extract_mask_spec)
                    .is_some()
            );

            assert_eq!((*labeled).effective_view_kind(), VIEW_KIND_TEXT);
            assert!(is_mask_eligible_view((*labeled).effective_view_kind()));
            assert!(
                (*labeled)
                    .css_computed
                    .as_deref()
                    .and_then(extract_mask_spec)
                    .is_some()
            );
        }
    }
}
