//! Walk the ordered slot links, borrowing each box span exactly during
//! its visit. Keep fractional document geometry for text and transforms.
use super::{Node, VisitEnv, VisitState, lifted_parent_offset};
use bake_core::style::Frame;
use bake_host::paint::{DRAW_VIEW, IMAGE, TEXT};
use crate::native_host::{GpuiRetainedView, GpuiViewId};
use bake_core::tags::{
    VIEW_KIND_CUSTOM, VIEW_KIND_HEADER, VIEW_KIND_IMAGE, VIEW_KIND_LIST, VIEW_KIND_SCROLL,
    VIEW_KIND_SVG, VIEW_KIND_TABBAR, VIEW_KIND_TEXT, VIEW_KIND_VIDEO,
};

use crate::radii::inset_radii;
use crate::scene::chrome;
use crate::scene::content::{PaintScale, build_node_content, has_subpixel_transform, paint_effects};
use crate::scene::geometry::{
    apply_rounded_clip_to_radius, classify_world_transform, composite_argb_over,
    intersect, layer_record, resolve_opacity_group,
};
use crate::scene::retained::translated;
use crate::scene::{BgImagePaint, PaintContent, PaintRecord};

/// Lifted descendants keep their layout frame relative to the skipped parents.
pub(super) unsafe fn visit_children(env: &mut VisitEnv<'_>, node: *mut Node, state: VisitState) {
    let Some(parent) = env.doc.host.retained(&*node) else { return };
    for &id in &parent.children {
        let Some(slot) = env.doc.host.view(id) else { continue };
        let link = slot.paint_link();
        if GpuiViewId::from_link(link) != Some(id) {
            continue;
        }
        let [lo, hi] = link.node_id;
        let key = u64::from(lo) | (u64::from(hi) << 32);
        let Some(child) = env.doc.layout.node_context(key.into()) else { continue };
        if (*child).view.addr() != id.0 || env.doc.overlays.is_open(child) {
            continue;
        }
        let mut next = state;
        if (*child).parent != node {
            let (x, y) = lifted_parent_offset(child, node);
            next.geometry.world = translated(state.geometry.world, x, y);
        }
        visit_slot(env, child, slot, next);
    }
}

pub(super) unsafe fn visit_node(env: &mut VisitEnv<'_>, node: *mut Node, st: VisitState) {
    if let Some(slot) = env.doc.host.retained(&*node) {
        visit_slot(env, node, slot, st);
    }
}

unsafe fn visit_slot(env: &mut VisitEnv<'_>, node: *mut Node, view: &GpuiRetainedView, st: VisitState) {
    let n = &*node;
    if n.removed || n.computed.is_hidden() || node == st.skip_node {
        return;
    }

    let doc = env.doc;
    let vp = env.viewport;
    let raw_f = n.applied.frame.unwrap_or_default();
    let placed = st.geometry.place(view, raw_f, Some(vp));
    let opacity = placed.world_opacity.clamp(0.0, 1.0);
    if opacity <= 0.0 {
        return;
    }

    let vk = match view.paint_link().tag {
        TEXT => VIEW_KIND_TEXT,
        IMAGE => VIEW_KIND_IMAGE,
        DRAW_VIEW => n.effective_view_kind(),
        _ => return,
    };
    if matches!(vk, VIEW_KIND_HEADER | VIEW_KIND_TABBAR) {
        // The desktop shell may host either bar externally.
        let bar = match vk {
            VIEW_KIND_HEADER if !doc.external_header => chrome::header(doc, n, (*doc.root).scroll_y)
                .map(|h| (h.bounds, h.bg_argb, PaintContent::Header(h))),
            VIEW_KIND_TABBAR if !doc.external_tabbar => chrome::tabbar(doc, n)
                .map(|(bounds, t)| (bounds, t.bg_argb, PaintContent::TabBar(t))),
            _ => None,
        };
        if let Some((bounds, bg, content)) = bar {
            env.chrome_out.push(PaintRecord {
                node_ptr: node as usize,
                tag: n.kind,
                bounds,
                opacity,
                handlers: n.handlers,
                dark_mode: doc.dark_mode,
                content,
                ..layer_record(vp, bg)
            });
        }
        return;
    }

    let world_box = placed.bounds;
    let effective_clip = placed.clip;
    let layer = &view.layer;
    let Some(paint) = view.paint_list().and_then(|list| list.box_paint()) else {
        return;
    };
    if layer.overflow_clip && let Some(c) = effective_clip {
        let visible = intersect(world_box, c);
        if visible.w <= 0.0 || visible.h <= 0.0 {
            return;
        }
    }
    let (record_bounds, record_transform, scale_x, scale_y) =
        classify_world_transform(raw_f.w, raw_f.h, placed.world);
    let local_opacity = placed.opacity;
    let effective_bg_argb = composite_argb_over(paint.fill, st.parent_bg_argb);
    let own_bg_alpha = (paint.fill >> 24) & 0xFF;
    let css_background = n.css_computed.as_ref().map(|c| c.bg.clone()).unwrap_or_default();
    let node_is_non_solid = paint.gradient.stop_count >= 2
        || crate::gradients::needs_image(&css_background)
        || n.applied.background_image.is_some()
        || matches!(
            vk,
            VIEW_KIND_IMAGE | VIEW_KIND_SVG | VIEW_KIND_VIDEO | VIEW_KIND_CUSTOM
        );
    let next_bg_solid = !node_is_non_solid
        && (st.parent_bg_solid || (own_bg_alpha == 0xFF && local_opacity >= 0.999));
    let (opacity_group, opacity_group_has_ancestor_bg, next_group_has_bg) = resolve_opacity_group(
        st.parent_opacity_group,
        st.parent_group_has_bg,
        st.parent_bg_argb,
        st.parent_bg_solid,
        local_opacity,
        own_bg_alpha,
    );

    let bg_image = n
        .applied
        .background_image
        .as_ref()
        .map(|(url, spec)| BgImagePaint {
            url: url.clone(),
            spec: *spec,
        });
    let scale = PaintScale::new(scale_x, scale_y);
    let content = build_node_content(doc, node, view, vk, env.text_edits, scale, effective_bg_argb);
    let mut css_effects = paint_effects(n, &content);
    // Preserve the complete CSS filter chain when supplied. Native blur
    // properties without a CSS chain use the same GPUI filter pipeline.
    if layer.filter_blur > 0. && css_effects.filter.is_empty() {
        css_effects.write().filter.push(bake_css::CssFilterOp::Blur(layer.filter_blur.into()));
    }
    if paint.inset && css_effects.box_shadow.is_empty() {
        let s = paint.shadow;
        let [alpha, r, g, b] = s.color_argb.to_be_bytes().map(|v| f64::from(v) / 255.);
        css_effects.write().box_shadow.push(bake_css::CssShadow {
            color: bake_css::Rgba::new(r, g, b, if s.opacity > 0. { s.opacity.into() } else { alpha }),
            x: s.offset_x.into(),
            y: s.offset_y.into(),
            blur: s.radius.into(),
            spread: paint.spread.into(),
            inset: true,
        });
    }
    let focus_visible = doc.input.focused == node && doc.input.focus_visible;
    let subpixel_transform = has_subpixel_transform(node, doc.dpr);
    let mut record = PaintRecord {
        node_ptr: node as usize,
        tag: n.kind,
        bounds: record_bounds,
        transform: record_transform,
        clip_rect: effective_clip,
        content_clip: None,
        bg_argb: paint.fill,
        bg_image,
        gradient: paint.gradient,
        css_background,
        css_effects,
        text_color_argb: n.computed.inherited.color,
        radius: paint.radii.map(|[x, _]| x * scale.font),
        radius_y: paint.radii.iter().any(|[x, y]| x != y)
            .then(|| paint.radii.map(|[_, y]| y * scale.font)),
        border_widths: scale.sides(paint.widths),
        border_colors: paint.colors,
        border_style: paint.styles[0],
        border_styles: paint.styles,
        border_is_ring: layer.border_is_ring,
        ring_width: n.computed.ring_width * scale.font,
        ring_color_argb: n.computed.ring_color,
        background_clip: layer.background_clip,
        opacity,
        opacity_group,
        opacity_group_has_ancestor_bg,
        shadow: paint.shadow,
        shadow_spread: paint.spread,
        shadow_inset: paint.inset,
        handlers: view.handlers.map_or(n.handlers, |(_, mask)| mask),
        focus_visible,
        dark_mode: n
            .css_computed
            .as_ref()
            .is_some_and(|c| c.color_scheme == bake_css::ColorScheme::Dark),
        subpixel_transform,
        content,
    };
    let general = record.has_general_transform();
    let mut rounded_clip = st.rounded_clip;
    if !general && let Some(rc) = rounded_clip {
        apply_rounded_clip_to_radius(record.bounds, &mut record.radius, rc);
    }
    if layer.overflow_clip {
        let padding_box = if general {
            world_box
        } else if record.border_is_ring {
            record.bounds
        } else {
            let [t, r, b, l] = record.border_widths;
            let f = record.bounds;
            Frame {
                x: f.x + l,
                y: f.y + t,
                w: (f.w - l - r).max(0.0),
                h: (f.h - t - b).max(0.0),
            }
        };
        record.content_clip = Some(placed.clipped_to(padding_box));
        if !general && record.radius.iter().any(|&r| r > 0.) {
            let outer = record.clamped_radii();
            let inner = if record.border_is_ring { outer } else { inset_radii(outer, record.border_widths) };
            if inner.iter().any(|&r| r > 0.) {
                rounded_clip = Some((padding_box, inner));
            }
        }
    }
    let next_clip = record.content_clip
        .or_else(|| (vk == VIEW_KIND_LIST).then(|| placed.clipped_to(world_box)))
        .or(effective_clip);
    env.out.push(record);
    if view.children.is_empty() {
        return;
    }

    let scrollport = matches!(vk, VIEW_KIND_SCROLL | VIEW_KIND_LIST).then_some((raw_f.w, raw_f.h));
    let mut child = VisitState {
        geometry: st.geometry.children(&placed, (n.scroll_x, n.scroll_y), scrollport, next_clip),
        rounded_clip,
        parent_bg_argb: effective_bg_argb,
        parent_bg_solid: next_bg_solid,
        parent_opacity_group: opacity_group,
        parent_group_has_bg: next_group_has_bg,
        skip_node: st.skip_node,
    };
    if vk == VIEW_KIND_LIST && let Some(list) = view.list.as_deref() {
        // Slot positions already include list scroll. Replace only the parent translation.
        let len = list.viewport_len(raw_f.w, raw_f.h);
        for (index, &slot) in n.children.iter().enumerate() {
            let Some((x, y)) = list.slot_visual_offset_in_viewport(index, len) else {
                continue;
            };
            let frame = (*slot).applied.frame.unwrap_or_default();
            child.geometry.world = translated(placed.world, x - frame.x, y - frame.y);
            visit_node(env, slot, child);
        }
    } else {
        visit_children(env, node, child);
    }
}
