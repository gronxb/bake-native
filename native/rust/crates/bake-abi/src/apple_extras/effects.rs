//! CSS box paint effects (`box-shadow`, `outline`, `filter`, complex gradients, UA focus rings)
//! and `backdrop-filter: blur(...)` eligibility, rasterization, and diffed sync.

use std::collections::{HashMap, HashSet};
use std::ffi::c_void;

use bake_core::doc::Doc;
use bake_core::node::Node;
use bake_core::paint_effects::{
    effects_outsets_for_spec, needs_effects_or_complex_gradient, raster_box_effects_premul_rgba,
    BoxEffectSpec, EffectChildBox,
};
use bake_core::tags::{
    DISPLAY_NONE, VIEW_KIND_CONTROL, VIEW_KIND_INPUT, VIEW_KIND_SCROLL, VIEW_KIND_SVG,
    VIEW_KIND_TEXT, VIEW_KIND_VIEW,
};
use bake_css::{CssFilterOp, CssOutlineStyle};

use super::cache::{prune_stale_keys, CachedEffectsKey, DocExtrasCache};
use super::text_extras::sync_text_extras;
use super::{
    BakeAppleBackdropBlurCb, BakeAppleClearEffectsCb, BakeAppleEffectsCb, BakeAppleTextExtrasCb,
};

pub(super) fn resolve_effective_dpr(requested_dpr: f32, doc_dpr: f32) -> f32 {
    if requested_dpr.is_finite() && requested_dpr >= 1.0 {
        requested_dpr
    } else {
        doc_dpr.max(1.0)
    }
}

pub(super) fn is_effects_eligible_view(vk: u32) -> bool {
    matches!(
        vk,
        VIEW_KIND_VIEW | VIEW_KIND_TEXT | VIEW_KIND_SCROLL | VIEW_KIND_INPUT
    )
}

pub(super) fn has_border_bg_clip(background_clip: u8, border_widths: [f32; 4]) -> bool {
    background_clip == 1 && border_widths.iter().any(|&w| w > 0.0)
}

pub(super) fn should_show_ua_focus_ring(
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

pub(super) fn is_backdrop_blur_eligible_view(vk: u32) -> bool {
    matches!(vk, VIEW_KIND_VIEW | VIEW_KIND_SCROLL)
}

pub(super) fn effective_backdrop_blur_radius(vk: u32, hidden: bool, backdrop_blur: f32) -> f32 {
    if is_backdrop_blur_eligible_view(vk) && !hidden && backdrop_blur > 0.0 {
        backdrop_blur
    } else {
        0.0
    }
}

pub(super) fn argb_to_svg_rgba(col: u32) -> bake_svg::SvgRgba {
    bake_svg::SvgRgba::new(
        ((col >> 16) & 0xFF) as f64 / 255.0,
        ((col >> 8) & 0xFF) as f64 / 255.0,
        (col & 0xFF) as f64 / 255.0,
        ((col >> 24) & 0xFF) as f64 / 255.0,
    )
}

unsafe fn collect_simple_filter_children(
    n: &Node,
    vk: u32,
    has_filter: bool,
    dpr: f32,
) -> (Vec<EffectChildBox>, bool) {
    if !has_filter || n.children.is_empty() || vk != VIEW_KIND_VIEW {
        return (Vec::new(), false);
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
        return (Vec::new(), false);
    }

    let mut effect_children = Vec::with_capacity(n.children.len());
    for &c in &n.children {
        let cn = &*c;
        let cf = cn.applied.snapped_frame.or(cn.applied.frame).unwrap_or_default();
        let svg_rgba = if cn.effective_view_kind() == VIEW_KIND_SVG {
            cn.custom
                .as_ref()
                .and_then(|d| d.payload.as_deref())
                .and_then(bake_svg::SvgElement::from_aux)
                .and_then(|elem| {
                    let sw = ((cf.w * dpr).round().max(1.0)) as u32;
                    let sh = ((cf.h * dpr).round().max(1.0)) as u32;
                    let cc = argb_to_svg_rgba(cn.computed.inherited.color);
                    bake_svg::rasterize(
                        &elem,
                        bake_svg::Size::new(cf.w as f64, cf.h as f64),
                        sw,
                        sh,
                        bake_svg::Transform::scale(dpr as f64, dpr as f64),
                        cc,
                    )
                    .map(|r| (r.width, r.height, r.data))
                })
        } else {
            None
        };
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
            svg_rgba,
        });
    }
    (effect_children, true)
}

unsafe fn sync_box_effects(
    doc: &Doc,
    cache: &mut HashMap<usize, CachedEffectsKey>,
    ctx: *mut c_void,
    node: *const Node,
    dpr: f32,
    on_effects: Option<BakeAppleEffectsCb>,
    on_clear_effects: Option<BakeAppleClearEffectsCb>,
) {
    let n = &*node;
    let vk = n.effective_view_kind();
    let view_key = n.view as usize;

    let eligible_view = is_effects_eligible_view(vk);
    let hidden = n.computed.inherited.visibility == 1 || n.computed.clip_path_empty;
    let css = n.css_computed.as_deref();

    let has_author_outline = css.is_some_and(|cs| {
        cs.fx.outline_style != CssOutlineStyle::None && cs.fx.outline_width > 0.0
    });
    let ua_focus_ring = should_show_ua_focus_ring(
        doc.input.focused as *const Node == node,
        doc.input.focus_visible,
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
    let has_border_bgclip = has_border_bg_clip(n.computed.background_clip, border_widths_raw);
    let needs_raster = eligible_view
        && !hidden
        && (ua_focus_ring
            || has_border_bgclip
            || css.is_some_and(|cs| {
                needs_effects_or_complex_gradient(&cs.bg, &cs.fx, n.computed.border_is_ring)
            }));

    if !needs_raster {
        if cache.remove(&view_key).is_some() {
            if let Some(clear_cb) = on_clear_effects {
                clear_cb(ctx, n.view);
            }
        }
        return;
    }

    let Some(apply_cb) = on_effects else { return };
    let cs_bg = css.map(|cs| cs.bg.clone()).unwrap_or_default();
    let cs_fx = css.map(|cs| cs.fx.clone()).unwrap_or_default();
    let frame = n.applied.snapped_frame.or(n.applied.frame).unwrap_or_default();
    if !(frame.w > 0.0 && frame.h > 0.0) {
        return;
    }

    let has_filter = cs_fx.filter.iter().any(CssFilterOp::is_supported);
    let (effect_children, suppress_children) = collect_simple_filter_children(n, vk, has_filter, dpr);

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
        border_widths: if real_border { border_widths_raw } else { [0.0; 4] },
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

    let key = CachedEffectsKey {
        spec,
        dpr_bits: dpr.to_bits(),
        suppress_children,
    };
    if cache.get(&view_key) == Some(&key) {
        return;
    }

    let outsets = effects_outsets_for_spec(&key.spec, dpr);
    let Some(bmp) = raster_box_effects_premul_rgba(&key.spec, dpr) else {
        return;
    };
    apply_cb(
        ctx,
        n.view,
        outsets[3],
        outsets[0],
        outsets[1],
        outsets[2],
        bmp.width,
        bmp.height,
        bmp.premul_rgba.as_ptr(),
        bmp.premul_rgba.len(),
        u8::from(suppress_children),
    );
    cache.insert(view_key, key);
}

#[allow(clippy::too_many_arguments)]
pub(super) unsafe fn walk_css_extras(
    doc: &Doc,
    cache: &mut DocExtrasCache,
    ctx: *mut c_void,
    node: *const Node,
    dpr: f32,
    on_effects: Option<BakeAppleEffectsCb>,
    on_clear_effects: Option<BakeAppleClearEffectsCb>,
    on_text_extras: Option<BakeAppleTextExtrasCb>,
) {
    if node.is_null() || (*node).removed {
        return;
    }
    let n = &*node;
    if !n.is_root && n.computed.display == DISPLAY_NONE {
        return;
    }

    if !n.is_root && !n.view.is_null() {
        sync_box_effects(
            doc,
            &mut cache.effects,
            ctx,
            node,
            dpr,
            on_effects,
            on_clear_effects,
        );
        sync_text_extras(&mut cache.text_extras, ctx, node, on_text_extras);
    }

    for &child in &n.children {
        walk_css_extras(
            doc,
            cache,
            ctx,
            child,
            dpr,
            on_effects,
            on_clear_effects,
            on_text_extras,
        );
    }
}

pub(super) unsafe fn sync_backdrop_blur(
    cache: &mut DocExtrasCache,
    ctx: *mut c_void,
    root: *const Node,
    cb: BakeAppleBackdropBlurCb,
) {
    unsafe fn walk_blur(
        cache: &mut DocExtrasCache,
        visited: &mut HashSet<usize>,
        ctx: *mut c_void,
        node: *const Node,
        cb: BakeAppleBackdropBlurCb,
    ) {
        if node.is_null() {
            return;
        }
        let n = &*node;
        if n.removed || n.computed.display == DISPLAY_NONE {
            return;
        }
        if !n.view.is_null() {
            let vk = n.effective_view_kind();
            let view_key = n.view as usize;
            visited.insert(view_key);
            let hidden = n.computed.inherited.visibility == 1 || n.computed.clip_path_empty;
            let radius = effective_backdrop_blur_radius(vk, hidden, n.computed.backdrop_blur);
            if radius > 0.0 {
                let bits = radius.to_bits();
                if cache.backdrop_blurs.get(&view_key).copied() != Some(bits) {
                    cache.backdrop_blurs.insert(view_key, bits);
                    cb(ctx, n.view, radius);
                }
            } else if cache.backdrop_blurs.remove(&view_key).is_some() {
                cb(ctx, n.view, 0.0);
            }
        }
        for &child in &n.children {
            walk_blur(cache, visited, ctx, child, cb);
        }
    }

    let mut visited = HashSet::new();
    walk_blur(cache, &mut visited, ctx, root, cb);
    prune_stale_keys(&mut cache.backdrop_blurs, &visited);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_effective_dpr_falling_back_to_doc_dpr() {
        assert_eq!(resolve_effective_dpr(3.0, 2.0), 3.0);
        assert_eq!(resolve_effective_dpr(0.5, 2.0), 2.0);
        assert_eq!(resolve_effective_dpr(f32::NAN, 0.0), 1.0);
        assert_eq!(resolve_effective_dpr(f32::INFINITY, 2.5), 2.5);
    }

    #[test]
    fn evaluates_effects_and_focus_ring_eligibility() {
        assert!(is_effects_eligible_view(VIEW_KIND_VIEW));
        assert!(is_effects_eligible_view(VIEW_KIND_TEXT));
        assert!(is_effects_eligible_view(VIEW_KIND_SCROLL));
        assert!(is_effects_eligible_view(VIEW_KIND_INPUT));
        assert!(!is_effects_eligible_view(VIEW_KIND_CONTROL));
        assert!(!is_effects_eligible_view(VIEW_KIND_SVG));

        assert!(has_border_bg_clip(1, [0.0, 1.0, 0.0, 0.0]));
        assert!(!has_border_bg_clip(1, [0.0; 4]));
        assert!(!has_border_bg_clip(0, [2.0; 4]));

        assert!(should_show_ua_focus_ring(true, true, 0.0, false, VIEW_KIND_VIEW, false));
        assert!(!should_show_ua_focus_ring(true, false, 0.0, false, VIEW_KIND_VIEW, false));
        assert!(!should_show_ua_focus_ring(true, true, 2.0, false, VIEW_KIND_VIEW, false));
        assert!(!should_show_ua_focus_ring(true, true, 0.0, true, VIEW_KIND_VIEW, false));
        assert!(!should_show_ua_focus_ring(true, true, 0.0, false, VIEW_KIND_INPUT, false));
        assert!(!should_show_ua_focus_ring(true, true, 0.0, false, VIEW_KIND_CONTROL, false));
        assert!(!should_show_ua_focus_ring(true, true, 0.0, false, VIEW_KIND_VIEW, true));
    }

    #[test]
    fn computes_backdrop_blur_radius_and_svg_rgba() {
        assert_eq!(effective_backdrop_blur_radius(VIEW_KIND_VIEW, false, 8.0), 8.0);
        assert_eq!(effective_backdrop_blur_radius(VIEW_KIND_SCROLL, false, 4.0), 4.0);
        assert_eq!(effective_backdrop_blur_radius(VIEW_KIND_TEXT, false, 8.0), 0.0);
        assert_eq!(effective_backdrop_blur_radius(VIEW_KIND_VIEW, true, 8.0), 0.0);
        assert_eq!(effective_backdrop_blur_radius(VIEW_KIND_VIEW, false, 0.0), 0.0);

        let c = argb_to_svg_rgba(0x80FF_00FF);
        assert!((c.r - 1.0).abs() < 1e-6);
        assert!((c.g - 0.0).abs() < 1e-6);
        assert!((c.b - 1.0).abs() < 1e-6);
        assert!((c.a - (128.0 / 255.0)).abs() < 1e-6);
    }

    #[test]
    fn sized_axis_aligned_gradient_routes_to_apple_effects_without_native_gradient_layer() {
        use crate::apple_extras::{bake_apple_doc_release_extras, bake_apple_doc_sync_css_extras};
        use bake_core::doc::HostCallbacks;
        use bake_core::tags::Tag;

        unsafe extern "C" fn create_view(_ctx: *mut c_void, _kind: u32) -> *mut c_void {
            Box::into_raw(Box::new(1u8)) as *mut c_void
        }
        unsafe extern "C" fn release_view(_ctx: *mut c_void, view: *mut c_void) {
            if !view.is_null() {
                drop(Box::from_raw(view as *mut u8));
            }
        }
        #[derive(Default)]
        struct Seen {
            calls: usize,
            w: u32,
            h: u32,
            rgba: Vec<u8>,
        }
        unsafe extern "C" fn on_fx(
            ctx: *mut c_void,
            _view: *mut c_void,
            _pl: f32,
            _pt: f32,
            _pr: f32,
            _pb: f32,
            w: u32,
            h: u32,
            rgba: *const u8,
            rgba_len: usize,
            _suppress: u8,
        ) {
            let seen = &mut *(ctx as *mut Seen);
            seen.calls += 1;
            seen.w = w;
            seen.h = h;
            seen.rgba = std::slice::from_raw_parts(rgba, rgba_len).to_vec();
        }

        let mut host = HostCallbacks::default();
        host.create_view = Some(create_view);
        host.release_view = Some(release_view);
        let root_sentinel = Box::into_raw(Box::new(0u8)) as *mut c_void;
        let mut doc = Doc::new(host, root_sentinel);
        unsafe {
            doc.load_stylesheet(
                ".strip { width: 100px; height: 40px; background-color: #f1f5f9; \
                 background-image: linear-gradient(90deg, #ff0000, #0000ff); \
                 background-size: 100% 4px; background-position: top; background-repeat: no-repeat; }",
            );
            let node = doc.create_node(Tag::Div);
            doc.set_class_list(node, "strip");
            doc.insert_node(doc.root, node, std::ptr::null_mut());
            doc.commit(390.0, 844.0);

            // Fast-path GradientSpec must be inactive so UIKit never paints a full-box CAGradientLayer.
            assert_eq!((*node).computed.gradient.stop_count, 0);

            let mut seen = Seen::default();
            let doc_ptr: *const Doc = &*doc;
            bake_apple_doc_sync_css_extras(
                doc_ptr,
                (&mut seen as *mut Seen) as *mut c_void,
                1.0,
                Some(on_fx),
                None,
                None,
            );
            assert_eq!(seen.calls, 1);
            assert_eq!((seen.w, seen.h), (100, 40));
            let px = |x: u32, y: u32| -> [u8; 4] {
                let i = ((y * seen.w + x) * 4) as usize;
                [seen.rgba[i], seen.rgba[i + 1], seen.rgba[i + 2], seen.rgba[i + 3]]
            };
            assert!(px(1, 2)[0] > 230 && px(1, 2)[2] < 25);
            assert!(px(98, 2)[2] > 230 && px(98, 2)[0] < 25);
            assert_eq!(px(50, 10), [0xF1, 0xF5, 0xF9, 0xFF]);
            assert_eq!(px(50, 35), [0xF1, 0xF5, 0xF9, 0xFF]);

            bake_apple_doc_release_extras(doc_ptr);
            drop(doc);
            drop(Box::from_raw(root_sentinel as *mut u8));
        }
    }
}
