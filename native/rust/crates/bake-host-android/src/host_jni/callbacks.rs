//! Direct `bake-core` `HostCallbacks` for view lifecycle, tree hierarchy, geometry, visual
//! styling, sticky constraints, and 2D transforms.

use std::ffi::c_void;
use std::sync::atomic::Ordering;

use bake_core::doc::{Doc, HostCallbacks};
use bake_core::sticky::StickyConstraint;
use bake_core::style::{AppliedVisual, Transform2D};
use jni::objects::{JObject, JValue};
use jni::signature::{Primitive, ReturnType};
use jni::sys::jint;

use super::callbacks_content::{
    cb_font_metrics, cb_measure_text, cb_on_motion_end, cb_present_canvas, cb_set_a11y,
    cb_set_background_image, cb_set_control, cb_set_custom_floats, cb_set_custom_payload,
    cb_set_focus, cb_set_handlers, cb_set_image, cb_set_list_config, cb_set_scroll_to, cb_set_text,
};
use super::encode::{
    encode_visual_flags, has_non_uniform_border_widths, is_pure_translate, should_batch_translation,
};
use super::instance::{AndroidDirectInstance, AndroidViewHandle, view_id, view_obj};
use super::methods::METHODS;

pub(super) fn attach_doc_extras(doc: &mut Doc) {
    doc.present_canvas = Some(cb_present_canvas);
    doc.styled_measure = Some(crate::css_extras::cb_styled_measure_text);
    doc.styled_font_metrics = Some(crate::css_extras::cb_styled_font_metrics);
    doc.supports_inline_fragments = true;
}

pub(super) fn build_host_callbacks(inst_ptr: *mut AndroidDirectInstance) -> HostCallbacks {
    HostCallbacks {
        ctx: inst_ptr as *mut c_void,
        create_view: Some(cb_create_view),
        create_custom_view: Some(cb_create_custom_view),
        release_view: Some(cb_release_view),
        insert_child: Some(cb_insert_child),
        remove_child: Some(cb_remove_child),
        set_frame: Some(cb_set_frame),
        set_visual: Some(cb_set_visual),
        set_transform: Some(cb_set_transform),
        set_text: Some(cb_set_text),
        set_image: Some(cb_set_image),
        set_custom_floats: Some(cb_set_custom_floats),
        set_custom_payload: Some(cb_set_custom_payload),
        set_control: Some(cb_set_control),
        set_list_config: Some(cb_set_list_config),
        set_sticky: Some(cb_set_sticky),
        set_scroll_to: Some(cb_set_scroll_to),
        set_handlers: Some(cb_set_handlers),
        measure_text: Some(cb_measure_text),
        set_a11y: Some(cb_set_a11y),
        set_focus: Some(cb_set_focus),
        set_background_image: Some(cb_set_background_image),
        on_motion_end: Some(cb_on_motion_end),
        font_metrics: Some(cb_font_metrics),
    }
}

unsafe extern "C" fn cb_create_view(ctx: *mut c_void, view_kind: u32) -> *mut c_void {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return std::ptr::null_mut() };
    let m = METHODS.get().unwrap();
    let res = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.create_view,
        ReturnType::Object,
        &[JValue::Int(view_kind as jint).as_jni()],
    );
    let Ok(val) = res else { return std::ptr::null_mut() };
    let Ok(obj) = val.l() else { return std::ptr::null_mut() };
    if obj.is_null() {
        return std::ptr::null_mut();
    }
    let Ok(gref) = env.new_global_ref(&obj) else { return std::ptr::null_mut() };
    let id = env
        .call_method_unchecked(
            inst.host_ref.as_obj(),
            m.register_view,
            ReturnType::Primitive(Primitive::Int),
            &[JValue::Object(&obj).as_jni()],
        )
        .ok()
        .and_then(|v| v.i().ok())
        .unwrap_or(-1);
    let _ = env.delete_local_ref(obj);
    Box::into_raw(Box::new(AndroidViewHandle { gref, id })) as *mut c_void
}

unsafe extern "C" fn cb_create_custom_view(
    ctx: *mut c_void,
    view_kind: u32,
    custom_type_id: u32,
) -> *mut c_void {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return std::ptr::null_mut() };
    let m = METHODS.get().unwrap();
    let res = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.create_custom_view,
        ReturnType::Object,
        &[
            JValue::Int(view_kind as jint).as_jni(),
            JValue::Int(custom_type_id as jint).as_jni(),
        ],
    );
    let Ok(val) = res else { return std::ptr::null_mut() };
    let Ok(obj) = val.l() else { return std::ptr::null_mut() };
    if obj.is_null() {
        return std::ptr::null_mut();
    }
    let Ok(gref) = env.new_global_ref(&obj) else { return std::ptr::null_mut() };
    let id = env
        .call_method_unchecked(
            inst.host_ref.as_obj(),
            m.register_view,
            ReturnType::Primitive(Primitive::Int),
            &[JValue::Object(&obj).as_jni()],
        )
        .ok()
        .and_then(|v| v.i().ok())
        .unwrap_or(-1);
    let _ = env.delete_local_ref(obj);
    Box::into_raw(Box::new(AndroidViewHandle { gref, id })) as *mut c_void
}

unsafe extern "C" fn cb_release_view(ctx: *mut c_void, view: *mut c_void) {
    if !view.is_null() {
        let view_key = view as usize;
        let handle = Box::from_raw(view as *mut AndroidViewHandle);
        if !ctx.is_null() {
            let inst = &*(ctx as *const AndroidDirectInstance);
            inst.effects_cache.borrow_mut().remove(&view_key);
            inst.mask_cache.borrow_mut().remove(&view_key);
            inst.text_extras_cache.borrow_mut().remove(&view_key);
            inst.list_flags_cache.borrow_mut().remove(&view_key);
            inst.list_prepend_seq_cache.borrow_mut().remove(&view_key);
            inst.list_scroll_index_seq_cache.borrow_mut().remove(&view_key);
            if handle.id >= 0 && !inst.host_ref.as_obj().is_null() {
                if let Some(mut env) = inst.env() {
                    inst.flush_pending_translations(&mut env);
                    let m = METHODS.get().unwrap();
                    let _ = env.call_method_unchecked(
                        inst.host_ref.as_obj(),
                        m.unregister_view,
                        ReturnType::Primitive(Primitive::Void),
                        &[JValue::Int(handle.id as jint).as_jni()],
                    );
                }
            }
        }
        drop(handle);
    }
}

unsafe extern "C" fn cb_insert_child(
    ctx: *mut c_void,
    parent: *mut c_void,
    child: *mut c_void,
    index: i32,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let p = JObject::from_raw(view_obj(parent));
    let c = JObject::from_raw(view_obj(child));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.insert_child,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&p).as_jni(),
            JValue::Object(&c).as_jni(),
            JValue::Int(index as jint).as_jni(),
        ],
    );
    std::mem::forget(p);
    std::mem::forget(c);
}

unsafe extern "C" fn cb_remove_child(ctx: *mut c_void, parent: *mut c_void, child: *mut c_void) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    if inst.host_ref.as_obj().is_null() {
        return;
    }
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let p_obj = view_obj(parent);
    let c_obj = view_obj(child);
    if p_obj.is_null() || c_obj.is_null() {
        return;
    }
    let p = JObject::from_raw(p_obj);
    let c = JObject::from_raw(c_obj);
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.remove_child,
        ReturnType::Primitive(Primitive::Void),
        &[JValue::Object(&p).as_jni(), JValue::Object(&c).as_jni()],
    );
    std::mem::forget(p);
    std::mem::forget(c);
}

unsafe extern "C" fn cb_set_frame(
    ctx: *mut c_void,
    view: *mut c_void,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_frame,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Float(x).as_jni(),
            JValue::Float(y).as_jni(),
            JValue::Float(w).as_jni(),
            JValue::Float(h).as_jni(),
        ],
    );
    std::mem::forget(v);
}

unsafe extern "C" fn cb_set_visual(
    ctx: *mut c_void,
    view: *mut c_void,
    visual: *const AppliedVisual,
) {
    if visual.is_null() {
        return;
    }
    let vis = &*visual;
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_visual,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Int(vis.bg_argb as jint).as_jni(),
            JValue::Float(vis.radius_tl).as_jni(),
            JValue::Float(vis.radius_tr).as_jni(),
            JValue::Float(vis.radius_br).as_jni(),
            JValue::Float(vis.radius_bl).as_jni(),
            JValue::Float(vis.border_width).as_jni(),
            JValue::Int(vis.border_argb as jint).as_jni(),
            JValue::Float(vis.opacity).as_jni(),
            JValue::Int(if vis.overflow_clip { 1 } else { 0 }).as_jni(),
            JValue::Float(vis.shadow.elevation).as_jni(),
            JValue::Int(vis.z_index as jint).as_jni(),
            JValue::Int(encode_visual_flags(vis) as jint).as_jni(),
        ],
    );
    // Sides of different widths (`border-width: 2px 8px`): setVisual sent the widest for all.
    let w = vis.border_widths;
    if has_non_uniform_border_widths(w) {
        let _ = env.call_method_unchecked(
            inst.host_ref.as_obj(),
            m.apply_border_widths,
            ReturnType::Primitive(Primitive::Void),
            &[
                JValue::Object(&v).as_jni(),
                JValue::Float(w[0]).as_jni(),
                JValue::Float(w[1]).as_jni(),
                JValue::Float(w[2]).as_jni(),
                JValue::Float(w[3]).as_jni(),
            ],
        );
    }
    let s = &vis.shadow;
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.apply_shadow,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Int(s.color_argb as jint).as_jni(),
            JValue::Float(s.offset_x).as_jni(),
            JValue::Float(s.offset_y).as_jni(),
            JValue::Float(s.radius).as_jni(),
            JValue::Float(s.opacity).as_jni(),
        ],
    );
    let g = &vis.gradient;
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.apply_gradient,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Float(g.angle_deg).as_jni(),
            JValue::Int(g.stop_count as jint).as_jni(),
            JValue::Int(g.colors[0] as jint).as_jni(),
            JValue::Int(g.colors[1] as jint).as_jni(),
            JValue::Int(g.colors[2] as jint).as_jni(),
            JValue::Int(g.colors[3] as jint).as_jni(),
            JValue::Float(g.stops[0]).as_jni(),
            JValue::Float(g.stops[1]).as_jni(),
            JValue::Float(g.stops[2]).as_jni(),
            JValue::Float(g.stops[3]).as_jni(),
        ],
    );
    std::mem::forget(v);
}

unsafe extern "C" fn cb_set_sticky(
    ctx: *mut c_void,
    view: *mut c_void,
    constraint: *const StickyConstraint,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(view));
    let sc = if constraint.is_null() {
        StickyConstraint::default()
    } else {
        *constraint
    };
    if sc.edge_mask != 0 {
        inst.has_sticky.store(true, Ordering::Relaxed);
    }
    inst.flush_pending_translations(&mut env);
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.apply_sticky,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Int(sc.edge_mask as jint).as_jni(),
            JValue::Float(sc.inset_top).as_jni(),
            JValue::Float(sc.inset_right).as_jni(),
            JValue::Float(sc.inset_bottom).as_jni(),
            JValue::Float(sc.inset_left).as_jni(),
            JValue::Float(sc.flow_x).as_jni(),
            JValue::Float(sc.flow_y).as_jni(),
            JValue::Float(sc.flow_w).as_jni(),
            JValue::Float(sc.flow_h).as_jni(),
            JValue::Float(sc.limit_x).as_jni(),
            JValue::Float(sc.limit_y).as_jni(),
            JValue::Float(sc.limit_w).as_jni(),
            JValue::Float(sc.limit_h).as_jni(),
        ],
    );
    std::mem::forget(v);
}

unsafe extern "C" fn cb_set_transform(
    ctx: *mut c_void,
    view: *mut c_void,
    transform: *const Transform2D,
    origin_x: f32,
    origin_y: f32,
) {
    if transform.is_null() {
        return;
    }
    let tr = &*transform;
    let inst = &*(ctx as *const AndroidDirectInstance);
    let pure_translate = is_pure_translate(tr, origin_x, origin_y);
    if should_batch_translation(
        pure_translate,
        inst.batching_translations.get(),
        inst.has_sticky.load(Ordering::Relaxed),
        inst.has_non_translate.load(Ordering::Relaxed),
    ) {
        let id = view_id(view);
        if id >= 0 {
            inst.pending_tx.borrow_mut().push(id, tr.tx, tr.ty);
            return;
        }
    }
    if !pure_translate {
        inst.has_non_translate.store(true, Ordering::Relaxed);
    }
    let Some(mut env) = inst.env() else { return };
    if !pure_translate {
        inst.flush_pending_translations(&mut env);
    }
    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_transform_matrix,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Float(tr.a).as_jni(),
            JValue::Float(tr.b).as_jni(),
            JValue::Float(tr.c).as_jni(),
            JValue::Float(tr.d).as_jni(),
            JValue::Float(tr.tx).as_jni(),
            JValue::Float(tr.ty).as_jni(),
            JValue::Float(origin_x).as_jni(),
            JValue::Float(origin_y).as_jni(),
        ],
    );
    std::mem::forget(v);
}
