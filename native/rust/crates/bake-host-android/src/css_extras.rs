//! Android-host CSS extras bridge:
//! - Routes CSS paint effects (`box-shadow` outer/multiple/inset, `outline`, `filter`,
//!   `radial-gradient`, `conic-gradient`) through `bake_core::paint_effects` to Android
//!   `BakeEffectsOverlay` via cached per-view bitmaps.
//! - Forwards CSS `font-family`, `font-synthesis`, `text-shadow`, `font-variant-numeric`,
//!   `text-underline-offset`, and `::placeholder` color to Android `BakeText` / `BakeTextInput`,
//!   and hooks `Doc::styled_measure` / `Doc::styled_font_metrics` into `BakeFontRegistry`.

#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;

use bake_core::doc::HostFontMetrics;
use bake_core::node::Node;
use bake_core::tags::{
    DISPLAY_NONE, VIEW_KIND_CONTROL, VIEW_KIND_INPUT, VIEW_KIND_LIST, VIEW_KIND_TEXT,
    VIEW_KIND_TEXTAREA, VIEW_KIND_VIEW,
};
use bake_core::text_extras::{
    inherited_font_variant_numeric, inherited_underline_offset, placeholder_color_argb,
};
use bake_css::{CssFilterOp, CssShadow, Rgba};
use jni::JNIEnv;
use jni::objects::{JFloatArray, JObject, JValue};
use jni::signature::{Primitive, ReturnType};
use jni::sys::{JNI_FALSE, JNI_TRUE, jint};

use crate::css_effects::{PreparedEffects, prepare_node_box_effects, rasterize_prepared_effects};
use crate::host_jni::{AndroidDirectInstance, METHODS, view_obj};

#[derive(Clone, PartialEq)]
pub(crate) struct CachedEffectsKey {
    prepared: PreparedEffects,
    dpr_bits: u32,
}

fn canonical_underline_offset_bits(offset: Option<f32>) -> u32 {
    match offset {
        Some(v) if v.is_finite() => {
            if v == 0.0 {
                0.0f32.to_bits()
            } else {
                v.to_bits()
            }
        }
        _ => f32::NAN.to_bits(),
    }
}

#[derive(Clone, PartialEq, Eq)]
pub(crate) struct CachedTextExtras {
    font_family_csv: String,
    font_synthesis: u8,
    text_shadow_spec: String,
    font_variant_numeric: u8,
    underline_offset_bits: u32,
    placeholder_color_argb: Option<u32>,
}

fn rgba_to_argb_u32(c: Rgba) -> u32 {
    let a = (c.a.clamp(0.0, 1.0) * 255.0).round() as u32;
    let r = (c.r.clamp(0.0, 1.0) * 255.0).round() as u32;
    let g = (c.g.clamp(0.0, 1.0) * 255.0).round() as u32;
    let b = (c.b.clamp(0.0, 1.0) * 255.0).round() as u32;
    (a << 24) | (r << 16) | (g << 8) | b
}

unsafe fn inherited_font_families(node: *const Node) -> String {
    let mut cur = node;
    while !cur.is_null() {
        let n = &*cur;
        if let Some(cs) = n.css_computed.as_deref() {
            if !cs.font_family.is_empty() {
                return cs.font_family.join(",");
            }
        }
        cur = n.parent;
    }
    String::new()
}

unsafe fn inherited_font_synthesis(node: *const Node) -> u8 {
    let mut cur = node;
    while !cur.is_null() {
        let n = &*cur;
        if let Some(cs) = n.css_computed.as_deref() {
            return (u8::from(cs.font_synthesis_weight))
                | (u8::from(cs.font_synthesis_style) << 1);
        }
        cur = n.parent;
    }
    3
}

unsafe fn inherited_text_shadows(node: *const Node) -> Vec<CssShadow> {
    let mut cur = node;
    while !cur.is_null() {
        let n = &*cur;
        if let Some(cs) = n.css_computed.as_deref() {
            if !cs.fx.text_shadow.is_empty() {
                return cs.fx.text_shadow.clone();
            }
        }
        cur = n.parent;
    }
    Vec::new()
}

fn format_text_shadows(shadows: &[CssShadow]) -> String {
    if shadows.is_empty() {
        return String::new();
    }
    let mut out = String::new();
    for (idx, s) in shadows.iter().enumerate() {
        if idx > 0 {
            out.push(';');
        }
        use std::fmt::Write;
        let _ = write!(
            out,
            "{:.3},{:.3},{:.3},{}",
            s.x,
            s.y,
            s.blur,
            rgba_to_argb_u32(s.color)
        );
    }
    out
}

pub(crate) unsafe fn sync_android_css_extras(inst: &AndroidDirectInstance) {
    let root = inst.doc.root;
    if root.is_null() {
        return;
    }
    let Some(mut env) = inst.env() else { return };
    let dpr = inst.doc.dpr.max(1.0);
    walk_node(inst, &mut env, root, dpr);
}

unsafe fn walk_node(
    inst: &AndroidDirectInstance,
    env: &mut JNIEnv,
    node: *mut Node,
    dpr: f32,
) {
    if node.is_null() || (*node).removed {
        return;
    }
    let n = &*node;
    if !n.is_root && n.computed.display == DISPLAY_NONE {
        return;
    }

    if !n.is_root && !n.view.is_null() {
        sync_box_effects(inst, env, node, dpr);
        sync_text_extras(inst, env, node);
        sync_inline_fragments(inst, env, node);
        sync_backdrop_blur(inst, env, node);
        crate::css_mask::sync_mask(inst, env, node, dpr);
        if n.effective_view_kind() == VIEW_KIND_LIST {
            sync_list_flags_for_view(inst, env, n.view, inst.doc.list_flags(node));
            sync_list_commands_for_view(inst, env, node, n.view);
        }
    }

    for &child in &n.children {
        walk_node(inst, env, child, dpr);
    }
}

unsafe fn clear_cached_effects(
    inst: &AndroidDirectInstance,
    env: &mut JNIEnv,
    view_key: usize,
    view: *mut c_void,
) {
    let had = inst.effects_cache.borrow_mut().remove(&view_key).is_some();
    if had {
        let m = METHODS.get().unwrap();
        let v = JObject::from_raw(view_obj(view));
        let res = env.call_method_unchecked(
            inst.host_ref.as_obj(),
            m.clear_effects_bitmap,
            ReturnType::Primitive(Primitive::Void),
            &[JValue::Object(&v).as_jni()],
        );
        if res.is_err() {
            let _ = env.exception_clear();
        }
        std::mem::forget(v);
    }
}

unsafe fn sync_box_effects(
    inst: &AndroidDirectInstance,
    env: &mut JNIEnv,
    node: *mut Node,
    dpr: f32,
) {
    let n = &*node;
    let view_key = n.view as usize;

    let Some(prepared) = prepare_node_box_effects(
        node,
        inst.doc.input.focused == node,
        inst.doc.input.focus_visible,
        dpr,
    ) else {
        clear_cached_effects(inst, env, view_key, n.view);
        return;
    };

    let key = CachedEffectsKey {
        prepared,
        dpr_bits: dpr.to_bits(),
    };
    {
        let cache = inst.effects_cache.borrow();
        if cache.get(&view_key) == Some(&key) {
            return;
        }
    }

    let Some(mut rendered) = rasterize_prepared_effects(&key.prepared, dpr) else {
        clear_cached_effects(inst, env, view_key, n.view);
        return;
    };
    let Ok(buffer) = env.new_direct_byte_buffer(
        rendered.bitmap.premul_rgba.as_mut_ptr(),
        rendered.bitmap.premul_rgba.len(),
    ) else {
        let _ = env.exception_clear();
        return;
    };
    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(n.view));
    let call_res = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.apply_effects_bitmap,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Float(rendered.outsets_px[0]).as_jni(),
            JValue::Float(rendered.outsets_px[1]).as_jni(),
            JValue::Float(rendered.outsets_px[2]).as_jni(),
            JValue::Float(rendered.outsets_px[3]).as_jni(),
            JValue::Int(rendered.bitmap.width as jint).as_jni(),
            JValue::Int(rendered.bitmap.height as jint).as_jni(),
            JValue::Object(&buffer).as_jni(),
            JValue::Bool(if rendered.suppress_children { JNI_TRUE } else { JNI_FALSE }).as_jni(),
        ],
    );
    let _ = env.delete_local_ref(buffer);
    std::mem::forget(v);
    if call_res.is_ok() {
        inst.effects_cache.borrow_mut().insert(view_key, key);
    } else {
        let _ = env.exception_clear();
    }
}

unsafe fn sync_text_extras(
    inst: &AndroidDirectInstance,
    env: &mut JNIEnv,
    node: *mut Node,
) {
    let n = &*node;
    let vk = n.effective_view_kind();
    let is_input = matches!(vk, VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA);
    if !is_input && vk != VIEW_KIND_TEXT && vk != VIEW_KIND_CONTROL {
        return;
    }
    let view_key = n.view as usize;
    let font_variant_numeric = inherited_font_variant_numeric(node);
    let (font_family_csv, font_synthesis, text_shadow_spec, underline_offset) = if is_input {
        (String::new(), 3, String::new(), None)
    } else {
        let shadows = inherited_text_shadows(node);
        (
            inherited_font_families(node),
            inherited_font_synthesis(node),
            format_text_shadows(&shadows),
            inherited_underline_offset(node).filter(|v| v.is_finite()),
        )
    };
    let underline_offset_bits = canonical_underline_offset_bits(underline_offset);
    let placeholder_color = if is_input {
        placeholder_color_argb(node)
    } else {
        None
    };

    let is_default = font_family_csv.is_empty()
        && font_synthesis == 3
        && text_shadow_spec.is_empty()
        && font_variant_numeric == 0
        && underline_offset.is_none()
        && placeholder_color.is_none();
    let next = CachedTextExtras {
        font_family_csv,
        font_synthesis,
        text_shadow_spec,
        font_variant_numeric,
        underline_offset_bits,
        placeholder_color_argb: placeholder_color,
    };
    let prev = {
        let cache = inst.text_extras_cache.borrow();
        match cache.get(&view_key) {
            Some(p) if *p == next => return,
            None if is_default => return,
            other => other.cloned(),
        }
    };

    let text_changed = match &prev {
        None => {
            !next.font_family_csv.is_empty()
                || next.font_synthesis != 3
                || !next.text_shadow_spec.is_empty()
                || next.font_variant_numeric != 0
                || underline_offset.is_some()
        }
        Some(p) => {
            p.font_family_csv != next.font_family_csv
                || p.font_synthesis != next.font_synthesis
                || p.text_shadow_spec != next.text_shadow_spec
                || p.font_variant_numeric != next.font_variant_numeric
                || p.underline_offset_bits != next.underline_offset_bits
        }
    };
    let placeholder_changed = is_input
        && match &prev {
            None => next.placeholder_color_argb.is_some(),
            Some(p) => p.placeholder_color_argb != next.placeholder_color_argb,
        };

    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(n.view));

    if text_changed {
        let Ok(jfam) = env.new_string(&next.font_family_csv) else {
            std::mem::forget(v);
            return;
        };
        let Ok(jsh) = env.new_string(&next.text_shadow_spec) else {
            let _ = env.delete_local_ref(jfam);
            std::mem::forget(v);
            return;
        };
        let underline_offset_arg = underline_offset.unwrap_or(f32::NAN);
        let _ = env.call_method_unchecked(
            inst.host_ref.as_obj(),
            m.apply_text_extras,
            ReturnType::Primitive(Primitive::Void),
            &[
                JValue::Object(&v).as_jni(),
                JValue::Object(&jfam).as_jni(),
                JValue::Int(next.font_synthesis as jint).as_jni(),
                JValue::Object(&jsh).as_jni(),
                JValue::Int(next.font_variant_numeric as jint).as_jni(),
                JValue::Float(underline_offset_arg).as_jni(),
            ],
        );
        let _ = env.delete_local_ref(jfam);
        let _ = env.delete_local_ref(jsh);
    }

    if placeholder_changed {
        let (has_color, argb) = match next.placeholder_color_argb {
            Some(c) => (JNI_TRUE, c as jint),
            None => (JNI_FALSE, 0),
        };
        let _ = env.call_method_unchecked(
            inst.host_ref.as_obj(),
            m.apply_placeholder_color,
            ReturnType::Primitive(Primitive::Void),
            &[
                JValue::Object(&v).as_jni(),
                JValue::Bool(has_color).as_jni(),
                JValue::Int(argb).as_jni(),
            ],
        );
    }

    std::mem::forget(v);

    let mut cache = inst.text_extras_cache.borrow_mut();
    if is_default {
        cache.remove(&view_key);
    } else {
        cache.insert(view_key, next);
    }
}

unsafe fn sync_inline_fragments(
    inst: &AndroidDirectInstance,
    env: &mut JNIEnv,
    node: *mut Node,
) {
    let n = &*node;
    if n.effective_view_kind() != VIEW_KIND_TEXT {
        return;
    }
    let view_key = n.view as usize;
    let frags = &n.inline_fragments;
    {
        let cache = inst.inline_fragments_cache.borrow();
        if frags.is_empty() {
            if !cache.contains_key(&view_key) {
                return;
            }
        } else if cache.get(&view_key) == Some(frags) {
            return;
        }
    }

    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(n.view));
    if frags.is_empty() {
        let null_obj = JObject::null();
        let _ = env.call_method_unchecked(
            inst.host_ref.as_obj(),
            m.set_inline_fragments,
            ReturnType::Primitive(Primitive::Void),
            &[
                JValue::Object(&v).as_jni(),
                JValue::Object(&null_obj).as_jni(),
                JValue::Object(&null_obj).as_jni(),
            ],
        );
        std::mem::forget(v);
        inst.inline_fragments_cache.borrow_mut().remove(&view_key);
        return;
    }

    let count = frags.len();
    let mut rects = Vec::with_capacity(count * 8);
    for f in frags {
        rects.extend_from_slice(&[
            f.x,
            f.y,
            f.w,
            f.h,
            f.insets[0],
            f.insets[1],
            f.insets[2],
            f.insets[3],
        ]);
    }
    let Ok(j_rects) = env.new_float_array(rects.len() as i32) else {
        std::mem::forget(v);
        return;
    };
    if env.set_float_array_region(&j_rects, 0, &rects).is_err() {
        let _ = env.delete_local_ref(j_rects);
        std::mem::forget(v);
        return;
    }
    let Ok(str_cls) = env.find_class("java/lang/String") else {
        let _ = env.delete_local_ref(j_rects);
        std::mem::forget(v);
        return;
    };
    let Ok(j_texts) = env.new_object_array(count as i32, &str_cls, JObject::null()) else {
        let _ = env.delete_local_ref(str_cls);
        let _ = env.delete_local_ref(j_rects);
        std::mem::forget(v);
        return;
    };
    for (idx, f) in frags.iter().enumerate() {
        if let Ok(js) = env.new_string(&f.text) {
            let _ = env.set_object_array_element(&j_texts, idx as i32, &js);
            let _ = env.delete_local_ref(js);
        }
    }
    let j_rects_obj: JObject = j_rects.into();
    let j_texts_obj: JObject = j_texts.into();
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_inline_fragments,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Object(&j_rects_obj).as_jni(),
            JValue::Object(&j_texts_obj).as_jni(),
        ],
    );
    let _ = env.delete_local_ref(j_texts_obj);
    let _ = env.delete_local_ref(str_cls);
    let _ = env.delete_local_ref(j_rects_obj);
    std::mem::forget(v);
    inst.inline_fragments_cache
        .borrow_mut()
        .insert(view_key, frags.clone());
}

unsafe fn sync_backdrop_blur(
    inst: &AndroidDirectInstance,
    env: &mut JNIEnv,
    node: *mut Node,
) {
    let n = &*node;
    if n.effective_view_kind() != VIEW_KIND_VIEW {
        return;
    }
    let view_key = n.view as usize;
    let hidden = n.computed.inherited.visibility == 1 || n.computed.clip_path_empty;
    let mut radius_dp: f32 = 0.0;
    if !hidden {
        if let Some(cs) = n.css_computed.as_deref() {
            for op in &cs.fx.backdrop_filter {
                if let CssFilterOp::Blur(r) = *op {
                    let rf = r as f32;
                    if rf.is_finite() && rf > 0.05 {
                        radius_dp = rf;
                    }
                }
            }
        }
    }
    let bits = radius_dp.to_bits();
    {
        let cache = inst.backdrop_blur_cache.borrow();
        match cache.get(&view_key).copied() {
            Some(prev) if prev == bits => return,
            None if radius_dp <= 0.05 => return,
            _ => {}
        }
    }

    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(n.view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_backdrop_blur,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Float(radius_dp).as_jni(),
        ],
    );
    std::mem::forget(v);

    let mut cache = inst.backdrop_blur_cache.borrow_mut();
    if radius_dp <= 0.05 {
        cache.remove(&view_key);
    } else {
        cache.insert(view_key, bits);
    }
}

pub(crate) unsafe fn sync_list_flags_for_view(
    inst: &AndroidDirectInstance,
    env: &mut JNIEnv,
    view: *mut c_void,
    flags: u32,
) {
    if view.is_null() {
        return;
    }
    let view_key = view as usize;
    {
        let cache = inst.list_flags_cache.borrow();
        match cache.get(&view_key).copied() {
            Some(prev) if prev == flags => return,
            None if flags == 0 => return,
            _ => {}
        }
    }
    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_list_flags,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Int(flags as jint).as_jni(),
        ],
    );
    std::mem::forget(v);
    let mut cache = inst.list_flags_cache.borrow_mut();
    if flags == 0 {
        cache.remove(&view_key);
    } else {
        cache.insert(view_key, flags);
    }
}

unsafe fn sync_list_commands_for_view(
    inst: &AndroidDirectInstance,
    env: &mut JNIEnv,
    node: *const Node,
    view: *mut c_void,
) {
    if view.is_null() {
        return;
    }
    let view_key = view as usize;
    let m = METHODS.get().unwrap();
    if let Some((seq, delta)) = bake_core::node::parse_list_prepend_attr(node) {
        let prev = inst.list_prepend_seq_cache.borrow().get(&view_key).copied();
        if prev != Some(seq) {
            let v = JObject::from_raw(view_obj(view));
            let _ = env.call_method_unchecked(
                inst.host_ref.as_obj(),
                m.apply_list_prepend,
                ReturnType::Primitive(Primitive::Void),
                &[
                    JValue::Object(&v).as_jni(),
                    JValue::Int(seq as jint).as_jni(),
                    JValue::Int(delta as jint).as_jni(),
                ],
            );
            std::mem::forget(v);
            inst.list_prepend_seq_cache
                .borrow_mut()
                .insert(view_key, seq);
        }
    }
    if let Some((seq, index, animated)) = bake_core::node::parse_list_scroll_index_attr(node) {
        let prev = inst
            .list_scroll_index_seq_cache
            .borrow()
            .get(&view_key)
            .copied();
        if prev != Some(seq) {
            let v = JObject::from_raw(view_obj(view));
            let _ = env.call_method_unchecked(
                inst.host_ref.as_obj(),
                m.apply_list_scroll_to_index,
                ReturnType::Primitive(Primitive::Void),
                &[
                    JValue::Object(&v).as_jni(),
                    JValue::Int(seq as jint).as_jni(),
                    JValue::Int(index as jint).as_jni(),
                    JValue::Bool(if animated { JNI_TRUE } else { JNI_FALSE }).as_jni(),
                ],
            );
            std::mem::forget(v);
            inst.list_scroll_index_seq_cache
                .borrow_mut()
                .insert(view_key, seq);
        }
    }
}

/// Optional Rust-host `Doc::styled_measure` callback wired to Android `BakeFontRegistry`.
#[allow(clippy::too_many_arguments)]
pub(crate) unsafe fn cb_styled_measure_text(
    ctx: *mut c_void,
    families: &[String],
    text: &str,
    font_size: f32,
    weight: u16,
    italic: bool,
    max_lines: u8,
    max_w: f32,
    _word_break: u8,
    font_variant_numeric: u8,
) -> Option<(f32, f32)> {
    if ctx.is_null() || (families.is_empty() && font_variant_numeric == 0) {
        return None;
    }
    let inst = &*(ctx as *const AndroidDirectInstance);
    let mut env = inst.env()?;
    let m = METHODS.get()?;
    let fam_csv = families.join(",");
    let jfam = env.new_string(&fam_csv).ok()?;
    let jtext = env.new_string(text).ok()?;
    let max_w_arg = if max_w.is_finite() { max_w } else { -1.0 };
    // Explicit `@font-face` rules resolve exact static/variable faces without fake bold/oblique.
    let res = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.measure_styled_text,
        ReturnType::Primitive(Primitive::Long),
        &[
            JValue::Object(&jfam).as_jni(),
            JValue::Object(&jtext).as_jni(),
            JValue::Float(font_size).as_jni(),
            JValue::Int(weight as jint).as_jni(),
            JValue::Bool(if italic { JNI_TRUE } else { JNI_FALSE }).as_jni(),
            JValue::Int(max_lines as jint).as_jni(),
            JValue::Float(max_w_arg).as_jni(),
            JValue::Int(0).as_jni(),
            JValue::Int(font_variant_numeric as jint).as_jni(),
        ],
    );
    let _ = env.delete_local_ref(jfam);
    let _ = env.delete_local_ref(jtext);
    let packed = res.ok().and_then(|v| v.j().ok())? as u64;
    if packed == 0 {
        return None;
    }
    let w = f32::from_bits((packed >> 32) as u32);
    let h = f32::from_bits((packed & 0xFFFF_FFFF) as u32);
    Some((w, h))
}

/// Optional Rust-host `Doc::styled_font_metrics` callback wired to Android `BakeFontRegistry`.
pub(crate) unsafe fn cb_styled_font_metrics(
    ctx: *mut c_void,
    families: &[String],
    font_size: f32,
    weight: u16,
    italic: bool,
) -> Option<HostFontMetrics> {
    if ctx.is_null() || families.is_empty() {
        return None;
    }
    let inst = &*(ctx as *const AndroidDirectInstance);
    let mut env = inst.env()?;
    let m = METHODS.get()?;
    let fam_csv = families.join(",");
    let jfam = env.new_string(&fam_csv).ok()?;
    let res = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.styled_font_metrics,
        ReturnType::Array,
        &[
            JValue::Object(&jfam).as_jni(),
            JValue::Float(font_size).as_jni(),
            JValue::Int(weight as jint).as_jni(),
            JValue::Bool(if italic { JNI_TRUE } else { JNI_FALSE }).as_jni(),
            JValue::Int(0).as_jni(),
        ],
    );
    let _ = env.delete_local_ref(jfam);
    let obj = res.ok().and_then(|v| v.l().ok())?;
    if obj.is_null() {
        return None;
    }
    let arr = JFloatArray::from(obj);
    let mut out = [0f32; 3];
    let ok = env.get_float_array_region(&arr, 0, &mut out).is_ok();
    let _ = env.delete_local_ref(arr);
    if !ok {
        let _ = env.exception_clear();
        return None;
    }
    Some(HostFontMetrics {
        ascent: out[0],
        descent: out[1],
        normal_line_height: out[2],
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_underline_offset_bits_distinguishes_auto_and_normalizes_zero() {
        assert_eq!(canonical_underline_offset_bits(None), f32::NAN.to_bits());
        assert_eq!(canonical_underline_offset_bits(Some(f32::NAN)), f32::NAN.to_bits());
        assert_eq!(canonical_underline_offset_bits(Some(f32::INFINITY)), f32::NAN.to_bits());
        assert_eq!(canonical_underline_offset_bits(Some(0.0)), canonical_underline_offset_bits(Some(-0.0)));
        assert_ne!(canonical_underline_offset_bits(Some(0.0)), canonical_underline_offset_bits(None));
        assert_eq!(canonical_underline_offset_bits(Some(4.0)), 4.0f32.to_bits());
        assert_eq!(canonical_underline_offset_bits(Some(-2.5)), (-2.5f32).to_bits());
    }
}
