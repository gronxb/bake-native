//! Walk the ordered slot links, borrowing each box span exactly during
//! its visit. Keep fractional document geometry for text and transforms.
use super::{Node, VisitEnv, VisitState, lifted_parent_offset};
use bake_core::node::GeneratedKind;
use bake_core::paint_effects::replay::{BorderPaint, PaintBackdrop, clip_box};
use bake_core::style::Frame;
use bake_host::paint::{DRAW_VIEW, IMAGE, TEXT};
use crate::drawn_text::NotDrawn;
use crate::native_host::{GpuiRetainedView, GpuiViewId};
use bake_core::tags::{VIEW_KIND_IMAGE, VIEW_KIND_LIST, VIEW_KIND_SCROLL, VIEW_KIND_TEXT};

use crate::scene::content::{PaintScale, build_node_content, has_subpixel_transform, paint_effects};
use crate::scene::geometry::{classify_world_transform, intersect};
use crate::scene::retained::translated;
use crate::scene::{BgImagePaint, PaintRecord};

/// Lifted descendants keep their layout frame relative to the skipped parents.
pub(super) unsafe fn visit_children(env: &mut VisitEnv<'_>, node: *mut Node, mut state: VisitState) {
    let Some(parent) = env.doc.host.retained(&*node) else { return };
    for &id in &parent.children {
        let Some(slot) = env.doc.host.view(id) else { continue };
        let link = slot.paint_link();
        if GpuiViewId::from_link(link) != Some(id) {
            continue;
        }
        let [lo, hi] = link.node_id;
        let key = u64::from(lo) | (u64::from(hi) << 32);
        let Some(child) = env.doc.painted_node(key) else {
            debug_assert!(false, "the painted layout id {key:#x} has no node");
            continue;
        };
        if (*child).view.addr() != id.0 || env.doc.overlays.is_open(child) {
            continue;
        }
        let mut next = state;
        if (*child).parent != node {
            let (x, y) = lifted_parent_offset(child, node);
            next.geometry.world = translated(state.geometry.world, x, y);
        }
        let backdrop = visit_slot(env, child, slot, next);
        // A box of the page is painted as a sibling of the views that lie in it, so what comes later has it behind.
        if let (Some(GeneratedKind::Page(_)), Some(backdrop)) = ((*child).generated, backdrop) {
            state.backdrop = backdrop;
        }
    }
}

pub(super) unsafe fn visit_node(env: &mut VisitEnv<'_>, node: *mut Node, st: VisitState) {
    if let Some(slot) = env.doc.host.retained(&*node) {
        visit_slot(env, node, slot, st);
    }
}

/// Returns what lies behind a child of the view, if the view is painted.
unsafe fn visit_slot(
    env: &mut VisitEnv<'_>, node: *mut Node, view: &GpuiRetainedView, st: VisitState,
) -> Option<PaintBackdrop> {
    let n = &*node;
    if n.removed || n.computed.is_hidden() || node == st.skip_node {
        env.left_out.left_out(node as usize, NotDrawn::Hidden);
        return None;
    }

    let doc = env.doc;
    let vp = env.viewport;
    let raw_f = n.applied.frame.unwrap_or_default();
    let placed = st.geometry.place(view, raw_f, Some(vp));
    let opacity = placed.world_opacity.clamp(0.0, 1.0);
    if opacity <= 0.0 {
        env.left_out.left_out(node as usize, NotDrawn::Transparent);
        return None;
    }

    let vk = match view.paint_link().tag {
        TEXT => VIEW_KIND_TEXT,
        IMAGE => VIEW_KIND_IMAGE,
        DRAW_VIEW => n.effective_view_kind(),
        _ => return None,
    };

    let world_box = placed.bounds;
    let effective_clip = placed.clip;
    let layer = &view.layer;
    let Some(paint) = view.paint_list().and_then(|list| list.box_paint()) else {
        return None;
    };
    if layer.overflow_clip && let Some(c) = effective_clip {
        let visible = intersect(world_box, c);
        if visible.w <= 0.0 || visible.h <= 0.0 {
            env.left_out.left_out(node as usize, NotDrawn::Clipped);
            return None;
        }
    }
    let (record_bounds, record_transform, scale_x, scale_y) =
        classify_world_transform(raw_f.w, raw_f.h, placed.world);
    let css_background = n.css_computed.as_ref().map(|c| c.bg.clone()).unwrap_or_default();
    let (backdrop, opacity_group_has_ancestor_bg) = paint.backdrop(
        st.backdrop, placed.opacity, vk, &css_background, n.applied.background_image.is_some(),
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
    let content = build_node_content(doc, node, view, &paint, vk, env.text_edits, scale, backdrop.color);
    let mut css_effects = paint_effects(n, &content);
    paint.apply_effects(&mut css_effects);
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
        border: BorderPaint::resolve(scale.sides(paint.widths), paint.colors, paint.styles,
            layer.border_is_ring, layer.background_clip == 1, paint.radii.map(|pair| pair.map(|v| v * scale.font)),
            paint.contour.map(|r| r.map(|[x,y]| [x * scale.x, y * scale.y]))),
        border_widths: scale.sides(paint.widths),
        border_colors: paint.colors,
        border_styles: paint.styles,
        border_is_ring: layer.border_is_ring,
        ring_width: paint.ring_width * scale.font,
        ring_radii: paint.outer_radii(layer.border_is_ring).map(|r| r * scale.font),
        ring_color_argb: paint.ring_color,
        background_clip: layer.background_clip,
        opacity,
        opacity_group: backdrop.group,
        opacity_group_has_ancestor_bg,
        shadow: bake_core::style::ShadowSpec { color_argb: paint.shadow_color, ..paint.shadow },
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
    let (clip, rounded_clip) = if record.has_general_transform() {
        (layer.overflow_clip.then_some(world_box), st.rounded_clip)
    } else {
        clip_box(record.bounds, &mut record.radius, st.rounded_clip, layer.overflow_clip, record.border.origin)
    };
    record.content_clip = clip.map(|frame| placed.clipped_to(frame));
    // The rows of a list go under its border.
    let [top, right, bottom, left] = if record.has_general_transform() { [0.; 4] } else { record.border.origin };
    let rows_box = Frame {
        x: world_box.x + left,
        y: world_box.y + top,
        w: (world_box.w - left - right).max(0.),
        h: (world_box.h - top - bottom).max(0.),
    };
    let next_clip = record.content_clip
        .or_else(|| (vk == VIEW_KIND_LIST).then(|| placed.clipped_to(rows_box)))
        .or(effective_clip);
    env.out.push(record);
    if view.children.is_empty() {
        return Some(backdrop);
    }

    let scrollport = matches!(vk, VIEW_KIND_SCROLL | VIEW_KIND_LIST).then_some((raw_f.w, raw_f.h));
    let mut child = VisitState {
        geometry: st.geometry.children(&placed, n.shown_scroll(), scrollport, next_clip),
        rounded_clip,
        backdrop,
        skip_node: st.skip_node,
    };
    if vk == VIEW_KIND_LIST && let Some(list) = view.list.as_deref() {
        // Slot positions already include list scroll. Replace only the parent translation.
        let len = list.viewport_len(raw_f.w, raw_f.h);
        for (index, &slot) in n.children.iter().enumerate() {
            let Some((x, y)) = list.slot_visual_offset_in_viewport(index, len) else {
                env.left_out.left_out(slot as usize, NotDrawn::Clipped);
                continue;
            };
            let frame = (*slot).applied.frame.unwrap_or_default();
            child.geometry.world = translated(placed.world, x - frame.x, y - frame.y);
            visit_node(env, slot, child);
        }
    } else {
        visit_children(env, node, child);
    }
    Some(backdrop)
}
