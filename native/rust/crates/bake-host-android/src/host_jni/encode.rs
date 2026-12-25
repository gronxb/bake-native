//! Pure, JVM-independent encoding, validation, SVG, and screen helpers
//! shared by the Android JNI host bridge.

use bake_core::baked::compute_hbc_identity;
use bake_core::doc::CommitStats;
use bake_core::node::Node;
use bake_core::style::AppliedBgImageSpec;

#[cfg(feature = "hermes")]
use bake_jsi::JsiValue;

pub(super) const NODE_KEY_MASK: u64 = 0x0000_FFFF_FFFF_FFFF;

#[cfg(feature = "hermes")]
pub(super) const MAX_JSI_CONVERSION_DEPTH: u32 = 32;

/// Clamps non-finite text measurement max-width to `-1.0` for `BakeViewHost.measureText`.
pub(crate) fn normalize_max_width(max_w: f32) -> f32 {
    if max_w.is_finite() { max_w } else { -1.0 }
}

/// Unpacks `(width, height)` f32 bit patterns packed into a `jlong` by `BakeViewHost.measureText`.
pub(crate) fn unpack_measured_size(packed: u64) -> (f32, f32) {
    (
        f32::from_bits((packed >> 32) as u32),
        f32::from_bits((packed & 0xFFFF_FFFF) as u32),
    )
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
    hbc_bytes
        .filter(|b| b.len() >= 20)
        .map(compute_hbc_identity)
}

/// The `jlong` Kotlin keeps for a native pointer. Going through `usize` zero-extends, so an address
/// above 2 GB in a 32-bit process does not become a negative handle.
pub(super) fn handle_from_ptr<T>(ptr: *const T) -> jni::sys::jlong {
    ptr as usize as jni::sys::jlong
}

pub(super) fn node_key_from_ptr(node: *const Node) -> u64 {
    (node as usize as u64) & NODE_KEY_MASK
}

#[cfg(any(feature = "hermes", test))]
pub(super) fn node_key_from_f64(node_key: f64) -> u64 {
    (node_key as u64) & NODE_KEY_MASK
}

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
/// `[screen, frame_rel_path, group, params_json]`, and the app's language.
pub(super) fn resolve_screen_quad(
    manifest: Option<&str>,
    explicit: Option<&str>,
    saved_group: Option<&str>,
    explicit_params_json: Option<&str>,
    languages: bake_core::locale::Languages<'_>,
) -> ([Option<String>; 4], bake_core::locale::AppLocale) {
    let raw_query = explicit_params_json
        .map(bake_core::screen::parse_screen_params_json)
        .unwrap_or_default();
    let resolved = bake_core::screen::resolve_screen(explicit, saved_group, manifest, languages);
    let merged = bake_core::screen::build_frame_params(&resolved, &raw_query);
    let resolved_params_json = if merged.is_empty() {
        None
    } else {
        Some(bake_core::screen::params_to_json(&merged))
    };
    let quad = [
        resolved.screen,
        resolved.frame_rel_path,
        resolved.group,
        resolved_params_json,
    ];
    (quad, resolved.locale)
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

/// Copies a NUL-terminated error message into a caller-provided C buffer, truncating safely.
#[cfg(any(feature = "hermes", test))]
pub(super) unsafe fn write_c_err_buf(err_buf: *mut std::ffi::c_char, err_cap: usize, bytes: &[u8]) {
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
            if s.is_empty() { "error".to_owned() } else { s }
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
    use crate::batch::{AndroidHostBridge, AndroidViewId, RecordingAndroidSink};
    use bake_core::doc::Doc;
    use bake_core::locale::Languages;

    use bake_core::tags::Tag;
    use std::ffi::CStr;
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
        assert_eq!(
            expected_hbc_identity(Some(&hbc)),
            Some(compute_hbc_identity(&hbc))
        );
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
        assert_eq!(
            normalize_patch_error_message("syntax error"),
            "syntax error"
        );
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
        let mut doc = Doc::new_with_host(
            AndroidHostBridge::new(RecordingAndroidSink::default()),
            AndroidViewId::ROOT,
        );
        unsafe {
            let parent = doc.create_node(Tag::View);
            let child = doc.create_node(Tag::View);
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
    fn addresses_above_2_gb_survive_handles_and_node_keys() {
        for address in [0x7FFF_FFF0usize, 0x8000_0000, 0xFFFF_FFF0] {
            let node = address as *const Node;
            let handle = handle_from_ptr(node);
            assert_eq!(handle, address as i64);
            assert!(handle > 0);
            assert_eq!(handle as usize as *const Node, node);

            let key = node_key_from_ptr(node);
            assert_eq!(key, address as u64);
            assert_eq!(node_key_from_f64(key as f64), key);
            assert_eq!(handle as u64 & NODE_KEY_MASK, key);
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
    fn resolve_screen_quad_fails_closed_without_manifest_and_resolves_with_manifest() {
        let (fail_closed, _) = resolve_screen_quad(
            None,
            Some("profile"),
            None,
            Some(r#"{"tab":"posts"}"#),
            Languages::default(),
        );
        assert_eq!(fail_closed, [None, None, None, None]);

        let manifest = r#"{
            "defaultScreen": "home",
            "screens": {
                "home": { "file": "frames/home.baked", "format": "baked" },
                "profile": { "file": "frames/profile.baked", "format": "baked", "params": ["tab"] }
            }
        }"#;
        let ([screen, frame_rel, group, params_json], locale) = resolve_screen_quad(
            Some(manifest),
            Some("profile"),
            None,
            Some(r#"{"tab":"posts"}"#),
            Languages::default(),
        );
        assert_eq!(locale.tag, "en");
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
