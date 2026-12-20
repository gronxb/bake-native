//! Only rasterize paint the native visual payload cannot represent.
use super::{NativeDoc, NativeStyle, Ptr, Str};
use bake_core::{node::Node, paint_effects::*, tags::*, text_extras::*};
use bake_css::{CssFilterOp, CssOutlineStyle};
use bake_host::{NativeHostConfig, ResolvedVisual};
use std::{collections::HashMap, fmt::Write};

type Paint = unsafe extern "C" fn(Ptr, Ptr, f32, f32, f32, f32, u32, u32, *const u8, usize);
type Clear = unsafe extern "C" fn(Ptr, Ptr);
type Typography = unsafe extern "C" fn(Ptr, Ptr, Str, usize, u8, Str, usize, u8, f32, u32, u8);

#[derive(Default)]
pub(super) struct PaintCache {
    boxes: HashMap<(u64, usize), (BoxEffectSpec, f32)>,
    // Keep the original visual so a later core visual update also refreshes the override.
    visuals: HashMap<(u64, usize), (bake_core::style::AppliedVisual, f32, bool)>,
    labels: HashMap<(u64, usize), TextStyle>,
    inline_accessibility: HashMap<(u64, usize), String>,
}

// Only replace live child paint when the entire group fits the shared box rasterizer.
unsafe fn filter_children(n: &Node, dpr: f32) -> Option<Vec<EffectChildBox>> {
    n.children.iter().map(|&child| {
        let child = child.as_ref()?;
        let c = &child.computed;
        let kind = child.effective_view_kind();
        if child.removed || child.view.is_null() || !child.children.is_empty()
            || child.text.is_some() || child.handlers != 0 || !c.transform.is_identity()
            || c.display == DISPLAY_NONE || c.inherited.visibility == 1 || c.clip_path_empty
            || c.opacity != 1. || c.backdrop_blur > 0. || child.applied.background_image.is_some()
            || child.css_computed.as_ref().is_some_and(|s| has_box_effects(&s.fx, c.border_is_ring))
            || !matches!(kind, VIEW_KIND_VIEW | VIEW_KIND_SVG)
        {
            return None;
        }
        let f = child.applied.snapped_frame.or(child.applied.frame)?;
        let background = child.css_computed.as_ref().map(|s| s.bg.clone()).unwrap_or_default();
        let gradient = kind == VIEW_KIND_VIEW && needs_gradient_image(&background);
        let svg_rgba = if gradient {
            // The child pass draws solid fills and borders. Use its premultiplied
            // image slot for the complete gradient box so it is filtered exactly once.
            let image = raster_box_effects_premul_rgba(&paint_box(child, false, vec![])?, dpr)?;
            Some((image.width, image.height, image.premul_rgba))
        } else if kind == VIEW_KIND_SVG {
            let elem = bake_svg::SvgElement::from_aux(child.custom.as_ref()?.payload.as_deref()?)?;
            let [a, r, g, b] = c.inherited.color.to_be_bytes().map(|v| f64::from(v) / 255.);
            let image = bake_svg::rasterize(
                &elem, bake_svg::Size::new(f.w as f64, f.h as f64),
                (f.w * dpr).round() as u32, (f.h * dpr).round() as u32,
                bake_svg::Transform::scale(dpr as f64, dpr as f64),
                bake_svg::SvgRgba::new(r, g, b, a),
            )?;
            Some((image.width, image.height, image.data))
        } else {
            None
        };
        Some(EffectChildBox {
            x: f.x, y: f.y, w: f.w, h: f.h,
            radii: [c.border_radius_tl, c.border_radius_tr, c.border_radius_br, c.border_radius_bl],
            bg_argb: if gradient { 0 } else { c.background_color },
            border_widths: [c.border_width_top, c.border_width_right, c.border_width_bottom, c.border_width_left],
            border_color: if gradient { 0 } else { c.active_border_color() },
            css_background: background,
            svg_rgba,
        })
    }).collect()
}

unsafe fn box_spec(doc: &NativeDoc, n: &Node, dpr: f32) -> Option<BoxEffectSpec> {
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
    let children = if kind == VIEW_KIND_VIEW && css.is_some_and(|s| s.fx.filter.iter().any(CssFilterOp::is_supported)) {
        filter_children(n, dpr).unwrap_or_default()
    } else {
        vec![]
    };
    paint_box(n, ring, children)
}

fn paint_box(n: &Node, ring: bool, children: Vec<EffectChildBox>) -> Option<BoxEffectSpec> {
    let c = &n.computed;
    let css = n.css_computed.as_deref();
    let widths = [c.border_width_top, c.border_width_right, c.border_width_bottom, c.border_width_left];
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
        children,
        clip_children: c.overflow_x != 0 || c.overflow_y != 0,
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
    placeholder: Option<u32>,
}
unsafe fn text_style(n: &Node) -> TextStyle {
    let mut t = TextStyle {
        family: String::new(), synthesis: 3, shadows: String::new(),
        numeric: inherited_font_variant_numeric(n),
        offset: None,
        placeholder: placeholder_color_argb(n),
    };
    if matches!(n.effective_view_kind(), VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA) {
        return t;
    }
    t.offset = inherited_underline_offset(n);
    let mut styles = std::iter::successors(Some(n), |p| p.parent.as_ref()).filter_map(|p| p.css_computed.as_deref());
    if let Some(s) = styles.clone().next() {
        t.synthesis = s.font_synthesis_weight as u8 | ((s.font_synthesis_style as u8) << 1);
    }
    if let Some(s) = styles.clone().find(|s| !s.font_family.is_empty()) {
        t.family = s.font_family.join(",");
    }
    if let Some(s) = styles.find(|s| !s.fx.text_shadow.is_empty()) {
        for shadow in &s.fx.text_shadow {
            if !t.shadows.is_empty() {
                t.shadows.push(';');
            }
            let _ = write!(t.shadows, "{},{},{},{}", shadow.x, shadow.y, shadow.blur, rgba_to_argb_u32(shadow.color));
        }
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
    let mut stack = vec![(doc.root, false)];
    let mut visuals = HashMap::new();
    let mut host = doc.host;
    let mut boxes = HashMap::new();
    let mut labels = HashMap::new();
    let mut inline_accessibility = HashMap::new();
    while let Some((ptr, captured)) = stack.pop() {
        let Some(n) = ptr.as_ref() else { continue };
        if n.removed { continue; }
        if n.is_root || n.view.is_null() {
            stack.extend(n.children.iter().rev().map(|&child| (child, false)));
            continue;
        }
        let key = (u64::from(n.layout_id), n.view as usize);
        let old = s.paint.boxes.remove(&key);
        if !captured && let Some(paint_fn) = paint
            && let Some(spec) = box_spec(doc, n, dpr)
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
        let grouped = boxes.get(&key).is_some_and(|(spec, _)| !spec.children.is_empty());
        stack.extend(n.children.iter().rev().map(|&child| (child, grouped)));

        // AppliedVisual omits backdrop blur. Complete the native visual after commit,
        // and restore live child paint when a filtered group is removed.
        let c = &n.computed;
        let radius = if matches!(n.effective_view_kind(), VIEW_KIND_VIEW | VIEW_KIND_SCROLL)
            && c.display != DISPLAY_NONE && c.inherited.visibility != 1 && !c.clip_path_empty
        { c.backdrop_blur.max(0.) } else { 0. };
        let previous = s.paint.visuals.get(&key);
        if let Some(base) = n.applied.visual {
            let next = (base, radius, captured);
            let active = radius > 0. || captured;
            if (active && previous != Some(&next))
                || (!active && previous.is_some_and(|prev| prev.0 == base))
            {
                let mut visual = ResolvedVisual::from(base);
                visual.backdrop_blur = radius;
                if captured { visual.opacity = 0.; }
                host.set_visual(n.view, &visual);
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
            let mut json = String::new();
            if !n.text_fragments().is_empty() {
                let frame = n.applied.frame.unwrap_or_default();
                if let Some(tree) = bake_core::a11y::build_a11y_snapshot(
                    ptr, -frame.x - c.transform.tx, -frame.y - c.transform.ty, doc.input.focused,
                ) && tree.children.iter().any(has_accessible_run) {
                    tree.write_json(&mut json);
                }
            }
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
                && t.numeric == 0 && t.offset.is_none() && t.placeholder.is_none();
            let old = s.paint.labels.get(&key);
            if old != Some(&t) && (old.is_some() || !initial) {
                text_fn(s.ctx, n.view, t.family.as_ptr().cast(), t.family.len(), t.synthesis,
                        t.shadows.as_ptr().cast(), t.shadows.len(), t.numeric, t.offset.unwrap_or(f32::NAN),
                        t.placeholder.unwrap_or(0), t.placeholder.is_some().into());
            }
            if !initial { labels.insert(key, t); }
        }
    }
    s.paint.visuals = visuals;
    s.paint.boxes = boxes;
    s.paint.labels = labels;
    s.paint.inline_accessibility = inline_accessibility;
}

fn has_accessible_run(node: &bake_core::a11y::AxNodeSnapshot) -> bool {
    use bake_core::a11y::AxRole;
    !node.test_id.is_empty() || !matches!(node.role, AxRole::Text | AxRole::Generic)
        || node.children.iter().any(has_accessible_run)
}
