//! Pure, JVM-independent encoding, validation, translation-batching, SVG/blur, and screen helpers
//! shared by the Android JNI host bridge.

use bake_core::baked::compute_hbc_identity;
use bake_core::doc::CommitStats;
#[cfg(any(feature = "hermes", test))]
use bake_core::node::Node;
use bake_core::style::{AppliedBgImageSpec, AppliedImageSpec, AppliedVisual, Transform2D};

#[cfg(feature = "hermes")]
use bake_jsi::JsiValue;

#[cfg(any(feature = "hermes", test))]
pub(super) const NODE_KEY_MASK: u64 = 0x0000_FFFF_FFFF_FFFF;

#[cfg(feature = "hermes")]
pub(super) const MAX_JSI_CONVERSION_DEPTH: u32 = 32;

/// Queued pure-2D translations flushed together in a single JNI array call.
#[derive(Default)]
pub(super) struct TranslationBatch {
    ids: Vec<i32>,
    xy: Vec<f32>,
}

impl TranslationBatch {
    pub(super) fn new() -> Self {
        Self::default()
    }

    pub(super) fn push(&mut self, id: i32, tx: f32, ty: f32) {
        self.ids.push(id);
        self.xy.push(tx);
        self.xy.push(ty);
    }

    pub(super) fn len(&self) -> usize {
        self.ids.len()
    }

    pub(super) fn ids(&self) -> &[i32] {
        &self.ids
    }

    pub(super) fn xy(&self) -> &[f32] {
        &self.xy
    }

    pub(super) fn clear(&mut self) {
        self.ids.clear();
        self.xy.clear();
    }
}

/// Decodes a C-borrowed UTF-8 byte span into `&str`, returning `""` on null/empty/invalid UTF-8.
pub(super) fn utf8_slice_to_str<'a>(ptr: *const u8, len: usize) -> &'a str {
    if ptr.is_null() || len == 0 {
        return "";
    }
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    std::str::from_utf8(bytes).unwrap_or("")
}

/// Packs border style, background-clip, outer-ring, paint-level, and pointer pass-through flags
/// into the bitfield expected by `BakeViewHost.setVisual`.
///
/// - Bits 0-7: `border_style` (style + side mask)
/// - Bit 8: `background_clip` padding-box bit
/// - Bits 9-11: outer ring (`0x02`), above-flow paint level (`0x04`), and pointer pass-through
///   (`0x08`) from `border_curve >> 1`
pub(super) fn encode_visual_flags(vis: &AppliedVisual) -> i32 {
    vis.border_style as i32
        | ((vis.background_clip as i32 & 1) << 8)
        | (((vis.border_curve as i32 >> 1) & 7) << 9)
}

/// Returns `true` when at least two positive border sides have different widths, requiring an
/// additional `applyBorderWidths` call beyond the uniform width passed to `setVisual`.
pub(super) fn has_non_uniform_border_widths(w: [f32; 4]) -> bool {
    let first = w.iter().copied().find(|&x| x > 0.0);
    first.is_some_and(|f| w.iter().any(|&x| x > 0.0 && x != f))
}

/// Returns `true` when a 2D transform is a pure translation around the default 50%/50% origin.
pub(super) fn is_pure_translate(tr: &Transform2D, origin_x: f32, origin_y: f32) -> bool {
    tr.a == 1.0
        && tr.b == 0.0
        && tr.c == 0.0
        && tr.d == 1.0
        && origin_x == 50.0
        && origin_y == 50.0
}

/// Returns `true` when a transform update can be appended to the batched translation queue.
pub(super) fn should_batch_translation(
    pure_translate: bool,
    batching: bool,
    has_sticky: bool,
    has_non_translate: bool,
) -> bool {
    pure_translate && batching && !has_sticky && !has_non_translate
}

/// Computes the next power-of-two scratch array capacity at least `min_cap`.
pub(super) fn next_scratch_capacity(needed: usize, min_cap: usize) -> usize {
    needed.next_power_of_two().max(min_cap)
}

/// Clamps non-finite text measurement max-width to `-1.0` for `BakeViewHost.measureText`.
pub(super) fn normalize_max_width(max_w: f32) -> f32 {
    if max_w.is_finite() { max_w } else { -1.0 }
}

/// Unpacks `(width, height)` f32 bit patterns packed into a `jlong` by `BakeViewHost.measureText`.
pub(super) fn unpack_measured_size(packed: u64) -> (f32, f32) {
    (
        f32::from_bits((packed >> 32) as u32),
        f32::from_bits((packed & 0xFFFF_FFFF) as u32),
    )
}

pub(super) fn default_image_spec() -> AppliedImageSpec {
    AppliedImageSpec {
        object_fit: 0,
        pos_x_pct: 0.5,
        pos_x_px: 0.0,
        pos_y_pct: 0.5,
        pos_y_px: 0.0,
        inset_top: 0.0,
        inset_right: 0.0,
        inset_bottom: 0.0,
        inset_left: 0.0,
    }
}

pub(super) fn default_bg_image_spec() -> AppliedBgImageSpec {
    AppliedBgImageSpec {
        size_mode: 0,
        repeat_mode: 0,
        width_auto: 1,
        height_auto: 1,
        width_pct: 0.0,
        width_px: 0.0,
        height_pct: 0.0,
        height_px: 0.0,
        pos_x_pct: 0.0,
        pos_x_px: 0.0,
        pos_y_pct: 0.0,
        pos_y_px: 0.0,
    }
}

/// Encodes `CommitStats` into the `[nodes_visited, host_calls, layout_us]` triple returned over JNI.
pub(super) fn encode_commit_stats(stats: &CommitStats) -> [i64; 3] {
    [
        stats.nodes_visited as i64,
        stats.host_calls as i64,
        (stats.layout_ms * 1000.0) as i64,
    ]
}

/// Computes the count of baked non-root nodes currently live in `Doc`.
pub(super) fn baked_node_count(live_nodes: u32) -> i64 {
    live_nodes.saturating_sub(1) as i64
}

/// Computes the expected HBC identity when at least 20 header bytes are present.
pub(super) fn expected_hbc_identity(hbc_bytes: Option<&[u8]>) -> Option<u64> {
    hbc_bytes.filter(|b| b.len() >= 20).map(compute_hbc_identity)
}

#[cfg(any(feature = "hermes", test))]
pub(super) fn node_key_from_ptr(node: *const Node) -> u64 {
    (node as usize as u64) & NODE_KEY_MASK
}

#[cfg(any(feature = "hermes", test))]
pub(super) fn node_key_from_f64(node_key: f64) -> u64 {
    (node_key as u64) & NODE_KEY_MASK
}

#[cfg(any(feature = "hermes", test))]
pub(super) unsafe fn find_node_by_key(node: *mut Node, target_key: u64) -> *mut Node {
    if node.is_null() {
        return std::ptr::null_mut();
    }
    if node_key_from_ptr(node) == target_key {
        return node;
    }
    for &c in &(*node).children {
        let found = find_node_by_key(c, target_key);
        if !found.is_null() {
            return found;
        }
    }
    std::ptr::null_mut()
}

/// Validates intrinsic dimensions reported by Android views before forwarding to `Doc`.
pub(super) fn is_valid_intrinsic_size(w_dp: f32, h_dp: f32) -> bool {
    w_dp.is_finite() && h_dp.is_finite() && w_dp > 0.0 && h_dp > 0.0
}

pub(super) fn select_scroll_limit(x: f32, y: f32, horizontal: bool) -> f32 {
    if horizontal { x } else { y }
}

pub(super) fn normalize_eval_url(raw: Option<String>, default_url: &str) -> String {
    raw.unwrap_or_else(|| default_url.to_owned())
}

pub(super) fn normalize_patch_error_message(message: &str) -> &str {
    if message.is_empty() {
        "the update failed"
    } else {
        message
    }
}

pub(super) fn normalize_locale(raw: Option<String>) -> String {
    raw.unwrap_or_else(|| "en-US".to_owned())
}

pub(super) fn normalize_optional_trimmed(raw: Option<String>) -> Option<String> {
    raw.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty())
}

/// Resolves screen routing and merges frame params into the 4-element tuple returned to Kotlin:
/// `[screen, frame_rel_path, group, params_json]`.
pub(super) fn resolve_screen_quad(
    manifest: Option<&str>,
    explicit: Option<&str>,
    saved_group: Option<&str>,
    explicit_params_json: Option<&str>,
) -> [Option<String>; 4] {
    let raw_query = explicit_params_json
        .map(bake_core::screen::parse_screen_params_json)
        .unwrap_or_default();
    let resolved = bake_core::screen::resolve_screen(explicit, saved_group, manifest);
    let merged = bake_core::screen::build_frame_params(&resolved, &raw_query);
    let resolved_params_json = if merged.is_empty() {
        None
    } else {
        Some(bake_core::screen::params_to_json(&merged))
    };
    [
        resolved.screen,
        resolved.frame_rel_path,
        resolved.group,
        resolved_params_json,
    ]
}

/// Decodes an Android ARGB integer into `SvgRgba`, defaulting `0` (unset) to opaque black
/// to match iOS `bakeRasterizeSvgXml`.
pub(super) fn svg_current_color_from_argb(argb: u32) -> bake_svg::SvgRgba {
    if argb == 0 {
        return bake_svg::SvgRgba::new(0.0, 0.0, 0.0, 1.0);
    }
    bake_svg::SvgRgba::new(
        f64::from((argb >> 16) & 0xFF) / 255.0,
        f64::from((argb >> 8) & 0xFF) / 255.0,
        f64::from(argb & 0xFF) / 255.0,
        f64::from((argb >> 24) & 0xFF) / 255.0,
    )
}

/// Rasterizes an SVG document into an RGBA byte buffer for a given viewport, scale, and inherited `currentColor`.
pub(super) fn rasterize_svg_viewport(
    xml: &str,
    width_px: i32,
    height_px: i32,
    viewport_width: f32,
    viewport_height: f32,
    scale: f32,
    current_color_argb: u32,
) -> Option<Vec<u8>> {
    if width_px <= 0 || height_px <= 0 {
        return None;
    }
    let w = width_px as u32;
    let h = height_px as u32;
    let s = if scale.is_finite() && scale > 0.0 {
        scale as f64
    } else {
        1.0
    };
    let svg = bake_svg::SvgElement::parse(xml)?;
    let raster = bake_svg::rasterize(
        &svg,
        bake_svg::Size::new(viewport_width as f64, viewport_height as f64),
        w,
        h,
        bake_svg::Transform::scale(s, s),
        svg_current_color_from_argb(current_color_argb),
    )?;
    Some(raster.data)
}

/// Rasterizes an SVG used as an external image (`<img>` or CSS `background-image`) into `(width_px, height_px)`.
/// When the `<svg>` omits `viewBox` but declares intrinsic `width`/`height`, scales that intrinsic
/// coordinate space to fill `(width_px, height_px)` (matching Chromium's SVG-as-image rendering).
pub(super) fn rasterize_svg_image(
    xml: &str,
    width_px: i32,
    height_px: i32,
    viewport_width: f32,
    viewport_height: f32,
    current_color_argb: u32,
) -> Option<Vec<u8>> {
    if width_px <= 0 || height_px <= 0 {
        return None;
    }
    let w = width_px as u32;
    let h = height_px as u32;
    let svg = bake_svg::SvgElement::parse(xml)?;
    let target = bake_svg::Size::new(
        if viewport_width.is_finite() && viewport_width > 0.0 {
            viewport_width as f64
        } else {
            w as f64
        },
        if viewport_height.is_finite() && viewport_height > 0.0 {
            viewport_height as f64
        } else {
            h as f64
        },
    );
    let vp = bake_svg::image_viewport(&svg, target);
    let sx = (w as f64) / vp.width;
    let sy = (h as f64) / vp.height;
    let raster = bake_svg::rasterize(
        &svg,
        vp,
        w,
        h,
        bake_svg::Transform::scale(sx, sy),
        svg_current_color_from_argb(current_color_argb),
    )?;
    Some(raster.data)
}

/// Validates backdrop blur parameters and returns the required RGBA byte count, if blur should run.
pub(super) fn backdrop_blur_byte_len(width_px: i32, height_px: i32, sigma_px: f32) -> Option<usize> {
    if width_px <= 0 || height_px <= 0 || !sigma_px.is_finite() || sigma_px <= 0.05 {
        return None;
    }
    Some(
        (width_px as usize)
            .saturating_mul(height_px as usize)
            .saturating_mul(4),
    )
}

/// Runs mirror-edge premultiplied RGBA Gaussian blur in-place when parameters and buffer size are valid.
pub(super) fn blur_backdrop_mirror_slice(
    slice: &mut [u8],
    width_px: i32,
    height_px: i32,
    sigma_px: f32,
) -> bool {
    let Some(needed) = backdrop_blur_byte_len(width_px, height_px, sigma_px) else {
        return false;
    };
    if slice.len() < needed {
        return false;
    }
    bake_core::paint_effects::blur_premul_rgba_mirror(
        &mut slice[..needed],
        width_px as u32,
        height_px as u32,
        sigma_px,
    );
    true
}

/// Copies a NUL-terminated error message into a caller-provided C buffer, truncating safely.
#[cfg(any(feature = "hermes", test))]
pub(super) unsafe fn write_c_err_buf(
    err_buf: *mut std::ffi::c_char,
    err_cap: usize,
    bytes: &[u8],
) {
    if !err_buf.is_null() && err_cap > 0 {
        let n = bytes.len().min(err_cap.saturating_sub(1));
        std::ptr::copy_nonoverlapping(bytes.as_ptr() as *const std::ffi::c_char, err_buf, n);
        *err_buf.add(n) = 0;
    }
}

#[cfg(feature = "hermes")]
pub(super) fn format_promise_rejection(val: JsiValue) -> String {
    match val {
        JsiValue::String(s) if !s.is_empty() => s,
        other => {
            let s = other.to_lossy_string();
            if s.is_empty() {
                "error".to_owned()
            } else {
                s
            }
        }
    }
}

#[cfg(feature = "hermes")]
pub(super) fn format_jsi_call_error(val: JsiValue, fallback_err: &[u8]) -> String {
    match val {
        JsiValue::String(s) if !s.is_empty() => s,
        _ => String::from_utf8_lossy(fallback_err).into_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_core::doc::{Doc, HostCallbacks};
    use bake_core::style::{GradientSpec, ShadowSpec};
    use bake_core::tags::Tag;
    use std::ffi::CStr;

    fn sample_visual() -> AppliedVisual {
        AppliedVisual {
            bg_argb: 0,
            radius_tl: 0.0,
            radius_tr: 0.0,
            radius_br: 0.0,
            radius_bl: 0.0,
            border_curve: 0,
            border_width: 0.0,
            border_argb: 0,
            opacity: 1.0,
            shadow: ShadowSpec::default(),
            overflow_clip: false,
            z_index: 0,
            gradient: GradientSpec::default(),
            border_style: 0,
            filter_blur: 0.0,
            background_clip: 0,
            border_widths: [0.0; 4],
        }
    }

    #[test]
    fn visual_flags_pack_border_style_clip_and_curve_bits() {
        let mut vis = sample_visual();
        vis.border_style = 0x5A;
        vis.background_clip = 1;
        vis.border_curve = 0b110; // (>> 1) & 3 == 3
        let flags = encode_visual_flags(&vis);
        assert_eq!(flags & 0xFF, 0x5A);
        assert_eq!((flags >> 8) & 1, 1);
        assert_eq!((flags >> 9) & 3, 3);

        vis.background_clip = 0;
        vis.border_curve = 0b010; // (>> 1) & 7 == 1
        let flags2 = encode_visual_flags(&vis);
        assert_eq!(flags2 & 0xFF, 0x5A);
        assert_eq!((flags2 >> 8) & 1, 0);
        assert_eq!((flags2 >> 9) & 7, 1);

        vis.border_curve = 0b1000; // pointer-events: none | box-none -> bit 11
        let flags3 = encode_visual_flags(&vis);
        assert_eq!((flags3 >> 11) & 1, 1);
        assert_eq!((flags3 >> 9) & 3, 0);
    }

    #[test]
    fn detects_non_uniform_positive_border_widths() {
        assert!(!has_non_uniform_border_widths([0.0, 0.0, 0.0, 0.0]));
        assert!(!has_non_uniform_border_widths([2.0, 2.0, 2.0, 2.0]));
        assert!(!has_non_uniform_border_widths([0.0, 4.0, 0.0, 4.0]));
        assert!(has_non_uniform_border_widths([2.0, 8.0, 2.0, 8.0]));
        assert!(has_non_uniform_border_widths([0.0, 1.0, 3.0, 0.0]));
    }

    #[test]
    fn pure_translate_and_batching_gating() {
        let mut tr = Transform2D {
            a: 1.0,
            b: 0.0,
            c: 0.0,
            d: 1.0,
            tx: 12.5,
            ty: -4.0,
        };
        assert!(is_pure_translate(&tr, 50.0, 50.0));
        assert!(!is_pure_translate(&tr, 0.0, 50.0));
        assert!(!is_pure_translate(&tr, 50.0, 100.0));

        tr.a = 1.5;
        assert!(!is_pure_translate(&tr, 50.0, 50.0));

        assert!(should_batch_translation(true, true, false, false));
        assert!(!should_batch_translation(false, true, false, false));
        assert!(!should_batch_translation(true, false, false, false));
        assert!(!should_batch_translation(true, true, true, false));
        assert!(!should_batch_translation(true, true, false, true));
    }

    #[test]
    fn translation_batch_push_and_clear() {
        let mut batch = TranslationBatch::new();
        assert_eq!(batch.len(), 0);
        batch.push(7, 10.0, 20.0);
        batch.push(9, -3.5, 4.25);
        assert_eq!(batch.len(), 2);
        assert_eq!(batch.ids(), &[7, 9]);
        assert_eq!(batch.xy(), &[10.0, 20.0, -3.5, 4.25]);
        batch.clear();
        assert_eq!(batch.len(), 0);
        assert!(batch.xy().is_empty());
    }

    #[test]
    fn scratch_capacity_rounds_up_to_power_of_two_with_floor() {
        assert_eq!(next_scratch_capacity(1, 128), 128);
        assert_eq!(next_scratch_capacity(128, 128), 128);
        assert_eq!(next_scratch_capacity(129, 128), 256);
        assert_eq!(next_scratch_capacity(300, 256), 512);
    }

    #[test]
    fn measured_text_packing_and_max_width_clamping() {
        assert_eq!(normalize_max_width(320.5), 320.5);
        assert_eq!(normalize_max_width(f32::INFINITY), -1.0);
        assert_eq!(normalize_max_width(f32::NAN), -1.0);

        let w: f32 = 142.75;
        let h: f32 = 38.25;
        let packed = ((w.to_bits() as u64) << 32) | (h.to_bits() as u64);
        assert_eq!(unpack_measured_size(packed), (w, h));
    }

    #[test]
    fn utf8_slice_decoding_handles_null_empty_valid_and_invalid() {
        assert_eq!(utf8_slice_to_str(std::ptr::null(), 10), "");
        let valid = "hello bake";
        assert_eq!(utf8_slice_to_str(valid.as_ptr(), 0), "");
        assert_eq!(utf8_slice_to_str(valid.as_ptr(), valid.len()), "hello bake");
        let invalid = [0xFFu8, 0xFE, 0xFD];
        assert_eq!(utf8_slice_to_str(invalid.as_ptr(), invalid.len()), "");
    }

    #[test]
    fn commit_stats_and_hbc_identity_encoding() {
        let stats = CommitStats {
            nodes_visited: 42,
            host_calls: 17,
            layout_ms: 1.5,
            ..CommitStats::default()
        };
        assert_eq!(encode_commit_stats(&stats), [42, 17, 1500]);
        assert_eq!(baked_node_count(0), 0);
        assert_eq!(baked_node_count(1), 0);
        assert_eq!(baked_node_count(15), 14);

        assert_eq!(expected_hbc_identity(None), None);
        assert_eq!(expected_hbc_identity(Some(&[0u8; 19])), None);
        let hbc = [0xABu8; 32];
        assert_eq!(expected_hbc_identity(Some(&hbc)), Some(compute_hbc_identity(&hbc)));
    }

    #[test]
    fn string_and_geometry_normalizers() {
        assert!(is_valid_intrinsic_size(10.0, 20.0));
        assert!(!is_valid_intrinsic_size(0.0, 20.0));
        assert!(!is_valid_intrinsic_size(-1.0, 20.0));
        assert!(!is_valid_intrinsic_size(f32::NAN, 20.0));
        assert!(!is_valid_intrinsic_size(10.0, f32::INFINITY));

        assert_eq!(select_scroll_limit(100.0, 250.0, true), 100.0);
        assert_eq!(select_scroll_limit(100.0, 250.0, false), 250.0);

        assert_eq!(normalize_eval_url(None, "hmr.hbc"), "hmr.hbc");
        assert_eq!(
            normalize_eval_url(Some("chunk.hbc".to_owned()), "hmr.hbc"),
            "chunk.hbc"
        );
        assert_eq!(normalize_patch_error_message(""), "the update failed");
        assert_eq!(normalize_patch_error_message("syntax error"), "syntax error");
        assert_eq!(normalize_locale(None), "en-US");
        assert_eq!(normalize_locale(Some("ko-KR".to_owned())), "ko-KR");

        assert_eq!(normalize_optional_trimmed(None), None);
        assert_eq!(normalize_optional_trimmed(Some("   ".to_owned())), None);
        assert_eq!(
            normalize_optional_trimmed(Some("  settings  ".to_owned())),
            Some("settings".to_owned())
        );
    }

    #[test]
    fn write_c_err_buf_truncates_and_nul_terminates() {
        let mut buf = [0x7Fi8 as std::ffi::c_char; 8];
        unsafe {
            write_c_err_buf(buf.as_mut_ptr(), buf.len(), b"hello world");
            let s = CStr::from_ptr(buf.as_ptr()).to_str().unwrap();
            assert_eq!(s, "hello w");
        }

        let mut tiny = [0x7Fi8 as std::ffi::c_char; 1];
        unsafe {
            write_c_err_buf(tiny.as_mut_ptr(), tiny.len(), b"abc");
            assert_eq!(tiny[0], 0);
        }
    }

    #[test]
    fn find_node_by_key_locates_nested_node_in_real_doc() {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        unsafe {
            let parent = doc.create_node(Tag::Div);
            let child = doc.create_node(Tag::Div);
            doc.insert_node(doc.root, parent, std::ptr::null_mut());
            doc.insert_node(parent, child, std::ptr::null_mut());

            let key = node_key_from_ptr(child);
            assert_eq!(node_key_from_f64(key as f64), key);
            assert_eq!(find_node_by_key(doc.root, key), child);
            assert!(find_node_by_key(doc.root, 0xDEAD_BEEF).is_null());
            assert!(find_node_by_key(std::ptr::null_mut(), key).is_null());
        }
    }

    #[test]
    fn rasterize_svg_viewport_validates_and_renders_rgba() {
        let svg = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="red"/></svg>"#;
        assert!(rasterize_svg_viewport(svg, 0, 10, 10.0, 10.0, 1.0, 0).is_none());
        assert!(rasterize_svg_viewport(svg, 10, -1, 10.0, 10.0, 1.0, 0).is_none());
        assert!(rasterize_svg_viewport("not xml", 10, 10, 10.0, 10.0, 1.0, 0).is_none());

        let rgba = rasterize_svg_viewport(svg, 8, 8, 10.0, 10.0, f32::NAN, 0)
            .expect("valid SVG should rasterize with fallback scale 1.0");
        assert_eq!(rgba.len(), 8 * 8 * 4);
        // Red pixel at center (premultiplied or straight RGBA has R=255, A=255).
        assert_eq!(rgba[0], 255);
        assert_eq!(rgba[3], 255);
    }

    #[test]
    fn rasterize_svg_viewport_applies_inherited_current_color_even_with_light_dark_inline_style() {
        // Inline `style="color:light-dark(...)"` cannot be parsed by bake-svg directly, so the
        // inherited ARGB color resolved by bake-core must seed `Style::initial(current_color)`.
        let svg = r##"<svg viewBox="0 0 10 10" style="color:light-dark(#c64d21, #ff8956)"><rect width="10" height="10" fill="currentColor"/></svg>"##;
        let rgba = rasterize_svg_viewport(svg, 4, 4, 10.0, 10.0, 1.0, 0xFFC6_4D21)
            .expect("SVG with light-dark inline style should rasterize using inherited color");
        assert_eq!(&rgba[0..4], &[0xC6, 0x4D, 0x21, 0xFF]);

        // Descendant elements with their own explicit `color` still override root `currentColor`.
        let nested = r##"<svg viewBox="0 0 10 10"><g color="#00ff00"><rect width="10" height="10" fill="currentColor"/></g></svg>"##;
        let nested_rgba = rasterize_svg_viewport(nested, 4, 4, 10.0, 10.0, 1.0, 0xFFC6_4D21)
            .expect("nested color override should rasterize");
        assert_eq!(&nested_rgba[0..4], &[0x00, 0xFF, 0x00, 0xFF]);

        // Zero ARGB falls back to opaque black.
        let fallback = r##"<svg viewBox="0 0 10 10"><rect width="10" height="10" fill="currentColor"/></svg>"##;
        let black_rgba = rasterize_svg_viewport(fallback, 4, 4, 10.0, 10.0, 1.0, 0)
            .expect("zero current_color_argb should fall back to opaque black");
        assert_eq!(&black_rgba[0..4], &[0x00, 0x00, 0x00, 0xFF]);
    }

    #[test]
    fn rasterize_svg_image_scales_intrinsic_size_without_view_box() {
        let svg = r##"<svg xmlns="http://www.w3.org/2000/svg" width="24" height="16"><rect width="24" height="16" fill="#00897b"/><circle cx="12" cy="8" r="6" fill="#ffffff"/></svg>"##;
        let rgba = rasterize_svg_image(svg, 48, 32, 48.0, 32.0, 0)
            .expect("SVG without viewBox should scale intrinsic 24x16 into 48x32");
        assert_eq!(rgba.len(), 48 * 32 * 4);
        let px = |x: usize, y: usize| &rgba[(y * 48 + x) * 4..(y * 48 + x) * 4 + 4];
        assert_eq!(px(24, 16), &[0xFF, 0xFF, 0xFF, 0xFF]);
        assert_eq!(px(46, 30), &[0x00, 0x89, 0x7B, 0xFF]);
    }

    #[test]
    fn backdrop_blur_mirror_validates_and_blurs_in_place() {
        assert_eq!(backdrop_blur_byte_len(0, 10, 2.0), None);
        assert_eq!(backdrop_blur_byte_len(10, 0, 2.0), None);
        assert_eq!(backdrop_blur_byte_len(10, 10, 0.05), None);
        assert_eq!(backdrop_blur_byte_len(10, 10, f32::NAN), None);
        assert_eq!(backdrop_blur_byte_len(4, 3, 2.0), Some(48));

        let mut short = vec![0u8; 8];
        assert!(!blur_backdrop_mirror_slice(&mut short, 4, 4, 2.0));

        // Single bright pixel in the center of a 5x5 RGBA buffer should spread after blur.
        let mut rgba = vec![0u8; 5 * 5 * 4];
        let center = (2 * 5 + 2) * 4;
        rgba[center] = 255;
        rgba[center + 3] = 255;
        assert!(blur_backdrop_mirror_slice(&mut rgba, 5, 5, 1.5));
        let neighbor = (2 * 5 + 1) * 4;
        assert!(rgba[neighbor] > 0, "blur should spread energy to neighbor");
        assert!(rgba[center] < 255, "blur should attenuate center impulse");
    }

    #[test]
    fn resolve_screen_quad_fails_closed_without_manifest_and_resolves_with_manifest() {
        let fail_closed =
            resolve_screen_quad(None, Some("profile"), None, Some(r#"{"tab":"posts"}"#));
        assert_eq!(fail_closed, [None, None, None, None]);

        let manifest = r#"{
            "defaultScreen": "home",
            "screens": {
                "home": { "file": "frames/home.baked", "format": "baked" },
                "profile": { "file": "frames/profile.baked", "format": "baked", "params": ["tab"] }
            }
        }"#;
        let [screen, frame_rel, group, params_json] = resolve_screen_quad(
            Some(manifest),
            Some("profile"),
            None,
            Some(r#"{"tab":"posts"}"#),
        );
        assert_eq!(screen.as_deref(), Some("profile"));
        assert_eq!(frame_rel.as_deref(), Some("frames/profile.baked"));
        assert!(group.is_none());
        assert_eq!(
            params_json.as_deref(),
            Some(r#"{"search.tab":"posts","tab":"posts"}"#)
        );
    }

    #[cfg(feature = "hermes")]
    #[test]
    fn jsi_error_formatting_falls_back_cleanly() {
        assert_eq!(
            format_promise_rejection(JsiValue::String("boom".to_owned())),
            "boom"
        );
        assert_eq!(
            format_promise_rejection(JsiValue::String(String::new())),
            "error"
        );
        assert_eq!(
            format_jsi_call_error(JsiValue::String("bad arg".to_owned()), b"fallback"),
            "bad arg"
        );
        assert_eq!(
            format_jsi_call_error(JsiValue::Null, b"module call failed"),
            "module call failed"
        );
    }
}
