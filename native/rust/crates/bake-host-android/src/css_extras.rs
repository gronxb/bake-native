//! Android-host CSS extras bridge:
//! - Routes CSS paint effects (`box-shadow` outer/multiple/inset, `outline`, `filter`,
//!   `radial-gradient`, `conic-gradient`) through `bake_core::paint_effects` to Android
//!   `BakeEffectsOverlay` via cached per-view bitmaps.
//! - Forwards CSS `font-family`, `font-synthesis`, and `text-shadow` to Android `BakeText`,
//!   and hooks `Doc::styled_measure` / `Doc::styled_font_metrics` into `BakeFontRegistry`.

#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;

use bake_core::doc::HostFontMetrics;
use bake_core::node::Node;
use bake_core::paint_effects::{
    BoxEffectSpec, EffectChildBox, effects_outsets_for_spec, needs_effects_or_complex_gradient,
    raster_box_effects_premul_rgba,
};
use bake_core::tags::{
    DISPLAY_NONE, VIEW_KIND_CONTROL, VIEW_KIND_INPUT, VIEW_KIND_LIST, VIEW_KIND_TEXT,
    VIEW_KIND_VIEW,
};
use bake_css::{CssFilterOp, CssOutlineStyle, CssShadow, Rgba};
use jni::JNIEnv;
use jni::objects::{JFloatArray, JObject, JValue};
use jni::signature::{Primitive, ReturnType};
use jni::sys::{JNI_FALSE, JNI_TRUE, jint};

use crate::host_jni::{AndroidDirectInstance, METHODS, view_obj};

#[derive(Clone, PartialEq)]
pub(crate) struct CachedEffectsKey {
    spec: BoxEffectSpec,
    dpr_bits: u32,
    suppress_children: bool,
}

#[derive(Clone, PartialEq, Eq)]
pub(crate) struct CachedTextExtras {
    font_family_csv: String,
    font_synthesis: u8,
    text_shadow_spec: String,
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
        if n.effective_view_kind() == VIEW_KIND_LIST {
            sync_list_flags_for_view(inst, env, n.view, inst.doc.list_flags(node));
            sync_list_commands_for_view(inst, env, node, n.view);
        }
    }

    for &child in &n.children {
        walk_node(inst, env, child, dpr);
    }
}

unsafe fn sync_box_effects(
    inst: &AndroidDirectInstance,
    env: &mut JNIEnv,
    node: *mut Node,
    dpr: f32,
) {
    let n = &*node;
    let vk = n.effective_view_kind();
    let view_key = n.view as usize;

    let eligible_view = matches!(vk, VIEW_KIND_VIEW | VIEW_KIND_TEXT);
    let hidden = n.computed.inherited.visibility == 1 || n.computed.clip_path_empty;
    let css = n.css_computed.as_deref();

    let has_author_outline = css.is_some_and(|cs| {
        cs.fx.outline_style != CssOutlineStyle::None && cs.fx.outline_width > 0.0
    });
    let ua_focus_ring = inst.doc.input.focused == node
        && inst.doc.input.focus_visible
        && n.computed.ring_width <= 0.0
        && !n.computed.border_is_ring
        && !matches!(vk, VIEW_KIND_CONTROL | VIEW_KIND_INPUT)
        && !has_author_outline;

    let has_unequal_border_bgclip = n.computed.background_clip == 1
        && [
            n.computed.border_width_top,
            n.computed.border_width_right,
            n.computed.border_width_bottom,
            n.computed.border_width_left,
        ]
        .iter()
        .any(|&w| w > 0.0);
    let needs_raster = eligible_view
        && !hidden
        && (ua_focus_ring
            || has_unequal_border_bgclip
            || css.is_some_and(|cs| {
                needs_effects_or_complex_gradient(&cs.bg, &cs.fx, n.computed.border_is_ring)
            }));

    if !needs_raster {
        let had = inst.effects_cache.borrow_mut().remove(&view_key).is_some();
        if had {
            let m = METHODS.get().unwrap();
            let v = JObject::from_raw(view_obj(n.view));
            let _ = env.call_method_unchecked(
                inst.host_ref.as_obj(),
                m.clear_effects_bitmap,
                ReturnType::Primitive(Primitive::Void),
                &[JValue::Object(&v).as_jni()],
            );
            std::mem::forget(v);
        }
        return;
    }

    let cs_bg = css.map(|cs| cs.bg.clone()).unwrap_or_default();
    let cs_fx = css.map(|cs| cs.fx.clone()).unwrap_or_default();
    let frame = n.applied.snapped_frame.or(n.applied.frame).unwrap_or_default();
    if !(frame.w > 0.0 && frame.h > 0.0) {
        return;
    }

    let has_filter = cs_fx.filter.iter().any(CssFilterOp::is_supported);
    let mut effect_children: Vec<EffectChildBox> = Vec::new();
    let mut suppress_children = false;
    if has_filter && !n.children.is_empty() && vk == VIEW_KIND_VIEW {
        let all_simple = n.children.iter().all(|&c| {
            let cn = &*c;
            !cn.removed
                && cn.computed.display != DISPLAY_NONE
                && cn.computed.inherited.visibility != 1
                && !cn.computed.clip_path_empty
                && cn.effective_view_kind() == VIEW_KIND_VIEW
                && cn.children.is_empty()
                && cn.text.is_none()
                && cn.computed.transform.is_identity()
                && cn.handlers == 0
        });
        if all_simple {
            for &c in &n.children {
                let cn = &*c;
                let cf = cn.applied.snapped_frame.or(cn.applied.frame).unwrap_or_default();
                effect_children.push(EffectChildBox {
                    x: cf.x,
                    y: cf.y,
                    w: cf.w,
                    h: cf.h,
                    radii: [
                        cn.computed.border_radius_tl,
                        cn.computed.border_radius_tr,
                        cn.computed.border_radius_br,
                        cn.computed.border_radius_bl,
                    ],
                    bg_argb: cn.computed.background_color,
                    border_widths: [
                        cn.computed.border_width_top,
                        cn.computed.border_width_right,
                        cn.computed.border_width_bottom,
                        cn.computed.border_width_left,
                    ],
                    border_color: cn.computed.active_border_color(),
                    css_background: cn
                        .css_computed
                        .as_deref()
                        .map(|s| s.bg.clone())
                        .unwrap_or_default(),
                    svg_rgba: None,
                });
            }
            suppress_children = true;
        }
    }

    let real_border = !n.computed.border_is_ring;
    let spec = BoxEffectSpec {
        w: frame.w,
        h: frame.h,
        radii: [
            n.computed.border_radius_tl,
            n.computed.border_radius_tr,
            n.computed.border_radius_br,
            n.computed.border_radius_bl,
        ],
        border_widths: if real_border {
            [
                n.computed.border_width_top,
                n.computed.border_width_right,
                n.computed.border_width_bottom,
                n.computed.border_width_left,
            ]
        } else {
            [0.0; 4]
        },
        border_color: if real_border {
            n.computed.active_border_color()
        } else {
            0
        },
        bg_argb: n.computed.background_color,
        text_color_argb: n.computed.inherited.color,
        background_clip: n.computed.background_clip,
        css_background: cs_bg,
        css_effects: cs_fx,
        children: effect_children,
        clip_children: n.computed.overflow_x != 0 || n.computed.overflow_y != 0,
        ua_focus_ring,
    };

    let key = CachedEffectsKey {
        spec,
        dpr_bits: dpr.to_bits(),
        suppress_children,
    };
    {
        let cache = inst.effects_cache.borrow();
        if cache.get(&view_key) == Some(&key) {
            return;
        }
    }

    let outsets = effects_outsets_for_spec(&key.spec, dpr);
    let Some(mut bmp) = raster_box_effects_premul_rgba(&key.spec, dpr) else {
        return;
    };
    let Ok(buffer) =
        env.new_direct_byte_buffer(bmp.premul_rgba.as_mut_ptr(), bmp.premul_rgba.len())
    else {
        return;
    };
    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(n.view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.apply_effects_bitmap,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Float((outsets[3] * dpr).round()).as_jni(),
            JValue::Float((outsets[0] * dpr).round()).as_jni(),
            JValue::Float((outsets[1] * dpr).round()).as_jni(),
            JValue::Float((outsets[2] * dpr).round()).as_jni(),
            JValue::Int(bmp.width as jint).as_jni(),
            JValue::Int(bmp.height as jint).as_jni(),
            JValue::Object(&buffer).as_jni(),
            JValue::Bool(if suppress_children { JNI_TRUE } else { JNI_FALSE }).as_jni(),
        ],
    );
    let _ = env.delete_local_ref(buffer);
    std::mem::forget(v);
    inst.effects_cache.borrow_mut().insert(view_key, key);
}

unsafe fn sync_text_extras(
    inst: &AndroidDirectInstance,
    env: &mut JNIEnv,
    node: *mut Node,
) {
    let n = &*node;
    let vk = n.effective_view_kind();
    if vk != VIEW_KIND_TEXT && vk != VIEW_KIND_CONTROL {
        return;
    }
    let view_key = n.view as usize;
    let font_family_csv = inherited_font_families(node);
    let font_synthesis = inherited_font_synthesis(node);
    let shadows = inherited_text_shadows(node);
    let text_shadow_spec = format_text_shadows(&shadows);

    let is_default =
        font_family_csv.is_empty() && font_synthesis == 3 && text_shadow_spec.is_empty();
    let next = CachedTextExtras {
        font_family_csv,
        font_synthesis,
        text_shadow_spec,
    };
    {
        let cache = inst.text_extras_cache.borrow();
        match cache.get(&view_key) {
            Some(prev) if *prev == next => return,
            None if is_default => return,
            _ => {}
        }
    }

    let m = METHODS.get().unwrap();
    let Ok(jfam) = env.new_string(&next.font_family_csv) else {
        return;
    };
    let Ok(jsh) = env.new_string(&next.text_shadow_spec) else {
        let _ = env.delete_local_ref(jfam);
        return;
    };
    let v = JObject::from_raw(view_obj(n.view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.apply_text_extras,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Object(&jfam).as_jni(),
            JValue::Int(next.font_synthesis as jint).as_jni(),
            JValue::Object(&jsh).as_jni(),
        ],
    );
    let _ = env.delete_local_ref(jfam);
    let _ = env.delete_local_ref(jsh);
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
) -> Option<(f32, f32)> {
    if ctx.is_null() || families.is_empty() {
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
