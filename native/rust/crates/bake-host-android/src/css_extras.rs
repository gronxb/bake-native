//! Android-host CSS extras bridge:
//! - Routes CSS paint effects (`box-shadow` outer/multiple/inset, `outline`,
//!   `radial-gradient`, `conic-gradient`) through `bake_core::paint_effects` to Android
//!   `BakeEffectsOverlay` via cached per-view bitmaps.
//! - Forwards CSS `font-family`, `font-synthesis`, `text-shadow`, `font-variant-numeric`,
//!   and `text-underline-offset` to Android `BakeText` / `BakeTextInput`,
//!   and hooks `Doc::styled_measure` / `Doc::styled_font_metrics` into `BakeFontRegistry`.

#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;

use bake_core::doc::DocCore;
use bake_core::node::Node;
use bake_core::tags::{
    DISPLAY_NONE, VIEW_KIND_CONTROL, VIEW_KIND_INPUT, VIEW_KIND_LIST, VIEW_KIND_TEXT,
    VIEW_KIND_TEXTAREA,
};
use bake_core::text_extras::{
    font_synthesis_bits, inherited_font_variant_numeric, inherited_underline_offset, text_shadow_layers,
    write_shadow_color,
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
pub(crate) struct TextExtras {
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
    // A field draws no underline and no shadow.
    if !input && let Some(n) = node.as_ref() {
        text.underline = canonical_underline_offset_bits(inherited_underline_offset(node));
        text.shadows = format_text_shadows(text_shadow_layers(n));
    }
    // Synthesis comes from the nearest style, family from the nearest one that names a family.
    let mut styles = std::iter::successors(node.as_ref(), |n| n.parent.as_ref())
        .filter_map(|n| n.css_computed.as_deref());
    if let Some(nearest) = styles.clone().next() {
        text.synthesis = font_synthesis_bits(nearest);
    }
    if let Some(style) = styles.find(|style| !style.font_family.is_empty()) {
        text.family = style.font_family.join(",");
    }
    text
}

fn format_text_shadows(shadows: impl Iterator<Item = (CssShadow, Option<f64>)>) -> String {
    let mut out = String::new();
    for (idx, (s, share)) in shadows.enumerate() {
        if idx > 0 {
            out.push(';');
        }
        use std::fmt::Write;
        let _ = write!(out, "{:.3},{:.3},{:.3},", s.x, s.y, s.blur);
        write_shadow_color(&mut out, &s, share);
    }
    out
}

pub(crate) unsafe fn sync_android_css_extras(inst: &AndroidDirectInstance) {
    for id in inst.services.released.borrow_mut().drain(..) {
        inst.media.borrow_mut().remove(id);
        inst.backdrop_blur_cache.borrow_mut().remove(&id);
        inst.effects_cache.borrow_mut().remove(&id);
        inst.text_extras_cache.borrow_mut().remove(&id);
        inst.list_rows_seq_cache.borrow_mut().remove(&id);
        inst.list_full_width_cache.borrow_mut().remove(&id);
        inst.list_items_seq_cache.borrow_mut().remove(&id);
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
            sync_list_items(inst, env, n);
        }
    }

    for &child in &n.children {
        walk_node(inst, env, child, dpr);
    }
}

/// The radius of the glass in dp. 0: the box has none, or it needs no picture.
unsafe fn glass_radius(doc: &DocCore, n: &Node) -> f32 {
    if n.computed.inherited.visibility == 1 || n.computed.clip_path_empty {
        return 0.0;
    }
    let mut radius_dp: f32 = 0.0;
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
    if radius_dp > 0. && doc.in_unseen_box(n) { 0.0 } else { radius_dp }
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
    let radius_dp = glass_radius(&inst.doc.core, n);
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
    let next = text_extras(node, is_input);
    let default = TextExtras::default();
    let is_default = next == default;
    if inst.text_extras_cache.borrow().get(&view_key).unwrap_or(&default) == &next {
        return;
    }

    let m = METHODS.get().unwrap();
    let view_obj = inst.view(env, n.view);
    if view_obj.is_null() {
        return;
    }
    let v = env.auto_local(view_obj);

    let Ok(jfam) = env.new_string(&next.family) else {
        return;
    };
    let Ok(jsh) = env.new_string(&next.shadows) else {
        let _ = env.delete_local_ref(jfam);
        return;
    };
    let underline_offset_arg = f32::from_bits(next.underline);
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.apply_text_extras,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Object(&jfam).as_jni(),
            JValue::Int(next.synthesis as jint).as_jni(),
            JValue::Object(&jsh).as_jni(),
            JValue::Int(next.numeric as jint).as_jni(),
            JValue::Float(underline_offset_arg).as_jni(),
        ],
    );
    let _ = env.delete_local_ref(jfam);
    let _ = env.delete_local_ref(jsh);

    let mut cache = inst.text_extras_cache.borrow_mut();
    if is_default {
        cache.remove(&view_key);
    } else {
        cache.insert(view_key, next);
    }
}

/// The rows that got another item, after the rows that came or went: they count in the new rows.
unsafe fn sync_list_items(inst: &AndroidDirectInstance, env: &mut JNIEnv, node: &Node) {
    let newest = bake_core::list_empty_rows::newest_items_seq(node);
    let sent = *inst.list_items_seq_cache.borrow_mut().entry(node.view as usize).or_insert(newest);
    if newest <= sent {
        return;
    }
    let number = |row: u32| jint::try_from(row).unwrap_or(jint::MAX);
    let rows: Vec<jint> = bake_core::list_empty_rows::changed_items(node, sent)
        .flat_map(|rows| [number(rows.start), number(rows.end)])
        .collect();
    let view_obj = inst.view(env, node.view);
    if view_obj.is_null() {
        return;
    }
    let v = env.auto_local(view_obj);
    let Ok(array) = env.new_int_array(rows.len() as jint) else { return };
    let array = env.auto_local(array);
    let _ = env.set_int_array_region(&array, 0, &rows);
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        METHODS.get().unwrap().apply_list_items,
        ReturnType::Primitive(Primitive::Void),
        &[JValue::Object(&v).as_jni(), JValue::Object(&array).as_jni()],
    );
    inst.list_items_seq_cache.borrow_mut().insert(node.view as usize, newest);
}

fn needs_span_sync(previous: &[i32], rows: &[i32], first_edit: Option<u32>) -> bool {
    // The core moves old spans with row edits. A suffix after the last span leaves
    // every index intact, but edits at or before it need the authoritative snapshot.
    previous != rows || first_edit.zip(rows.last()).is_some_and(|(at, &last)| at <= last as u32)
}

unsafe fn sync_full_width_rows(inst: &AndroidDirectInstance, env: &mut JNIEnv, node: &Node, first_edit: Option<u32>) {
    let key = node.view as usize;
    let rows = bake_core::list_place::full_width_rows(node);
    let send = needs_span_sync(
        inst.list_full_width_cache.borrow().get(&key).map_or(&[][..], Box::as_ref),
        rows,
        first_edit,
    );
    if !send {
        return;
    }
    let view = inst.view(env, node.view);
    if view.is_null() {
        return;
    }
    let v = env.auto_local(view);
    let Ok(array) = env.new_int_array(rows.len() as jint) else { return };
    let array = env.auto_local(array);
    if !rows.is_empty() && env.set_int_array_region(&array, 0, rows).is_err() {
        return;
    }
    let snapshot = Box::<[i32]>::from(rows);
    let sent = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        METHODS.get().unwrap().apply_list_full_width_rows,
        ReturnType::Primitive(Primitive::Void),
        &[JValue::Object(&v).as_jni(), JValue::Object(&array).as_jni()],
    );
    if sent.is_ok() {
        inst.list_full_width_cache.borrow_mut().insert(key, snapshot);
    }
}

unsafe fn sync_list_commands_for_view(inst: &AndroidDirectInstance, env: &mut JNIEnv, node: &Node) {
    let view = node.view;
    let view_key = view as usize;
    let m = METHODS.get().unwrap();
    let newest = bake_core::list_place::newest_rows_seq(node);
    let (first, sent) = *inst.list_rows_seq_cache.borrow_mut().entry(view_key).or_insert((newest, newest));
    let new_rows = newest > sent;
    let mut first_edit = None;
    if new_rows {
        let view_obj = inst.view(env, view);
        if view_obj.is_null() {
            return;
        }
        let v = env.auto_local(view_obj);
        // JavaScript can commit twice before the view applies the first change. Then this one has both.
        let applied = env.call_method_unchecked(
            inst.host_ref.as_obj(),
            m.applied_list_rows,
            ReturnType::Primitive(Primitive::Int),
            &[JValue::Object(&v).as_jni()],
        );
        let applied = applied.and_then(|seq| seq.i()).unwrap_or(0) as u32;
        let Some(rows) = bake_core::list_place::list_rows_command(node, applied.max(first)) else { return };
        first_edit = rows.edits.iter().map(|edit| edit.at).min();
        let numbers: Vec<jint> =
            rows.edits.iter().flat_map(|e| [e.at as jint, e.removed as jint, e.added as jint]).collect();
        let Ok(edits) = env.new_int_array(numbers.len() as jint) else { return };
        let edits = env.auto_local(edits);
        let _ = env.set_int_array_region(&edits, 0, &numbers);
        let (old_row, new_row) = rows.keep.as_pair();
        let _ = env.call_method_unchecked(
            inst.host_ref.as_obj(),
            m.apply_list_rows,
            ReturnType::Primitive(Primitive::Void),
            &[
                JValue::Object(&v).as_jni(),
                JValue::Int(rows.seq as jint).as_jni(),
                JValue::Object(&edits).as_jni(),
                JValue::Int(old_row).as_jni(),
                JValue::Int(new_row).as_jni(),
            ],
        );
        inst.list_rows_seq_cache.borrow_mut().insert(view_key, (first, rows.seq));
    }
    sync_full_width_rows(inst, env, node, first_edit);
    if let Some((seq, request, animated)) = bake_core::node::parse_list_scroll_index_attr(node) {
        let prev = inst
            .list_scroll_index_seq_cache
            .borrow()
            .get(&view_key)
            .copied();
        // With new rows also a command that the view has not taken yet: its row can have another index now.
        // The view takes each number once.
        if new_rows || prev != Some(seq) {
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
                    JValue::Int(request.number()).as_jni(),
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
    fn only_edits_reaching_a_span_resend_an_unchanged_snapshot() {
        let spans = &[0, 3, 10];
        assert!(!needs_span_sync(spans, spans, Some(11)));
        assert!(!needs_span_sync(spans, spans, None));
        assert!(!needs_span_sync(&[], &[], Some(0)));
        assert!(needs_span_sync(spans, spans, Some(10)));
        assert!(needs_span_sync(spans, spans, Some(0)));
        assert!(needs_span_sync(spans, &[], None));
        assert!(needs_span_sync(&[], spans, Some(11)));
        assert!(needs_span_sync(spans, &[0, 3, 12], Some(11)));
    }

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
            inner.fx.write().text_shadow = vec![CssShadow {
                x: 2., y: 3., blur: 4., spread: 0., inset: false,
                color: bake_css::Rgba { r: 0., g: 0., b: 0., a: 1. },
            }].into();
            (*parent).css_computed = Some(Arc::new(outer));
            (*child).css_computed = Some(Arc::new(inner));
            let actual = text_extras(child, false);
            assert_eq!(actual.family, "Outer");
            assert_eq!(actual.synthesis, 2);
            assert_eq!(actual.shadows, "2.000,3.000,4.000,4278190080");
            // A field draws its value with the same fonts. It draws no shadow and no underline.
            let field = text_extras(child, true);
            assert_eq!((field.family.as_str(), field.synthesis), ("Outer", 2));
            assert_eq!((field.shadows.as_str(), field.underline), ("", f32::NAN.to_bits()));
        }
    }

    /// Chromium 159: `text-shadow` is inherited, and `none` ends it.
    #[test]
    fn a_text_has_the_shadow_of_its_own_style() {
        use bake_core::{doc::Doc, tags::Tag};
        use bake_host::MockHostConfig;
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        unsafe {
            doc.load_stylesheet(".outer { text-shadow: 1px 2px 3px black } .flat { text-shadow: none }");
            let outer = doc.create_node(Tag::View);
            doc.set_class_list(outer, "outer");
            doc.insert_node(doc.root, outer, std::ptr::null_mut());
            let texts = ["", "flat"].map(|class| {
                let text = doc.create_node(Tag::Text);
                doc.set_class_list(text, class);
                doc.insert_node(outer, text, std::ptr::null_mut());
                text
            });
            doc.commit(320., 480.);
            assert_eq!(texts.map(|text| text_extras(text, false).shadows), ["1.000,2.000,3.000,4278190080", ""]);
        }
    }

    /// A shadow without a color says that it follows the text color, and the view draws it with the color it has. So
    /// another text color is the same string, and no call to the view.
    #[test]
    fn a_shadow_without_a_color_says_that_it_follows_the_text() {
        use bake_core::{doc::Doc, tags::Tag};
        use bake_host::MockHostConfig;
        for (shadow, expected) in [
            ("1px 2px 3px", "1.000,2.000,3.000,c1"),
            ("1px 2px 3px currentColor, 4px 5px lime", "1.000,2.000,3.000,c1;4.000,5.000,0.000,4278255360"),
            ("1px 2px color-mix(in srgb, currentColor 50%, transparent)", "1.000,2.000,0.000,c0.5"),
            // No share of the text color says this, so it is sent as a color: half red, half blue.
            ("1px 2px color-mix(in srgb, currentColor 50%, blue)", "1.000,2.000,0.000,4286578816"),
            ("1px 2px 3px lime", "1.000,2.000,3.000,4278255360"),
            ("none", ""),
        ] {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            unsafe {
                let outer = doc.create_node(Tag::View);
                doc.set_attr(outer, "style", Some(&format!("color: red; text-shadow: {shadow}")));
                doc.insert_node(doc.root, outer, std::ptr::null_mut());
                let text = doc.create_node(Tag::Text);
                doc.insert_node(outer, text, std::ptr::null_mut());
                for color in ["blue", "#008000", "red"] {
                    doc.set_attr(text, "style", Some(&format!("color: {color}")));
                    doc.commit(320., 480.);
                    assert_eq!(text_extras(text, false).shadows, expected, "{shadow} on {color}");
                }
            }
        }
    }

    /// A closed menu that stays mounted at opacity 0 has no glass. The opacity of the glass itself is its view's own.
    #[test]
    fn a_glass_in_a_transparent_box_has_no_radius() {
        use bake_core::{doc::Doc, tags::Tag};
        use bake_host::MockHostConfig;
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.load_stylesheet(".glass { backdrop-filter: blur(3px) blur(4px) }");
            let [menu, inner, glass] = std::array::from_fn(|_| doc.create_node(Tag::View));
            doc.insert_node(doc.root, menu, std::ptr::null_mut());
            doc.insert_node(menu, inner, std::ptr::null_mut());
            doc.insert_node(inner, glass, std::ptr::null_mut());
            doc.set_class_list(glass, "glass");
            for (row, node, style, radius) in [
                ("open", menu, "opacity: 1", 5.),
                ("closed", menu, "opacity: 0", 0.),
                ("the last opacity that counts as closed", menu, "opacity: 0.01", 0.),
                ("the first frame that shows", menu, "opacity: 0.02", 5.),
                ("open again", menu, "", 5.),
                ("closed further in", inner, "opacity: 0", 0.),
                ("open further in", inner, "", 5.),
                ("the glass itself", glass, "opacity: 0", 5.),
                ("hidden", glass, "visibility: hidden", 0.),
            ] {
                doc.set_attr(node, "style", Some(style));
                doc.commit(320., 480.);
                assert_eq!(glass_radius(&doc.core, &*glass), radius, "{row}");
            }
            assert_eq!(glass_radius(&doc.core, &*inner), 0., "a box without a glass");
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
