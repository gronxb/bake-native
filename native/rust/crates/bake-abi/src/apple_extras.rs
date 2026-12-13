//! Private Apple host CSS extras C ABI (`bake_apple_extras.h`):
//! - Routes CSS paint effects (`box-shadow` outer/multiple/inset, `outline`, `filter`,
//!   `radial-gradient`, `conic-gradient`, `background-clip: padding-box` with borders)
//!   through `bake_core::paint_effects` to UIKit `BakeEffectsOverlay` via cached per-view bitmaps.
//! - Forwards CSS `font-family`, `font-synthesis`, and `text-shadow` to UIKit `BakeText`,
//!   and hooks `Doc::styled_measure` / `Doc::styled_font_metrics` into `BakeFontFaceRegistry`.

#![allow(unsafe_op_in_unsafe_fn)]

use std::collections::HashMap;
use std::ffi::c_void;
use std::os::raw::c_char;
use std::sync::{Mutex, OnceLock, RwLock};

use bake_core::doc::{Doc, HostFontMetrics};
use bake_core::node::{InlineFragment, Node};
use bake_core::paint_effects::{
    BoxEffectSpec, EffectChildBox, effects_outsets_for_spec, needs_effects_or_complex_gradient,
    raster_box_effects_premul_rgba,
};
use bake_core::tags::{
    DISPLAY_NONE, VIEW_KIND_CONTROL, VIEW_KIND_INPUT, VIEW_KIND_SCROLL, VIEW_KIND_SVG,
    VIEW_KIND_TEXT, VIEW_KIND_VIEW,
};
use bake_css::{CssFilterOp, CssOutlineStyle, CssShadow, Rgba};

pub type BakeAppleStyledMeasureFn = unsafe extern "C" fn(
    ctx: *mut c_void,
    families_csv: *const c_char,
    families_len: usize,
    text: *const c_char,
    text_len: usize,
    font_size: f32,
    weight: u16,
    italic: u8,
    max_lines: u8,
    max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) -> bool;

pub type BakeAppleStyledMetricsFn = unsafe extern "C" fn(
    ctx: *mut c_void,
    families_csv: *const c_char,
    families_len: usize,
    font_size: f32,
    weight: u16,
    italic: u8,
    out_ascent: *mut f32,
    out_descent: *mut f32,
    out_normal_line_height: *mut f32,
) -> bool;

pub type BakeAppleEffectsCb = unsafe extern "C" fn(
    ctx: *mut c_void,
    view: *mut c_void,
    pad_left: f32,
    pad_top: f32,
    pad_right: f32,
    pad_bottom: f32,
    width: u32,
    height: u32,
    rgba: *const u8,
    rgba_len: usize,
    suppress_children: u8,
);

pub type BakeAppleClearEffectsCb = unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void);

pub type BakeAppleTextExtrasCb = unsafe extern "C" fn(
    ctx: *mut c_void,
    view: *mut c_void,
    families_csv: *const c_char,
    families_len: usize,
    font_synthesis: u8,
    text_shadow_spec: *const c_char,
    text_shadow_len: usize,
);

pub type BakeAppleBackdropBlurCb =
    unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, radius_pt: f32);

#[repr(C)]
pub struct BakeAppleInlineFragment {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub inset_top: f32,
    pub inset_right: f32,
    pub inset_bottom: f32,
    pub inset_left: f32,
    pub text: *const c_char,
    pub text_len: usize,
}

pub type BakeAppleInlineFragmentsCb = unsafe extern "C" fn(
    ctx: *mut c_void,
    view: *mut c_void,
    fragments: *const BakeAppleInlineFragment,
    count: usize,
);

#[derive(Clone, Copy, Default)]
struct StyledTextHooks {
    measure: Option<BakeAppleStyledMeasureFn>,
    metrics: Option<BakeAppleStyledMetricsFn>,
}

#[derive(Clone, PartialEq)]
struct CachedEffectsKey {
    spec: BoxEffectSpec,
    dpr_bits: u32,
    suppress_children: bool,
}

#[derive(Clone, PartialEq, Eq)]
struct CachedTextExtras {
    font_family_csv: String,
    font_synthesis: u8,
    text_shadow_spec: String,
}

#[derive(Default)]
struct DocExtrasCache {
    effects: HashMap<usize, CachedEffectsKey>,
    text_extras: HashMap<usize, CachedTextExtras>,
    backdrop_blurs: HashMap<usize, u32>,
    inline_fragments: HashMap<usize, Vec<InlineFragment>>,
}

fn styled_hooks() -> &'static RwLock<StyledTextHooks> {
    static HOOKS: OnceLock<RwLock<StyledTextHooks>> = OnceLock::new();
    HOOKS.get_or_init(|| RwLock::new(StyledTextHooks::default()))
}

fn doc_caches() -> &'static Mutex<HashMap<usize, DocExtrasCache>> {
    static CACHES: OnceLock<Mutex<HashMap<usize, DocExtrasCache>>> = OnceLock::new();
    CACHES.get_or_init(|| Mutex::new(HashMap::new()))
}

fn rgba_to_argb_u32(c: Rgba) -> u32 {
    let a = (c.a.clamp(0.0, 1.0) * 255.0).round() as u32;
    let r = (c.r.clamp(0.0, 1.0) * 255.0).round() as u32;
    let g = (c.g.clamp(0.0, 1.0) * 255.0).round() as u32;
    let b = (c.b.clamp(0.0, 1.0) * 255.0).round() as u32;
    (a << 24) | (r << 16) | (g << 8) | b
}

fn format_text_shadows(shadows: &[CssShadow]) -> String {
    if shadows.is_empty() {
        return String::new();
    }
    let mut out = String::new();
    for (idx, s) in shadows.iter().enumerate() {
        if idx > 0 {
            out.push(';');
        }
        use std::fmt::Write;
        let _ = write!(
            out,
            "{:.3},{:.3},{:.3},{}",
            s.x,
            s.y,
            s.blur,
            rgba_to_argb_u32(s.color)
        );
    }
    out
}

unsafe fn inherited_font_families(node: *const Node) -> String {
    let mut cur = node;
    while !cur.is_null() {
        let n = &*cur;
        if let Some(cs) = n.css_computed.as_deref() {
            if !cs.font_family.is_empty() {
                return cs.font_family.join(",");
            }
        }
        cur = n.parent;
    }
    String::new()
}

unsafe fn inherited_font_synthesis(node: *const Node) -> u8 {
    let mut cur = node;
    while !cur.is_null() {
        let n = &*cur;
        if let Some(cs) = n.css_computed.as_deref() {
            return (u8::from(cs.font_synthesis_weight))
                | (u8::from(cs.font_synthesis_style) << 1);
        }
        cur = n.parent;
    }
    3
}

unsafe fn inherited_text_shadows(node: *const Node) -> Vec<CssShadow> {
    let mut cur = node;
    while !cur.is_null() {
        let n = &*cur;
        if let Some(cs) = n.css_computed.as_deref() {
            if !cs.fx.text_shadow.is_empty() {
                return cs.fx.text_shadow.clone();
            }
        }
        cur = n.parent;
    }
    Vec::new()
}

#[allow(clippy::too_many_arguments)]
unsafe fn apple_styled_measure_trampoline(
    ctx: *mut c_void,
    families: &[String],
    text: &str,
    font_size: f32,
    weight: u16,
    italic: bool,
    max_lines: u8,
    max_w: f32,
    _word_break: u8,
) -> Option<(f32, f32)> {
    if ctx.is_null() || families.is_empty() {
        return None;
    }
    let measure_fn = styled_hooks().read().ok()?.measure?;
    let fam_csv = families.join(",");
    let (mut out_w, mut out_h) = (0.0f32, 0.0f32);
    let ok = measure_fn(
        ctx,
        fam_csv.as_ptr() as *const c_char,
        fam_csv.len(),
        text.as_ptr() as *const c_char,
        text.len(),
        font_size,
        weight,
        u8::from(italic),
        max_lines,
        max_w,
        &mut out_w,
        &mut out_h,
    );
    if ok { Some((out_w, out_h)) } else { None }
}

unsafe fn apple_styled_metrics_trampoline(
    ctx: *mut c_void,
    families: &[String],
    font_size: f32,
    weight: u16,
    italic: bool,
) -> Option<HostFontMetrics> {
    if ctx.is_null() || families.is_empty() {
        return None;
    }
    let metrics_fn = styled_hooks().read().ok()?.metrics?;
    let fam_csv = families.join(",");
    let (mut ascent, mut descent, mut normal_lh) = (0.0f32, 0.0f32, 0.0f32);
    let ok = metrics_fn(
        ctx,
        fam_csv.as_ptr() as *const c_char,
        fam_csv.len(),
        font_size,
        weight,
        u8::from(italic),
        &mut ascent,
        &mut descent,
        &mut normal_lh,
    );
    if ok {
        Some(HostFontMetrics {
            ascent,
            descent,
            normal_line_height: normal_lh,
        })
    } else {
        None
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_apple_doc_install_styled_text(
    doc: *mut Doc,
    measure_fn: Option<BakeAppleStyledMeasureFn>,
    metrics_fn: Option<BakeAppleStyledMetricsFn>,
) {
    if let Ok(mut guard) = styled_hooks().write() {
        if measure_fn.is_some() {
            guard.measure = measure_fn;
        }
        if metrics_fn.is_some() {
            guard.metrics = metrics_fn;
        }
    }
    let Some(doc) = doc.as_mut() else { return };
    doc.styled_measure = if measure_fn.is_some() {
        Some(apple_styled_measure_trampoline)
    } else {
        None
    };
    doc.styled_font_metrics = if metrics_fn.is_some() {
        Some(apple_styled_metrics_trampoline)
    } else {
        None
    };
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_apple_doc_set_supports_inline_fragments(
    doc: *mut Doc,
    enabled: bool,
) {
    let Some(doc) = doc.as_mut() else { return };
    doc.supports_inline_fragments = enabled;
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

    let eligible_view = matches!(
        vk,
        VIEW_KIND_VIEW | VIEW_KIND_TEXT | VIEW_KIND_SCROLL | VIEW_KIND_INPUT
    );
    let hidden = n.computed.inherited.visibility == 1 || n.computed.clip_path_empty;
    let css = n.css_computed.as_deref();

    let has_author_outline = css.is_some_and(|cs| {
        cs.fx.outline_style != CssOutlineStyle::None && cs.fx.outline_width > 0.0
    });
    let ua_focus_ring = doc.input.focused as *const Node == node
        && doc.input.focus_visible
        && n.computed.ring_width <= 0.0
        && !n.computed.border_is_ring
        && !matches!(vk, VIEW_KIND_CONTROL | VIEW_KIND_INPUT)
        && !has_author_outline;

    let has_border_bgclip = n.computed.background_clip == 1
        && [
            n.computed.border_width_top,
            n.computed.border_width_right,
            n.computed.border_width_bottom,
            n.computed.border_width_left,
        ]
        .iter()
        .any(|&w| w > 0.0);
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
    let mut effect_children: Vec<EffectChildBox> = Vec::new();
    let mut suppress_children = false;
    if has_filter && !n.children.is_empty() && vk == VIEW_KIND_VIEW {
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
                    || cn.custom.as_ref().and_then(|d| d.payload.as_deref()).is_some())
        });
        if all_simple {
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
                            let col = cn.computed.inherited.color;
                            let cc = bake_svg::SvgRgba::new(
                                ((col >> 16) & 0xFF) as f64 / 255.0,
                                ((col >> 8) & 0xFF) as f64 / 255.0,
                                (col & 0xFF) as f64 / 255.0,
                                ((col >> 24) & 0xFF) as f64 / 255.0,
                            );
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
            suppress_children = true;
        }
    }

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
            [
                n.computed.border_width_top,
                n.computed.border_width_right,
                n.computed.border_width_bottom,
                n.computed.border_width_left,
            ]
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

unsafe fn sync_text_extras(
    cache: &mut HashMap<usize, CachedTextExtras>,
    ctx: *mut c_void,
    node: *const Node,
    on_text_extras: Option<BakeAppleTextExtrasCb>,
) {
    let Some(cb) = on_text_extras else { return };
    let n = &*node;
    let vk = n.effective_view_kind();
    if vk != VIEW_KIND_TEXT && vk != VIEW_KIND_CONTROL {
        return;
    }
    let view_key = n.view as usize;
    let font_family_csv = inherited_font_families(node);
    let font_synthesis = inherited_font_synthesis(node);
    let shadows = inherited_text_shadows(node);
    let text_shadow_spec = format_text_shadows(&shadows);

    let is_default =
        font_family_csv.is_empty() && font_synthesis == 3 && text_shadow_spec.is_empty();
    let next = CachedTextExtras {
        font_family_csv,
        font_synthesis,
        text_shadow_spec,
    };
    match cache.get(&view_key) {
        Some(prev) if *prev == next => return,
        None if is_default => return,
        _ => {}
    }

    cb(
        ctx,
        n.view,
        next.font_family_csv.as_ptr() as *const c_char,
        next.font_family_csv.len(),
        next.font_synthesis,
        next.text_shadow_spec.as_ptr() as *const c_char,
        next.text_shadow_spec.len(),
    );

    if is_default {
        cache.remove(&view_key);
    } else {
        cache.insert(view_key, next);
    }
}

unsafe fn walk_node(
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
        sync_box_effects(doc, &mut cache.effects, ctx, node, dpr, on_effects, on_clear_effects);
        sync_text_extras(&mut cache.text_extras, ctx, node, on_text_extras);
    }

    for &child in &n.children {
        walk_node(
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

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_apple_doc_sync_css_extras(
    doc: *const Doc,
    ctx: *mut c_void,
    dpr: f32,
    on_effects: Option<BakeAppleEffectsCb>,
    on_clear_effects: Option<BakeAppleClearEffectsCb>,
    on_text_extras: Option<BakeAppleTextExtrasCb>,
) {
    let Some(doc_ref) = doc.as_ref() else { return };
    if doc_ref.root.is_null() {
        return;
    }
    let effective_dpr = if dpr.is_finite() && dpr >= 1.0 {
        dpr
    } else {
        doc_ref.dpr.max(1.0)
    };
    let doc_key = doc as usize;
    let Ok(mut map) = doc_caches().lock() else { return };
    let cache = map.entry(doc_key).or_default();
    walk_node(
        doc_ref,
        cache,
        ctx,
        doc_ref.root,
        effective_dpr,
        on_effects,
        on_clear_effects,
        on_text_extras,
    );
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_apple_doc_sync_backdrop_blur(
    doc: *const Doc,
    ctx: *mut c_void,
    on_backdrop_blur: Option<BakeAppleBackdropBlurCb>,
) {
    let Some(doc_ref) = doc.as_ref() else { return };
    if doc_ref.root.is_null() {
        return;
    }
    let Some(cb) = on_backdrop_blur else { return };
    let doc_key = doc as usize;
    let Ok(mut map) = doc_caches().lock() else { return };
    let cache = map.entry(doc_key).or_default();

    unsafe fn walk_blur(
        cache: &mut DocExtrasCache,
        visited: &mut std::collections::HashSet<usize>,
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
            let eligible = matches!(vk, VIEW_KIND_VIEW | VIEW_KIND_SCROLL);
            let hidden = n.computed.inherited.visibility == 1 || n.computed.clip_path_empty;
            let radius = if eligible && !hidden && n.computed.backdrop_blur > 0.0 {
                n.computed.backdrop_blur
            } else {
                0.0
            };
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

    let mut visited = std::collections::HashSet::new();
    walk_blur(cache, &mut visited, ctx, doc_ref.root, cb);
    let stale: Vec<usize> = cache
        .backdrop_blurs
        .keys()
        .copied()
        .filter(|k| !visited.contains(k))
        .collect();
    for k in stale {
        cache.backdrop_blurs.remove(&k);
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_apple_doc_sync_inline_fragments(
    doc: *const Doc,
    ctx: *mut c_void,
    on_inline_fragments: Option<BakeAppleInlineFragmentsCb>,
) {
    let Some(doc_ref) = doc.as_ref() else { return };
    if doc_ref.root.is_null() {
        return;
    }
    let Some(cb) = on_inline_fragments else { return };
    let doc_key = doc as usize;
    let Ok(mut map) = doc_caches().lock() else { return };
    let cache = map.entry(doc_key).or_default();

    unsafe fn walk_frags(
        cache: &mut DocExtrasCache,
        visited: &mut std::collections::HashSet<usize>,
        ctx: *mut c_void,
        node: *const Node,
        cb: BakeAppleInlineFragmentsCb,
    ) {
        if node.is_null() {
            return;
        }
        let n = &*node;
        if n.removed || n.computed.display == DISPLAY_NONE {
            return;
        }
        if !n.view.is_null() {
            let view_key = n.view as usize;
            visited.insert(view_key);
            if !n.inline_fragments.is_empty() && n.effective_view_kind() == VIEW_KIND_TEXT {
                if cache.inline_fragments.get(&view_key) != Some(&n.inline_fragments) {
                    let ffi: Vec<BakeAppleInlineFragment> = n
                        .inline_fragments
                        .iter()
                        .map(|f| BakeAppleInlineFragment {
                            x: f.x,
                            y: f.y,
                            w: f.w,
                            h: f.h,
                            inset_top: f.insets[0],
                            inset_right: f.insets[1],
                            inset_bottom: f.insets[2],
                            inset_left: f.insets[3],
                            text: f.text.as_ptr() as *const c_char,
                            text_len: f.text.len(),
                        })
                        .collect();
                    cb(ctx, n.view, ffi.as_ptr(), ffi.len());
                    cache
                        .inline_fragments
                        .insert(view_key, n.inline_fragments.clone());
                }
            } else if cache.inline_fragments.remove(&view_key).is_some() {
                cb(ctx, n.view, std::ptr::null(), 0);
            }
        }
        for &child in &n.children {
            walk_frags(cache, visited, ctx, child, cb);
        }
    }

    let mut visited = std::collections::HashSet::new();
    walk_frags(cache, &mut visited, ctx, doc_ref.root, cb);
    let stale: Vec<usize> = cache
        .inline_fragments
        .keys()
        .copied()
        .filter(|k| !visited.contains(k))
        .collect();
    for k in stale {
        cache.inline_fragments.remove(&k);
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_apple_doc_release_extras(doc: *const Doc) {
    if doc.is_null() {
        return;
    }
    let doc_key = doc as usize;
    if let Ok(mut map) = doc_caches().lock() {
        map.remove(&doc_key);
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_apple_doc_node_view(
    doc: *const Doc,
    node_ptr: usize,
) -> *mut c_void {
    let Some(doc_ref) = doc.as_ref() else {
        return std::ptr::null_mut();
    };
    if node_ptr == 0 || doc_ref.root.is_null() {
        return std::ptr::null_mut();
    }
    let target = node_ptr as *const Node;
    unsafe fn find_view(cur: *const Node, target: *const Node) -> *mut c_void {
        if cur.is_null() {
            return std::ptr::null_mut();
        }
        let n = &*cur;
        if n.removed {
            return std::ptr::null_mut();
        }
        if cur == target {
            return n.view;
        }
        for &child in &n.children {
            let found = find_view(child, target);
            if !found.is_null() {
                return found;
            }
        }
        std::ptr::null_mut()
    }
    find_view(doc_ref.root, target)
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_core::doc::HostCallbacks;
    use bake_core::tags::Tag;

    #[test]
    fn formats_multiple_text_shadows_with_argb() {
        let s = vec![
            CssShadow {
                inset: false,
                x: 2.0,
                y: 3.5,
                blur: 4.0,
                spread: 0.0,
                color: Rgba { r: 1.0, g: 0.0, b: 0.0, a: 0.5 },
            },
            CssShadow {
                inset: false,
                x: -1.0,
                y: 0.0,
                blur: 0.0,
                spread: 0.0,
                color: Rgba { r: 0.0, g: 0.0, b: 1.0, a: 1.0 },
            },
        ];
        assert_eq!(
            format_text_shadows(&s),
            "2.000,3.500,4.000,2164195328;-1.000,0.000,0.000,4278190335"
        );
    }

    #[test]
    fn sync_emits_effects_and_text_extras_and_caches_subsequent_commits() {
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
            effects_calls: usize,
            last_w: u32,
            last_h: u32,
            text_calls: usize,
            last_family: String,
            last_shadow: String,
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
            _rgba: *const u8,
            rgba_len: usize,
            _suppress: u8,
        ) {
            let seen = &mut *(ctx as *mut Seen);
            seen.effects_calls += 1;
            seen.last_w = w;
            seen.last_h = h;
            assert_eq!(rgba_len, (w as usize) * (h as usize) * 4);
        }
        unsafe extern "C" fn on_text(
            ctx: *mut c_void,
            _view: *mut c_void,
            fam: *const c_char,
            fam_len: usize,
            _synth: u8,
            sh: *const c_char,
            sh_len: usize,
        ) {
            let seen = &mut *(ctx as *mut Seen);
            seen.text_calls += 1;
            seen.last_family =
                std::str::from_utf8(std::slice::from_raw_parts(fam as *const u8, fam_len))
                    .unwrap()
                    .to_string();
            seen.last_shadow =
                std::str::from_utf8(std::slice::from_raw_parts(sh as *const u8, sh_len))
                    .unwrap()
                    .to_string();
        }

        let mut host = HostCallbacks::default();
        host.create_view = Some(create_view);
        host.release_view = Some(release_view);
        let root_sentinel = Box::into_raw(Box::new(0u8)) as *mut c_void;
        let mut doc = Doc::new(host, root_sentinel);
        unsafe {
            doc.load_stylesheet(
                ".box { width: 80px; height: 40px; background: radial-gradient(circle, #ff0000, #0000ff); } \
                 .txt { font-family: \"Bake Face\", sans-serif; text-shadow: 1px 2px 3px rgba(0, 0, 0, 0.5); }",
            );
            let b = doc.create_node(Tag::View);
            doc.set_class_list(b, "box");
            doc.insert_node(doc.root, b, std::ptr::null_mut());
            let t = doc.create_node(Tag::Text);
            doc.set_class_list(t, "txt");
            doc.set_text(t, "Shade");
            doc.insert_node(doc.root, t, std::ptr::null_mut());
            doc.commit(390.0, 844.0);

            let mut seen = Seen::default();
            let doc_ptr: *const Doc = &*doc;
            bake_apple_doc_sync_css_extras(
                doc_ptr,
                (&mut seen as *mut Seen) as *mut c_void,
                2.0,
                Some(on_fx),
                None,
                Some(on_text),
            );
            assert_eq!(seen.effects_calls, 1);
            assert_eq!(seen.last_w, 160);
            assert_eq!(seen.last_h, 80);
            assert_eq!(seen.text_calls, 1);
            assert_eq!(seen.last_family, "Bake Face,sans-serif");
            assert!(seen.last_shadow.starts_with("1.000,2.000,3.000,"));

            // Second sync without style changes must hit cache (0 additional calls).
            bake_apple_doc_sync_css_extras(
                doc_ptr,
                (&mut seen as *mut Seen) as *mut c_void,
                2.0,
                Some(on_fx),
                None,
                Some(on_text),
            );
            assert_eq!(seen.effects_calls, 1);
            assert_eq!(seen.text_calls, 1);

            bake_apple_doc_release_extras(doc_ptr);
            drop(doc);
            drop(Box::from_raw(root_sentinel as *mut u8));
        }
    }

    #[test]
    fn sync_backdrop_blur_and_input_effects_emit_and_cache() {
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
            blurs: Vec<f32>,
            input_fx_calls: usize,
        }
        unsafe extern "C" fn on_blur(ctx: *mut c_void, _view: *mut c_void, r: f32) {
            let seen = &mut *(ctx as *mut Seen);
            seen.blurs.push(r);
        }
        unsafe extern "C" fn on_fx(
            ctx: *mut c_void,
            _view: *mut c_void,
            _pl: f32,
            _pt: f32,
            _pr: f32,
            _pb: f32,
            _w: u32,
            _h: u32,
            _rgba: *const u8,
            _rgba_len: usize,
            _suppress: u8,
        ) {
            let seen = &mut *(ctx as *mut Seen);
            seen.input_fx_calls += 1;
        }

        let mut host = HostCallbacks::default();
        host.create_view = Some(create_view);
        host.release_view = Some(release_view);
        let root_sentinel = Box::into_raw(Box::new(0u8)) as *mut c_void;
        let mut doc = Doc::new(host, root_sentinel);
        unsafe {
            doc.load_stylesheet(
                ".scrim { width: 200px; height: 200px; backdrop-filter: blur(4px); } \
                 .scrim.clear { backdrop-filter: none; } \
                 input.ringed { width: 120px; height: 32px; box-shadow: 0 0 0 3px rgba(0, 0, 0, 0.25); }",
            );
            let scrim = doc.create_node(Tag::Div);
            doc.set_class_list(scrim, "scrim");
            doc.insert_node(doc.root, scrim, std::ptr::null_mut());
            let inp = doc.create_node(Tag::Input);
            doc.set_class_list(inp, "ringed");
            doc.insert_node(doc.root, inp, std::ptr::null_mut());
            doc.commit(390.0, 844.0);

            let mut seen = Seen::default();
            let doc_ptr: *const Doc = &*doc;
            let ctx = (&mut seen as *mut Seen) as *mut c_void;
            bake_apple_doc_sync_css_extras(doc_ptr, ctx, 2.0, Some(on_fx), None, None);
            bake_apple_doc_sync_backdrop_blur(doc_ptr, ctx, Some(on_blur));
            assert_eq!(seen.input_fx_calls, 1);
            assert_eq!(seen.blurs, vec![4.0]);

            // Unchanged commit hits cache.
            bake_apple_doc_sync_backdrop_blur(doc_ptr, ctx, Some(on_blur));
            assert_eq!(seen.blurs, vec![4.0]);

            // Clearing backdrop-filter emits 0.0 once.
            doc.set_class_list(scrim, "scrim clear");
            doc.commit(390.0, 844.0);
            bake_apple_doc_sync_backdrop_blur(doc_ptr, ctx, Some(on_blur));
            assert_eq!(seen.blurs, vec![4.0, 0.0]);

            bake_apple_doc_release_extras(doc_ptr);
            drop(doc);
            drop(Box::from_raw(root_sentinel as *mut u8));
        }
    }

    #[test]
    fn sync_inline_fragments_and_ua_focus_ring_emit_and_cache() {
        use bake_core::doc::{Doc, HostCallbacks};
        use bake_core::tags::Tag;

        unsafe extern "C" fn create_view(_ctx: *mut c_void, _kind: u32) -> *mut c_void {
            Box::into_raw(Box::new(0u8)) as *mut c_void
        }
        unsafe extern "C" fn release_view(_ctx: *mut c_void, view: *mut c_void) {
            if !view.is_null() {
                drop(Box::from_raw(view as *mut u8));
            }
        }
        unsafe extern "C" fn measure_text(
            _ctx: *mut c_void,
            text: *const u8,
            len: usize,
            font_size: f32,
            _weight: u16,
            _max_lines: u8,
            _max_w: f32,
            out_w: *mut f32,
            out_h: *mut f32,
        ) {
            let s = std::str::from_utf8(std::slice::from_raw_parts(text, len)).unwrap_or("");
            *out_w = (s.chars().count() as f32) * (font_size * 0.6);
            *out_h = font_size * 1.25;
        }
        #[derive(Default)]
        struct Seen {
            frag_batches: Vec<Vec<String>>,
            fx_calls: usize,
        }
        unsafe extern "C" fn on_frags(
            ctx: *mut c_void,
            _view: *mut c_void,
            frags: *const BakeAppleInlineFragment,
            count: usize,
        ) {
            let seen = &mut *(ctx as *mut Seen);
            let mut texts = Vec::with_capacity(count);
            for i in 0..count {
                let f = &*frags.add(i);
                let s = std::str::from_utf8(std::slice::from_raw_parts(
                    f.text as *const u8,
                    f.text_len,
                ))
                .unwrap_or("");
                texts.push(s.to_owned());
            }
            seen.frag_batches.push(texts);
        }
        unsafe extern "C" fn on_fx(
            ctx: *mut c_void,
            _view: *mut c_void,
            pl: f32,
            _pt: f32,
            _pr: f32,
            _pb: f32,
            w: u32,
            h: u32,
            _rgba: *const u8,
            _rgba_len: usize,
            _suppress: u8,
        ) {
            assert!(pl >= 2.0);
            assert!(w > 0 && h > 0);
            let seen = &mut *(ctx as *mut Seen);
            seen.fx_calls += 1;
        }

        let mut host = HostCallbacks::default();
        host.create_view = Some(create_view);
        host.release_view = Some(release_view);
        host.measure_text = Some(measure_text);
        let root_sentinel = Box::into_raw(Box::new(0u8)) as *mut c_void;
        let mut doc = Doc::new(host, root_sentinel);
        unsafe {
            bake_apple_doc_set_supports_inline_fragments(&mut *doc, true);
            assert!(doc.supports_inline_fragments);
            doc.load_stylesheet(
                "p { display: block; width: 90px; font-size: 16px; line-height: 20px; } \
                 em { display: inline; } \
                 .close { width: 28px; height: 28px; border-radius: 6px; }",
            );
            let p = doc.create_node(Tag::P);
            let t1 = doc.create_node(Tag::Text);
            doc.set_attr(t1, "data-bake-text", Some("1"));
            doc.set_text(t1, "alpha ");
            let em = doc.create_node(Tag::Em);
            doc.set_text(em, "beta gamma");
            doc.insert_node(p, t1, std::ptr::null_mut());
            doc.insert_node(p, em, std::ptr::null_mut());
            doc.insert_node(doc.root, p, std::ptr::null_mut());

            let close = doc.create_node(Tag::Div);
            doc.set_class_list(close, "close");
            doc.insert_node(doc.root, close, std::ptr::null_mut());
            doc.input.focused = close;
            doc.input.focus_visible = true;

            doc.commit(200.0, 200.0);

            let mut seen = Seen::default();
            let doc_ptr: *const Doc = &*doc;
            let ctx = (&mut seen as *mut Seen) as *mut c_void;
            bake_apple_doc_sync_inline_fragments(doc_ptr, ctx, Some(on_frags));
            bake_apple_doc_sync_css_extras(doc_ptr, ctx, 2.0, Some(on_fx), None, None);

            assert!(seen.frag_batches.iter().any(|b| b.len() >= 2));
            assert_eq!(seen.fx_calls, 1);

            // Second sync without changes hits both caches.
            let prev_batches = seen.frag_batches.len();
            bake_apple_doc_sync_inline_fragments(doc_ptr, ctx, Some(on_frags));
            bake_apple_doc_sync_css_extras(doc_ptr, ctx, 2.0, Some(on_fx), None, None);
            assert_eq!(seen.frag_batches.len(), prev_batches);
            assert_eq!(seen.fx_calls, 1);

            bake_apple_doc_release_extras(doc_ptr);
            drop(doc);
            drop(Box::from_raw(root_sentinel as *mut u8));
        }
    }
}
