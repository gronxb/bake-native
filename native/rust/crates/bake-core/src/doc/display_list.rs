//! Record a dirty slot into the host's final arena. Subtree properties and
//! child links can change independently of the slot's local drawing commands.
use super::*;
use bake_host::{ResolvedVisual, paint::*};

fn radii(mut r: [f32; 4], w: f32, h: f32) -> [f32; 4] {
    let mut scale = 1f32;
    for (side, sum) in [
        (w, r[0] + r[1]),
        (h, r[1] + r[2]),
        (w, r[2] + r[3]),
        (h, r[3] + r[0]),
    ] {
        if sum > side {
            scale = scale.min(side.max(0.) / sum);
        }
    }
    for x in &mut r {
        *x *= scale;
    }
    r
}

fn flatten(n: &Node, v: &ResolvedVisual) -> bool {
    n.kind == Tag::View
        && n.effective_view_kind() == crate::tags::VIEW_KIND_VIEW
        && n.handlers == 0
        && n.tab_index.is_none()
        && n.control.is_none()
        && n.a11y == Default::default()
        && n.attributes
            .iter()
            .all(|(key, _)| !key.starts_with("aria-") && key != "role" && key != "tabindex")
        && n.direct_transform.is_none()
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

pub(super) fn link(n: &Node, item: &mut PaintItem) {
    let mut f = n.applied.snapped_frame.unwrap_or_default();
    if let Some((_, (x, y))) = n.applied.lifted {
        f.x = x;
        f.y = y;
    }
    let node = u64::from(n.layout_id);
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
    item.payload[..2].copy_from_slice(&[slot as u32, (slot >> 32) as u32]);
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
        let v: ResolvedVisual = vis.into();
        let flat = top_layer.is_none() && flatten(n, &v);
        let s = &n.computed;
        let colors = if v.border_width > 0. {
            [s.border_color_top, s.border_color_right, s.border_color_bottom, s.border_color_left]
        } else { [0; 4] };
        let box_changed = resized || n.paint_colors != colors;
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
            self.host.reserve_paint(
                view,
                v,
                PaintSpan {
                    flat,
                    ..Default::default()
                },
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
            count: 2 + shadow as u32 + border as u32 + (stops > 0) as u32,
            content_bytes: stops * 8,
            flat,
        };
        n.paint_span = span;
        let Some(words) = self.host.reserve_paint(view, v, span) else {
            return 1;
        };
        self.core.paint_records += 1;
        n.paint_records += 1;
        let frame = n.applied.snapped_frame.unwrap_or_default();
        let (w, h) = (frame.w, frame.h);
        let id = u64::from(n.layout_id);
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
        for (pair, r) in clip.payload.chunks_exact_mut(2).zip(radii(v.radius, w, h)) {
            pair.fill(r.to_bits());
        }
        if shadow {
            let s = v.shadow;
            *out.next().unwrap() = PaintItem {
                tag: BOX_SHADOW,
                payload: [
                    s.color_argb,
                    s.offset_x.to_bits(),
                    s.offset_y.to_bits(),
                    (s.radius * 0.5).to_bits(),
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
                stop.copy_from_slice(&[g.stops[i].to_bits(), g.colors[i]]);
            }
        }
        if border {
            let item = out.next().unwrap();
            *item = PaintItem {
                tag: BORDER,
                flags: u32::from_le_bytes([v.border_style & 15; 4]),
                ..base
            };
            item.payload[..4].copy_from_slice(&n.paint_colors);
            item.payload[4..].copy_from_slice(&v.border_widths.map(f32::to_bits));
        }
        1
    }
}
