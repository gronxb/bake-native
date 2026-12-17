//! Direct `bake-core` `HostCallbacks` for content, media, controls, measurement, a11y, and motion.

use std::ffi::c_void;

use bake_core::a11y::BakeA11yProps;
use bake_core::node::Node;
use bake_core::style::{AppliedBgImageSpec, AppliedImageSpec, AppliedTextMeta};
use jni::objects::{JFloatArray, JObject, JValue};
use jni::signature::{Primitive, ReturnType};
use jni::sys::{JNI_FALSE, JNI_TRUE, jint, jlong};

use super::encode::{
    default_bg_image_spec, default_image_spec, normalize_max_width, unpack_measured_size,
    utf8_slice_to_str,
};
use super::instance::{AndroidDirectInstance, view_obj};
use super::methods::METHODS;

pub(super) unsafe extern "C" fn cb_set_text(
    ctx: *mut c_void,
    view: *mut c_void,
    utf8: *const u8,
    len: usize,
    meta: *const AppliedTextMeta,
) {
    if meta.is_null() {
        return;
    }
    let tm = &*meta;
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let s = utf8_slice_to_str(utf8, len);
    let Ok(jstr) = env.new_string(s) else { return };
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_text,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Object(&jstr).as_jni(),
            JValue::Int(tm.argb as jint).as_jni(),
            JValue::Float(tm.font_size).as_jni(),
            JValue::Int(tm.weight as jint).as_jni(),
            JValue::Int(tm.max_lines as jint).as_jni(),
            JValue::Int(tm.text_align as jint).as_jni(),
            JValue::Bool(if tm.italic != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
            JValue::Int(tm.text_decoration as jint).as_jni(),
            JValue::Int(tm.text_overflow as jint).as_jni(),
            JValue::Int(tm.direction as jint).as_jni(),
            JValue::Float(tm.line_height).as_jni(),
            JValue::Float(tm.letter_spacing).as_jni(),
            JValue::Float(tm.inset_top).as_jni(),
            JValue::Float(tm.inset_right).as_jni(),
            JValue::Float(tm.inset_bottom).as_jni(),
            JValue::Float(tm.inset_left).as_jni(),
        ],
    );
    let _ = env.delete_local_ref(jstr);
    std::mem::forget(v);
}

pub(super) unsafe extern "C" fn cb_present_canvas(
    ctx: *mut c_void,
    view: *mut c_void,
    width: u32,
    height: u32,
    rgba: *const u8,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    // presentCanvas copies the borrowed RGBA8 span into its reusable Bitmap synchronously.
    let Ok(buffer) =
        env.new_direct_byte_buffer(rgba.cast_mut(), width as usize * height as usize * 4)
    else {
        return;
    };
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        METHODS.get().unwrap().present_canvas,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Int(width as jint).as_jni(),
            JValue::Int(height as jint).as_jni(),
            JValue::Object(&buffer).as_jni(),
        ],
    );
    let _ = env.delete_local_ref(buffer);
}

pub(super) unsafe extern "C" fn cb_set_image(
    ctx: *mut c_void,
    view: *mut c_void,
    src_utf8: *const u8,
    src_len: usize,
    spec: *const AppliedImageSpec,
) {
    let sp = if spec.is_null() {
        default_image_spec()
    } else {
        *spec
    };
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let s = utf8_slice_to_str(src_utf8, src_len);
    let Ok(jstr) = env.new_string(s) else { return };
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_image,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Object(&jstr).as_jni(),
            JValue::Int(sp.object_fit as jint).as_jni(),
            JValue::Float(sp.pos_x_pct).as_jni(),
            JValue::Float(sp.pos_x_px).as_jni(),
            JValue::Float(sp.pos_y_pct).as_jni(),
            JValue::Float(sp.pos_y_px).as_jni(),
            JValue::Float(sp.inset_top).as_jni(),
            JValue::Float(sp.inset_right).as_jni(),
            JValue::Float(sp.inset_bottom).as_jni(),
            JValue::Float(sp.inset_left).as_jni(),
        ],
    );
    std::mem::forget(v);
}

pub(super) unsafe extern "C" fn cb_set_custom_floats(
    ctx: *mut c_void,
    view: *mut c_void,
    custom_type_id: u32,
    data: *const f32,
    n: usize,
    accent_argb: u32,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let mut slot = inst.scratch_floats.borrow_mut();
    let need_alloc = match slot.as_ref() {
        Some((_, len)) => *len != n,
        None => true,
    };
    if need_alloc {
        let Ok(arr) = env.new_float_array(n as i32) else { return };
        if let Ok(gref) = env.new_global_ref(&arr) {
            *slot = Some((gref, n));
        }
        let _ = env.delete_local_ref(arr);
    }
    let Some((gref, _)) = slot.as_ref() else { return };
    let arr = JFloatArray::from_raw(gref.as_obj().as_raw());
    if n > 0 && !data.is_null() {
        let slice = std::slice::from_raw_parts(data, n);
        let _ = env.set_float_array_region(&arr, 0, slice);
    }
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_custom_floats,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Int(custom_type_id as jint).as_jni(),
            JValue::Object(&arr).as_jni(),
            JValue::Int(accent_argb as jint).as_jni(),
        ],
    );
    std::mem::forget(arr);
    std::mem::forget(v);
}

pub(super) unsafe extern "C" fn cb_set_custom_payload(
    ctx: *mut c_void,
    view: *mut c_void,
    custom_type_id: u32,
    utf8: *const u8,
    len: usize,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let s = utf8_slice_to_str(utf8, len);
    let Ok(jstr) = env.new_string(s) else { return };
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_custom_payload,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Int(custom_type_id as jint).as_jni(),
            JValue::Object(&jstr).as_jni(),
        ],
    );
    std::mem::forget(v);
}

pub(super) unsafe extern "C" fn cb_set_control(
    ctx: *mut c_void,
    view: *mut c_void,
    control_kind: u8,
    value_utf8: *const u8,
    value_len: usize,
    checked: u8,
    disabled: u8,
    numeric_value: f64,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let s = utf8_slice_to_str(value_utf8, value_len);
    let Ok(jstr) = env.new_string(s) else { return };
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_control,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Int(control_kind as jint).as_jni(),
            JValue::Object(&jstr).as_jni(),
            JValue::Bool(if checked != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
            JValue::Bool(if disabled != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
            JValue::Double(numeric_value).as_jni(),
        ],
    );
    std::mem::forget(v);
}

pub(super) unsafe extern "C" fn cb_set_list_config(
    ctx: *mut c_void,
    view: *mut c_void,
    item_count: u32,
    item_height: f32,
    horizontal: u8,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let node = super::instance::find_node_by_view_ptr(inst.doc.root, view);
    if !node.is_null() {
        let flags = inst.doc.list_flags(node);
        crate::css_extras::sync_list_flags_for_view(inst, &mut env, view, flags);
    }
    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_list_config,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Int(item_count as jint).as_jni(),
            JValue::Float(item_height).as_jni(),
            JValue::Bool(if horizontal != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
        ],
    );
    std::mem::forget(v);
}

pub(super) unsafe extern "C" fn cb_set_scroll_to(
    ctx: *mut c_void,
    view: *mut c_void,
    x: f32,
    y: f32,
    animated: u8,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_scroll_to,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Float(x).as_jni(),
            JValue::Float(y).as_jni(),
            JValue::Bool(if animated != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
        ],
    );
    std::mem::forget(v);
}

pub(super) unsafe extern "C" fn cb_set_handlers(
    ctx: *mut c_void,
    view: *mut c_void,
    node: *mut Node,
    mask: u32,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_handlers,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Long((node as usize) as jlong).as_jni(),
            JValue::Int(mask as jint).as_jni(),
        ],
    );
    std::mem::forget(v);
}

pub(super) unsafe extern "C" fn cb_measure_text(
    ctx: *mut c_void,
    utf8: *const u8,
    len: usize,
    font_size: f32,
    weight: u16,
    max_lines: u8,
    max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else {
        *out_w = 0.0;
        *out_h = 0.0;
        return;
    };
    let m = METHODS.get().unwrap();
    let s = utf8_slice_to_str(utf8, len);
    let Ok(jstr) = env.new_string(s) else {
        *out_w = 0.0;
        *out_h = 0.0;
        return;
    };
    let max_w_arg = normalize_max_width(max_w);
    let res = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.measure_text,
        ReturnType::Primitive(Primitive::Long),
        &[
            JValue::Object(&jstr).as_jni(),
            JValue::Float(font_size).as_jni(),
            JValue::Int(weight as jint).as_jni(),
            JValue::Int(max_lines as jint).as_jni(),
            JValue::Float(max_w_arg).as_jni(),
        ],
    );
    let packed = res.ok().and_then(|v| v.j().ok()).unwrap_or(0) as u64;
    let (w, h) = unpack_measured_size(packed);
    *out_w = w;
    *out_h = h;
}

/// The core's `font_metrics`: the font `cb_measure_text` measures in (`BakeViewHost.fontMetrics`,
/// the measurer's own line metrics), so a line the core builds from them is the measured line.
pub(super) unsafe extern "C" fn cb_font_metrics(
    ctx: *mut c_void,
    font_size: f32,
    weight: u16,
    out_ascent: *mut f32,
    out_descent: *mut f32,
    out_normal_line_height: *mut f32,
) -> u8 {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return 0 };
    let m = METHODS.get().unwrap();
    let res = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.font_metrics,
        ReturnType::Array,
        &[
            JValue::Float(font_size).as_jni(),
            JValue::Int(weight as jint).as_jni(),
        ],
    );
    let Some(obj) = res.ok().and_then(|v| v.l().ok()) else {
        let _ = env.exception_clear();
        return 0;
    };
    let arr = JFloatArray::from(obj);
    let mut out = [0f32; 3];
    let ok = env.get_float_array_region(&arr, 0, &mut out).is_ok();
    let _ = env.delete_local_ref(arr);
    if !ok {
        let _ = env.exception_clear();
        return 0;
    }
    *out_ascent = out[0];
    *out_descent = out[1];
    *out_normal_line_height = out[2];
    1
}

pub(super) unsafe extern "C" fn cb_set_a11y(
    ctx: *mut c_void,
    view: *mut c_void,
    a11y: *const BakeA11yProps,
) {
    if view.is_null() || a11y.is_null() {
        return;
    }
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let p = &*a11y;
    let Ok(jlabel) = env.new_string(utf8_slice_to_str(p.label, p.label_len)) else { return };
    let Ok(jvalue) = env.new_string(utf8_slice_to_str(p.value, p.value_len)) else { return };
    let Ok(jtestid) = env.new_string(utf8_slice_to_str(p.test_id, p.test_id_len)) else { return };
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_a11y,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Int(p.role as jint).as_jni(),
            JValue::Int(p.heading_level as jint).as_jni(),
            JValue::Int(p.flags as jint).as_jni(),
            JValue::Object(&jlabel).as_jni(),
            JValue::Object(&jvalue).as_jni(),
            JValue::Object(&jtestid).as_jni(),
        ],
    );
    std::mem::forget(v);
}

pub(super) unsafe extern "C" fn cb_set_focus(ctx: *mut c_void, view: *mut c_void, focused: u8) {
    if view.is_null() {
        return;
    }
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_focus,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Bool(if focused != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
        ],
    );
    std::mem::forget(v);
}

pub(super) unsafe extern "C" fn cb_set_background_image(
    ctx: *mut c_void,
    view: *mut c_void,
    url: *const u8,
    url_len: usize,
    spec: *const AppliedBgImageSpec,
) {
    if view.is_null() {
        return;
    }
    let sp = if spec.is_null() {
        default_bg_image_spec()
    } else {
        *spec
    };
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let Ok(jurl) = env.new_string(utf8_slice_to_str(url, url_len)) else { return };
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_background_image,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Object(&jurl).as_jni(),
            JValue::Int(sp.size_mode as jint).as_jni(),
            JValue::Int(sp.repeat_mode as jint).as_jni(),
            JValue::Bool(if sp.width_auto != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
            JValue::Bool(if sp.height_auto != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
            JValue::Float(sp.width_pct).as_jni(),
            JValue::Float(sp.width_px).as_jni(),
            JValue::Float(sp.height_pct).as_jni(),
            JValue::Float(sp.height_px).as_jni(),
            JValue::Float(sp.pos_x_pct).as_jni(),
            JValue::Float(sp.pos_x_px).as_jni(),
            JValue::Float(sp.pos_y_pct).as_jni(),
            JValue::Float(sp.pos_y_px).as_jni(),
        ],
    );
    std::mem::forget(v);
}

pub(super) unsafe extern "C" fn cb_on_motion_end(
    ctx: *mut c_void,
    node: *mut Node,
    is_animation: u8,
    name: *const u8,
    name_len: usize,
    elapsed_ms: f64,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let Ok(jname) = env.new_string(utf8_slice_to_str(name, name_len)) else { return };
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.on_motion_end,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Long((node as usize) as jlong).as_jni(),
            JValue::Bool(if is_animation != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
            JValue::Object(&jname).as_jni(),
            JValue::Double(elapsed_ms).as_jni(),
        ],
    );
}
