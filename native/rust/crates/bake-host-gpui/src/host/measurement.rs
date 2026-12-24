//! The retained host owns the font context read by core's measurement hooks.
#![allow(unsafe_op_in_unsafe_fn)]
use super::text::{estimate_text_width, wrap_text_lines, wrap_text_lines_styled};
use bake_core::doc::DocHooks;
use std::cell::RefCell;
use std::ffi::c_void;
use std::rc::Rc;
use std::sync::Arc;

use gpui::{Font, FontFeatures, FontStyle, SharedString, TextRun, WindowTextSystem, px};

use super::handle::SharedHostState;

pub(crate) struct DesktopFonts {
    text_system: Option<Arc<WindowTextSystem>>,
    default_font_family: Option<SharedString>,
    app_fonts: Rc<RefCell<crate::fonts::AppFontRegistry>>,
}

impl DesktopFonts {
    // Only defer the default face to GPUI when a window can actually measure it.
    // A headless host still has the bundled face in its font registry.
    fn window_font(&self) -> Option<&str> {
        self.text_system.as_ref()?;
        self.default_font_family.as_ref().map(|s| s.as_ref())
    }

    pub(super) fn install(
        state: &SharedHostState,
        host: &mut crate::native_host::GpuiNativeHost,
    ) -> DocHooks {
        let fonts = host.set_measurement(Self {
            text_system: state.text_system.clone(),
            default_font_family: state.default_font_family.clone(),
            app_fonts: state.app_fonts.clone(),
        });
        DocHooks {
            ctx: fonts.as_ptr().cast(),
            measure_text: Some(gpui_measure_text),
            font_metrics: Some(gpui_font_metrics),
            ..Default::default()
        }
    }
}

pub(super) unsafe extern "C" fn gpui_font_metrics(
    ctx: *mut c_void,
    font_size: f32,
    weight: u16,
    out_ascent: *mut f32,
    out_descent: *mut f32,
    out_normal_line_height: *mut f32,
) -> u8 {
    let st = if ctx.is_null() {
        None
    } else {
        Some(&*(ctx as *const DesktopFonts))
    };
    let family = st
        .and_then(|s| s.default_font_family.as_ref())
        .map(|f| f.as_ref());
    let metrics = crate::text_measure::font_metrics(family, font_size, weight).or_else(|| {
        let ts = st.and_then(|s| s.text_system.as_ref())?;
        Some(gpui_line_metrics(ts, &gpui_measure_font(st, weight), font_size))
    });
    match metrics {
        Some((a, d, n)) => {
            *out_ascent = a;
            *out_descent = d;
            *out_normal_line_height = n;
            1
        }
        None => 0,
    }
}

pub(super) unsafe fn gpui_styled_font_metrics(
    ctx: *mut c_void,
    families: &[String],
    font_size: f32,
    weight: u16,
    italic: bool,
) -> Option<bake_core::doc::HostFontMetrics> {
    if ctx.is_null() {
        return None;
    }
    let st = &*(ctx as *const DesktopFonts);
    let default_font = st.window_font();
    let mut reg = st.app_fonts.borrow_mut();
    let use_bake_text_win = cfg!(target_os = "windows") && bake_text::TextSystem::installed().is_some();
    if !use_bake_text_win && !reg.should_use_custom_faces(families, default_font, None, false) {
        let ts = st.text_system.as_ref()?;
        let font = named_gpui_font(&reg, ts, families, weight, italic)?;
        let (ascent, descent, normal_line_height) = gpui_line_metrics(ts, &font, font_size);
        return Some(bake_core::doc::HostFontMetrics {
            ascent,
            descent,
            normal_line_height,
            avg_char_width: 0.0,
            max_char_width: 0.0,
        });
    }
    let (ascent, descent, normal_line_height) =
        reg.line_metrics(families, default_font, font_size, weight, italic)?;
    let (avg_char_width, max_char_width) = reg
        .char_width_metrics(families, default_font, font_size, weight, italic)
        .unwrap_or((0.0, 0.0));
    Some(bake_core::doc::HostFontMetrics {
        ascent,
        descent,
        normal_line_height,
        avg_char_width,
        max_char_width,
    })
}

#[allow(clippy::too_many_arguments)]
pub(super) unsafe fn gpui_styled_measure_text(
    ctx: *mut c_void,
    families: &[String],
    text: &str,
    font_size: f32,
    weight: u16,
    italic: bool,
    max_lines: u8,
    max_w: f32,
    word_break: u8,
    font_variant_numeric: u8,
) -> Option<(f32, f32)> {
    if ctx.is_null() {
        return None;
    }
    let st = &*(ctx as *const DesktopFonts);
    let default_font = st.window_font();
    let mut reg = st.app_fonts.borrow_mut();
    let use_bake_text_win = cfg!(target_os = "windows") && bake_text::TextSystem::installed().is_some();
    if !use_bake_text_win && !reg.should_use_custom_faces(families, default_font, Some(text), false) {
        let ts = st.text_system.as_ref()?;
        let named = named_gpui_font(&reg, ts, families, weight, italic);
        drop(reg);
        // The unstyled measure knows neither the family nor the slant.
        if named.is_none() && !italic && font_variant_numeric == 0 && word_break == 0 {
            return None;
        }
        let mut font = named.unwrap_or_else(|| gpui_measure_font(Some(st), weight));
        font.style = if italic {
            FontStyle::Italic
        } else {
            FontStyle::Normal
        };
        font.features = crate::fonts::font_variant_numeric_to_gpui_features(font_variant_numeric);
        return Some(gpui_measure_wrapped_with_text_system(
            ts, &font, text, font_size, max_lines, max_w, word_break,
        ));
    }
    reg.measure_wrapped(
        text,
        families,
        default_font,
        font_size,
        weight,
        italic,
        max_lines,
        max_w,
        word_break,
        font_variant_numeric,
    )
}

fn gpui_measure_wrapped_with_text_system(
    ts: &WindowTextSystem,
    font: &Font,
    text: &str,
    font_size: f32,
    max_lines: u8,
    max_w: f32,
    word_break: u8,
) -> (f32, f32) {
    let (_, _, line_h) = gpui_line_metrics(ts, font, font_size);
    if text.is_empty() {
        return (0.0, line_h);
    }
    let measure_run = |s: &str| -> f32 {
        if s.is_empty() {
            return 0.0;
        }
        let run = TextRun {
            len: s.len(),
            font: font.clone(),
            color: gpui::black(),
            background_color: None,
            underline: None,
            strikethrough: None,
        };
        f32::from(
            ts.shape_line(SharedString::from(s.to_owned()), px(font_size), &[run], None)
                .width,
        )
    };
    let lines = wrap_text_lines_styled(
        text,
        max_w,
        max_lines,
        true,
        false,
        false,
        word_break,
        measure_run,
    );
    let has_max_w = max_w.is_finite() && max_w > 0.0;
    let w = if lines.len() > 1 && has_max_w {
        max_w
    } else {
        let mut widest = 0.0f32;
        for (l, has_ell) in &lines {
            let mut lw = measure_run(l);
            if *has_ell {
                lw += measure_run("…");
            }
            widest = widest.max(lw);
        }
        if has_max_w { widest.min(max_w) } else { widest }
    };
    (w, (lines.len().max(1) as f32) * line_h)
}

/// The font GPUI draws the list with when it is not the default one: only on Windows without
/// DirectWrite, as macOS draws such a list itself.
fn named_gpui_font(
    reg: &crate::fonts::AppFontRegistry,
    ts: &WindowTextSystem,
    families: &[String],
    weight: u16,
    italic: bool,
) -> Option<Font> {
    if cfg!(target_os = "macos") {
        return None;
    }
    let family = reg.gpui_family(families, ts)?;
    Some(Font {
        weight: reg.gpui_weight(family.as_ref(), weight, italic),
        family,
        features: FontFeatures::default(),
        fallbacks: None,
        style: if italic { FontStyle::Italic } else { FontStyle::Normal },
    })
}

fn gpui_measure_font(st: Option<&DesktopFonts>, weight: u16) -> Font {
    let family = st
        .and_then(|s| s.default_font_family.clone())
        .unwrap_or_else(|| SharedString::from(".SystemUIFont"));
    let resolved_weight = match st {
        Some(s) => s.app_fonts.borrow().gpui_weight(family.as_ref(), weight, false),
        None => crate::element::font_weight_for_gpui_family(weight, family.as_ref()),
    };
    Font {
        family,
        features: FontFeatures::default(),
        fallbacks: None,
        weight: resolved_weight,
        style: FontStyle::Normal,
    }
}

fn gpui_line_metrics(ts: &WindowTextSystem, font: &Font, font_size: f32) -> (f32, f32, f32) {
    let font_id = ts.resolve_font(font);
    let scale = bake_text::TextSystem::device_scale();
    let round = |v: f32| bake_text::round_device(f64::from(v.abs()), scale) as f32;
    let ascent = round(ts.ascent(font_id, px(font_size)).into());
    let descent = round(ts.descent(font_id, px(font_size)).into());
    (ascent, descent, (ascent + descent).max(1.0))
}

pub(super) unsafe extern "C" fn gpui_measure_text(
    ctx: *mut c_void,
    utf8: *const u8,
    len: usize,
    font_size: f32,
    weight: u16,
    max_lines: u8,
    max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    let text = if utf8.is_null() || len == 0 {
        ""
    } else {
        std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap_or("")
    };
    let st = if ctx.is_null() {
        None
    } else {
        Some(&*(ctx as *const DesktopFonts))
    };

    let size = DesktopFonts::measure(st, text, font_size, weight, max_lines, max_w);
    *out_w = size.width;
    *out_h = size.height;
}

impl DesktopFonts {
    pub(crate) fn measure(
        st: Option<&Self>,
        text: &str,
        font_size: f32,
        weight: u16,
        max_lines: u8,
        max_w: f32,
    ) -> bake_host::Size {
        use bake_host::Size;
        let family = st
            .and_then(|s| s.default_font_family.as_ref())
            .map(|f| f.as_ref());
        if let Some((w, h)) = crate::text_measure::measure(text, family, font_size, weight, max_lines, max_w)
        {
            return Size::new(w, h);
        }

        if let Some(ts) = st.and_then(|s| s.text_system.as_ref()) {
            let font = gpui_measure_font(st, weight);
            let (_, _, line_h) = gpui_line_metrics(ts, &font, font_size);
            if text.is_empty() {
                return Size::new(0., line_h);
            }
            let measure_run = |s: &str| -> f32 {
                if s.is_empty() {
                    return 0.0;
                }
                let run = TextRun {
                    len: s.len(),
                    font: font.clone(),
                    color: gpui::black(),
                    background_color: None,
                    underline: None,
                    strikethrough: None,
                };
                f32::from(
                    ts.shape_line(SharedString::from(s.to_owned()), px(font_size), &[run], None)
                        .width,
                )
            };
            let lines = wrap_text_lines(text, max_w, max_lines, true, measure_run);
            let has_max_w = max_w.is_finite() && max_w > 0.0;
            let w = if lines.len() > 1 && has_max_w {
                max_w
            } else {
                let mut widest = 0.0f32;
                for l in &lines {
                    widest = widest.max(measure_run(l));
                }
                if has_max_w { widest.min(max_w) } else { widest }
            };
            return Size::new(w, lines.len().max(1) as f32 * line_h);
        }

        let line_h = (font_size * 1.25).ceil().max(1.0);
        if text.is_empty() {
            return Size::new(0., line_h);
        }
        let lines = wrap_text_lines(text, max_w, max_lines, true, |s| {
            estimate_text_width(s, font_size, weight)
        });
        let mut widest = 0.0f32;
        for l in &lines {
            widest = widest.max(estimate_text_width(l, font_size, weight));
        }
        let capped_w = if max_w.is_finite() && max_w > 0.0 {
            widest.min(max_w)
        } else {
            widest
        };
        Size::new(capped_w.ceil(), lines.len().max(1) as f32 * line_h)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::native_host::GpuiNativeHost;

    #[cfg(target_os = "macos")]
    #[test]
    fn headless_default_face_matches_chromium_wrapped_span() {
        use bake_core::tags::Tag;
        let mut host = crate::host::BakeDesktopHost::new(390., 844., 1.);
        let fonts = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/e2e/parity5/fonts");
        let css = r#"font-family: "Bake Parity Sans"; src: url("BakeParitySans-Regular.ttf"); font-weight: 1 1000;"#;
        *host.app_fonts().borrow_mut() = crate::fonts::AppFontRegistry::from_manifest_css(&[css.into()], &fonts);
        host.set_default_font_family(Some("Bake Parity Sans".into()));
        let doc = &mut host.doc;
        unsafe {
            doc.load_stylesheet("bake-text { font-family: 'Bake Parity Sans'; white-space: pre-wrap }
                .outer { width: 148px; font-size: 16px; line-height: 26px } .bold { font-weight: 700 }");
            let outer = doc.create_node(Tag::Text);
            doc.set_class_list(outer, "outer");
            doc.insert_node(doc.root, outer, std::ptr::null_mut());
            for text in ["Hello ", "a long bold phrase", " world"] {
                let n = doc.create_node(Tag::Text);
                if text.starts_with('a') { doc.set_class_list(n, "bold"); }
                doc.set_text(n, text);
                doc.insert_node(outer, n, std::ptr::null_mut());
            }
            doc.commit(390., 844.);
            let span = *(*outer).children.as_ptr().add(1);
            let rect = (*span).applied.frame.unwrap();
            // Chromium getBoundingClientRect relative to the paragraph on rn-parity-suite.
            for (v, expected) in [rect.x, rect.y, rect.w, rect.h].into_iter().zip([0., 1., 129.765625, 50.]) {
                assert!((v - expected).abs() <= 0.5, "{rect:?}");
            }
        }
    }

    #[test]
    fn existing_document_hooks_see_refreshed_fonts() {
        let mut state = SharedHostState::default();
        let mut host = GpuiNativeHost::new();
        let hooks = DesktopFonts::install(&state, &mut host);
        state.default_font_family = Some(SharedString::from("Updated"));
        let updated = DesktopFonts::install(&state, &mut host);
        assert_eq!(hooks.ctx, updated.ctx);
        // SAFETY: the host still owns the context and no update is in progress.
        let fonts = unsafe { &*hooks.ctx.cast::<DesktopFonts>() };
        assert_eq!(fonts.default_font_family, state.default_font_family);
    }
}
