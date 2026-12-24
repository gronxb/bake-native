//! Paint shared `INLINE_BOX` commands (inline pills, highlights, tags, dots, code badges)
//! inside a laid-out text paragraph by delegating directly to GPUI's existing `paint_box_surface`.

use std::cell::RefCell;
use std::rc::Rc;

use bake_core::paint_effects::replay::BorderPaint;
use bake_core::style::{Frame, GradientSpec, ShadowSpec, Transform2D};
use bake_core::tags::Tag;
use gpui::{App, Bounds, Corners, Pixels, Window, point, px, size};

use crate::images::SvgImageCache;
use crate::scene::{InlineBoxRecord, PaintContent, PaintRecord};

use super::box_paint::paint_box_surface;
use super::geometry::snapped_box;

pub(super) fn paint_inline_boxes(
    rec: &PaintRecord,
    bounds: Bounds<Pixels>,
    inline_boxes: &[InlineBoxRecord],
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) {
    if inline_boxes.is_empty() {
        return;
    }
    let scale = window.scale_factor();
    for bx in inline_boxes {
        if bx.frame.w <= 0.0 || bx.frame.h <= 0.0 {
            continue;
        }
        let eff_opacity = (rec.opacity * bx.opacity).clamp(0.0, 1.0);
        if eff_opacity <= 0.001 {
            continue;
        }
        let raw_bounds = Bounds::new(
            bounds.origin + point(px(bx.frame.x), px(bx.frame.y)),
            size(px(bx.frame.w), px(bx.frame.h)),
        );
        let box_bounds = snapped_box(raw_bounds, scale);
        let corners_2d = bx.radii.map(|r| [r, r]);
        let border = BorderPaint::resolve(
            bx.border_widths,
            bx.border_colors,
            bx.border_styles,
            bx.border_is_ring,
            bx.background_clip == 1,
            corners_2d,
            None,
        );
        let inline_rec = PaintRecord {
            node_ptr: 0,
            tag: Tag::View,
            bounds: Frame {
                x: box_bounds.origin.x.into(),
                y: box_bounds.origin.y.into(),
                w: box_bounds.size.width.into(),
                h: box_bounds.size.height.into(),
            },
            transform: Transform2D::IDENTITY,
            clip_rect: rec.clip_rect,
            content_clip: None,
            bg_argb: bx.bg_argb,
            bg_image: None,
            gradient: GradientSpec::default(),
            css_background: Default::default(),
            css_effects: Default::default(),
            text_color_argb: rec.text_color_argb,
            radius: bx.radii,
            radius_y: None,
            border,
            border_widths: bx.border_widths,
            border_colors: bx.border_colors,
            border_styles: bx.border_styles,
            border_is_ring: bx.border_is_ring,
            ring_width: 0.0,
            ring_radii: [0.0; 4],
            ring_color_argb: 0,
            background_clip: bx.background_clip,
            opacity: eff_opacity,
            opacity_group: if (bx.opacity - 1.0).abs() < 1e-3 {
                rec.opacity_group
            } else {
                None
            },
            opacity_group_has_ancestor_bg: (bx.opacity - 1.0).abs() < 1e-3
                && rec.opacity_group_has_ancestor_bg,
            shadow: ShadowSpec::default(),
            shadow_spread: 0.0,
            shadow_inset: false,
            handlers: 0,
            focus_visible: false,
            dark_mode: rec.dark_mode,
            subpixel_transform: false,
            content: PaintContent::Box,
        };
        let corners = Corners {
            top_left: px(bx.radii[0]),
            top_right: px(bx.radii[1]),
            bottom_right: px(bx.radii[2]),
            bottom_left: px(bx.radii[3]),
        };
        let _ = paint_box_surface(
            &inline_rec,
            false,
            box_bounds.origin,
            raw_bounds,
            box_bounds,
            bx.radii,
            corners,
            svg_cache,
            window,
            cx,
        );
    }
}
