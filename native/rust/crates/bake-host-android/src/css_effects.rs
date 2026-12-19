//! Pure Android box-effects planning and software rasterization via `bake_core::paint_effects`.
//!
//! Renders CSS `filter: blur()`, `filter: drop-shadow()`, color filter chains, `box-shadow`,
//! `outline`, complex gradients, and UA focus rings into premultiplied RGBA8 bitmaps so every
//! Android API level (`minSdk 29`, including API 29–30 without `RenderEffect`) has full parity.

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::node::Node;
use bake_core::paint_effects::{
    BoxEffectSpec, EffectChildBox, RasterizedBitmap, effects_outsets_for_spec,
    needs_effects_or_complex_gradient, raster_box_effects_premul_rgba,
};
use bake_core::tags::{
    DISPLAY_NONE, VIEW_KIND_CONTROL, VIEW_KIND_INPUT, VIEW_KIND_SCROLL, VIEW_KIND_SVG,
    VIEW_KIND_TEXT, VIEW_KIND_VIEW,
};
use bake_css::{CssFilterOp, CssOutlineStyle};

/// Maximum single axis (device px) for a captured SVG leaf child (matches `bake-core::paint_effects`).
const MAX_SVG_CHILD_DIM: u32 = 4096;
/// Maximum pixel area for a captured SVG leaf child (matches `bake-core::paint_effects`).
const MAX_SVG_CHILD_PIXELS: u64 = 2_097_152;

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
        && !matches!(vk, VIEW_KIND_CONTROL | VIEW_KIND_INPUT)
        && !has_author_outline
}

/// Converts a packed `0xAARRGGBB` color to [`bake_svg::SvgRgba`].
pub(crate) fn argb_to_svg_rgba(col: u32) -> bake_svg::SvgRgba {
    bake_svg::SvgRgba::new(
        ((col >> 16) & 0xFF) as f64 / 255.0,
        ((col >> 8) & 0xFF) as f64 / 255.0,
        (col & 0xFF) as f64 / 255.0,
        ((col >> 24) & 0xFF) as f64 / 255.0,
    )
}

/// Lightweight cache key for a captured `VIEW_KIND_SVG` leaf child so `inst.effects_cache`
/// hits never re-parse or re-rasterize SVGs or retain uncompressed RGBA pixel buffers.
#[derive(Clone, PartialEq, Eq)]
pub(crate) struct PendingSvgChild {
    pub child_index: usize,
    pub w_bits: u32,
    pub h_bits: u32,
    pub sw: u32,
    pub sh: u32,
    pub color_argb: u32,
    pub payload: String,
}

/// Planned `BoxEffectSpec` (with `svg_rgba: None` for lightweight caching), child suppression
/// decision, and deferred SVG child descriptors for one Android node.
#[derive(Clone, PartialEq)]
pub(crate) struct PreparedEffects {
    pub spec: BoxEffectSpec,
    pub suppress_children: bool,
    pub svg_children: Vec<PendingSvgChild>,
}

/// Rasterized premultiplied RGBA8 bitmap, rounded device-pixel outsets `[left, top, right, bottom]`,
/// and final child suppression state (may fall back to `false` if an SVG child fails to rasterize).
pub(crate) struct RasterizedAndroidEffects {
    pub outsets_px: [f32; 4],
    pub bitmap: RasterizedBitmap,
    pub suppress_children: bool,
}

/// Validates SVG child logical dimensions and computes bounded device-pixel raster dimensions.
fn bounded_svg_raster_dims(w: f32, h: f32, dpr: f32) -> Option<(u32, u32)> {
    if !(w.is_finite() && h.is_finite() && dpr.is_finite() && w > 0.0 && h > 0.0 && dpr > 0.0) {
        return None;
    }
    let sw_f = (w * dpr).round().max(1.0);
    let sh_f = (h * dpr).round().max(1.0);
    if !(sw_f.is_finite() && sh_f.is_finite())
        || sw_f > MAX_SVG_CHILD_DIM as f32
        || sh_f > MAX_SVG_CHILD_DIM as f32
    {
        return None;
    }
    let sw = sw_f as u32;
    let sh = sh_f as u32;
    if (sw as u64).saturating_mul(sh as u64) > MAX_SVG_CHILD_PIXELS {
        return None;
    }
    Some((sw, sh))
}

/// Collects lightweight descriptors for simple leaf `VIEW_KIND_VIEW` and `VIEW_KIND_SVG` children
/// inside a filtered container. Actual SVG parsing/rasterization is deferred until cache miss.
pub(crate) unsafe fn collect_simple_filter_children(
    n: &Node,
    vk: u32,
    has_filter: bool,
    dpr: f32,
) -> (Vec<EffectChildBox>, Vec<PendingSvgChild>, bool) {
    if !has_filter || n.children.is_empty() || vk != VIEW_KIND_VIEW {
        return (Vec::new(), Vec::new(), false);
    }
    let all_simple = n.children.iter().all(|&c| {
        let cn = &*c;
        let cvk = cn.effective_view_kind();
        !cn.removed
            && cn.computed.display != DISPLAY_NONE
            && cn.computed.inherited.visibility != 1
            && !cn.computed.clip_path_empty
            && matches!(cvk, VIEW_KIND_VIEW | VIEW_KIND_SVG)
            && cn.children.is_empty()
            && cn.text.is_none()
            && cn.computed.transform.is_identity()
            && cn.handlers == 0
            && (cvk != VIEW_KIND_SVG
                || cn
                    .custom
                    .as_ref()
                    .and_then(|d| d.payload.as_deref())
                    .is_some())
    });
    if !all_simple {
        return (Vec::new(), Vec::new(), false);
    }

    let mut effect_children = Vec::with_capacity(n.children.len());
    let mut svg_children = Vec::new();
    for (idx, &c) in n.children.iter().enumerate() {
        let cn = &*c;
        let cf = cn.applied.snapped_frame.or(cn.applied.frame).unwrap_or_default();
        if cn.effective_view_kind() == VIEW_KIND_SVG {
            let Some((sw, sh)) = bounded_svg_raster_dims(cf.w, cf.h, dpr) else {
                return (Vec::new(), Vec::new(), false);
            };
            let Some(payload) = cn.custom.as_ref().and_then(|d| d.payload.as_deref()) else {
                return (Vec::new(), Vec::new(), false);
            };
            svg_children.push(PendingSvgChild {
                child_index: idx,
                w_bits: cf.w.to_bits(),
                h_bits: cf.h.to_bits(),
                sw,
                sh,
                color_argb: cn.computed.inherited.color,
                payload: payload.to_owned(),
            });
        }
        effect_children.push(EffectChildBox {
            x: cf.x,
            y: cf.y,
            w: cf.w,
            h: cf.h,
            radii: [
                cn.computed.border_radius_tl,
                cn.computed.border_radius_tr,
                cn.computed.border_radius_br,
                cn.computed.border_radius_bl,
            ],
            bg_argb: cn.computed.background_color,
            border_widths: [
                cn.computed.border_width_top,
                cn.computed.border_width_right,
                cn.computed.border_width_bottom,
                cn.computed.border_width_left,
            ],
            border_color: cn.computed.active_border_color(),
            css_background: cn
                .css_computed
                .as_deref()
                .map(|s| s.bg.clone())
                .unwrap_or_default(),
            svg_rgba: None,
        });
    }
    (effect_children, svg_children, true)
}

/// Builds the lightweight [`PreparedEffects`] for an Android node when software effects
/// rasterization is required. Returns `None` when not needed or frame is non-positive/non-finite.
pub(crate) unsafe fn prepare_node_box_effects(
    node: *const Node,
    is_focused: bool,
    focus_visible: bool,
    dpr: f32,
) -> Option<PreparedEffects> {
    let n = &*node;
    let vk = n.effective_view_kind();
    let eligible_view = is_effects_eligible_view(vk);
    let hidden = n.computed.inherited.visibility == 1 || n.computed.clip_path_empty;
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
    let has_unequal_border_bgclip = has_border_bg_clip(n.computed.background_clip, border_widths_raw);
    let needs_raster = eligible_view
        && !hidden
        && (ua_focus_ring
            || has_unequal_border_bgclip
            || css.is_some_and(|cs| {
                needs_effects_or_complex_gradient(&cs.bg, &cs.fx, n.computed.border_is_ring)
            }));
    if !needs_raster {
        return None;
    }

    let frame = n.applied.snapped_frame.or(n.applied.frame).unwrap_or_default();
    if !(frame.w.is_finite() && frame.h.is_finite() && frame.w > 0.0 && frame.h > 0.0) {
        return None;
    }

    let cs_bg = css.map(|cs| cs.bg.clone()).unwrap_or_default();
    let cs_fx = css.map(|cs| cs.fx.clone()).unwrap_or_default();
    let has_filter = cs_fx.filter.iter().any(CssFilterOp::is_supported);
    let (effect_children, svg_children, suppress_children) =
        collect_simple_filter_children(n, vk, has_filter, dpr);

    let real_border = !n.computed.border_is_ring;
    let spec = BoxEffectSpec {
        w: frame.w,
        h: frame.h,
        radii: [
            n.computed.border_radius_tl,
            n.computed.border_radius_tr,
            n.computed.border_radius_br,
            n.computed.border_radius_bl,
        ],
        border_widths: if real_border {
            border_widths_raw
        } else {
            [0.0; 4]
        },
        border_color: if real_border {
            n.computed.active_border_color()
        } else {
            0
        },
        bg_argb: n.computed.background_color,
        text_color_argb: n.computed.inherited.color,
        background_clip: n.computed.background_clip,
        css_background: cs_bg,
        css_effects: cs_fx,
        children: effect_children,
        clip_children: n.computed.overflow_x != 0 || n.computed.overflow_y != 0,
        ua_focus_ring,
    };
    Some(PreparedEffects {
        spec,
        suppress_children,
        svg_children,
    })
}

/// Software-rasterizes `prepared` through `bake_core::paint_effects` at `dpr` (rasterizing any
/// deferred `VIEW_KIND_SVG` leaf children only on cache miss) and returns rounded device-pixel
/// outsets `[left, top, right, bottom]` paired with the premultiplied RGBA8 bitmap.
pub(crate) fn rasterize_prepared_effects(
    prepared: &PreparedEffects,
    dpr: f32,
) -> Option<RasterizedAndroidEffects> {
    if prepared.svg_children.is_empty() {
        let outsets = effects_outsets_for_spec(&prepared.spec, dpr);
        let bitmap = raster_box_effects_premul_rgba(&prepared.spec, dpr)?;
        return Some(RasterizedAndroidEffects {
            outsets_px: [
                (outsets[3] * dpr).round(),
                (outsets[0] * dpr).round(),
                (outsets[1] * dpr).round(),
                (outsets[2] * dpr).round(),
            ],
            bitmap,
            suppress_children: prepared.suppress_children,
        });
    }

    let mut hydrated = prepared.spec.clone();
    let mut suppress_children = prepared.suppress_children;
    for svg in &prepared.svg_children {
        let w = f32::from_bits(svg.w_bits);
        let h = f32::from_bits(svg.h_bits);
        let raster = bake_svg::SvgElement::from_aux(&svg.payload).and_then(|elem| {
            let cc = argb_to_svg_rgba(svg.color_argb);
            bake_svg::rasterize(
                &elem,
                bake_svg::Size::new(w as f64, h as f64),
                svg.sw,
                svg.sh,
                bake_svg::Transform::scale(dpr as f64, dpr as f64),
                cc,
            )
            .map(|r| (r.width, r.height, r.data))
        });
        if let Some(rgba) = raster {
            if let Some(child) = hydrated.children.get_mut(svg.child_index) {
                child.svg_rgba = Some(rgba);
            }
        } else {
            // Keep native SVG child visible rather than silently dropping it.
            hydrated.children.clear();
            suppress_children = false;
            break;
        }
    }

    let outsets = effects_outsets_for_spec(&hydrated, dpr);
    let bitmap = raster_box_effects_premul_rgba(&hydrated, dpr)?;
    Some(RasterizedAndroidEffects {
        outsets_px: [
            (outsets[3] * dpr).round(),
            (outsets[0] * dpr).round(),
            (outsets[1] * dpr).round(),
            (outsets[2] * dpr).round(),
        ],
        bitmap,
        suppress_children,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::c_void;
    use std::sync::Arc;
    use bake_core::doc::{Doc, HostCallbacks};
    use bake_core::style::Frame;
    use bake_core::tags::Tag;
    use bake_css::{ComputedStyle, CssShadow, Rgba};

    fn test_doc() -> Box<Doc> {
        Doc::new(HostCallbacks::default(), std::ptr::dangling_mut::<c_void>())
    }

    unsafe fn make_box_node(
        doc: &mut Doc,
        w: f32,
        h: f32,
        bg_argb: u32,
        filter: Vec<CssFilterOp>,
    ) -> *mut Node {
        let node = doc.create_node(Tag::View);
        let n = &mut *node;
        n.computed.background_color = bg_argb;
        n.applied.frame = Some(Frame { x: 0.0, y: 0.0, w, h });
        let mut css = ComputedStyle::default();
        css.fx.write().filter = filter;
        n.css_computed = Some(Arc::new(css));
        node
    }

    #[test]
    fn filter_blur_rasterizes_premultiplied_rgba_with_outsets() {
        let mut doc = test_doc();
        unsafe {
            let node = make_box_node(&mut doc, 40.0, 24.0, 0xFF2563EB, vec![CssFilterOp::Blur(4.0)]);
            let prepared = prepare_node_box_effects(node, false, false, 2.0)
                .expect("blur filter must prepare effects");
            let rendered = rasterize_prepared_effects(&prepared, 2.0)
                .expect("blur filter must software-rasterize");

            assert!(
                rendered.outsets_px.iter().all(|&o| o >= 20.0),
                "expected >= 3*sigma*dpr outset on all sides, got {:?}",
                rendered.outsets_px
            );
            assert!(rendered.bitmap.width > 80 && rendered.bitmap.height > 48);
            // Premultiplied RGBA8 invariant: every R, G, B channel <= A.
            for px in rendered.bitmap.premul_rgba.chunks_exact(4) {
                assert!(px[0] <= px[3] && px[1] <= px[3] && px[2] <= px[3]);
            }
            // Blurred halo must leak into the left outset outside the original box.
            let mid_y = rendered.bitmap.height / 2;
            let outset_left = rendered.outsets_px[0] as u32;
            let halo_idx = ((mid_y * rendered.bitmap.width + outset_left.saturating_sub(2)) * 4) as usize;
            assert!(
                rendered.bitmap.premul_rgba[halo_idx + 3] > 0,
                "expected non-zero blurred alpha in outset halo"
            );
        }
    }

    #[test]
    fn filter_drop_shadow_projects_shadow_into_offset_outset() {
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
            let node = make_box_node(&mut doc, 32.0, 20.0, 0xFFFF0000, vec![CssFilterOp::DropShadow(shadow)]);
            let prepared = prepare_node_box_effects(node, false, false, 1.0)
                .expect("drop-shadow filter must prepare effects");
            let rendered = rasterize_prepared_effects(&prepared, 1.0)
                .expect("drop-shadow filter must software-rasterize");

            // Right/bottom outsets expand more than left/top because dx=6, dy=8.
            assert!(rendered.outsets_px[2] > rendered.outsets_px[0]);
            assert!(rendered.outsets_px[3] > rendered.outsets_px[1]);

            let out_l = rendered.outsets_px[0] as u32;
            let out_t = rendered.outsets_px[1] as u32;
            // Sample 4px below the red box bottom edge (inside the shifted drop-shadow).
            let sx = out_l + 16;
            let sy = out_t + 20 + 4;
            let idx = ((sy * rendered.bitmap.width + sx) * 4) as usize;
            assert!(
                rendered.bitmap.premul_rgba[idx + 3] > 20,
                "expected visible drop-shadow alpha below box bottom edge"
            );
        }
    }

    #[test]
    fn filtered_container_defers_svg_rasterization_until_cache_miss() {
        let mut doc = test_doc();
        unsafe {
            let parent = make_box_node(
                &mut doc,
                32.0,
                32.0,
                0x00000000,
                vec![CssFilterOp::DropShadow(CssShadow {
                    inset: false,
                    x: 0.0,
                    y: 4.0,
                    blur: 2.0,
                    spread: 0.0,
                    color: Rgba {
                        r: 0.0,
                        g: 0.0,
                        b: 0.0,
                        a: 0.8,
                    },
                })],
            );
            let child = doc.create_node(Tag::Svg);
            doc.set_custom_payload(
                child,
                r##"<svg viewBox="0 0 24 24" width="24" height="24"><rect x="2" y="2" width="20" height="20" fill="#1a80e6"/></svg>"##,
            );
            (*child).applied.frame = Some(Frame {
                x: 4.0,
                y: 4.0,
                w: 24.0,
                h: 24.0,
            });
            doc.insert_node(parent, child, std::ptr::null_mut());

            let prepared = prepare_node_box_effects(parent, false, false, 1.0)
                .expect("filtered container with SVG child must prepare effects");
            assert!(prepared.suppress_children);
            assert_eq!(prepared.spec.children.len(), 1);
            // Cache key stays lightweight (no uncompressed RGBA stored in PreparedEffects).
            assert!(prepared.spec.children[0].svg_rgba.is_none());
            assert_eq!(prepared.svg_children.len(), 1);
            // Identical commit produces equal lightweight cache key without rasterizing.
            let prepared2 = prepare_node_box_effects(parent, false, false, 1.0).unwrap();
            assert!(prepared == prepared2, "expected equal lightweight cache key on unchanged commit");

            let rendered = rasterize_prepared_effects(&prepared, 1.0)
                .expect("filtered container with SVG child must rasterize");
            assert!(rendered.suppress_children);
            let non_empty = rendered
                .bitmap
                .premul_rgba
                .chunks_exact(4)
                .filter(|px| px[3] > 0)
                .count();
            assert!(non_empty > 200, "expected rasterized SVG + drop-shadow pixels, got {non_empty}");
        }
    }

    #[test]
    fn non_finite_and_oversized_svg_child_frames_fail_closed_without_oom() {
        assert!(bounded_svg_raster_dims(f32::NAN, 24.0, 2.0).is_none());
        assert!(bounded_svg_raster_dims(24.0, f32::INFINITY, 2.0).is_none());
        assert!(bounded_svg_raster_dims(5000.0, 5000.0, 1.0).is_none());
        assert!(bounded_svg_raster_dims(2000.0, 2000.0, 1.0).is_none()); // 4M > 2,097,152 px cap
        assert_eq!(bounded_svg_raster_dims(24.0, 24.0, 2.0), Some((48, 48)));

        let mut doc = test_doc();
        unsafe {
            let parent = make_box_node(&mut doc, 32.0, 32.0, 0xFF112233, vec![CssFilterOp::Blur(2.0)]);
            let huge = doc.create_node(Tag::Svg);
            doc.set_custom_payload(huge, r#"<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>"#);
            (*huge).applied.frame = Some(Frame {
                x: 0.0,
                y: 0.0,
                w: 5000.0,
                h: 5000.0,
            });
            doc.insert_node(parent, huge, std::ptr::null_mut());

            let prepared = prepare_node_box_effects(parent, false, false, 1.0).unwrap();
            assert!(!prepared.suppress_children);
            assert!(prepared.svg_children.is_empty());
        }
    }

    #[test]
    fn eligibility_and_zero_or_hidden_frames_fail_closed() {
        assert!(is_effects_eligible_view(VIEW_KIND_VIEW));
        assert!(is_effects_eligible_view(VIEW_KIND_TEXT));
        assert!(is_effects_eligible_view(VIEW_KIND_SCROLL));
        assert!(!is_effects_eligible_view(VIEW_KIND_SVG));

        let mut doc = test_doc();
        unsafe {
            let zero = make_box_node(&mut doc, 0.0, 20.0, 0xFFFF0000, vec![CssFilterOp::Blur(2.0)]);
            assert!(prepare_node_box_effects(zero, false, false, 1.0).is_none());

            let nan_box = make_box_node(&mut doc, f32::NAN, 20.0, 0xFFFF0000, vec![CssFilterOp::Blur(2.0)]);
            assert!(prepare_node_box_effects(nan_box, false, false, 1.0).is_none());

            let hidden = make_box_node(&mut doc, 40.0, 20.0, 0xFFFF0000, vec![CssFilterOp::Blur(2.0)]);
            (*hidden).computed.inherited.visibility = 1;
            assert!(prepare_node_box_effects(hidden, false, false, 1.0).is_none());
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
            let node = doc.create_node(Tag::Div);
            doc.set_class_list(node, "bar");
            doc.insert_node(doc.root, node, std::ptr::null_mut());
            doc.commit(390.0, 844.0);

            // Fast-path GradientSpec must be inactive so Android never paints a full-box LinearGradient.
            assert_eq!((*node).computed.gradient.stop_count, 0);
            let prepared = prepare_node_box_effects(node, false, false, 1.0)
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
}
