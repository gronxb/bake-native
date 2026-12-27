//! Only rasterize paint the native visual payload cannot represent.
use super::{NativeDoc, NativeStyle, Ptr, Str};
use bake_core::{node::Node, paint_effects::*, tags::*, text_extras::*};
use bake_css::CssOutlineStyle;
use bake_host::{NativeHostConfig, ResolvedVisual};
use std::{collections::HashMap, fmt::Write};

type Paint = unsafe extern "C" fn(Ptr, Ptr, f32, f32, f32, f32, u32, u32, *const u8, usize);
type Clear = unsafe extern "C" fn(Ptr, Ptr);
type Typography = unsafe extern "C" fn(Ptr, Ptr, Str, usize, u8, Str, usize, u8, f32);

#[derive(Default)]
pub(super) struct PaintCache {
    boxes: HashMap<(u64, usize), (BoxEffectSpec, f32)>,
    // A resize or a per-edge color change replaces local paint even when
    // AppliedVisual is unchanged. Rebind overrides to the new recording.
    visuals: HashMap<(u64, usize), (bake_core::style::AppliedVisual, f32, u64)>,
    labels: HashMap<(u64, usize), TextStyle>,
    inline_accessibility: HashMap<(u64, usize), String>,
}

unsafe fn box_spec(doc: &NativeDoc, n: &Node) -> Option<BoxEffectSpec> {
    let c = &n.computed;
    let kind = n.effective_view_kind();
    let editor = matches!(kind, VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA);
    if !(editor || matches!(kind, VIEW_KIND_VIEW | VIEW_KIND_TEXT | VIEW_KIND_SCROLL))
        || c.display == DISPLAY_NONE || c.inherited.visibility == 1
        || c.clip_path_empty
    {
        return None;
    }
    let css = n.css_computed.as_deref();
    let ring = std::ptr::eq(doc.input.focused, n)
        && doc.input.focus_visible
        && c.ring_width <= 0.
        && !c.border_is_ring
        && !editor
        && css.is_none_or(|s| s.fx.outline_style == CssOutlineStyle::None || s.fx.outline_width <= 0.);
    let widths = [c.border_width_top, c.border_width_right, c.border_width_bottom, c.border_width_left];
    let clip = c.background_clip == 1 && widths.iter().any(|&w| w > 0.);
    if !ring && !clip && !css.is_some_and(|s| needs_effects_or_complex_gradient(&s.bg, &s.fx, c.border_is_ring)) {
        return None;
    }
    let f = n.applied.snapped_frame.or(n.applied.frame)?;
    if f.w <= 0. || f.h <= 0. {
        return None;
    }
    Some(BoxEffectSpec {
        w: f.w,
        h: f.h,
        radii: [c.border_radius_tl, c.border_radius_tr, c.border_radius_br, c.border_radius_bl],
        border_widths: if c.border_is_ring { [0.; 4] } else { widths },
        border_color: if c.border_is_ring { 0 } else { c.active_border_color() },
        bg_argb: c.background_color,
        text_color_argb: c.inherited.color,
        background_clip: c.background_clip,
        css_background: css.map(|s| s.bg.clone()).unwrap_or_default(),
        css_effects: css.map(|s| s.fx.clone()).unwrap_or_default(),
        ua_focus_ring: ring,
    })
}

#[derive(PartialEq)]
struct TextStyle {
    family: String,
    synthesis: u8,
    shadows: String,
    numeric: u8,
    offset: Option<f32>,
}
unsafe fn text_style(n: &Node) -> TextStyle {
    let mut t = TextStyle {
        family: String::new(), synthesis: 3, shadows: String::new(),
        numeric: inherited_font_variant_numeric(n),
        offset: None,
    };
    let mut styles = std::iter::successors(Some(n), |p| p.parent.as_ref()).filter_map(|p| p.css_computed.as_deref());
    if let Some(s) = styles.clone().next() {
        t.synthesis = font_synthesis_bits(s);
    }
    if let Some(s) = styles.find(|s| !s.font_family.is_empty()) {
        t.family = s.font_family.join(",");
    }
    // A field draws no underline and no shadow.
    if matches!(n.effective_view_kind(), VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA) {
        return t;
    }
    t.offset = inherited_underline_offset(n);
    for shadow in inherited_text_shadow(n) {
        if !t.shadows.is_empty() {
            t.shadows.push(';');
        }
        let _ = write!(t.shadows, "{},{},{},{}", shadow.x, shadow.y, shadow.blur, rgba_to_argb_u32(shadow.color));
    }
    t
}

/// # Safety
/// Pass a live document and its unique style state between commits on its
/// thread. Callbacks must not reenter, unwind or retain borrowed bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_apply_effects(
    doc: *const NativeDoc,
    state: *mut NativeStyle,
    dpr: f32,
    paint: Option<Paint>,
    clear: Option<Clear>,
    text: Option<Typography>,
) {
    let (Some(doc), Some(s)) = (doc.as_ref(), state.as_mut()) else {
        return;
    };
    let dpr = if dpr.is_finite() && dpr >= 1. { dpr } else { doc.dpr.max(1.) };
    let mut stack = vec![doc.root];
    let mut visuals = HashMap::new();
    let mut host = doc.host;
    let mut boxes = HashMap::new();
    let mut labels = HashMap::new();
    let mut inline_accessibility = HashMap::new();
    while let Some(ptr) = stack.pop() {
        let Some(n) = ptr.as_ref() else { continue };
        if n.removed { continue; }
        if n.is_root || n.view.is_null() {
            stack.extend(n.children.iter().rev());
            continue;
        }
        let key = (u64::from(n.layout_id), n.view as usize);
        let old = s.paint.boxes.remove(&key);
        if let Some(paint_fn) = paint
            && let Some(spec) = box_spec(doc, n)
        {
            let next = (spec, dpr);
            if old.as_ref() == Some(&next) {
                boxes.insert(key, next);
            } else if let Some(img) = raster_box_effects_premul_rgba(&next.0, dpr) {
                let [top, right, bottom, left] = effects_outsets_for_spec(&next.0, dpr);
                paint_fn(s.ctx, n.view, left, top, right, bottom, img.width, img.height,
                         img.premul_rgba.as_ptr(), img.premul_rgba.len());
                boxes.insert(key, next);
            }
        }
        stack.extend(n.children.iter().rev());

        // AppliedVisual omits backdrop blur. Complete the native visual after commit.
        let c = &n.computed;
        let radius = if matches!(n.effective_view_kind(), VIEW_KIND_VIEW | VIEW_KIND_SCROLL)
            && c.display != DISPLAY_NONE && c.inherited.visibility != 1 && !c.clip_path_empty
            && !(c.backdrop_blur > 0. && bake_core::doc::in_unseen_box(n))
        { c.backdrop_blur.max(0.) } else { 0. };
        let previous = s.paint.visuals.get(&key);
        if let Some(base) = n.applied.visual {
            let next = (base, radius, n.paint_records);
            let active = radius > 0.;
            if (active && previous != Some(&next))
                || (!active && previous.is_some_and(|prev| prev.0 == base))
            {
                let mut visual = ResolvedVisual::from(base);
                visual.backdrop_blur = radius;
                host.with_paint(n.view, &visual, bake_host::paint::PaintSpan {
                    flat: n.paint_span.flat,
                    ..Default::default()
                }, |_| {});
            }
            if active { visuals.insert(key, next); }
        }
        if old.is_some() && !boxes.contains_key(&key)
            && let Some(clear_fn) = clear
        {
            clear_fn(s.ctx, n.view);
        }
        // Inline Text has no child views. Project the core accessibility tree
        // into the paragraph's coordinates, including changes to geometry alone.
        if n.kind == Tag::Text {
            let previous = s.paint.inline_accessibility.get(&key);
            let json = bake_core::a11y::inline_accessibility(ptr, doc.input.focused);
            if previous.map(String::as_str).unwrap_or_default() != json {
                host.set_custom(n.view, &bake_host::CustomPayload {
                    utf8_ptr: json.as_ptr(),
                    utf8_len: json.len(),
                    ..Default::default()
                });
            }
            if !json.is_empty() { inline_accessibility.insert(key, json); }
        }
        if let Some(text_fn) = text
            && matches!(n.effective_view_kind(), VIEW_KIND_TEXT | VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA | VIEW_KIND_CONTROL)
        {
            let t = text_style(n);
            let initial = t.family.is_empty() && t.synthesis == 3 && t.shadows.is_empty()
                && t.numeric == 0 && t.offset.is_none();
            let old = s.paint.labels.get(&key);
            if old != Some(&t) && (old.is_some() || !initial) {
                text_fn(s.ctx, n.view, t.family.as_ptr().cast(), t.family.len(), t.synthesis,
                        t.shadows.as_ptr().cast(), t.shadows.len(), t.numeric, t.offset.unwrap_or(f32::NAN));
            }
            if !initial { labels.insert(key, t); }
        }
    }
    s.paint.visuals = visuals;
    s.paint.boxes = boxes;
    s.paint.labels = labels;
    s.paint.inline_accessibility = inline_accessibility;
}
