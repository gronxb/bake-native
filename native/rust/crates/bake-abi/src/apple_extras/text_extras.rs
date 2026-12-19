//! CSS text extras (`font-family`, `font-synthesis`, `text-shadow`, `font-variant-numeric`,
//! `text-underline-offset`, and `::placeholder` color) formatting, inheritance, and diffed sync.

use std::collections::HashMap;
use std::ffi::c_void;
use std::os::raw::c_char;

use bake_core::node::Node;
use bake_core::tags::{VIEW_KIND_CONTROL, VIEW_KIND_INPUT, VIEW_KIND_TEXT, VIEW_KIND_TEXTAREA};
use bake_core::text_extras as core_text_extras;
use bake_css::{CssShadow, Rgba};

use super::BakeAppleTextExtrasCb;
use super::cache::CachedTextExtras;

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

pub(super) fn encode_underline_offset_bits(offset: Option<f32>) -> Option<u32> {
    offset.filter(|v| v.is_finite()).map(|v| {
        if v == 0.0 {
            0.0f32.to_bits()
        } else {
            v.to_bits()
        }
    })
}

pub(super) fn is_default_text_extras(
    font_family_csv: &str,
    font_synthesis: u8,
    text_shadow_spec: &str,
    font_variant_numeric: u8,
    underline_offset_bits: Option<u32>,
    placeholder_color_argb: Option<u32>,
) -> bool {
    font_family_csv.is_empty()
        && font_synthesis == 3
        && text_shadow_spec.is_empty()
        && font_variant_numeric == 0
        && underline_offset_bits.is_none()
        && placeholder_color_argb.is_none()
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
    let is_text_view = vk == VIEW_KIND_TEXT || vk == VIEW_KIND_CONTROL;
    let is_input_view = vk == VIEW_KIND_INPUT || vk == VIEW_KIND_TEXTAREA;
    if !is_text_view && !is_input_view {
        return;
    }
    let view_key = n.view as usize;
    let (
        font_family_csv,
        font_synthesis,
        text_shadow_spec,
        font_variant_numeric,
        underline_offset_bits,
        placeholder_color_argb,
    ) = if is_input_view {
        (
            String::new(),
            3u8,
            String::new(),
            core_text_extras::inherited_font_variant_numeric(node),
            None,
            core_text_extras::placeholder_color_argb(node),
        )
    } else {
        let shadows = inherited_text_shadows(node);
        (
            inherited_font_families(node),
            inherited_font_synthesis(node),
            format_text_shadows(&shadows),
            core_text_extras::inherited_font_variant_numeric(node),
            encode_underline_offset_bits(core_text_extras::inherited_underline_offset(node)),
            None,
        )
    };

    let is_default = is_default_text_extras(
        &font_family_csv,
        font_synthesis,
        &text_shadow_spec,
        font_variant_numeric,
        underline_offset_bits,
        placeholder_color_argb,
    );
    let next = CachedTextExtras {
        font_family_csv,
        font_synthesis,
        text_shadow_spec,
        font_variant_numeric,
        underline_offset_bits,
        placeholder_color_argb,
    };
    match cache.get(&view_key) {
        Some(prev) if *prev == next => return,
        None if is_default => return,
        _ => {}
    }

    let underline_offset_px = next
        .underline_offset_bits
        .map(f32::from_bits)
        .unwrap_or(f32::NAN);
    let (ph_argb, has_ph) = match next.placeholder_color_argb {
        Some(argb) => (argb, 1u8),
        None => (0u32, 0u8),
    };

    cb(
        ctx,
        n.view,
        next.font_family_csv.as_ptr() as *const c_char,
        next.font_family_csv.len(),
        next.font_synthesis,
        next.text_shadow_spec.as_ptr() as *const c_char,
        next.text_shadow_spec.len(),
        next.font_variant_numeric,
        underline_offset_px,
        ph_argb,
        has_ph,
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
        assert_eq!(
            rgba_to_argb_u32(Rgba {
                r: 1.0,
                g: 0.0,
                b: 0.0,
                a: 1.0
            }),
            0xFFFF_0000
        );
        assert_eq!(
            rgba_to_argb_u32(Rgba {
                r: -0.5,
                g: 2.0,
                b: 0.0,
                a: 0.5
            }),
            0x8000_FF00
        );
        assert_eq!(
            rgba_to_argb_u32(Rgba {
                r: 0.0,
                g: 0.0,
                b: 0.0,
                a: 0.0
            }),
            0x0000_0000
        );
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
                color: Rgba {
                    r: 1.0,
                    g: 0.0,
                    b: 0.0,
                    a: 0.5,
                },
            },
            CssShadow {
                inset: false,
                x: -1.0,
                y: 0.0,
                blur: 0.0,
                spread: 0.0,
                color: Rgba {
                    r: 0.0,
                    g: 0.0,
                    b: 1.0,
                    a: 1.0,
                },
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

        assert!(is_default_text_extras("", 3, "", 0, None, None));
        assert!(!is_default_text_extras("Inter", 3, "", 0, None, None));
        assert!(!is_default_text_extras("", 1, "", 0, None, None));
        assert!(!is_default_text_extras(
            "",
            3,
            "1.000,1.000,0.000,4278190080",
            0,
            None,
            None
        ));
        assert!(!is_default_text_extras("", 3, "", 1 << 3, None, None));
        assert!(!is_default_text_extras(
            "",
            3,
            "",
            0,
            Some(4.0f32.to_bits()),
            None
        ));
        assert!(!is_default_text_extras(
            "",
            3,
            "",
            0,
            None,
            Some(0xFF88_8888)
        ));

        assert_eq!(encode_underline_offset_bits(None), None);
        assert_eq!(encode_underline_offset_bits(Some(f32::NAN)), None);
        assert_eq!(encode_underline_offset_bits(Some(f32::INFINITY)), None);
        assert_eq!(
            encode_underline_offset_bits(Some(-0.0)),
            encode_underline_offset_bits(Some(0.0))
        );
        assert_eq!(
            encode_underline_offset_bits(Some(4.0)),
            Some(4.0f32.to_bits())
        );
    }

    #[test]
    fn sync_forwards_inherited_and_direct_font_variant_numeric_for_input_and_textarea() {
        use bake_core::doc::NativeDoc;
        use bake_core::tags::Tag;
        use bake_host::CHostVTable;

        unsafe extern "C" fn create_view(
            _ctx: *mut c_void,
            _kind: bake_host::HostNodeKind,
            _custom: u32,
        ) -> *mut c_void {
            Box::into_raw(Box::new(0u8)) as *mut c_void
        }
        unsafe extern "C" fn release_view(_ctx: *mut c_void, view: *mut c_void) {
            if !view.is_null() {
                drop(Box::from_raw(view as *mut u8));
            }
        }

        #[derive(Default)]
        struct Seen {
            events: Vec<(usize, u8, Option<u32>)>,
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
            _ul_offset: f32,
            ph_argb: u32,
            has_ph: u8,
        ) {
            let seen = &mut *(ctx as *mut Seen);
            let ph = if has_ph != 0 { Some(ph_argb) } else { None };
            seen.events.push((view as usize, fvn, ph));
        }

        let mut host = CHostVTable::default();
        host.create_view = Some(create_view);
        host.release_view = Some(release_view);
        let root_sentinel = Box::into_raw(Box::new(0u8)) as *mut c_void;
        let mut doc = NativeDoc::new_with_host(host, root_sentinel);
        unsafe {
            doc.load_stylesheet(
                ".wrap { font-variant-numeric: tabular-nums; } \
                 .wrap.reset { font-variant-numeric: normal; } \
                 input.slashed { font-variant-numeric: tabular-nums slashed-zero; } \
                 input.slashed::placeholder { color: #336699; }",
            );
            let wrap = doc.create_node(Tag::View);
            doc.set_class_list(wrap, "wrap");
            doc.insert_node(doc.root, wrap, std::ptr::null_mut());

            let inp = doc.create_node(Tag::Input);
            doc.set_class_list(inp, "slashed");
            doc.insert_node(wrap, inp, std::ptr::null_mut());

            // Textarea inherits `tabular-nums` from `.wrap` without any placeholder color.
            let ta = doc.create_node(Tag::Textarea);
            doc.insert_node(wrap, ta, std::ptr::null_mut());

            doc.commit(390.0, 844.0);

            let mut cache: HashMap<usize, CachedTextExtras> = HashMap::new();
            let mut seen = Seen::default();
            let ctx = (&mut seen as *mut Seen) as *mut c_void;

            sync_text_extras(&mut cache, ctx, inp, Some(on_text));
            sync_text_extras(&mut cache, ctx, ta, Some(on_text));

            let inp_view = (*inp).view as usize;
            let ta_view = (*ta).view as usize;
            assert_eq!(
                seen.events,
                vec![
                    (inp_view, (1 << 3) | (1 << 4), Some(0xFF33_6699)),
                    (ta_view, 1 << 3, None),
                ]
            );
            assert_eq!(cache.len(), 2);

            // Second sync without changes hits diffed cache.
            sync_text_extras(&mut cache, ctx, inp, Some(on_text));
            sync_text_extras(&mut cache, ctx, ta, Some(on_text));
            assert_eq!(seen.events.len(), 2);

            // Resetting back to default emits reset callbacks and removes entries from cache.
            doc.set_class_list(wrap, "wrap reset");
            doc.set_class_list(inp, "");
            doc.commit(390.0, 844.0);
            sync_text_extras(&mut cache, ctx, inp, Some(on_text));
            sync_text_extras(&mut cache, ctx, ta, Some(on_text));
            assert_eq!(seen.events[2..], [(inp_view, 0, None), (ta_view, 0, None)]);
            assert!(cache.is_empty());

            drop(doc);
            drop(Box::from_raw(root_sentinel as *mut u8));
        }
    }
}
