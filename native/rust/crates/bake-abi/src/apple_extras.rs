//! Private Apple host CSS extras C ABI (`bake_apple_extras.h`):
//! - Routes CSS paint effects (`box-shadow` outer/multiple/inset, `outline`, `filter`,
//!   `radial-gradient`, `conic-gradient`, `background-clip: padding-box` with borders)
//!   through `bake_core::paint_effects` to UIKit `BakeEffectsOverlay` via cached per-view bitmaps.
//! - Forwards CSS `font-family`, `font-synthesis`, and `text-shadow` to UIKit `BakeText`,
//!   and hooks `Doc::styled_measure` / `Doc::styled_font_metrics` into `BakeFontFaceRegistry`.

#![allow(unsafe_op_in_unsafe_fn)]

mod cache;
mod effects;
mod inline_fragments;
mod mask;
mod styled_text;
mod text_extras;

use std::ffi::c_void;
use std::os::raw::c_char;

use bake_core::doc::Doc;
use bake_core::node::Node;

use cache::{doc_caches, release_doc_cache};
use effects::{resolve_effective_dpr, sync_backdrop_blur, walk_css_extras};
use inline_fragments::sync_inline_fragments;
use mask::sync_masks;
use styled_text::install_styled_text;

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
    font_variant_numeric: u8,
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
    font_variant_numeric: u8,
    underline_offset_px: f32,
    placeholder_color_argb: u32,
    has_placeholder_color: u8,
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

#[repr(C)]
pub struct BakeAppleMaskSpec {
    pub url: *const c_char,
    pub url_len: usize,
    pub size_mode: u8,
    pub repeat_mode: u8,
    pub width_auto: u8,
    pub height_auto: u8,
    pub width_pct: f32,
    pub width_px: f32,
    pub height_pct: f32,
    pub height_px: f32,
    pub pos_x_pct: f32,
    pub pos_x_px: f32,
    pub pos_y_pct: f32,
    pub pos_y_px: f32,
    pub mask_mode: u8,
    pub has_gradient: u8,
    pub grad_width: u32,
    pub grad_height: u32,
    pub grad_rgba: *const u8,
    pub grad_rgba_len: usize,
}

pub type BakeAppleMaskCb =
    unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, spec: *const BakeAppleMaskSpec);

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_apple_doc_install_styled_text(
    doc: *mut Doc,
    measure_fn: Option<BakeAppleStyledMeasureFn>,
    metrics_fn: Option<BakeAppleStyledMetricsFn>,
) {
    install_styled_text(doc, measure_fn, metrics_fn);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_apple_doc_set_supports_inline_fragments(
    doc: *mut Doc,
    enabled: bool,
) {
    let Some(doc) = doc.as_mut() else { return };
    doc.supports_inline_fragments = enabled;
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
    let effective_dpr = resolve_effective_dpr(dpr, doc_ref.dpr);
    let doc_key = doc as usize;
    let Ok(mut map) = doc_caches().lock() else { return };
    let cache = map.entry(doc_key).or_default();
    walk_css_extras(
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
    sync_backdrop_blur(cache, ctx, doc_ref.root, cb);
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
    sync_inline_fragments(cache, ctx, doc_ref.root, cb);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_apple_doc_sync_masks(
    doc: *const Doc,
    ctx: *mut c_void,
    dpr: f32,
    on_mask: Option<BakeAppleMaskCb>,
) {
    let Some(doc_ref) = doc.as_ref() else { return };
    if doc_ref.root.is_null() {
        return;
    }
    let Some(cb) = on_mask else { return };
    let effective_dpr = resolve_effective_dpr(dpr, doc_ref.dpr);
    let doc_key = doc as usize;
    let Ok(mut map) = doc_caches().lock() else { return };
    let cache = map.entry(doc_key).or_default();
    sync_masks(cache, ctx, doc_ref.root, effective_dpr, cb);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_apple_doc_release_extras(doc: *const Doc) {
    if doc.is_null() {
        return;
    }
    release_doc_cache(doc as usize);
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

/// Reads optional `<bake-list>` prepend and scroll-to-index command attributes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_apple_node_list_commands(
    list: *const Node,
    out_prepend_seq: *mut u32,
    out_prepend_delta: *mut u32,
    out_scroll_seq: *mut u32,
    out_scroll_index: *mut u32,
    out_scroll_animated: *mut u8,
) {
    if !out_prepend_seq.is_null() {
        *out_prepend_seq = 0;
    }
    if !out_prepend_delta.is_null() {
        *out_prepend_delta = 0;
    }
    if !out_scroll_seq.is_null() {
        *out_scroll_seq = 0;
    }
    if !out_scroll_index.is_null() {
        *out_scroll_index = 0;
    }
    if !out_scroll_animated.is_null() {
        *out_scroll_animated = 0;
    }
    if list.is_null() || (*list).removed {
        return;
    }
    if let Some((seq, delta)) = bake_core::node::parse_list_prepend_attr(list) {
        if !out_prepend_seq.is_null() {
            *out_prepend_seq = seq;
        }
        if !out_prepend_delta.is_null() {
            *out_prepend_delta = delta;
        }
    }
    if let Some((seq, index, animated)) = bake_core::node::parse_list_scroll_index_attr(list) {
        if !out_scroll_seq.is_null() {
            *out_scroll_seq = seq;
        }
        if !out_scroll_index.is_null() {
            *out_scroll_index = index;
        }
        if !out_scroll_animated.is_null() {
            *out_scroll_animated = u8::from(animated);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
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

    #[test]
    fn sync_emits_effects_and_text_extras_and_caches_subsequent_commits() {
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
            _fvn: u8,
            _ul_offset: f32,
            _ph_argb: u32,
            _has_ph: u8,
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

    #[test]
    fn resolves_live_node_view_and_guards_null_pointers() {
        let mut host = HostCallbacks::default();
        host.create_view = Some(create_view);
        host.release_view = Some(release_view);
        let root_sentinel = Box::into_raw(Box::new(0u8)) as *mut c_void;
        let mut doc = Doc::new(host, root_sentinel);
        unsafe {
            assert!(bake_apple_doc_node_view(std::ptr::null(), 1).is_null());
            assert!(bake_apple_doc_node_view(&*doc, 0).is_null());

            let child = doc.create_node(Tag::Div);
            doc.insert_node(doc.root, child, std::ptr::null_mut());
            doc.commit(200.0, 200.0);

            let view = bake_apple_doc_node_view(&*doc, child as usize);
            assert!(!view.is_null());
            assert_eq!(view, (*child).view);

            // Missing pointer returns null.
            assert!(bake_apple_doc_node_view(&*doc, 0x1234).is_null());

            drop(doc);
            drop(Box::from_raw(root_sentinel as *mut u8));
        }
    }

    #[test]
    fn sync_forwards_underline_offset_font_variant_numeric_and_placeholder_color() {
        #[derive(Default)]
        struct Seen {
            events: Vec<(usize, u8, Option<f32>, Option<u32>)>,
        }
        unsafe extern "C" fn on_text(
            ctx: *mut c_void,
            view: *mut c_void,
            _fam: *const c_char,
            _fam_len: usize,
            _synth: u8,
            _sh: *const c_char,
            _sh_len: usize,
            fvn: u8,
            ul_offset: f32,
            ph_argb: u32,
            has_ph: u8,
        ) {
            let seen = &mut *(ctx as *mut Seen);
            let ul = if ul_offset.is_finite() { Some(ul_offset) } else { None };
            let ph = if has_ph != 0 { Some(ph_argb) } else { None };
            seen.events.push((view as usize, fvn, ul, ph));
        }

        let mut host = HostCallbacks::default();
        host.create_view = Some(create_view);
        host.release_view = Some(release_view);
        let root_sentinel = Box::into_raw(Box::new(0u8)) as *mut c_void;
        let mut doc = Doc::new(host, root_sentinel);
        unsafe {
            doc.load_stylesheet(
                ".nums { font-size: 16px; text-decoration: underline; text-underline-offset: 4px; font-variant-numeric: tabular-nums slashed-zero; } \
                 .nums.reset { text-underline-offset: auto; font-variant-numeric: normal; } \
                 input.ph::placeholder { color: #ff0000; opacity: 0.5; } \
                 textarea.ph::placeholder { color: #00ff00; }",
            );
            let txt = doc.create_node(Tag::Text);
            doc.set_class_list(txt, "nums");
            doc.set_text(txt, "0123456789");
            doc.insert_node(doc.root, txt, std::ptr::null_mut());

            let inp = doc.create_node(Tag::Input);
            doc.set_class_list(inp, "ph");
            doc.insert_node(doc.root, inp, std::ptr::null_mut());

            let ta = doc.create_node(Tag::Textarea);
            doc.set_class_list(ta, "ph");
            doc.insert_node(doc.root, ta, std::ptr::null_mut());

            // Unstyled input must emit 0 callbacks (default).
            let plain_inp = doc.create_node(Tag::Input);
            doc.insert_node(doc.root, plain_inp, std::ptr::null_mut());

            doc.commit(390.0, 844.0);

            let mut seen = Seen::default();
            let doc_ptr: *const Doc = &*doc;
            let ctx = (&mut seen as *mut Seen) as *mut c_void;
            bake_apple_doc_sync_css_extras(doc_ptr, ctx, 2.0, None, None, Some(on_text));

            assert_eq!(seen.events.len(), 3);
            let txt_view = (*txt).view as usize;
            let inp_view = (*inp).view as usize;
            let ta_view = (*ta).view as usize;

            let txt_ev = seen.events.iter().find(|e| e.0 == txt_view).expect("text event");
            assert_eq!(txt_ev.1, (1 << 3) | (1 << 4)); // tnum | zero
            assert_eq!(txt_ev.2, Some(4.0));
            assert_eq!(txt_ev.3, None);

            let inp_ev = seen.events.iter().find(|e| e.0 == inp_view).expect("input event");
            assert_eq!(inp_ev.1, 0);
            assert_eq!(inp_ev.2, None);
            assert_eq!(inp_ev.3, Some(0x80FF_0000));

            let ta_ev = seen.events.iter().find(|e| e.0 == ta_view).expect("textarea event");
            assert_eq!(ta_ev.1, 0);
            assert_eq!(ta_ev.2, None);
            assert_eq!(ta_ev.3, Some(0xFF00_FF00));

            // Second sync without changes hits cache.
            bake_apple_doc_sync_css_extras(doc_ptr, ctx, 2.0, None, None, Some(on_text));
            assert_eq!(seen.events.len(), 3);

            // Clearing text extras and placeholder emits reset callbacks once, then caches default.
            doc.set_class_list(txt, "nums reset");
            doc.set_class_list(inp, "");
            doc.commit(390.0, 844.0);
            bake_apple_doc_sync_css_extras(doc_ptr, ctx, 2.0, None, None, Some(on_text));
            assert_eq!(seen.events.len(), 5);
            assert!(seen.events[3..].contains(&(txt_view, 0, None, None)));
            assert!(seen.events[3..].contains(&(inp_view, 0, None, None)));

            bake_apple_doc_sync_css_extras(doc_ptr, ctx, 2.0, None, None, Some(on_text));
            assert_eq!(seen.events.len(), 5);

            bake_apple_doc_release_extras(doc_ptr);
            drop(doc);
            drop(Box::from_raw(root_sentinel as *mut u8));
        }
    }
}
