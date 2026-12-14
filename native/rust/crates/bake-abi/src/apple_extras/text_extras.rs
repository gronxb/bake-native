//! CSS text extras (`font-family`, `font-synthesis`, `text-shadow`) formatting, inheritance, and diffed sync.

use std::collections::HashMap;
use std::ffi::c_void;
use std::os::raw::c_char;

use bake_core::node::Node;
use bake_core::tags::{VIEW_KIND_CONTROL, VIEW_KIND_TEXT};
use bake_css::{CssShadow, Rgba};

use super::cache::CachedTextExtras;
use super::BakeAppleTextExtrasCb;

pub(super) fn rgba_to_argb_u32(c: Rgba) -> u32 {
    let a = (c.a.clamp(0.0, 1.0) * 255.0).round() as u32;
    let r = (c.r.clamp(0.0, 1.0) * 255.0).round() as u32;
    let g = (c.g.clamp(0.0, 1.0) * 255.0).round() as u32;
    let b = (c.b.clamp(0.0, 1.0) * 255.0).round() as u32;
    (a << 24) | (r << 16) | (g << 8) | b
}

pub(super) fn format_text_shadows(shadows: &[CssShadow]) -> String {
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

pub(super) fn encode_font_synthesis(weight: bool, style: bool) -> u8 {
    u8::from(weight) | (u8::from(style) << 1)
}

pub(super) fn is_default_text_extras(
    font_family_csv: &str,
    font_synthesis: u8,
    text_shadow_spec: &str,
) -> bool {
    font_family_csv.is_empty() && font_synthesis == 3 && text_shadow_spec.is_empty()
}

pub(super) unsafe fn inherited_font_families(node: *const Node) -> String {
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

pub(super) unsafe fn inherited_font_synthesis(node: *const Node) -> u8 {
    let mut cur = node;
    while !cur.is_null() {
        let n = &*cur;
        if let Some(cs) = n.css_computed.as_deref() {
            return encode_font_synthesis(cs.font_synthesis_weight, cs.font_synthesis_style);
        }
        cur = n.parent;
    }
    3
}

pub(super) unsafe fn inherited_text_shadows(node: *const Node) -> Vec<CssShadow> {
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

pub(super) unsafe fn sync_text_extras(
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
        is_default_text_extras(&font_family_csv, font_synthesis, &text_shadow_spec);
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_rgba_with_clamping_and_rounding() {
        assert_eq!(rgba_to_argb_u32(Rgba { r: 1.0, g: 0.0, b: 0.0, a: 1.0 }), 0xFFFF_0000);
        assert_eq!(rgba_to_argb_u32(Rgba { r: -0.5, g: 2.0, b: 0.0, a: 0.5 }), 0x8000_FF00);
        assert_eq!(rgba_to_argb_u32(Rgba { r: 0.0, g: 0.0, b: 0.0, a: 0.0 }), 0x0000_0000);
    }

    #[test]
    fn formats_empty_and_multiple_text_shadows_with_argb() {
        assert_eq!(format_text_shadows(&[]), "");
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
    fn encodes_font_synthesis_and_checks_defaults() {
        assert_eq!(encode_font_synthesis(false, false), 0);
        assert_eq!(encode_font_synthesis(true, false), 1);
        assert_eq!(encode_font_synthesis(false, true), 2);
        assert_eq!(encode_font_synthesis(true, true), 3);

        assert!(is_default_text_extras("", 3, ""));
        assert!(!is_default_text_extras("Inter", 3, ""));
        assert!(!is_default_text_extras("", 1, ""));
        assert!(!is_default_text_extras("", 3, "1.000,1.000,0.000,4278190080"));
    }
}
