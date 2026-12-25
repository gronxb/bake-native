//! Android box shadows, gradients, outlines and focus rings via bake_core::paint_effects.

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::node::Node;
use bake_core::paint_effects::{
    BoxEffectSpec, RasterizedBitmap, effects_outsets_for_spec, needs_effects_or_complex_gradient,
    raster_box_effects_premul_rgba,
};
use bake_core::tags::{
    VIEW_KIND_CONTROL, VIEW_KIND_INPUT, VIEW_KIND_SCROLL, VIEW_KIND_TEXT, VIEW_KIND_TEXTAREA, VIEW_KIND_VIEW,
};
use bake_css::CssOutlineStyle;

/// Whether an Android view kind hosts a `BakeEffectsOverlay` bitmap (`BakeView` / `BakeScroll` / `BakeText`).
pub(crate) fn is_effects_eligible_view(vk: u32) -> bool {
    matches!(vk, VIEW_KIND_VIEW | VIEW_KIND_TEXT | VIEW_KIND_SCROLL)
}

/// Whether `background-clip: padding-box` with a non-zero border requires effects rasterization.
pub(crate) fn has_border_bg_clip(background_clip: u8, border_widths: [f32; 4]) -> bool {
    background_clip == 1 && border_widths.iter().any(|&w| w > 0.0)
}

/// Whether the node should render the Chromium-style UA `:focus-visible` ring in its effects bitmap.
pub(crate) fn should_show_ua_focus_ring(
    is_focused: bool,
    focus_visible: bool,
    ring_width: f32,
    border_is_ring: bool,
    vk: u32,
    has_author_outline: bool,
) -> bool {
    is_focused
        && focus_visible
        && ring_width <= 0.0
        && !border_is_ring
        && !matches!(vk, VIEW_KIND_CONTROL | VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA)
        && !has_author_outline
}

/// Rasterized premultiplied RGBA8 bitmap with rounded device-pixel outsets
/// in left, top, right, bottom order.
pub(crate) struct RasterizedAndroidEffects {
    pub outsets_px: [f32; 4],
    pub bitmap: RasterizedBitmap,
}

pub(crate) unsafe fn prepare_node_box_effects(
    node: *const Node,
    is_focused: bool,
    focus_visible: bool,
) -> Option<BoxEffectSpec> {
    let n = &*node;
    let vk = n.effective_view_kind();
    if !is_effects_eligible_view(vk) || n.computed.inherited.visibility == 1 {
        return None;
    }
    let css = n.css_computed.as_deref();

    let has_author_outline = css.is_some_and(|cs| {
        cs.fx.outline_style != CssOutlineStyle::None && cs.fx.outline_width > 0.0
    });
    let ua_focus_ring = should_show_ua_focus_ring(
        is_focused,
        focus_visible,
        n.computed.ring_width,
        n.computed.border_is_ring,
        vk,
        has_author_outline,
    );

    let border_widths_raw = [
        n.computed.border_width_top,
        n.computed.border_width_right,
        n.computed.border_width_bottom,
        n.computed.border_width_left,
    ];
    let cs_fx = css.map(|cs| cs.fx.clone()).unwrap_or_default();
    let needs_raster = ua_focus_ring
        || has_border_bg_clip(n.computed.background_clip, border_widths_raw)
        || css.is_some_and(|cs| {
            needs_effects_or_complex_gradient(&cs.bg, &cs_fx, n.computed.border_is_ring)
        });
    if !needs_raster {
        return None;
    }

    let frame = n.applied.snapped_frame.or(n.applied.frame)?;
    if !(frame.w.is_finite() && frame.h.is_finite() && frame.w > 0.0 && frame.h > 0.0) {
        return None;
    }

    let (border_widths, border_color) = if n.computed.border_is_ring {
        ([0.; 4], 0)
    } else {
        (border_widths_raw, n.computed.active_border_color())
    };
    Some(BoxEffectSpec {
        w: frame.w,
        h: frame.h,
        radii: [
            n.computed.border_radius_tl,
            n.computed.border_radius_tr,
            n.computed.border_radius_br,
            n.computed.border_radius_bl,
        ],
        border_widths,
        border_color,
        bg_argb: n.computed.background_color,
        text_color_argb: n.computed.inherited.color,
        background_clip: n.computed.background_clip,
        css_background: css.map(|cs| cs.bg.clone()).unwrap_or_default(),
        css_effects: cs_fx,
        children: Vec::new(),
        clip_children: false,
        ua_focus_ring,
    })
}

pub(crate) fn rasterize_prepared_effects(
    spec: &BoxEffectSpec,
    dpr: f32,
) -> Option<RasterizedAndroidEffects> {
    let [top, right, bottom, left] = effects_outsets_for_spec(spec, dpr);
    Some(RasterizedAndroidEffects {
        outsets_px: [left, top, right, bottom].map(|v| (v * dpr).round()),
        bitmap: raster_box_effects_premul_rgba(spec, dpr)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_core::doc::Doc;
    use bake_host::MockHostConfig;
    use bake_core::style::Frame;
    use bake_core::tags::Tag;
    use bake_css::{ComputedStyle, CssShadow, Rgba};
    use std::sync::Arc;

    fn test_doc() -> Box<Doc<MockHostConfig>> {
        Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID)
    }

    #[test]
    fn both_text_input_modes_supply_their_own_focus_ring() {
        for kind in [VIEW_KIND_INPUT, VIEW_KIND_TEXTAREA] {
            assert!(!should_show_ua_focus_ring(true, true, 0., false, kind, false));
        }
        assert!(should_show_ua_focus_ring(true, true, 0., false, VIEW_KIND_VIEW, false));
    }

    unsafe fn make_box_node(
        doc: &mut Doc<MockHostConfig>,
        w: f32,
        h: f32,
        bg_argb: u32,
        shadows: Vec<CssShadow>,
    ) -> *mut Node {
        let node = doc.create_node(Tag::View);
        let n = &mut *node;
        n.computed.background_color = bg_argb;
        n.applied.frame = Some(Frame {
            x: 0.0,
            y: 0.0,
            w,
            h,
        });
        let mut css = ComputedStyle::default();
        css.fx.write().box_shadow = shadows;
        n.css_computed = Some(Arc::new(css));
        node
    }

    #[test]
    fn filters_rasterize_and_preserve_backdrop_for_compositing() {
        use bake_css::CssFilterOp;
        let mut doc = test_doc();
        unsafe {
            let node = make_box_node(&mut doc, 32.0, 20.0, 0xFFFF0000, vec![]);
            let css = (*node).css_computed.as_mut().unwrap();
            let fx = Arc::make_mut(css).fx.write();
            fx.filter.push(CssFilterOp::Grayscale(1.0));
            fx.backdrop_filter.push(CssFilterOp::Blur(4.0));
            let spec = prepare_node_box_effects(node, false, false).unwrap();
            assert_eq!(spec.css_effects.backdrop_filter, [CssFilterOp::Blur(4.0)]);
            let image = rasterize_prepared_effects(&spec, 1.0).unwrap().bitmap;
            let i = (image.width * 10 + 16) as usize * 4;
            let pixel = &image.premul_rgba[i..i + 4];
            assert_eq!(pixel[0], pixel[1]);
            assert_eq!(pixel[1], pixel[2]);
            assert_eq!(pixel[3], 255);
        }
    }

    #[test]
    fn box_shadow_projects_shadow_into_offset_outset() {
        let mut doc = test_doc();
        let shadow = CssShadow {
            inset: false,
            x: 6.0,
            y: 8.0,
            blur: 3.0,
            spread: 0.0,
            color: Rgba {
                r: 0.0,
                g: 0.0,
                b: 0.0,
                a: 0.6,
            },
        };
        unsafe {
            let node = make_box_node(&mut doc, 32.0, 20.0, 0xFFFF0000, vec![shadow]);
            let prepared = prepare_node_box_effects(node, false, false)
                .expect("box-shadow must prepare effects");
            let rendered = rasterize_prepared_effects(&prepared, 1.0)
                .expect("box-shadow must software-rasterize");

            // Right/bottom outsets expand more than left/top because dx=6, dy=8.
            assert!(rendered.outsets_px[2] > rendered.outsets_px[0]);
            assert!(rendered.outsets_px[3] > rendered.outsets_px[1]);

            let out_l = rendered.outsets_px[0] as u32;
            let out_t = rendered.outsets_px[1] as u32;
            // Sample 4px below the red box bottom edge (inside the shifted box shadow).
            let sx = out_l + 16;
            let sy = out_t + 20 + 4;
            let idx = ((sy * rendered.bitmap.width + sx) * 4) as usize;
            assert!(
                rendered.bitmap.premul_rgba[idx + 3] > 20,
                "expected visible box shadow alpha below box bottom edge"
            );
        }
    }

    #[test]
    fn eligibility_and_zero_or_hidden_frames_fail_closed() {
        assert!(is_effects_eligible_view(VIEW_KIND_VIEW));
        assert!(is_effects_eligible_view(VIEW_KIND_TEXT));
        assert!(is_effects_eligible_view(VIEW_KIND_SCROLL));
        assert!(!is_effects_eligible_view(bake_core::tags::VIEW_KIND_SVG));

        let mut doc = test_doc();
        unsafe {
            let zero = make_box_node(&mut doc, 0.0, 20.0, 0xFFFF0000, vec![]);
            assert!(prepare_node_box_effects(zero, true, true).is_none());

            let nan_box = make_box_node(&mut doc, f32::NAN, 20.0, 0xFFFF0000, vec![]);
            assert!(prepare_node_box_effects(nan_box, true, true).is_none());

            let hidden = make_box_node(&mut doc, 40.0, 20.0, 0xFFFF0000, vec![]);
            (*hidden).computed.inherited.visibility = 1;
            assert!(prepare_node_box_effects(hidden, true, true).is_none());
        }
    }

    #[test]
    fn sized_axis_aligned_gradient_routes_to_effects_without_native_full_box_gradient() {
        let mut doc = test_doc();
        unsafe {
            doc.load_stylesheet(
                ".bar { width: 100px; height: 40px; background-color: #f1f5f9; \
                 background-image: linear-gradient(90deg, #ff0000, #0000ff); \
                 background-size: 100% 4px; background-position: bottom; background-repeat: no-repeat; }",
            );
            let node = doc.create_node(Tag::View);
            doc.set_class_list(node, "bar");
            doc.insert_node(doc.root, node, std::ptr::null_mut());
            doc.commit(390.0, 844.0);

            // Fast-path GradientSpec must be inactive so Android never paints a full-box LinearGradient.
            assert_eq!((*node).computed.gradient.stop_count, 0);
            let prepared = prepare_node_box_effects(node, false, false)
                .expect("sized gradient must route through effects rasterizer");
            let rendered = rasterize_prepared_effects(&prepared, 1.0).unwrap();
            let px = |x: u32, y: u32| -> [u8; 4] {
                let i = ((y * rendered.bitmap.width + x) * 4) as usize;
                [
                    rendered.bitmap.premul_rgba[i],
                    rendered.bitmap.premul_rgba[i + 1],
                    rendered.bitmap.premul_rgba[i + 2],
                    rendered.bitmap.premul_rgba[i + 3],
                ]
            };
            assert_eq!(px(50, 10), [0xF1, 0xF5, 0xF9, 0xFF]);
            assert_eq!(px(50, 35), [0xF1, 0xF5, 0xF9, 0xFF]);
            let bl = px(1, 38);
            let br = px(98, 38);
            assert!(bl[0] > 230 && bl[2] < 25 && bl[3] == 255);
            assert!(br[2] > 230 && br[0] < 25 && br[3] == 255);
        }
    }

    /// The ring lies on the edge of the box until every side has a line. A width whose style is `none` is no line.
    #[test]
    fn a_border_without_a_style_leaves_the_focus_ring_at_the_edge() {
        let ring = |border: &str| unsafe {
            let mut doc = test_doc();
            doc.load_stylesheet(&format!(".box {{ width: 40px; height: 20px; {border} }}"));
            let node = doc.create_node(Tag::View);
            doc.set_class_list(node, "box");
            doc.insert_node(doc.root, node, std::ptr::null_mut());
            doc.commit(390.0, 844.0);
            let spec = prepare_node_box_effects(node, true, true).expect("a ring");
            let image = rasterize_prepared_effects(&spec, 1.0).unwrap();
            (image.outsets_px, image.bitmap.width, image.bitmap.premul_rgba)
        };
        let at_the_edge = ring("");
        for border in ["border-width: 1px", "border-width: 1px; border-style: none", "border-width: 1px; border-style: hidden"] {
            assert!(ring(border) == at_the_edge, "{border}");
        }
        assert!(ring("border: 1px solid transparent") != at_the_edge, "a line on every side");
    }
}
