//! Android-host CSS extras bridge:
//! - Routes CSS paint effects (`box-shadow` outer/multiple/inset, `outline`,
//!   `radial-gradient`, `conic-gradient`) through `bake_core::paint_effects` to Android
//!   `BakeEffectsOverlay` via cached per-view bitmaps.
//! - Forwards CSS `font-family`, `font-synthesis`, `text-shadow`, `font-variant-numeric`,
//!   `text-underline-offset`, and `::placeholder` color to Android `BakeText` / `BakeTextInput`,
//!   and hooks `Doc::styled_measure` / `Doc::styled_font_metrics` into `BakeFontRegistry`.

#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;

use bake_core::node::Node;
use bake_core::tags::{
    DISPLAY_NONE, VIEW_KIND_CONTROL, VIEW_KIND_INPUT, VIEW_KIND_LIST, VIEW_KIND_TEXT,
    VIEW_KIND_TEXTAREA,
};
use bake_core::text_extras::{
    inherited_font_variant_numeric, inherited_underline_offset, placeholder_color_argb,
    rgba_to_argb_u32,
};
use bake_css::{CssFilterOp, CssShadow};
use bake_core::tags::VIEW_KIND_VIEW;
use jni::JNIEnv;
use jni::objects::JValue;
use jni::signature::{Primitive, ReturnType};
use jni::sys::{JNI_FALSE, JNI_TRUE, jint};

use crate::css_effects::{prepare_node_box_effects, rasterize_prepared_effects};
use crate::host_jni::{AndroidDirectInstance, METHODS, media};

#[derive(Clone, PartialEq)]
pub(crate) struct CachedEffectsKey {
    prepared: bake_core::paint_effects::BoxEffectSpec,
    dpr_bits: u32,
}

fn canonical_underline_offset_bits(offset: Option<f32>) -> u32 {
    match offset.filter(|x| x.is_finite()) {
        Some(0.0) => 0,
        Some(x) => x.to_bits(),
        None => f32::NAN.to_bits(),
    }
}

#[derive(PartialEq, Eq)]
pub(crate) struct CachedTextExtras {
    text: TextExtras,
    placeholder: Option<u32>,
}

#[derive(PartialEq, Eq)]
struct TextExtras {
    family: String,
    synthesis: u8,
    shadows: String,
    numeric: u8,
    underline: u32,
}

impl Default for TextExtras {
    fn default() -> Self {
        Self {
            family: String::new(),
            synthesis: 3,
            shadows: String::new(),
            numeric: 0,
            underline: f32::NAN.to_bits(),
        }
    }
}

unsafe fn text_extras(node: *const Node, input: bool) -> TextExtras {
    let mut text = TextExtras {
        numeric: inherited_font_variant_numeric(node),
        ..Default::default()
    };
    if input {
        return text;
    }
    text.underline = canonical_underline_offset_bits(inherited_underline_offset(node));
    // Synthesis comes from the nearest style, family and shadows from
    // their nearest nonempty declarations (which can be different nodes).
    let mut styles = std::iter::successors(node.as_ref(), |n| n.parent.as_ref())
        .filter_map(|n| n.css_computed.as_deref());
    if let Some(cs) = styles.next() {
        text.synthesis = u8::from(cs.font_synthesis_weight) | (u8::from(cs.font_synthesis_style) << 1);
        for style in std::iter::once(cs).chain(styles) {
            if text.family.is_empty() && !style.font_family.is_empty() {
                text.family = style.font_family.join(",");
            }
            if text.shadows.is_empty() && !style.fx.text_shadow.is_empty() {
                text.shadows = format_text_shadows(&style.fx.text_shadow);
            }
            if !text.family.is_empty() && !text.shadows.is_empty() {
                break;
            }
        }
    }
    text
}

fn format_text_shadows(shadows: &[CssShadow]) -> String {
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
    for id in inst.services.released.borrow_mut().drain(..) {
        inst.media.borrow_mut().remove(id);
        inst.backdrop_blur_cache.borrow_mut().remove(&id);
        inst.effects_cache.borrow_mut().remove(&id);
        inst.text_extras_cache.borrow_mut().remove(&id);
        inst.list_prepend_seq_cache.borrow_mut().remove(&id);
        inst.list_rows_seq_cache.borrow_mut().remove(&id);
        inst.list_scroll_index_seq_cache.borrow_mut().remove(&id);
    }
    let root = inst.doc.root;
    if root.is_null() {
        return;
    }
    let Some(mut env) = inst.env() else { return };
    let dpr = inst.doc.dpr.max(1.0);
    walk_node(inst, &mut env, root, dpr);
}

unsafe fn walk_node(inst: &AndroidDirectInstance, env: &mut JNIEnv, node: *mut Node, dpr: f32) {
    if node.is_null() || (*node).removed {
        return;
    }
    let n = &*node;
    if !n.is_root && n.computed.display == DISPLAY_NONE {
        return;
    }

    if !n.is_root && !n.view.is_null() {
        media::sync(inst, env, n);
        sync_box_effects(inst, env, node, dpr);
        sync_backdrop_blur(inst, env, node);
        sync_text_extras(inst, env, node);
        if n.effective_view_kind() == VIEW_KIND_LIST {
            sync_list_commands_for_view(inst, env, n);
        }
    }

    for &child in &n.children {
        walk_node(inst, env, child, dpr);
    }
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
                        radius_dp = radius_dp.hypot(rf);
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
    let view = inst.view(env, n.view);
    if view.is_null() { return; }
    let v = env.auto_local(view);
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_backdrop_blur,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Float(radius_dp).as_jni(),
        ],
    );

    let mut cache = inst.backdrop_blur_cache.borrow_mut();
    if radius_dp <= 0.05 {
        cache.remove(&view_key);
    } else {
        cache.insert(view_key, bits);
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
        let view_obj = inst.view(env, view);
        if view_obj.is_null() {
            return;
        }
        let v = env.auto_local(view_obj);
        let _ = env.call_method_unchecked(
            inst.host_ref.as_obj(),
            m.clear_effects_bitmap,
            ReturnType::Primitive(Primitive::Void),
            &[JValue::Object(&v).as_jni()],
        );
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
    if env.exception_check().unwrap_or(true) {
        return;
    }
    let Ok(buffer) = env.new_direct_byte_buffer(
        rendered.bitmap.premul_rgba.as_mut_ptr(),
        rendered.bitmap.premul_rgba.len(),
    ) else {
        return;
    };
    let m = METHODS.get().unwrap();
    let view_obj = inst.view(env, n.view);
    if view_obj.is_null() {
        return;
    }
    let v = env.auto_local(view_obj);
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
        ],
    );
    let _ = env.delete_local_ref(buffer);
    if call_res.is_ok() {
        inst.effects_cache.borrow_mut().insert(view_key, key);
    }
}

unsafe fn sync_text_extras(inst: &AndroidDirectInstance, env: &mut JNIEnv, node: *mut Node) {
    let n = &*node;
    let vk = n.effective_view_kind();
    let is_input = matches!(vk, VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA);
    if !is_input && vk != VIEW_KIND_TEXT && vk != VIEW_KIND_CONTROL {
        return;
    }
    let view_key = n.view as usize;
    let next = CachedTextExtras {
        text: text_extras(node, is_input),
        placeholder: is_input.then(|| placeholder_color_argb(node)).flatten(),
    };
    let default = TextExtras::default();
    let is_default = next.text == default && next.placeholder.is_none();
    let (text_changed, placeholder_changed) = {
        let cache = inst.text_extras_cache.borrow();
        let prev = cache.get(&view_key);
        (
            prev.map_or(&default, |p| &p.text) != &next.text,
            prev.and_then(|p| p.placeholder) != next.placeholder,
        )
    };
    if !text_changed && !placeholder_changed {
        return;
    }

    let m = METHODS.get().unwrap();
    let view_obj = inst.view(env, n.view);
    if view_obj.is_null() {
        return;
    }
    let v = env.auto_local(view_obj);

    if text_changed {
        let Ok(jfam) = env.new_string(&next.text.family) else {
            return;
        };
        let Ok(jsh) = env.new_string(&next.text.shadows) else {
            let _ = env.delete_local_ref(jfam);
            return;
        };
        let underline_offset_arg = f32::from_bits(next.text.underline);
        let _ = env.call_method_unchecked(
            inst.host_ref.as_obj(),
            m.apply_text_extras,
            ReturnType::Primitive(Primitive::Void),
            &[
                JValue::Object(&v).as_jni(),
                JValue::Object(&jfam).as_jni(),
                JValue::Int(next.text.synthesis as jint).as_jni(),
                JValue::Object(&jsh).as_jni(),
                JValue::Int(next.text.numeric as jint).as_jni(),
                JValue::Float(underline_offset_arg).as_jni(),
            ],
        );
        let _ = env.delete_local_ref(jfam);
        let _ = env.delete_local_ref(jsh);
    }

    if placeholder_changed && !env.exception_check().unwrap_or(true) {
        let (has_color, argb) = match next.placeholder {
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

    let mut cache = inst.text_extras_cache.borrow_mut();
    if is_default {
        cache.remove(&view_key);
    } else {
        cache.insert(view_key, next);
    }
}

unsafe fn sync_list_commands_for_view(inst: &AndroidDirectInstance, env: &mut JNIEnv, node: &Node) {
    let view = node.view;
    let view_key = view as usize;
    let m = METHODS.get().unwrap();
    // Compare the number first: a commit without a change of the data allocates nothing here.
    if let Some((seq, text)) = bake_core::node::list_rows_attr(node)
        && inst.list_rows_seq_cache.borrow().get(&view_key) != Some(&seq)
        && let Some(rows) = bake_core::node::parse_list_rows(text)
    {
        let rows: Vec<jint> = rows.into_iter().map(|row| row as jint).collect();
        let view_obj = inst.view(env, view);
        if view_obj.is_null() {
            return;
        }
        let v = env.auto_local(view_obj);
        let Ok(array) = env.new_int_array(rows.len() as jint) else {
            return;
        };
        let array = env.auto_local(array);
        if env.set_int_array_region(&array, 0, &rows).is_err() {
            return;
        }
        let _ = env.call_method_unchecked(
            inst.host_ref.as_obj(),
            m.apply_list_rows,
            ReturnType::Primitive(Primitive::Void),
            &[JValue::Object(&v).as_jni(), JValue::Object(&array).as_jni()],
        );
        inst.list_rows_seq_cache.borrow_mut().insert(view_key, seq);
    }
    if let Some((seq, delta)) = bake_core::node::parse_list_prepend_attr(node) {
        let prev = inst.list_prepend_seq_cache.borrow().get(&view_key).copied();
        if prev != Some(seq) {
            let view_obj = inst.view(env, view);
            if view_obj.is_null() {
                return;
            }
            let v = env.auto_local(view_obj);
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
            let view_obj = inst.view(env, view);
            if view_obj.is_null() {
                return;
            }
            let v = env.auto_local(view_obj);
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
            inst.list_scroll_index_seq_cache
                .borrow_mut()
                .insert(view_key, seq);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn family_and_shadow_inherit_independently_from_synthesis() {
        use bake_core::{doc::Doc, tags::Tag};
        use bake_host::MockHostConfig;
        use std::sync::Arc;
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        unsafe {
            let parent = doc.create_node(Tag::View);
            let child = doc.create_node(Tag::Text);
            doc.insert_node(doc.root, parent, std::ptr::null_mut());
            doc.insert_node(parent, child, std::ptr::null_mut());
            let mut outer = bake_css::ComputedStyle::default();
            outer.font_family = vec!["Outer".into()].into();
            let mut inner = bake_css::ComputedStyle::default();
            inner.font_family = Arc::default();
            inner.font_synthesis_weight = false;
            inner.font_synthesis_style = true;
            inner.fx.write().text_shadow.push(CssShadow {
                x: 2., y: 3., blur: 4., spread: 0., inset: false,
                color: bake_css::Rgba { r: 0., g: 0., b: 0., a: 1. },
            });
            (*parent).css_computed = Some(Arc::new(outer));
            (*child).css_computed = Some(Arc::new(inner));
            let actual = text_extras(child, false);
            assert_eq!(actual.family, "Outer");
            assert_eq!(actual.synthesis, 2);
            assert_eq!(actual.shadows, "2.000,3.000,4.000,4278190080");
            assert!(text_extras(child, true) == TextExtras::default());
        }
    }

    #[test]
    fn canonical_underline_offset_bits_distinguishes_auto_and_normalizes_zero() {
        assert_eq!(canonical_underline_offset_bits(None), f32::NAN.to_bits());
        assert_eq!(
            canonical_underline_offset_bits(Some(f32::NAN)),
            f32::NAN.to_bits()
        );
        assert_eq!(
            canonical_underline_offset_bits(Some(f32::INFINITY)),
            f32::NAN.to_bits()
        );
        assert_eq!(
            canonical_underline_offset_bits(Some(0.0)),
            canonical_underline_offset_bits(Some(-0.0))
        );
        assert_ne!(
            canonical_underline_offset_bits(Some(0.0)),
            canonical_underline_offset_bits(None)
        );
        assert_eq!(canonical_underline_offset_bits(Some(4.0)), 4.0f32.to_bits());
        assert_eq!(
            canonical_underline_offset_bits(Some(-2.5)),
            (-2.5f32).to_bits()
        );
    }
}
