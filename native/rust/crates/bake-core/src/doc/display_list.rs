//! Record a dirty slot into the host's final arena. Subtree properties and
//! child links can change independently of the slot's local drawing commands.
use super::{snap::SnappedCorner, *};
use crate::paint_effects::border_sides::BorderSides;
use crate::paint_effects::radii::{clamp_css_radii, spread_radii};
use bake_host::{ResolvedVisual, paint::*};

fn flatten(n: &Node, v: &ResolvedVisual) -> bool {
    n.kind == Tag::View
        && n.effective_view_kind() == crate::tags::VIEW_KIND_VIEW
        && !n.hears_input()
        && n.tab_index.is_none()
        && n.control.is_none()
        && n.a11y == Default::default()
        && n.attributes
            .iter()
            .all(|(key, _)| !key.starts_with("aria-") && key != "role" && key != "tabindex")
        && !n.transforms_without_commit()
        && n.keyboard_carries == crate::node::KeyboardCarries::Nothing
        && n.direct_opacity.is_none()
        && !n.computed.establishes_fixed_cb()
        && !v.overflow_clip
        && v.opacity == 1.
        && v.filter_blur == 0.
        && v.shadow.elevation == 0.
        && !n.computed.clip_path_empty
        && !matches!(n.computed.position, POSITION_FIXED | POSITION_STICKY)
        && n.computed.touch_action_handler_bits() == 0
        && n.computed.inherited.pointer_events != 3
        && n.children.iter().all(|&c| unsafe { (*c).kind == Tag::View })
}

pub(super) fn link(n: &Node, source_index: u32, item: &mut PaintItem) {
    let mut f = n.applied.snapped_frame.unwrap_or_default();
    if let Some((_, (x, y))) = n.applied.lifted {
        f.x = x;
        f.y = y;
    }
    let node = crate::layout::host_node_id(n.layout_id).bits();
    let slot = n.view.addr() as u64;
    *item = PaintItem {
        tag: match n.effective_view_kind() {
            VIEW_KIND_TEXT => TEXT,
            VIEW_KIND_IMAGE => IMAGE,
            _ => DRAW_VIEW,
        },
        node_id: [node as u32, (node >> 32) as u32],
        xywh: [f.x, f.y, f.w, f.h],
        ..Default::default()
    };
    // Custom containers route children by their slot before paint ordering.
    // The callback index still places the child in back-to-front paint order.
    item.payload[..3].copy_from_slice(&[slot as u32, (slot >> 32) as u32, source_index]);
}

impl<H: NativeHostConfig> Doc<H> {
    pub(super) unsafe fn update_paint(&mut self, node: *mut Node, resized: bool) -> u32 {
        let mut vis = build_applied_visual(&*node);
        let top_layer = self.overlays.top_layer_rank(node);
        if let Some(rank) = top_layer {
            vis.z_index = 100_000 + (rank as i32) * 10;
            if (*node).get_attr("data-bake-pass").is_some() {
                vis.border_curve |= 0x08; // existing box-none flag, children remain interactive
            }
        }
        let n = &mut *node;
        let old = n.applied.visual.replace(vis);
        if old.is_none_or(|old| (old.bg_argb, old.opacity) != (vis.bg_argb, vis.opacity)) {
            self.page_box_changed(n, page_background::Change::Paint);
        }
        let v: ResolvedVisual = vis.into();
        let flat = top_layer.is_none() && flatten(n, &v);
        let s = &n.computed;
        let colors = if v.border_width > 0. {
            [s.border_color_top, s.border_color_right, s.border_color_bottom, s.border_color_left]
        } else { [0; 4] };
        let ring = (s.ring_width, s.ring_color);
        let box_changed = resized || n.paint_colors != colors || n.paint_ring != ring;
        n.paint_ring = ring;
        n.paint_colors = colors;
        if old == Some(vis) && !box_changed && flat == n.paint_span.flat {
            return 0;
        }
        // A direct boundary crossing changes the Step 8 bit, not the box.
        let mut previous = old;
        if let Some(prev) = &mut previous {
            if n.direct_opacity.is_some() || n.direct_transform.is_some() || prev.opacity != vis.opacity {
                prev.border_curve = (prev.border_curve & !4) | (vis.border_curve & 4);
            }
            prev.opacity = vis.opacity;
            prev.filter_blur = vis.filter_blur;
        }
        let properties_only = !box_changed && previous == Some(vis);
        self.submit_paint(n, &v, flat, properties_only)
    }

    pub(super) fn submit_paint(
        &mut self,
        n: &mut Node,
        v: &ResolvedVisual,
        flat: bool,
        properties_only: bool,
    ) -> u32 {
        if !self.host.supports(|h| h.set_visual.is_some()) {
            return 0;
        }
        let view = H::view_from_raw(n.view);
        if properties_only {
            n.paint_span.flat = flat;
            self.host.with_paint(
                view,
                v,
                PaintSpan {
                    flat,
                    ..Default::default()
                },
                |_| {},
            );
            return 1;
        }
        let stops = if v.gradient.is_active() {
            v.gradient.stop_count.min(4) as u32
        } else {
            0
        };
        let shadow = v.shadow.is_visible();
        let border = v.border_width > 0.;
        let span = PaintSpan {
            count: 2 + shadow as u32 + border as u32 + (stops > 0) as u32
                + (border && v.radius != [0.; 4]) as u32 + sends_joins(n, v) as u32 + (n.paint_ring.0 > 0.) as u32
                + n.inline_items,
            content_bytes: stops * 8,
            flat,
        };
        n.paint_span = span;
        let corner = if H::DRAWS_IN_SNAPPED_FRAMES {
            SnappedCorner::new(n.applied.snapped_insets, self.dpr)
        } else {
            SnappedCorner::default()
        };
        self.host.with_paint(view, v, span, |words| {
            self.core.paint_records += 1;
            n.paint_records += 1;
            record(n, v, span, words, corner);
        });
        1
    }
}

/// The sides of the view's own border differ in color, are solid and have a rounded corner.
fn sends_joins(n: &Node, v: &ResolvedVisual) -> bool {
    v.border_width > 0.
        && v.radius != [0.; 4]
        && v.border_style & 15 == 0
        && v.border_curve & 2 == 0
        && (0..4).any(|i| v.border_widths[i] > 0. && n.paint_colors[i] != v.border_argb)
}

/// The `BORDER_JOINS` item of a border whose sides are all solid.
fn joins_item(base: PaintItem, widths: [f32; 4], radii: [f32; 4]) -> PaintItem {
    let [_, _, w, h] = base.xywh;
    let sides = BorderSides::resolve(w, h, widths, [0; 4], radii.map(|r| [r; 2]));
    let joins = sides.map_or([[0.; 2]; 4], |sides| sides.joins());
    PaintItem {
        tag: BORDER_JOINS,
        flags: 0,
        payload: std::array::from_fn(|i| joins[i / 2][i % 2].to_bits()),
        ..base
    }
}

fn record(n: &Node, v: &ResolvedVisual, span: PaintSpan, words: &mut [u32], corner: SnappedCorner) {
    let stops = span.content_bytes / 8;
    let frame = n.applied.snapped_frame.unwrap_or_default();
    let (w, h) = (frame.w, frame.h);
    let id = crate::layout::host_node_id(n.layout_id).bits();
    let base = PaintItem {
        node_id: [id as u32, (id >> 32) as u32],
        xywh: [0., 0., w, h],
        ..Default::default()
    };
    let (items, content) = span.split(words).expect("host paint reservation");
    let mut out = items.iter_mut();
    let clip = out.next().unwrap();
    *clip = PaintItem {
        tag: CLIP_RECT,
        ..base
    };
    let corners = clamp_css_radii(v.radius, w, h);
    for (pair, r) in clip.payload.chunks_exact_mut(2).zip(corners) {
        pair.fill(r.to_bits());
    }
    if v.shadow.is_visible() {
        let s = v.shadow;
        *out.next().unwrap() = PaintItem {
            tag: BOX_SHADOW,
            flags: shadow_color(s.color_argb, s.opacity, s.elevation),
            payload: [
                s.color_argb,
                s.offset_x.to_bits(),
                s.offset_y.to_bits(),
                (if s.radius > 0. { s.radius * 0.5 } else { s.elevation }).to_bits(),
                0,
                0,
                s.opacity.to_bits(),
                s.elevation.to_bits(),
            ],
            ..base
        };
    }
    let fill = out.next().unwrap();
    *fill = PaintItem { tag: FILL, ..base };
    fill.payload[0] = v.bg_argb;
    // A stroke is centered on its path. Keep its radii and dash lengths in
    // logical units alongside the fill so adapters need only convert units.
    let width = v.border_width;
    let ring = v.border_curve & 2 != 0;
    if width > 0. {
        let unequal = v.border_widths.iter().any(|&w| w > 0. && w != width);
        let split = (0..4).any(|i| v.border_widths[i] > 0. && n.paint_colors[i] != v.border_argb);
        let active = n.paint_colors.iter().position(|&c| c == v.border_argb).unwrap_or(0);
        fill.flags = u32::from(!ring && unequal && v.border_style & 15 == 0)
            | (u32::from(!ring && v.background_clip == 1) << 1)
            | (u32::from(split) << 2)
            | (u32::from(v.border_style) << 8)
            | ((active as u32) << 16);
        fill.payload[7] = width.to_bits();
        fill.payload[1..5].copy_from_slice(&corners.map(|r| (r - width * 0.5).max(0.).to_bits()));
        let dash = match v.border_style & 15 {
            1 => [width * 3., width * 2.],
            2 => [width, width * 2.],
            _ => [0.; 2],
        };
        fill.payload[5..7].copy_from_slice(&dash.map(f32::to_bits));
    }
    if stops != 0 {
        let g = v.gradient;
        let (dx, cos) = g.angle_deg.to_radians().sin_cos();
        let dy = -cos;
        let r = (w * dx.abs() + h * dy.abs()) * 0.5;
        let gradient = out.next().unwrap();
        *gradient = PaintItem {
            tag: GRADIENT,
            ..base
        };
        gradient.payload[..4].copy_from_slice(
            &[
                w * 0.5 - r * dx,
                h * 0.5 - r * dy,
                w * 0.5 + r * dx,
                h * 0.5 + r * dy,
            ]
            .map(f32::to_bits),
        );
        gradient.payload[5] = stops;
        for (i, stop) in content.chunks_exact_mut(2).enumerate() {
            stop.copy_from_slice(&[g.stops[i].clamp(0., 1.).to_bits(), g.colors[i]]);
        }
    }
    if v.border_width > 0. {
        let item = out.next().unwrap();
        *item = PaintItem {
            tag: BORDER,
            flags: u32::from_le_bytes([v.border_style & 15; 4]),
            ..base
        };
        item.payload[..4].copy_from_slice(&n.paint_colors);
        item.payload[4..].copy_from_slice(&v.border_widths.map(f32::to_bits));
        if v.radius != [0.; 4] {
            let contour = out.next().unwrap();
            *contour = PaintItem { tag: BORDER_CONTOUR, ..base };
            let edge = if ring {
                spread_radii(corners, [width; 4]).map(|r| [r; 2])
            } else {
                crate::paint_effects::replay::inner_corners(corners.map(|r| [r; 2]), v.border_widths)
            };
            contour.payload = std::array::from_fn(|i| edge[i / 2][i % 2].to_bits());
        }
        if sends_joins(n, v) {
            *out.next().unwrap() = joins_item(base, v.border_widths, corners);
        }
    }
    let (width, color) = n.paint_ring;
    if width > 0. {
        let item = out.next().unwrap();
        *item = PaintItem { tag: OUTER_RING, ..base };
        item.payload[0] = color;
        item.payload[1] = width.to_bits();
        item.payload[2..6].copy_from_slice(&spread_radii(corners, [width; 4]).map(f32::to_bits));
    }
    if n.inline_items != 0
        && let Some(p) = n.paragraph.as_deref()
    {
        record_inline(p, out, corner);
    }
}

/// A paragraph's inline boxes and text, from the corner the host draws from. Out of line: most nodes have none.
#[inline(never)]
pub(super) fn record_inline(
    p: &inline_text::ParagraphState,
    mut out: std::slice::IterMut<'_, PaintItem>,
    corner: SnappedCorner,
) {
    for bx in &p.box_paint {
        let item = out.next().unwrap();
        let rect = corner.inline_box(bx.rect);
        let radii = if rect == bx.rect { bx.radii } else { clamp_css_radii(bx.radii, rect.w, rect.h) };
        let (primary_color, primary_style) = bx.primary_border();
        let split = bx.has_split_borders();
        let op_byte = (bx.opacity.clamp(0.0, 1.0) * 255.0).round() as u32;
        let flags = u32::from(primary_style & 0x0F)
            | (u32::from(bx.border_sides_mask()) << 4)
            | (op_byte << 8)
            | (u32::from(bx.background_clip == 1) << 16)
            | (u32::from(bx.border_is_ring) << 17)
            | (u32::from(split) << 18);
        *item = PaintItem {
            tag: INLINE_BOX,
            flags,
            node_id: [bx.layout_id as u32, (bx.layout_id >> 32) as u32],
            xywh: [rect.x, rect.y, rect.w, rect.h],
            payload: [
                bx.bg_argb,
                primary_color,
                radii[0].to_bits(),
                radii[1].to_bits(),
                radii[2].to_bits(),
                radii[3].to_bits(),
                pack_width_pair(bx.border_widths[0], bx.border_widths[2]),
                pack_width_pair(bx.border_widths[1], bx.border_widths[3]),
            ],
        };
        if split {
            let border_item = out.next().unwrap();
            *border_item = PaintItem {
                tag: INLINE_BOX_BORDER,
                flags: u32::from_le_bytes(bx.border_styles),
                node_id: item.node_id,
                xywh: item.xywh,
                payload: [
                    bx.border_colors[0],
                    bx.border_colors[1],
                    bx.border_colors[2],
                    bx.border_colors[3],
                    bx.border_widths[0].to_bits(),
                    bx.border_widths[1].to_bits(),
                    bx.border_widths[2].to_bits(),
                    bx.border_widths[3].to_bits(),
                ],
            };
        }
        if bx.sends_joins() {
            // Of the box as it is sent: the rounded one.
            let base = *item;
            *out.next().unwrap() = joins_item(base, bx.border_widths, radii);
        }
    }
    for (slot, item) in out.zip(&p.text_paint) {
        // Text is not rounded: only the corner it is placed from differs.
        *slot = *item;
        slot.xywh[0] += corner.x;
        slot.xywh[1] += corner.y;
        slot.payload[0] = (f32::from_bits(item.payload[0]) + corner.y).to_bits();
    }
}

// CSS shadows can carry the same alpha in both fields. Apply it only once.
fn shadow_color(color: u32, opacity: f32, elevation: f32) -> u32 {
    let alpha = (color >> 24) as f32;
    let effective = if opacity <= 0. && elevation > 0. {
        if alpha == 0. { 64. } else { alpha }
    } else if alpha != 255. && (alpha / 255. - opacity).abs() < 0.015 {
        alpha
    } else {
        alpha * opacity.clamp(0., 1.)
    };
    (effective.round() as u32) << 24 | (color & 0x00ff_ffff)
}

#[cfg(test)]
mod tests {
    use super::shadow_color;

    #[test]
    fn shadow_alpha_is_applied_once() {
        assert_eq!(shadow_color(0x80112233, 0.5, 0.), 0x80112233);
        assert_eq!(shadow_color(0x80112233, 0.25, 0.), 0x20112233);
        assert_eq!(shadow_color(0xff112233, 0.5, 0.), 0x80112233);
        assert_eq!(shadow_color(0, 0., 2.), 0x40000000);
    }
}
