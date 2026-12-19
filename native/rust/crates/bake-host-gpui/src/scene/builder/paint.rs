//! Borrow the live retained slot during each visit. The document supplies CSS paint
//! order, unsnapped geometry, layer boundaries and editing state absent from host payloads.
use super::{Node, VisitEnv, VisitState, lifted_parent_offset, paint_children};
use bake_core::style::Frame;
use bake_core::tags::{
    VIEW_KIND_CUSTOM, VIEW_KIND_HEADER, VIEW_KIND_IMAGE, VIEW_KIND_LIST, VIEW_KIND_SCROLL,
    VIEW_KIND_SVG, VIEW_KIND_TABBAR, VIEW_KIND_VIDEO,
};

use crate::radii::clamp_css_radii;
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
    for child in paint_children(node, &env.doc.overlays) {
        if env.doc.overlays.is_open(child) {
            continue;
        }
        let mut next = state;
        if (*child).parent != node {
            let (x, y) = lifted_parent_offset(child, node);
            next.geometry.world = translated(state.geometry.world, x, y);
        }
        visit_node(env, child, next);
    }
}

pub(super) unsafe fn visit_node(env: &mut VisitEnv<'_>, node: *mut Node, st: VisitState) {
    let n = &*node;
    if n.removed || n.computed.is_hidden() || node == st.skip_node {
        return;
    }

    let Some(view) = env.doc.host.retained(n) else {
        return;
    };
    let doc = env.doc;
    let vp = env.viewport;
    let raw_f = n.applied.frame.unwrap_or_default();
    let placed = st.geometry.place(view, raw_f, Some(vp));
    let opacity = placed.world_opacity.clamp(0.0, 1.0);
    if opacity <= 0.0 {
        return;
    }

    let vk = n.effective_view_kind();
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
    let visual = &view.visual;
    if visual.overflow_clip && let Some(c) = effective_clip {
        let visible = intersect(world_box, c);
        if visible.w <= 0.0 || visible.h <= 0.0 {
            return;
        }
    }
    let (record_bounds, record_transform, scale_x, scale_y) =
        classify_world_transform(raw_f.w, raw_f.h, placed.world);
    let local_opacity = placed.opacity;
    let effective_bg_argb = composite_argb_over(visual.bg_argb, st.parent_bg_argb);
    let own_bg_alpha = (visual.bg_argb >> 24) & 0xFF;
    let css_background = n.css_computed.as_ref().map(|c| c.bg.clone()).unwrap_or_default();
    let node_is_non_solid = n.computed.gradient.stop_count >= 2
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
    let css_effects = paint_effects(n, &content);
    let focus_visible = doc.input.focused == node && doc.input.focus_visible;
    let subpixel_transform = has_subpixel_transform(node, doc.dpr);
    let mut record = PaintRecord {
        node_ptr: node as usize,
        tag: n.kind,
        bounds: record_bounds,
        transform: record_transform,
        clip_rect: effective_clip,
        content_clip: None,
        bg_argb: visual.bg_argb,
        bg_image,
        gradient: n.computed.gradient,
        css_background,
        css_effects,
        text_color_argb: n.computed.inherited.color,
        radius: visual.radius.map(|r| r * scale.font),
        border_widths: scale.sides(visual.border_widths),
        // The host payload carries one active border color. Preserve per-side CSS colors.
        border_colors: [
            n.computed.border_color_top,
            n.computed.border_color_right,
            n.computed.border_color_bottom,
            n.computed.border_color_left,
        ],
        border_style: n.computed.border_style,
        border_is_ring: n.computed.border_is_ring,
        ring_width: n.computed.ring_width * scale.font,
        ring_color_argb: n.computed.ring_color,
        background_clip: visual.background_clip,
        opacity,
        opacity_group,
        opacity_group_has_ancestor_bg,
        shadow: visual.shadow.into(),
        handlers: view.handlers.map_or(n.handlers, |(_, mask)| mask),
        focus_visible,
        dark_mode: n
            .css_computed
            .as_ref()
            .is_some_and(|c| c.color_scheme == bake_css::ColorScheme::Dark),
        subpixel_transform,
        content,
    };
    if let Some(rc) = st.rounded_clip {
        if !record.has_general_transform() {
            apply_rounded_clip_to_radius(record.bounds, &mut record.radius, rc);
        }
    }
    let next_rounded_clip = if visual.overflow_clip {
        let padding_box = if record.has_general_transform() {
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
        record.content_clip = Some(effective_clip.map_or(padding_box, |c| intersect(c, padding_box)));
        if !record.has_general_transform() && record.radius.iter().any(|&r| r > 0.0) {
            let clamped =
                clamp_css_radii(record.radius, record.bounds.w.max(0.0), record.bounds.h.max(0.0));
            let inner = if record.border_is_ring {
                clamped
            } else {
                let [t, r, b, l] = record.border_widths.map(|w| w.max(0.0));
                [
                    (clamped[0] - l.max(t)).max(0.0),
                    (clamped[1] - r.max(t)).max(0.0),
                    (clamped[2] - r.max(b)).max(0.0),
                    (clamped[3] - l.max(b)).max(0.0),
                ]
            };
            if inner.iter().any(|&r| r > 0.0) {
                Some((padding_box, inner))
            } else {
                st.rounded_clip
            }
        } else {
            st.rounded_clip
        }
    } else {
        st.rounded_clip
    };
    let next_clip = if let Some(clip) = record.content_clip {
        Some(clip)
    } else if vk == VIEW_KIND_LIST {
        Some(effective_clip.map_or(world_box, |c| intersect(c, world_box)))
    } else {
        effective_clip
    };
    env.out.push(record);

    let scrollport = matches!(vk, VIEW_KIND_SCROLL | VIEW_KIND_LIST).then_some((raw_f.w, raw_f.h));
    let mut child = VisitState {
        geometry: st.geometry.children(&placed, (n.scroll_x, n.scroll_y), scrollport, next_clip),
        rounded_clip: next_rounded_clip,
        parent_bg_argb: effective_bg_argb,
        parent_bg_solid: next_bg_solid,
        parent_opacity_group: opacity_group,
        parent_group_has_bg: next_group_has_bg,
        skip_node: st.skip_node,
    };
    if vk == VIEW_KIND_LIST && let Some(list) = view.list.as_deref() {
        // Slot positions already include list scroll. Replace only the parent translation.
        let len = if list.horizontal { raw_f.w } else { raw_f.h };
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
