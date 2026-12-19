//! Borrow the live retained slot during each visit. The document supplies CSS paint
//! order, unsnapped geometry, layer boundaries and editing state absent from host payloads.
use super::{Node, VisitEnv, VisitState, paint_children};
use bake_core::style::{Frame, GradientSpec, ShadowSpec, Transform2D};
use bake_core::tags::{
    Tag, VIEW_KIND_CUSTOM, VIEW_KIND_HEADER, VIEW_KIND_IMAGE, VIEW_KIND_LIST, VIEW_KIND_SCROLL,
    VIEW_KIND_SVG, VIEW_KIND_TABBAR, VIEW_KIND_VIDEO,
};

use crate::scene::chrome::{header_bar_bounds, parse_header_paint, parse_tabbar_paint, tabbar_bounds};
use crate::scene::content::{build_node_content, has_subpixel_transform, paint_effects};
use crate::scene::geometry::{
    apply_rounded_clip_to_radius, clamp_radii_local, classify_world_transform, composite_argb_over,
    intersect, resolve_opacity_group, transform_aabb, world_transform,
};
use crate::scene::{BgImagePaint, PaintContent, PaintRecord};

fn make_chrome_record(
    node_ptr: usize,
    tag: Tag,
    bounds: Frame,
    vp: Frame,
    bg_argb: u32,
    opacity: f32,
    handlers: u32,
    dark_mode: bool,
    content: PaintContent,
) -> PaintRecord {
    PaintRecord {
        node_ptr,
        tag,
        bounds,
        transform: Transform2D::IDENTITY,
        clip_rect: Some(vp),
        content_clip: None,
        bg_argb,
        bg_image: None,
        gradient: GradientSpec::default(),
        css_background: bake_css::Rare::new(),
        css_effects: bake_css::Rare::new(),
        text_color_argb: 0,
        radius: [0.0; 4],
        border_widths: [0.0; 4],
        border_colors: [0; 4],
        border_style: 0,
        border_is_ring: false,
        ring_width: 0.0,
        ring_color_argb: 0,
        background_clip: 0,
        opacity,
        opacity_group: None,
        opacity_group_has_ancestor_bg: false,
        shadow: ShadowSpec::default(),
        handlers,
        focus_visible: false,
        dark_mode,
        subpixel_transform: false,
        content,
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
    let local_opacity = view.paint_opacity();
    let transform = view.paint_transform();
    let opacity = (st.parent_opacity * local_opacity).clamp(0.0, 1.0);
    if opacity <= 0.0 {
        return;
    }
    let effective_bg_argb = composite_argb_over(view.visual.bg_argb, st.parent_bg_argb);
    let vk = n.effective_view_kind();
    let own_bg_alpha = (view.visual.bg_argb >> 24) & 0xFF;
    let css_background = n.css_computed.as_ref().map(|c| c.bg.clone()).unwrap_or_default();
    let node_is_non_solid = n.computed.gradient.stop_count >= 2
        || crate::gradients::needs_image(&css_background)
        || n.applied.background_image.is_some()
        || matches!(
            vk,
            VIEW_KIND_IMAGE | VIEW_KIND_SVG | VIEW_KIND_VIDEO | VIEW_KIND_CUSTOM
        );
    let next_bg_solid = if !node_is_non_solid && own_bg_alpha == 0xFF && local_opacity >= 0.999 {
        true
    } else {
        st.parent_bg_solid && !node_is_non_solid
    };
    let (opacity_group, opacity_group_has_ancestor_bg, next_group_has_bg) = resolve_opacity_group(
        st.parent_opacity_group,
        st.parent_group_has_bg,
        st.parent_bg_argb,
        st.parent_bg_solid,
        local_opacity,
        own_bg_alpha,
    );

    let doc = env.doc;
    let vp = env.viewport;
    let root_sy = if doc.root.is_null() {
        0.0
    } else {
        (*doc.root).scroll_y
    };

    // Viewport-pinned native chrome (<Header> / <TabBar>) paints on top of scrolled page content
    // unless the desktop shell hosts it externally (e.g. macOS window toolbar).
    if vk == VIEW_KIND_HEADER {
        if !doc.external_header {
            let payload = n.custom.as_ref().and_then(|c| c.payload.as_deref()).unwrap_or("");
            let raw_f = n.applied.frame.unwrap_or_default();
            let bar_bounds = header_bar_bounds(payload, raw_f.h, doc.viewport_w, root_sy);
            if let Some(hp) = parse_header_paint(node as usize, payload, bar_bounds, root_sy, doc.dark_mode) {
                let bg_argb = hp.bg_argb;
                env.chrome_out.push(make_chrome_record(
                    node as usize,
                    n.kind,
                    bar_bounds,
                    vp,
                    bg_argb,
                    opacity,
                    n.handlers,
                    doc.dark_mode,
                    PaintContent::Header(hp),
                ));
            }
        }
        return;
    }

    if vk == VIEW_KIND_TABBAR {
        if !doc.external_tabbar {
            let payload = n.custom.as_ref().and_then(|c| c.payload.as_deref()).unwrap_or("");
            let raw_f = n.applied.frame.unwrap_or_default();
            let bar_bounds = tabbar_bounds(raw_f.h, doc.viewport_w, doc.viewport_h);
            if let Some(tp) = parse_tabbar_paint(node as usize, payload, bar_bounds, doc.dark_mode) {
                let bg_argb = tp.bg_argb;
                env.chrome_out.push(make_chrome_record(
                    node as usize,
                    n.kind,
                    bar_bounds,
                    vp,
                    bg_argb,
                    opacity,
                    n.handlers,
                    doc.dark_mode,
                    PaintContent::TabBar(tp),
                ));
            }
        }
        return;
    }

    let raw_f = n.applied.frame.unwrap_or_default();
    let mut sticky_dx = 0.0f32;
    let mut sticky_dy = 0.0f32;
    let mut is_vp_fixed = false;

    // Apply sticky/fixed scroll offsets computed by bake-core
    if let Some(sc) = view.sticky {
        if (sc.edge_mask & 16) != 0 {
            is_vp_fixed = true;
            sticky_dx += st.acc_scroll.0;
            sticky_dy += st.acc_scroll.1;
        } else {
            let (sdx, sdy) = sc.offset_for_scroll(
                st.nearest_scroll.0,
                st.nearest_scroll.1,
                st.nearest_scroll_vp.0,
                st.nearest_scroll_vp.1,
            );
            sticky_dx += sdx;
            sticky_dy += sdy;
        }
    }

    let world_mat = world_transform(
        st.parent_transform,
        raw_f,
        (sticky_dx, sticky_dy),
        transform.matrix.into(),
        n.direct_transform_origin.unwrap_or_else(|| n.computed.transform_origin_pct(raw_f.w, raw_f.h)),
    );
    let world_box = transform_aabb(raw_f.w, raw_f.h, world_mat);
    let (record_bounds, record_transform, scale_x, scale_y) =
        classify_world_transform(raw_f.w, raw_f.h, world_mat);

    let effective_clip = if is_vp_fixed { Some(vp) } else { st.clip };

    // Cull nodes completely outside the active clip rect
    if let Some(c) = effective_clip {
        let visible = intersect(world_box, c);
        if visible.w <= 0.0 || visible.h <= 0.0 {
            if n.computed.overflow_x != 0 || n.computed.overflow_y != 0 {
                return;
            }
        }
    }

    let bg_image = n
        .applied
        .background_image
        .as_ref()
        .map(|(url, spec)| BgImagePaint {
            url: url.clone(),
            spec: *spec,
        });
    let font_scale = (scale_x * scale_y).sqrt();
    let content = build_node_content(
        doc,
        node,
        n,
        vk,
        env.text_edits,
        scale_x,
        scale_y,
        font_scale,
        effective_bg_argb,
    );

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
        bg_argb: view.visual.bg_argb,
        bg_image,
        gradient: n.computed.gradient,
        css_background,
        css_effects,
        text_color_argb: n.computed.inherited.color,
        radius: [
            n.computed.border_radius_tl * font_scale,
            n.computed.border_radius_tr * font_scale,
            n.computed.border_radius_br * font_scale,
            n.computed.border_radius_bl * font_scale,
        ],
        border_widths: [
            n.computed.border_width_top * scale_y,
            n.computed.border_width_right * scale_x,
            n.computed.border_width_bottom * scale_y,
            n.computed.border_width_left * scale_x,
        ],
        border_colors: [
            n.computed.border_color_top,
            n.computed.border_color_right,
            n.computed.border_color_bottom,
            n.computed.border_color_left,
        ],
        border_style: n.computed.border_style,
        border_is_ring: n.computed.border_is_ring,
        ring_width: n.computed.ring_width * font_scale,
        ring_color_argb: n.computed.ring_color,
        background_clip: n.computed.background_clip,
        opacity,
        opacity_group,
        opacity_group_has_ancestor_bg,
        shadow: n.computed.shadow,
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
    let next_rounded_clip = if n.computed.overflow_x != 0 || n.computed.overflow_y != 0 {
        let padding_box = if record.has_general_transform() {
            record.world_aabb()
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
                clamp_radii_local(record.radius, record.bounds.w.max(0.0), record.bounds.h.max(0.0));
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

    // Virtualized List: position each bound slot by its `GpuiVirtualListState` offset
    if vk == VIEW_KIND_LIST {
        if let Some(vl) = view.list.as_deref() {
            let next_acc = (
                st.acc_scroll.0 - sticky_dx + n.scroll_x,
                st.acc_scroll.1 - sticky_dy + n.scroll_y,
            );
            let next_nearest = (n.scroll_x, n.scroll_y);
            let next_nearest_vp = (raw_f.w, raw_f.h);
            let vp_len = if vl.horizontal { raw_f.w } else { raw_f.h };
            for (slot_idx, &slot_child) in n.children.iter().enumerate() {
                let Some((sx, sy)) = vl.slot_visual_offset_in_viewport(slot_idx, vp_len) else {
                    continue;
                };
                let slot_frame = (*slot_child).applied.frame.unwrap_or_default();
                let slot_parent_mat = Transform2D::multiply(
                    world_mat,
                    Transform2D {
                        a: 1.0,
                        b: 0.0,
                        c: 0.0,
                        d: 1.0,
                        tx: sx - slot_frame.x,
                        ty: sy - slot_frame.y,
                    },
                );
                visit_node(
                    env,
                    slot_child,
                    VisitState {
                        parent_transform: slot_parent_mat,
                        acc_scroll: next_acc,
                        nearest_scroll: next_nearest,
                        nearest_scroll_vp: next_nearest_vp,
                        clip: next_clip,
                        rounded_clip: next_rounded_clip,
                        parent_opacity: opacity,
                        parent_bg_argb: effective_bg_argb,
                        parent_bg_solid: next_bg_solid,
                        parent_opacity_group: opacity_group,
                        parent_group_has_bg: next_group_has_bg,
                        skip_node: st.skip_node,
                    },
                );
            }
            return;
        }
    }

    // The parent transform already includes its sticky displacement.
    let next_acc = (
        st.acc_scroll.0 - sticky_dx + n.scroll_x,
        st.acc_scroll.1 - sticky_dy + n.scroll_y,
    );
    let next_nearest = if vk == VIEW_KIND_SCROLL || vk == VIEW_KIND_LIST {
        (n.scroll_x, n.scroll_y)
    } else {
        (st.nearest_scroll.0 - sticky_dx, st.nearest_scroll.1 - sticky_dy)
    };
    let next_nearest_vp = if vk == VIEW_KIND_SCROLL || vk == VIEW_KIND_LIST {
        (raw_f.w, raw_f.h)
    } else {
        st.nearest_scroll_vp
    };

    let child_transform = Transform2D::multiply(
        world_mat,
        Transform2D {
            a: 1.0,
            b: 0.0,
            c: 0.0,
            d: 1.0,
            tx: -n.scroll_x,
            ty: -n.scroll_y,
        },
    );
    for child in paint_children(node, &doc.overlays) {
        if !doc.overlays.is_open(child) && child != st.skip_node {
            // A lifted box keeps its layout frame relative to the skipped DOM parents.
            let transform = if (*child).parent != node {
                let (ox, oy) = bake_core::paint_order::lifted_parent_offset(child, node);
                Transform2D::multiply(
                    child_transform,
                    Transform2D {
                        tx: ox,
                        ty: oy,
                        ..Transform2D::IDENTITY
                    },
                )
            } else {
                child_transform
            };
            visit_node(
                env,
                child,
                VisitState {
                    parent_transform: transform,
                    acc_scroll: next_acc,
                    nearest_scroll: next_nearest,
                    nearest_scroll_vp: next_nearest_vp,
                    clip: next_clip,
                    rounded_clip: next_rounded_clip,
                    parent_opacity: opacity,
                    parent_bg_argb: effective_bg_argb,
                    parent_bg_solid: next_bg_solid,
                    parent_opacity_group: opacity_group,
                    parent_group_has_bg: next_group_has_bg,
                    skip_node: st.skip_node,
                },
            );
        }
    }
}
