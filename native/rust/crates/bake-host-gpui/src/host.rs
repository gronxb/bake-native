//! Unified GPUI Desktop Host controller (`BakeDesktopHost`).
//! Owns `bake-core::Doc`, `bake-jsi::BakeRuntime` (Hermes), virtualized list controllers,
//! timers/rAF queues, image natural-size sync + `load`/`error` dispatch, and built-in desktop modules.
//! Works identically on macOS and Windows and can be driven both by a real GPUI window AND
//! headlessly by `bake-gpui-check` / unit tests.

#![allow(unsafe_op_in_unsafe_fn)]

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::ffi::{c_char, c_int, c_void, CStr, CString};
use std::ops::Range;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use bake_core::baked::{compute_hbc_identity, load_baked_with_params, BakedError};
use bake_core::controls::ControlKind;
use bake_core::doc::{CommitStats, Doc, HostCallbacks};
use bake_core::events::bounding_client_rect;
use bake_core::node::{mark_dirty, Node, DIRTY_A11Y, DIRTY_CONTROL};
use bake_core::style::Frame;
use bake_core::style_keys::{
    HANDLER_LOAD, HANDLER_POINTER, HANDLER_PRESS, HANDLER_TOUCH_ACTION_NONE,
    HANDLER_TOUCH_ACTION_PAN_X, HANDLER_TOUCH_ACTION_PAN_Y, HANDLER_WHEEL,
};
use bake_core::tags::{Tag, VIEW_KIND_IMAGE, VIEW_KIND_LIST, VIEW_KIND_SCROLL};
use bake_jsi::{BakeJsiValueRaw, BakeRuntime, JsiEnvC, JsiValue};
use gpui::{
    CursorStyle, Font, FontFeatures, FontStyle, FontWeight, SharedString, TextRun,
    WindowTextSystem, px,
};

use crate::a11y::{build_desktop_a11y_tree, A11yAnnouncement, A11yLiveTracker, DesktopA11yNode};
use crate::dev_client::{console_level_name, DevClient, HostFrame, ServerFrame};
use crate::image_picker::ImagePicker;
use crate::modules::guard_module_call;
use crate::images::{
    bundle_image_sizes, decode_media_from_bytes, fetch_and_decode_media, is_remote_url, load_source_bytes_ex,
    MediaCacheEntry, SharedMediaCache,
};
use crate::platform::{
    invoke_builtin_module, platform_os_name, read_os_clipboard, write_os_clipboard,
};
use crate::scene::{
    build_modal_overlay_scene, build_scene_frame, build_scene_frame_split, collect_chrome_from_doc,
    compute_sheet_bounds, find_open_sheet_node, SceneFrame,
};
use crate::text_edit::{
    clamp_char_boundary, utf16_range_to_utf8, utf8_range_to_utf16, utf8_to_utf16_offset,
    word_range_at, TextEditState,
};
use crate::virtual_list::{GpuiVirtualListState, SlotEvent};

/// Estimate proportional horizontal advance of a UTF-8 string at `font_size` & `weight`
/// for fast Taffy layout measurement when a GPU text system is not directly invoked.
pub fn estimate_text_width(text: &str, font_size: f32, weight: u16) -> f32 {
    let bold_mul = if weight >= 600 { 1.07 } else { 1.02 };
    let mut w = 0.0f32;
    for ch in text.chars() {
        let factor = match ch {
            ' ' | '\t' => 0.30,
            'i' | 'l' | 'I' | '!' | '|' | '.' | ',' | ':' | ';' | '\'' | '`' => 0.32,
            'f' | 'j' | 'r' | 't' | '(' | ')' | '[' | ']' | '-' => 0.40,
            'm' | 'w' | 'M' | 'W' | '@' | '%' => 0.86,
            'A'..='Z' => 0.72,
            c if c as u32 >= 0x2E80 => 1.02, // CJK / full-width glyphs
            _ => 0.60,
        };
        w += font_size * factor * bold_mul;
    }
    if w > 0.0 { w + 2.0 } else { 0.0 }
}

/// Wrap `text` into visual lines: explicit newlines, then lines no wider than `max_w`, at most
/// `max_lines` of them (0: no limit). Shared between Taffy layout measurement and GPUI text painting
/// so geometry always matches.
///
/// A line starts only at a CSS soft wrap opportunity, by bake-text's rule (the one `TextLayout`
/// uses on the other hosts: after spaces, inside hyphenated words, around CJK); spaces at the end of
/// a line hang. A word wider than the line breaks between characters.
///
/// `ellipsis`: the core asked for one (`text-overflow: ellipsis` or a line clamp), so the last kept
/// line ends in `…`. Otherwise nothing is added: with one line (`white-space: nowrap`) the text is
/// not wrapped at all and its box clips it, as Chromium does.
/// Wrap `text` into lines and return `(line_text, has_ellipsis)` pairs.
///
/// `ellipsis`: the core asked for one (`text-overflow: ellipsis` or a line clamp), so a truncated
/// last line signals `has_ellipsis = true` without concatenating `…` onto the Latin text run —
/// letting the painter shape `…` independently as script Common (matching Blink's
/// `LineTruncator::SetupEllipsis`, so CJK fonts like Noto Sans KR keep their default glyph rather
/// than Latin `locl`).
/// `preserve_spaces`: true under `white-space: pre | pre-wrap`, keeping trailing spaces on a
/// clamped line before the ellipsis when they fit within `max_w - measure("…")`.
pub fn wrap_text_lines_ex<F>(
    text: &str,
    max_w: f32,
    max_lines: u8,
    ellipsis: bool,
    preserve_spaces: bool,
    measure: F,
) -> Vec<(String, bool)>
where
    F: Fn(&str) -> f32,
{
    wrap_text_lines_styled(text, max_w, max_lines, ellipsis, preserve_spaces, false, 0, measure)
}

/// Full text wrapper honoring `white-space: nowrap` character-level ellipsis truncation and CSS
/// `word-break` (`0 = normal`, `1 = break-all`, `2 = keep-all`).
pub fn wrap_text_lines_styled<F>(
    text: &str,
    max_w: f32,
    max_lines: u8,
    ellipsis: bool,
    preserve_spaces: bool,
    nowrap: bool,
    word_break: u8,
    mut measure: F,
) -> Vec<(String, bool)>
where
    F: FnMut(&str) -> f32,
{
    if text.is_empty() {
        return Vec::new();
    }
    // `white-space: nowrap; text-overflow: ellipsis;` truncates the single unwrapped line by
    // glyph from the right without word-wrapping first (matching Blink's `LineTruncator`),
    // keeping a trailing space before `…` when it fits inside `max_w - measure("…")`.
    if nowrap && ellipsis && max_w.is_finite() && max_w > 0.0 {
        let single = text.split('\n').next().unwrap_or("");
        if measure(single) <= max_w {
            return vec![(single.to_owned(), false)];
        }
        let ell_w = measure("…");
        let mut kept = single.to_owned();
        while !kept.is_empty() && measure(&kept) + ell_w > max_w {
            kept.pop();
        }
        return vec![(kept, true)];
    }

    let limit_w = if max_w.is_finite() && max_w > 0.0 && (ellipsis || max_lines != 1) {
        Some(max_w)
    } else {
        None
    };

    let mut lines: Vec<String> = Vec::new();
    for para in text.split('\n') {
        if para.is_empty() {
            lines.push(String::new());
            continue;
        }
        match limit_w {
            Some(mw) if measure(para) > mw => {
                wrap_paragraph_pub(para, mw, preserve_spaces, word_break, &mut measure, &mut lines)
            }
            _ => lines.push(para.to_owned()),
        }
    }

    let mut out: Vec<(String, bool)> = lines.into_iter().map(|l| (l, false)).collect();
    if max_lines > 0 && out.len() > max_lines as usize {
        out.truncate(max_lines as usize);
        if ellipsis {
            if let Some((last, has_ell)) = out.last_mut() {
                if !preserve_spaces {
                    while last.ends_with(char::is_whitespace) {
                        last.pop();
                    }
                }
                if let Some(mw) = limit_w {
                    let ell_w = measure("…");
                    while !last.is_empty() && measure(last) + ell_w > mw {
                        last.pop();
                    }
                    if !preserve_spaces {
                        while last.ends_with(char::is_whitespace) {
                            last.pop();
                        }
                    }
                }
                *has_ell = true;
            }
        }
    }
    // Note: unwrapped single lines (e.g. "Outer bold " before an inline child span) must keep
    // their trailing spaces; only `wrap_paragraph` trims hanging spaces when `!preserve_spaces`.
    out
}

/// Look up the raw OpenType `cmap` glyph ID for `ch` in TrueType/OpenType font bytes (before any
/// `GSUB` `locl` language substitution). Used on macOS so an inserted ellipsis (`U+2026`) renders
/// with the primary font's default Common-script glyph (matching Blink's `LineTruncator::SetupEllipsis`)
/// rather than CoreText's mandatory `en` `locl` glyph.
pub fn ttf_cmap_glyph_id(ttf: &[u8], ch: char) -> Option<u32> {
    let cp = ch as u32;
    let u16_be = |off: usize| -> Option<u16> {
        let b = ttf.get(off..off + 2)?;
        Some(u16::from_be_bytes([b[0], b[1]]))
    };
    let u32_be = |off: usize| -> Option<u32> {
        let b = ttf.get(off..off + 4)?;
        Some(u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
    };
    let num_tables = u16_be(4)? as usize;
    let mut cmap_off = None;
    for i in 0..num_tables {
        let rec = 12 + i * 16;
        if ttf.get(rec..rec + 4)? == b"cmap" {
            cmap_off = Some(u32_be(rec + 8)? as usize);
            break;
        }
    }
    let cmap = cmap_off?;
    let num_sub = u16_be(cmap + 2)? as usize;
    let mut fmt4_off = None;
    let mut fmt12_off = None;
    for i in 0..num_sub {
        let rec = cmap + 4 + i * 8;
        let pid = u16_be(rec)?;
        let eid = u16_be(rec + 2)?;
        let sub = cmap.checked_add(u32_be(rec + 4)? as usize)?;
        let fmt = u16_be(sub)?;
        let is_unicode = pid == 0 || (pid == 3 && (eid == 1 || eid == 10));
        if !is_unicode {
            continue;
        }
        if fmt == 12 && fmt12_off.is_none() {
            fmt12_off = Some(sub);
        } else if fmt == 4 && fmt4_off.is_none() {
            fmt4_off = Some(sub);
        }
    }
    if let Some(sub) = fmt12_off {
        let n_groups = u32_be(sub + 12)? as usize;
        for g in 0..n_groups {
            let rec = sub + 16 + g * 12;
            let start = u32_be(rec)?;
            let end = u32_be(rec + 4)?;
            if cp >= start && cp <= end {
                let start_gid = u32_be(rec + 8)?;
                let gid = start_gid.checked_add(cp - start)?;
                return (gid != 0).then_some(gid);
            }
        }
    }
    if cp <= 0xFFFF {
        if let Some(sub) = fmt4_off {
            let seg_count = (u16_be(sub + 6)? / 2) as usize;
            let end_off = sub + 14;
            let start_off = end_off + seg_count * 2 + 2;
            let delta_off = start_off + seg_count * 2;
            let range_off = delta_off + seg_count * 2;
            for s in 0..seg_count {
                let end = u16_be(end_off + s * 2)? as u32;
                let start = u16_be(start_off + s * 2)? as u32;
                if cp >= start && cp <= end {
                    let ro = u16_be(range_off + s * 2)? as usize;
                    let gid = if ro == 0 {
                        let delta = u16_be(delta_off + s * 2)? as i16;
                        ((cp as i32 + delta as i32) & 0xFFFF) as u32
                    } else {
                        let idx = range_off + s * 2 + ro + ((cp - start) as usize) * 2;
                        let g = u16_be(idx)? as u32;
                        if g == 0 {
                            0
                        } else {
                            let delta = u16_be(delta_off + s * 2)? as i16;
                            ((g as i32 + delta as i32) & 0xFFFF) as u32
                        }
                    };
                    return (gid != 0).then_some(gid);
                }
            }
        }
    }
    None
}

pub fn wrap_text_lines<F>(text: &str, max_w: f32, max_lines: u8, ellipsis: bool, measure: F) -> Vec<String>
where
    F: Fn(&str) -> f32,
{
    wrap_text_lines_ex(text, max_w, max_lines, ellipsis, false, measure)
        .into_iter()
        .map(|(mut line, has_ell)| {
            if has_ell {
                line.push('…');
            }
            line
        })
        .collect()
}

/// The byte offsets in `para` where a line may start (CSS soft wrap opportunities + `word-break`).
fn wrap_opportunities(para: &str, word_break: u8) -> Vec<usize> {
    use bake_text::TextBackend;
    let utf16: Vec<u16> = para.encode_utf16().collect();
    let mut byte_at = Vec::with_capacity(utf16.len() + 1);
    for (b, c) in para.char_indices() {
        for _ in 0..c.len_utf16() {
            byte_at.push(b);
        }
    }
    byte_at.push(para.len());
    let uax14 = bake_text::FixedBackend.line_breaks(&utf16);
    let mut ops: Vec<usize> = bake_text::soft_wrap_opportunities(&utf16, uax14)
        .into_iter()
        .map(|p| byte_at[p])
        .collect();
    let is_opening = |c: char| {
        matches!(
            c,
            '(' | '[' | '{' | '«' | '‘' | '“' | '‹' | '〈' | '《' | '「' | '『' | '【' | '〔'
                | '〖' | '〘' | '〚' | '（' | '［' | '｛'
        )
    };
    match word_break {
        // `word-break: break-all` (matches bake-text's Chromium rule): break before any letter/digit
        // after a letter, digit, or non-opening punctuation, and before '-' after a letter.
        1 => {
            let mut prev: Option<char> = None;
            for (b, c) in para.char_indices() {
                if let Some(p) = prev {
                    let allow = (c.is_alphanumeric() && !p.is_whitespace() && !is_opening(p))
                        || (c == '-' && p.is_alphanumeric());
                    if allow {
                        ops.push(b);
                    }
                }
                prev = Some(c);
            }
            ops.sort_unstable();
            ops.dedup();
        }
        // `word-break: keep-all`: suppress breaks between two adjacent letters/digits.
        2 => {
            ops.retain(|&b| {
                let before = para[..b].chars().next_back();
                let after = para[b..].chars().next();
                !matches!((before, after), (Some(p), Some(n)) if p.is_alphanumeric() && n.is_alphanumeric())
            });
        }
        _ => {}
    }
    ops
}

pub(crate) fn wrap_paragraph_pub<F>(
    para: &str,
    mw: f32,
    preserve_spaces: bool,
    word_break: u8,
    measure: &mut F,
    lines: &mut Vec<String>,
) where
    F: FnMut(&str) -> f32,
{
    let mut ops = wrap_opportunities(para, word_break);
    ops.push(para.len());
    let mut start = 0usize;
    while start < para.len() {
        // The farthest opportunity whose line (trailing spaces hang) fits.
        let mut end = None;
        for &p in ops.iter().filter(|&&p| p > start) {
            if measure(para[start..p].trim_end()) <= mw {
                end = Some(p);
            } else {
                break;
            }
        }
        let end = end.unwrap_or_else(|| {
            // The first word does not fit: as many of its characters as fit (at least one).
            let next = ops.iter().copied().find(|&p| p > start).unwrap_or(para.len());
            let mut cut = start;
            for (i, c) in para[start..next].char_indices() {
                let to = start + i + c.len_utf8();
                if cut > start && measure(&para[start..to]) > mw {
                    break;
                }
                cut = to;
            }
            cut
        });
        let slice = if preserve_spaces {
            &para[start..end]
        } else {
            para[start..end].trim_end()
        };
        lines.push(slice.to_owned());
        start = end;
    }
}

#[inline]
fn gpui_weight_from_u16(w: u16) -> FontWeight {
    match w {
        0..=150 => FontWeight::THIN,
        151..=250 => FontWeight::EXTRA_LIGHT,
        251..=350 => FontWeight::LIGHT,
        351..=450 => FontWeight::NORMAL,
        451..=550 => FontWeight::MEDIUM,
        551..=650 => FontWeight::SEMIBOLD,
        651..=750 => FontWeight::BOLD,
        751..=850 => FontWeight::EXTRA_BOLD,
        _ => FontWeight::BLACK,
    }
}

/// The core's `font_metrics`: the font `gpui_measure_text` measures in (Windows: bake-text over
/// DirectWrite; elsewhere GPUI's text system, CoreText on macOS), rounded as that measure rounds
/// its line.
unsafe extern "C" fn gpui_font_metrics(
    ctx: *mut c_void,
    font_size: f32,
    weight: u16,
    out_ascent: *mut f32,
    out_descent: *mut f32,
    out_normal_line_height: *mut f32,
) -> u8 {
    let st = if ctx.is_null() { None } else { Some(&*(ctx as *const SharedHostState)) };
    let family = st.and_then(|s| s.default_font_family.as_ref()).map(|f| f.as_ref());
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

unsafe fn gpui_styled_font_metrics(
    ctx: *mut c_void,
    families: &[String],
    font_size: f32,
    weight: u16,
    italic: bool,
) -> Option<bake_core::doc::HostFontMetrics> {
    if ctx.is_null() {
        return None;
    }
    let st = &*(ctx as *const SharedHostState);
    let default_font = st.default_font_family.as_ref().map(|s| s.as_ref());
    let mut reg = st.app_fonts.borrow_mut();
    let use_bake_text_win = cfg!(target_os = "windows") && bake_text::TextSystem::installed().is_some();
    if !use_bake_text_win && !reg.should_use_custom_faces(families, default_font, None, false) {
        return None;
    }
    let (ascent, descent, normal_line_height) =
        reg.line_metrics(families, default_font, font_size, weight, italic)?;
    Some(bake_core::doc::HostFontMetrics {
        ascent,
        descent,
        normal_line_height,
    })
}

#[allow(clippy::too_many_arguments)]
unsafe fn gpui_styled_measure_text(
    ctx: *mut c_void,
    families: &[String],
    text: &str,
    font_size: f32,
    weight: u16,
    italic: bool,
    max_lines: u8,
    max_w: f32,
    word_break: u8,
) -> Option<(f32, f32)> {
    if ctx.is_null() {
        return None;
    }
    let st = &*(ctx as *const SharedHostState);
    let default_font = st.default_font_family.as_ref().map(|s| s.as_ref());
    let mut reg = st.app_fonts.borrow_mut();
    let use_bake_text_win = cfg!(target_os = "windows") && bake_text::TextSystem::installed().is_some();
    if !use_bake_text_win && !reg.should_use_custom_faces(families, default_font, Some(text), false) {
        return None;
    }
    reg.measure_wrapped(text, families, default_font, font_size, weight, italic, max_lines, max_w, word_break)
}

/// The font `gpui_measure_text` shapes with where GPUI's text system measures: the host's default
/// family (`.SystemUIFont` without one) at `weight` (normal when the family has one face).
fn gpui_measure_font(st: Option<&SharedHostState>, weight: u16) -> Font {
    let family = st
        .and_then(|s| s.default_font_family.clone())
        .unwrap_or_else(|| SharedString::from(".SystemUIFont"));
    let single_face = st.map(|s| s.single_face_font).unwrap_or(false);
    Font {
        family,
        features: FontFeatures::default(),
        fallbacks: None,
        weight: if single_face { FontWeight::NORMAL } else { gpui_weight_from_u16(weight) },
        style: FontStyle::Normal,
    }
}

/// `font` at `font_size` in GPUI's text system: (ascent, descent, `line-height: normal`), ascent
/// and descent each rounded to a whole device px of the window's scale, as Blink rounds them at
/// that scale (15px Bake Parity Sans at 2x: 17.5 + 4.5, where CSS-px rounding gives 17 + 4); the
/// line is their sum (at least 1).
fn gpui_line_metrics(ts: &WindowTextSystem, font: &Font, font_size: f32) -> (f32, f32, f32) {
    let font_id = ts.resolve_font(font);
    let scale = bake_text::TextSystem::device_scale();
    let round = |v: f32| bake_text::round_device(f64::from(v.abs()), scale) as f32;
    let ascent = round(ts.ascent(font_id, px(font_size)).into());
    let descent = round(ts.descent(font_id, px(font_size)).into());
    (ascent, descent, (ascent + descent).max(1.0))
}

unsafe extern "C" fn gpui_measure_text(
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
        Some(&*(ctx as *const SharedHostState))
    };

    // Windows: bake-text over DirectWrite, Chromium's measure (text_measure.rs).
    let family = st.and_then(|s| s.default_font_family.as_ref()).map(|f| f.as_ref());
    if let Some((w, h)) = crate::text_measure::measure(text, family, font_size, weight, max_lines, max_w) {
        *out_w = w;
        *out_h = h;
        return;
    }

    if let Some(ts) = st.and_then(|s| s.text_system.as_ref()) {
        let font = gpui_measure_font(st, weight);
        let (_, _, line_h) = gpui_line_metrics(ts, &font, font_size);
        if text.is_empty() {
            *out_w = 0.0;
            *out_h = line_h;
            return;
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
            if has_max_w {
                widest.min(max_w)
            } else {
                widest
            }
        };
        *out_w = w;
        *out_h = (lines.len().max(1) as f32) * line_h;
        return;
    }

    let line_h = (font_size * 1.25).ceil().max(1.0);
    if text.is_empty() {
        *out_w = 0.0;
        *out_h = line_h;
        return;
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
    *out_w = capped_w.ceil();
    *out_h = (lines.len().max(1) as f32) * line_h;
}

#[derive(Debug, Clone)]
pub struct PendingTimer {
    pub id: u32,
    pub fire_at_ms: f64,
    pub delay_ms: f64,
    pub repeat: bool,
}

enum ImageEvent {
    Load { node: *mut Node, w: f32, h: f32 },
    Error { node: *mut Node, msg: String },
}

/// Outcome returned by a custom [`DesktopModuleHandler`] for a `native.<Module>.<method>(...)` call.
#[derive(Debug, Clone, PartialEq)]
pub enum DesktopModuleResult {
    /// Completed synchronously; `Ok(val)` returns a typed JS value directly (zero JSON), `Err(msg)` throws a `JSError`.
    Sync(Result<JsiValue, String>),
    /// Returns a pending JS `Promise` settled later via [`DesktopHostHandle::settle_promise`].
    AsyncPending,
    /// Not handled by this custom handler; fall through to built-in desktop modules.
    Unhandled,
}

/// Result of dispatching a keyboard key-down event through [`BakeDesktopHost::handle_key_down_outcome`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct KeyDownOutcome {
    /// True when visual/DOM state may have changed and the GPUI window should repaint.
    pub dirty: bool,
    /// True when the host consumed the keystroke and GPUI should stop propagation (preventing OS
    /// IME/char synthesis or system beep). Plain printable keys on a focused text input leave this
    /// `false` unless JS called `event.preventDefault()`, allowing OS IME composition to proceed.
    pub stop_propagation: bool,
}

unsafe fn find_live_node(node: *mut Node, matches: impl Fn(&Node) -> bool + Copy) -> *mut Node {
    if node.is_null() || (*node).removed {
        return std::ptr::null_mut();
    }
    if matches(&*node) {
        return node;
    }
    for &c in &(*node).children {
        let hit = find_live_node(c, matches);
        if !hit.is_null() {
            return hit;
        }
    }
    std::ptr::null_mut()
}

enum HostCommand {
    /// `epoch`: the JS runtime that asked ([`DesktopHostHandle`]); an answer for a runtime a
    /// reload replaced is dropped even if the request ID has wrapped around.
    SettlePromise {
        epoch: u32,
        req_id: u32,
        result: Result<JsiValue, String>,
    },
    SettleFetch {
        epoch: u32,
        req_id: u32,
        status: i32,
        headers: Vec<(String, String)>,
        body: String,
        error: Option<String>,
    },
    ImageDecoded {
        src: String,
        result: Result<(f32, f32), String>,
    },
    SocketEvent { epoch: u32, id: u32, kind: &'static str, data: JsiValue },
    ViewEvent {
        epoch: u32,
        layout_id: u64,
        name: String,
        detail: JsiValue,
    },
    EmitHostEvent {
        epoch: Option<u32>,
        name: String,
        payload: JsiValue,
    },
    StreamChunk {
        stream_id: u32,
        bytes: Vec<u8>,
    },
    SetVisibility(bool),
    A11yAction {
        node_key: u64,
        action: String,
        value: Option<String>,
    },
    Quit,
    /// A frame from the dev server (`bake dev`), applied on the UI thread.
    Dev(ServerFrame),
}

/// Wakes the window's tick loop from another thread, so a command it sent is drained now and
/// not at the loop's next tick.
#[derive(Default)]
pub(crate) struct WakeSignal {
    set: AtomicBool,
    waker: Mutex<Option<std::task::Waker>>,
}

impl WakeSignal {
    pub(crate) fn notify(&self) {
        self.set.store(true, Ordering::Release);
        let waker = self.waker.lock().ok().and_then(|mut w| w.take());
        if let Some(waker) = waker {
            waker.wake();
        }
    }

    /// Completes when notified, or when `sleep` does.
    pub(crate) async fn notified_or(&self, sleep: impl Future<Output = ()>) {
        let mut sleep = std::pin::pin!(sleep);
        std::future::poll_fn(|cx| {
            if self.set.swap(false, Ordering::AcqRel) {
                return std::task::Poll::Ready(());
            }
            if let Ok(mut waker) = self.waker.lock() {
                *waker = Some(cx.waker().clone());
            }
            // A notify between the check and the registration found no waker to wake.
            if self.set.swap(false, Ordering::AcqRel) {
                return std::task::Poll::Ready(());
            }
            sleep.as_mut().poll(cx)
        })
        .await
    }
}

/// Thread-safe handle (`Clone + Send + Sync`) for settling async module promises, emitting host
/// events from background threads / OS callbacks (e.g. tray icon menus), and requesting app quit.
#[derive(Clone)]
pub struct DesktopHostHandle {
    tx: Arc<Mutex<mpsc::Sender<HostCommand>>>,
    pending: Arc<AtomicBool>,
    wake: Arc<WakeSignal>,
    /// The JS runtime this handle settles promises and fetches of: a handle taken before a dev
    /// reload replaced the runtime no longer settles anything.
    epoch: u32,
    /// A module subscription belongs to one runtime. Window events survive reload.
    subscription: bool,
}

impl std::fmt::Debug for DesktopHostHandle {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DesktopHostHandle")
            .field("pending", &self.pending.load(Ordering::Relaxed))
            .finish()
    }
}

impl DesktopHostHandle {
    /// Run a blocking registry call off the JS thread and settle its promise back on this host.
    pub fn run_blocking(&self, req_id: u32, call: impl FnOnce() -> Result<JsiValue, String> + Send + 'static) {
        match crate::async_runtime() {
            Ok(runtime) => {
                let host = self.clone();
                runtime.spawn_blocking(move || host.settle_promise(req_id, guard_module_call(call)));
            }
            Err(error) => self.settle_promise(req_id, Err(error)),
        }
    }

    pub fn settle_promise(&self, req_id: u32, result: Result<JsiValue, String>) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::SettlePromise {
                epoch: self.epoch,
                req_id,
                result,
            });
            self.pending.store(true, Ordering::Release);
        }
        self.wake.notify();
    }

    pub fn settle_fetch(
        &self,
        req_id: u32,
        status: i32,
        headers: Vec<(String, String)>,
        body: impl Into<String>,
        error: Option<String>,
    ) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::SettleFetch {
                epoch: self.epoch,
                req_id,
                status,
                headers,
                body: body.into(),
                error,
            });
            self.pending.store(true, Ordering::Release);
        }
    }

    pub(crate) fn notify_image_decoded(&self, src: String, result: Result<(f32, f32), String>) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::ImageDecoded { src, result });
            self.pending.store(true, Ordering::Release);
        }
    }

    pub(crate) fn socket_event(&self, id: u32, kind: &'static str, data: JsiValue) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::SocketEvent { epoch: self.epoch, id, kind, data });
            self.pending.store(true, Ordering::Release);
        }
    }

    pub(crate) fn emit_view_event(&self, layout_id: u64, name: &str, detail: JsiValue) {
        if name.is_empty() || name.contains('\0') {
            return;
        }
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::ViewEvent {
                epoch: self.epoch,
                layout_id,
                name: name.to_owned(),
                detail,
            });
            self.pending.store(true, Ordering::Release);
        }
        self.wake.notify();
    }

    pub(crate) fn subscription_handle(&self) -> Self {
        Self { subscription: true, ..self.clone() }
    }

    pub fn emit_host_event(&self, name: impl Into<String>, payload: JsiValue) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::EmitHostEvent {
                epoch: self.subscription.then_some(self.epoch),
                name: name.into(),
                payload,
            });
            self.pending.store(true, Ordering::Release);
        }
        self.wake.notify();
    }

    pub(crate) fn emit_stream_chunk(&self, stream_id: u32, bytes: Vec<u8>) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::StreamChunk { stream_id, bytes });
            self.pending.store(true, Ordering::Release);
        }
    }

    pub fn set_visibility(&self, visible: bool) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::SetVisibility(visible));
            self.pending.store(true, Ordering::Release);
        }
    }

    pub fn perform_a11y_action(
        &self,
        node_key: u64,
        action: impl Into<String>,
        value: Option<String>,
    ) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::A11yAction {
                node_key,
                action: action.into(),
                value,
            });
            self.pending.store(true, Ordering::Release);
        }
        self.wake.notify();
    }

    pub fn request_quit(&self) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::Quit);
            self.pending.store(true, Ordering::Release);
        }
    }

    /// Hand a dev server frame to the UI thread and wake its window now.
    pub(crate) fn dev_frame(&self, frame: ServerFrame) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::Dev(frame));
            self.pending.store(true, Ordering::Release);
        }
        self.wake.notify();
    }
}

/// A bundle to show: its code, where its files are, and the screen to open.
pub(crate) struct BundleSource {
    pub(crate) bundle_bytes: Vec<u8>,
    pub(crate) source_url: String,
    pub(crate) baked_bytes: Option<Vec<u8>>,
    pub(crate) bundle_dir: Option<PathBuf>,
    pub(crate) screen: Option<String>,
    pub(crate) screen_params: Option<String>,
}

impl BundleSource {
    /// The bundle of a build directory: its `app.hbc`, else its `app.js`. The frame to show
    /// first is resolved from the directory's manifest when the bundle loads.
    pub(crate) fn from_dir(dir: &Path, screen: Option<String>, screen_params: Option<String>) -> Result<Self, String> {
        let (path, bundle_bytes) = ["app.hbc", "app.js"]
            .iter()
            .find_map(|name| {
                let path = dir.join(name);
                std::fs::read(&path).ok().map(|bytes| (path, bytes))
            })
            .ok_or_else(|| format!("no app.hbc or app.js in {}", dir.display()))?;
        Ok(Self {
            bundle_bytes,
            source_url: path.to_string_lossy().into_owned(),
            baked_bytes: None,
            bundle_dir: Some(dir.to_path_buf()),
            screen,
            screen_params,
        })
    }
}

/// Custom native module dispatcher invoked before built-in desktop modules.
/// Arguments: `(req_id, module_name, method_name, args, host_handle)`.
pub type DesktopModuleHandler =
    Arc<dyn Fn(u32, &str, &str, &[JsiValue], &DesktopHostHandle) -> DesktopModuleResult + Send + Sync>;

struct SharedHostState {
    views_created: u32,
    next_view_id: usize,
    logs: Vec<(i32, String)>,
    timers: Vec<PendingTimer>,
    rafs: Vec<u32>,
    storage: HashMap<String, JsiValue>,
    clipboard: String,
    started_at: Option<Instant>,
    last_commit: CommitStats,
    text_system: Option<Arc<WindowTextSystem>>,
    bundle_dir: Option<PathBuf>,
    screen_group_store_path: Option<PathBuf>,
    default_font_family: Option<SharedString>,
    single_face_font: bool,
    app_fonts: Rc<RefCell<crate::fonts::AppFontRegistry>>,
    ellipsis_cmap_glyph: Option<u32>,
    modules: HashMap<&'static str, crate::ModuleDefinition>,
    module_handler: Option<DesktopModuleHandler>,
    image_picker: ImagePicker,
    host_handle: DesktopHostHandle,
    native_window: Arc<AtomicUsize>,
    cmd_rx: mpsc::Receiver<HostCommand>,
    cmd_pending: Arc<AtomicBool>,
    /// Where JS console lines also go while a dev server is connected.
    dev_console: Option<mpsc::Sender<HostFrame>>,
    fetch_cancels: Arc<Mutex<HashMap<u32, Arc<AtomicBool>>>>,
    stream_cancels: Arc<Mutex<HashMap<u32, Arc<AtomicBool>>>>,
    sockets: HashMap<u32, crate::websocket::Socket>,
    next_stream_id: Arc<AtomicU32>,
}

impl Default for SharedHostState {
    fn default() -> Self {
        let (tx, cmd_rx) = mpsc::channel();
        let cmd_pending = Arc::new(AtomicBool::new(false));
        let host_handle = DesktopHostHandle {
            tx: Arc::new(Mutex::new(tx)),
            pending: cmd_pending.clone(),
            wake: Arc::new(WakeSignal::default()),
            epoch: 0,
            subscription: false,
        };
        Self {
            views_created: 0,
            next_view_id: 0,
            logs: Vec::new(),
            timers: Vec::new(),
            rafs: Vec::new(),
            storage: HashMap::new(),
            clipboard: String::new(),
            started_at: None,
            last_commit: CommitStats::default(),
            text_system: None,
            bundle_dir: None,
            screen_group_store_path: None,
            default_font_family: None,
            single_face_font: false,
            app_fonts: Rc::new(RefCell::new(crate::fonts::AppFontRegistry::default())),
            ellipsis_cmap_glyph: None,
            modules: HashMap::new(),
            module_handler: None,
            image_picker: ImagePicker::default(),
            host_handle,
            native_window: Arc::new(AtomicUsize::new(0)),
            cmd_rx,
            cmd_pending,
            dev_console: None,
            fetch_cancels: Arc::new(Mutex::new(HashMap::new())),
            stream_cancels: Arc::new(Mutex::new(HashMap::new())),
            sockets: HashMap::new(),
            next_stream_id: Arc::new(AtomicU32::new(1)),
        }
    }
}

impl SharedHostState {
    fn now_ms(&self) -> f64 {
        self.started_at
            .map(|t| t.elapsed().as_secs_f64() * 1000.0)
            .unwrap_or(0.0)
    }
}

unsafe extern "C" fn gpui_create_view(ctx: *mut c_void, _vk: u32) -> *mut c_void {
    let st = &mut *(ctx as *mut SharedHostState);
    st.views_created += 1;
    st.next_view_id += 1;
    st.next_view_id as *mut c_void
}

unsafe extern "C" fn gpui_create_custom_view(ctx: *mut c_void, vk: u32, _tid: u32) -> *mut c_void {
    gpui_create_view(ctx, vk)
}

unsafe extern "C" fn gpui_schedule_timeout(ctx: *mut c_void, id: u32, delay_ms: f64, repeat: u8) {
    let st = &mut *(ctx as *mut SharedHostState);
    let now = st.now_ms();
    st.timers.push(PendingTimer {
        id,
        fire_at_ms: now + delay_ms.max(0.0),
        delay_ms: delay_ms.max(0.0),
        repeat: repeat != 0,
    });
}

unsafe extern "C" fn gpui_cancel_timeout(ctx: *mut c_void, id: u32) {
    let st = &mut *(ctx as *mut SharedHostState);
    st.timers.retain(|t| t.id != id);
}

unsafe extern "C" fn gpui_request_raf(ctx: *mut c_void, id: u32) {
    let st = &mut *(ctx as *mut SharedHostState);
    st.rafs.push(id);
}

unsafe extern "C" fn gpui_cancel_raf(ctx: *mut c_void, id: u32) {
    let st = &mut *(ctx as *mut SharedHostState);
    st.rafs.retain(|&x| x != id);
}

unsafe extern "C" fn gpui_now_ms(ctx: *mut c_void) -> f64 {
    let st = &*(ctx as *const SharedHostState);
    st.now_ms()
}

unsafe extern "C" fn gpui_console_log(ctx: *mut c_void, level: c_int, msg: *const c_char) {
    let st = &mut *(ctx as *mut SharedHostState);
    let s = CStr::from_ptr(msg).to_string_lossy().into_owned();
    if let Some(dev) = &st.dev_console {
        let _ = dev.send(HostFrame::Console { level: console_level_name(level), text: s.clone() });
    }
    st.logs.push((level, s));
}

/// This host's platform in the dev protocol's `hello`.
fn dev_platform_name() -> &'static str {
    if cfg!(target_os = "macos") { "mac" } else { "windows" }
}

fn default_screen_group_store_path(bundle_dir: &Path) -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME").map(|h| {
                #[cfg(target_os = "macos")]
                {
                    PathBuf::from(h).join("Library/Application Support")
                }
                #[cfg(not(target_os = "macos"))]
                {
                    PathBuf::from(h).join(".config")
                }
            })
        })
        .unwrap_or_else(std::env::temp_dir);
    let canonical = std::fs::canonicalize(bundle_dir).unwrap_or_else(|_| bundle_dir.to_path_buf());
    let key_str = canonical.to_string_lossy();
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in key_str.as_bytes() {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    base.join("BakeNative")
        .join("screen-group")
        .join(format!("{hash:016x}.txt"))
}

fn read_persisted_screen_group(path: &Path) -> Option<String> {
    std::fs::read_to_string(path)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn write_persisted_screen_group(path: &Path, group: &str) {
    let trimmed = group.trim();
    if trimmed.is_empty() {
        let _ = std::fs::remove_file(path);
        return;
    }
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::write(path, trimmed);
}

unsafe extern "C" fn gpui_set_screen_group(ctx: *mut c_void, group: *const c_char) {
    let st = &mut *(ctx as *mut SharedHostState);
    let val = if group.is_null() {
        ""
    } else {
        CStr::from_ptr(group).to_str().unwrap_or("")
    };
    if let Some(ref path) = st.screen_group_store_path {
        write_persisted_screen_group(path, val);
    }
}

unsafe extern "C" fn gpui_release_chunk_box(_release_ctx: *mut c_void, ptr: *const u8, len: usize) {
    if !ptr.is_null() && len > 0 {
        let _ = Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr as *mut u8, len));
    }
}

unsafe extern "C" fn gpui_load_chunk(
    ctx: *mut c_void,
    chunk_id: *const c_char,
    out_ptr: *mut *const u8,
    out_len: *mut usize,
    out_release: *mut Option<unsafe extern "C" fn(release_ctx: *mut c_void, ptr: *const u8, len: usize)>,
    out_release_ctx: *mut *mut c_void,
    err_buf: *mut c_char,
    err_cap: usize,
) -> c_int {
    let write_err = |msg: &str| {
        if !err_buf.is_null() && err_cap > 1 {
            let bytes = msg.as_bytes();
            let n = bytes.len().min(err_cap - 1);
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), err_buf as *mut u8, n);
            *err_buf.add(n) = 0;
        }
    };
    if ctx.is_null() || chunk_id.is_null() {
        write_err("null ctx or chunk_id");
        return -1;
    }
    let st = &*(ctx as *const SharedHostState);
    let Some(ref dir) = st.bundle_dir else {
        write_err("bundle directory unavailable");
        return -1;
    };
    let rel = CStr::from_ptr(chunk_id).to_string_lossy();
    let candidate = dir.join(rel.as_ref());
    let path = if candidate.is_file() {
        candidate
    } else if rel.ends_with(".hbc") {
        let js_fallback = dir.join(format!("{}.js", &rel[..rel.len() - 4]));
        if js_fallback.is_file() {
            js_fallback
        } else {
            write_err(&format!("chunk not found: {}", rel));
            return -1;
        }
    } else {
        write_err(&format!("chunk not found: {}", rel));
        return -1;
    };
    match std::fs::read(&path) {
        Ok(bytes) if !bytes.is_empty() => {
            let boxed: Box<[u8]> = bytes.into_boxed_slice();
            let len = boxed.len();
            let raw = Box::into_raw(boxed) as *mut u8;
            *out_ptr = raw as *const u8;
            *out_len = len;
            *out_release = Some(gpui_release_chunk_box);
            *out_release_ctx = std::ptr::null_mut();
            1
        }
        Ok(_) => {
            write_err(&format!("empty chunk: {}", rel));
            -1
        }
        Err(err) => {
            write_err(&format!("failed to read chunk {}: {}", rel, err));
            -1
        }
    }
}

unsafe extern "C" fn gpui_on_commit(ctx: *mut c_void, stats: CommitStats) {
    let st = &mut *(ctx as *mut SharedHostState);
    st.last_commit = stats;
}

unsafe extern "C" fn gpui_fetch_start(
    ctx: *mut c_void,
    req_id: u32,
    url: *const c_char,
    method: *const c_char,
    headers: *const BakeJsiValueRaw,
    body: *const c_char,
) {
    if ctx.is_null() || url.is_null() {
        return;
    }
    let st = &mut *(ctx as *mut SharedHostState);
    let url_s = CStr::from_ptr(url).to_string_lossy().into_owned();
    let method_s = if method.is_null() {
        "GET".to_owned()
    } else {
        CStr::from_ptr(method).to_string_lossy().into_owned()
    };
    let req_headers = JsiValue::from_raw(headers).to_string_pairs();
    let body_bytes = if body.is_null() {
        Vec::new()
    } else {
        CStr::from_ptr(body).to_bytes().to_vec()
    };

    let cancel = Arc::new(AtomicBool::new(false));
    if let Ok(mut map) = st.fetch_cancels.lock() {
        map.insert(req_id, cancel.clone());
    }
    let cancels = st.fetch_cancels.clone();
    let handle = st.host_handle.clone();
    std::thread::spawn(move || {
        let res = crate::net::fetch_request(
            &url_s,
            &method_s,
            &req_headers,
            &body_bytes,
            &cancel,
            Duration::from_secs(30),
        );
        if let Ok(mut map) = cancels.lock() {
            map.remove(&req_id);
        }
        match res {
            Ok(resp) => {
                let body_s = resp.body_utf8();
                let resp_headers: Vec<(String, String)> = resp.headers.into_iter().collect();
                handle.settle_fetch(req_id, resp.status, resp_headers, body_s, None);
            }
            Err(err) => {
                handle.settle_fetch(req_id, 0, Vec::new(), "", Some(err));
            }
        }
    });
}

unsafe extern "C" fn gpui_fetch_cancel(ctx: *mut c_void, req_id: u32) {
    if ctx.is_null() {
        return;
    }
    let st = &mut *(ctx as *mut SharedHostState);
    if let Ok(mut map) = st.fetch_cancels.lock() {
        if let Some(flag) = map.remove(&req_id) {
            flag.store(true, Ordering::Release);
        }
    }
}

fn handle_http_stream_module(
    st: &SharedHostState,
    method: &str,
    args: &[JsiValue],
) -> Option<Result<JsiValue, String>> {
    match method {
        "open" => {
            let url = args
                .first()
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_owned();
            if url.is_empty() {
                return Some(Err("HttpStream.open requires a URL".to_owned()));
            }
            let opts = args.get(1);
            let http_method = opts
                .and_then(|o| o.get("method"))
                .and_then(|v| v.as_str())
                .unwrap_or("GET")
                .to_owned();
            let req_headers = opts
                .and_then(|o| o.get("headers"))
                .map(JsiValue::to_string_pairs)
                .unwrap_or_default();
            let body_bytes = opts
                .and_then(|o| o.get("body"))
                .map(|v| match v {
                    JsiValue::String(s) => s.as_bytes().to_vec(),
                    JsiValue::Bytes(b) => b.clone(),
                    JsiValue::Null | JsiValue::Undefined => Vec::new(),
                    other => other.to_lossy_string().into_bytes(),
                })
                .unwrap_or_default();

            let timeout = match opts.and_then(|o| o.get("stream")) {
                Some(JsiValue::Bool(false)) => Duration::from_secs(30),
                _ => Duration::from_secs(3600),
            };
            let stream_id = st.next_stream_id.fetch_add(1, Ordering::Relaxed);
            let cancel = Arc::new(AtomicBool::new(false));
            if let Ok(mut map) = st.stream_cancels.lock() {
                map.insert(stream_id, cancel.clone());
            }
            let cancels = st.stream_cancels.clone();
            let handle = st.host_handle.clone();
            std::thread::spawn(move || {
                let mut status_code = 200i32;
                let res = crate::net::stream_request(
                    &url,
                    &http_method,
                    &req_headers,
                    &body_bytes,
                    &cancel,
                    timeout,
                    |status, hdrs| {
                        status_code = status;
                        let hdr_val = JsiValue::Object(
                            hdrs.iter()
                                .map(|(k, v)| (k.clone(), JsiValue::String(v.clone())))
                                .collect(),
                        );
                        let payload = JsiValue::Object(vec![
                            ("id".to_owned(), JsiValue::Number(stream_id as f64)),
                            ("status".to_owned(), JsiValue::Number(status as f64)),
                            ("headers".to_owned(), hdr_val),
                        ]);
                        handle.emit_host_event("HttpStream.open", payload);
                    },
                    |chunk| {
                        if cancel.load(Ordering::Acquire) {
                            return false;
                        }
                        if !chunk.is_empty() {
                            handle.emit_stream_chunk(stream_id, chunk.to_vec());
                        }
                        true
                    },
                );
                if let Ok(mut map) = cancels.lock() {
                    map.remove(&stream_id);
                }
                match res {
                    Ok(()) => {
                        let payload = JsiValue::Object(vec![
                            ("id".to_owned(), JsiValue::Number(stream_id as f64)),
                            ("status".to_owned(), JsiValue::Number(status_code as f64)),
                            ("aborted".to_owned(), JsiValue::Bool(cancel.load(Ordering::Acquire))),
                        ]);
                        handle.emit_host_event("HttpStream.done", payload);
                    }
                    Err(err) => {
                        let payload = JsiValue::Object(vec![
                            ("id".to_owned(), JsiValue::Number(stream_id as f64)),
                            ("error".to_owned(), JsiValue::String(err)),
                            ("aborted".to_owned(), JsiValue::Bool(cancel.load(Ordering::Acquire))),
                        ]);
                        handle.emit_host_event("HttpStream.error", payload);
                    }
                }
            });
            Some(Ok(JsiValue::Number(stream_id as f64)))
        }
        "abort" => {
            let sid = args.first().and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            let mut aborted = false;
            if let Ok(mut map) = st.stream_cancels.lock() {
                if let Some(flag) = map.remove(&sid) {
                    flag.store(true, Ordering::Release);
                    aborted = true;
                }
            }
            Some(Ok(JsiValue::Bool(aborted)))
        }
        _ => None,
    }
}

unsafe extern "C" fn gpui_invoke_module(
    ctx: *mut c_void,
    req_id: u32,
    mod_name: *const c_char,
    meth_name: *const c_char,
    args_raw: *const BakeJsiValueRaw,
    out_result: *mut *mut BakeJsiValueRaw,
    err_buf: *mut c_char,
    err_cap: usize,
) -> c_int {
    let st = &mut *(ctx as *mut SharedHostState);
    let m = CStr::from_ptr(mod_name).to_string_lossy();
    let f = CStr::from_ptr(meth_name).to_string_lossy();
    let args_val = JsiValue::from_raw(args_raw);
    let args: &[JsiValue] = args_val.as_array().unwrap_or(&[]);

    let write_cstr = |s: &str, buf: *mut c_char, cap: usize| {
        if buf.is_null() || cap == 0 {
            return;
        }
        let bytes = s.as_bytes();
        let n = bytes.len().min(cap.saturating_sub(1));
        std::ptr::copy_nonoverlapping(bytes.as_ptr() as *const c_char, buf, n);
        *buf.add(n) = 0;
    };

    let result = guard_module_call(|| {
        Ok(st.modules.get_mut(m.as_ref())
            .and_then(|module| module.invoke(&f, req_id, args, &st.host_handle))
            .or_else(|| st.module_handler.as_ref().map(|handler| handler(req_id, &m, &f, args, &st.host_handle)))
            .unwrap_or(DesktopModuleResult::Unhandled))
    }).unwrap_or_else(|error| DesktopModuleResult::Sync(Err(error)));
    match result {
        DesktopModuleResult::Sync(Ok(val)) => {
            *out_result = val.to_raw();
            return 1;
        }
        DesktopModuleResult::Sync(Err(err)) => {
            write_cstr(&err, err_buf, err_cap);
            return -1;
        }
        DesktopModuleResult::AsyncPending => {
            // `bake_jsi.cpp` checks `mode == 2` to create a pending Promise settled via `settlePromise`.
            return 2;
        }
        DesktopModuleResult::Unhandled => {}
    }

    if m == "BakeDialogs" {
        let win = st.native_window.load(Ordering::Acquire);
        let handle = st.host_handle.clone();
        let result = if f == "pickImages" {
            let result = st.image_picker.request(req_id, args, win);
            handle.wake.notify();
            result
        } else {
            crate::dialogs::invoke_dialog(req_id, &f, args, win, handle)
        };
        match result {
            DesktopModuleResult::Sync(Ok(val)) => {
                *out_result = val.to_raw();
                return 1;
            }
            DesktopModuleResult::Sync(Err(err)) => {
                write_cstr(&err, err_buf, err_cap);
                return -1;
            }
            DesktopModuleResult::AsyncPending => {
                return 2;
            }
            DesktopModuleResult::Unhandled => {}
        }
    }

    if m == "HttpStream" || m == "WebSocket" {
        let result = if m == "WebSocket" {
            Some(crate::websocket::invoke(&mut st.sockets, &f, args, st.host_handle.clone()))
        } else {
            handle_http_stream_module(st, &f, args)
        };
        if let Some(res) = result {
            return match res {
                Ok(val) => {
                    *out_result = val.to_raw();
                    1
                }
                Err(err) => {
                    write_cstr(&err, err_buf, err_cap);
                    -1
                }
            };
        }
    }

    match invoke_builtin_module(&m, &f, args, &mut st.storage, &mut st.clipboard) {
        Ok(val) => {
            *out_result = val.to_raw();
            1
        }
        Err(err) => {
            write_cstr(&err, err_buf, err_cap);
            -1
        }
    }
}

pub struct BakeDesktopHost {
    /// Drop order matters: `runtime` MUST drop before `doc` and `state`!
    runtime: Option<BakeRuntime>,
    pub doc: Box<Doc>,
    state: Box<SharedHostState>,
    _platform_cstr: CString,
    pub bundle_dir: Option<PathBuf>,
    active_screen: Option<String>,
    active_screen_group: Option<String>,
    active_screen_params_json: Option<String>,
    pub(crate) views: HashMap<u32, crate::ViewDefinition>,
    pub virtual_lists: HashMap<usize, GpuiVirtualListState>,
    synced_images: HashMap<usize, String>,
    bundle_image_sizes: Option<HashMap<String, (f32, f32)>>,
    decoded_image_notified: HashMap<usize, String>,
    media_cache: SharedMediaCache,
    async_images: bool,
    text_edits: HashMap<usize, TextEditState>,
    focused_value_on_entry: Option<(usize, String)>,
    a11y_tracker: A11yLiveTracker,
    pointer_down: bool,
    /// The address of the nearest node with pointer handlers last reported under the mouse as
    /// `pointerover` (0: none). Compared only, never dereferenced.
    pointer_over: usize,
    touch_action_lock: u8,
    visibility_sent: bool,
    pending_host_events: Vec<(String, JsiValue)>,
    visual_viewport_emitted: bool,
    separate_modal_layer: bool,
    pub views_before_hermes: u32,
    pub views_created_on_adopt: u32,
    pub baked_loaded: bool,
    /// The screen and params the bundle was opened with; a dev reload opens the new build's
    /// bundle with them again.
    launch_screen: Option<String>,
    launch_screen_params: Option<String>,
    /// Counts the documents this host has shown (a dev reload makes a new one); what is cached
    /// per document elsewhere (the window's images) is dropped when it changes.
    document_epoch: u64,
    /// The dev server connection (`bake dev`), and the build it last showed.
    dev: Option<DevClient>,
    dev_build: u32,
}

impl BakeDesktopHost {
    pub fn new(width: f32, height: f32, dpr: f32) -> Self {
        if bake_text::TextSystem::installed().is_none() {
            crate::text_measure::install(None);
        }
        let mut state = Box::new(SharedHostState {
            started_at: Some(Instant::now()),
            ..Default::default()
        });
        let doc = Self::new_doc(&mut state, width, height, dpr);

        let platform_cstr = CString::new(platform_os_name()).unwrap();
        Self {
            runtime: None,
            doc,
            state,
            _platform_cstr: platform_cstr,
            bundle_dir: None,
            active_screen: None,
            active_screen_group: None,
            active_screen_params_json: None,
            views: HashMap::new(),
            virtual_lists: HashMap::new(),
            synced_images: HashMap::new(),
            bundle_image_sizes: None,
            decoded_image_notified: HashMap::new(),
            media_cache: SharedMediaCache::default(),
            async_images: true,
            text_edits: HashMap::new(),
            focused_value_on_entry: None,
            a11y_tracker: A11yLiveTracker::default(),
            pointer_down: false,
            pointer_over: 0,
            touch_action_lock: 0,
            visibility_sent: true,
            pending_host_events: Vec::new(),
            visual_viewport_emitted: false,
            separate_modal_layer: false,
            views_before_hermes: 0,
            views_created_on_adopt: 0,
            baked_loaded: false,
            launch_screen: None,
            launch_screen_params: None,
            document_epoch: 0,
            dev: None,
            dev_build: 0,
        }
    }

    /// An empty document whose host callbacks reach `state`.
    fn new_doc(state: &mut SharedHostState, width: f32, height: f32, dpr: f32) -> Box<Doc> {
        let host_cb = HostCallbacks {
            ctx: state as *mut SharedHostState as *mut c_void,
            create_view: Some(gpui_create_view),
            create_custom_view: Some(gpui_create_custom_view),
            measure_text: Some(gpui_measure_text),
            font_metrics: Some(gpui_font_metrics),
            ..Default::default()
        };
        let mut doc = Doc::new(host_cb, 1 as *mut c_void);
        doc.styled_measure = Some(gpui_styled_measure_text);
        doc.styled_font_metrics = Some(gpui_styled_font_metrics);
        doc.supports_inline_fragments = true;
        doc.layout.html_pickers = true;
        doc.viewport_w = width;
        doc.viewport_h = height;
        doc.dpr = dpr;
        doc
    }

    /// Load `src` into this host's (empty) document: its stylesheet, the baked first frame when
    /// it has one, then the JS runtime and the bundle.
    pub(crate) fn load_bundle(&mut self, src: &BundleSource) -> Result<(), String> {
        self.launch_screen = src.screen.clone();
        self.launch_screen_params = src.screen_params.clone();
        self.set_bundle_dir(src.bundle_dir.clone());
        // `app.css` goes in first, under its key: a baked frame's embedded copy of it then adds
        // only its own scoped rules, and a dev server's new `app.css` replaces all of it.
        if let Some(dir) = &src.bundle_dir {
            self.try_load_sibling_css(dir);
        }
        if let Some(baked) = &src.baked_bytes {
            self.set_screen(src.screen.clone());
            self.set_screen_params(src.screen_params.as_deref());
            self.load_baked_first_frame(baked, Some(&src.bundle_bytes))
                .map_err(|e| format!("failed to load baked frame: {e:?}"))?;
        } else if let Some(dir) = &src.bundle_dir {
            self.set_screen_params(src.screen_params.as_deref());
            self.resolve_and_load_screen_frame(dir, &src.bundle_bytes, src.screen.as_deref());
        } else {
            self.set_screen(src.screen.clone());
            self.set_screen_params(src.screen_params.as_deref());
        }
        self.boot_hermes_and_eval(&src.bundle_bytes, &src.source_url)
    }

    /// Show `src` in place of what this host shows now (a dev server's `reload`): a new JS
    /// runtime over a new document, for the same window, viewport and environment. The host's
    /// handles, its dev server connection, its module handler and its storage stay.
    pub(crate) fn reload_bundle(&mut self, src: &BundleSource) -> Result<(), String> {
        let was_visible = self.visibility_sent;
        self.reset_document();
        self.load_bundle(src)?;
        // The new runtime starts visible; a hidden window says so again.
        if !was_visible {
            self.set_visibility(false);
        }
        self.commit_current();
        Ok(())
    }

    /// Drop the JS runtime and the document, and everything this host holds about them.
    fn reset_document(&mut self) {
        // The runtime first: its finalizers and host callbacks reach into the document.
        self.runtime = None;

        let st = &mut *self.state;
        for module in st.modules.values_mut() {
            module.cancel_subscriptions(&st.host_handle);
        }
        st.sockets.clear();
        st.timers.clear();
        st.rafs.clear();
        st.last_commit = CommitStats::default();
        for cancels in [&st.fetch_cancels, &st.stream_cancels] {
            if let Ok(mut map) = cancels.lock() {
                for cancel in map.values() {
                    cancel.store(true, Ordering::Release);
                }
                map.clear();
            }
        }
        // What the old runtime still awaits (a fetch, a module's promise) is not for the new one.
        st.host_handle.epoch += 1;
        st.image_picker = ImagePicker::default();

        let old = &self.doc;
        let (dark, rtl, locale, insets) = (old.dark_mode, old.rtl, old.locale.clone(), old.safe_insets);
        let (external_header, external_tabbar) = (old.external_header, old.external_tabbar);
        let mut doc = Self::new_doc(st, old.viewport_w, old.viewport_h, old.dpr);
        unsafe {
            doc.set_environment(dark, doc.dpr, rtl, &locale);
            doc.set_root_insets(insets[0], insets[1], insets[2], insets[3]);
            doc.set_external_chrome(external_header, external_tabbar);
        }
        self.doc = doc;

        self.active_screen = None;
        self.active_screen_group = None;
        self.active_screen_params_json = None;
        self.virtual_lists.clear();
        self.synced_images.clear();
        self.decoded_image_notified.clear();
        // Asset paths resolve against the bundle directory, which a new build changes.
        self.media_cache = SharedMediaCache::default();
        self.text_edits.clear();
        self.focused_value_on_entry = None;
        self.a11y_tracker = A11yLiveTracker::default();
        self.pointer_down = false;
        self.pointer_over = 0;
        self.touch_action_lock = 0;
        self.visibility_sent = true;
        self.pending_host_events.clear();
        self.visual_viewport_emitted = false;
        self.separate_modal_layer = false;
        self.views_before_hermes = 0;
        self.views_created_on_adopt = 0;
        self.baked_loaded = false;
        self.document_epoch += 1;
    }

    /// See `document_epoch`.
    pub(crate) fn document_epoch(&self) -> u64 {
        self.document_epoch
    }

    pub(crate) fn wake_signal(&self) -> Arc<WakeSignal> {
        self.state.host_handle.wake.clone()
    }

    /// Connect to the dev server at `addr` (`host:port`), which this host shows `build` of. Its
    /// frames arrive as host commands ([`BakeDesktopHost::drain_host_commands`]); JS console
    /// lines go to it from now on.
    pub(crate) fn connect_dev_server(&mut self, addr: &str, build: u32) {
        let Some(addr) = crate::dev_client::normalize_addr(addr) else { return };
        let handle = self.host_handle();
        let client = DevClient::connect(addr, dev_platform_name(), build, move |frame| handle.dev_frame(frame));
        self.state.dev_console = Some(client.sender());
        self.dev_build = build;
        self.dev = Some(client);
    }

    /// Tell the dev server the build this host was started with is on screen, `ms` after the
    /// host started.
    pub(crate) fn report_dev_shown(&self) {
        let phase = if self.runtime.is_some() { "hydrated" } else { "baked" };
        self.dev_send(HostFrame::Shown { build: self.dev_build, ms: self.state.now_ms(), phase });
    }

    fn dev_send(&self, frame: HostFrame) {
        if let Some(dev) = &self.dev {
            dev.send(frame);
        }
    }

    /// Apply one dev server frame and answer it. Returns whether the host should exit.
    fn apply_dev_frame(&mut self, frame: ServerFrame) -> bool {
        let started = Instant::now();
        let ms = |since: Instant| since.elapsed().as_secs_f64() * 1000.0;
        match frame {
            ServerFrame::Css { seq, key, css } => {
                unsafe { self.doc.set_stylesheet(&key, &css) };
                self.commit_current();
                self.dev_send(HostFrame::Applied { seq, level: 0, ms: ms(started) });
            }
            ServerFrame::Js { seq, modules: _, bytes } => {
                let result = match &self.runtime {
                    Some(rt) => rt.eval_bundle(&bytes, &format!("hmr-{seq}.hbc")).map(|()| {
                        // The patch's own account of how far it had to go (1: the changed
                        // modules' components, 2: the whole tree again), 1 when it left none.
                        rt.take_global_number("__bakeHmrLastLevel")
                            .filter(|level| (0.0..=3.0).contains(level))
                            .map_or(1, |level| level as u8)
                    }),
                    None => Err(format!("{}: no JS runtime to patch", crate::dev_client::NEEDS_RELOAD_MARKER)),
                };
                self.commit_current();
                self.dev_send(match result {
                    Ok(level) => HostFrame::Applied { seq, level, ms: ms(started) },
                    Err(message) => HostFrame::js_error(seq, message),
                });
            }
            ServerFrame::Reload { seq, build, dir } => {
                let result = BundleSource::from_dir(&dir, self.launch_screen.clone(), self.launch_screen_params.clone())
                    .and_then(|src| self.reload_bundle(&src));
                match result {
                    Ok(()) => {
                        self.dev_build = build;
                        if let Some(dev) = &self.dev {
                            dev.set_build(build);
                        }
                        let ms = ms(started);
                        self.dev_send(HostFrame::Applied { seq, level: 3, ms });
                        self.dev_send(HostFrame::Shown { build, ms, phase: "hydrated" });
                    }
                    Err(message) => self.dev_send(HostFrame::Error { seq, message, needs_reload: false }),
                }
            }
            ServerFrame::Restart { .. } => return true,
        }
        false
    }

    /// Returns the shared thread-safe decoded media cache so `BakeGpuiRootElement` paints
    /// background-decoded `RenderImage`s without ever blocking on the UI thread.
    pub fn shared_media_cache(&self) -> SharedMediaCache {
        self.media_cache.clone()
    }

    pub fn set_async_images(&mut self, enabled: bool) {
        self.async_images = enabled;
    }

    pub fn pending_image_decodes(&self) -> usize {
        self.media_cache.pending_count()
    }

    pub fn has_active_network_or_image_work(&self) -> bool {
        self.media_cache.pending_count() > 0
            || self
                .state
                .fetch_cancels
                .lock()
                .is_ok_and(|m| !m.is_empty())
            || self
                .state
                .stream_cancels
                .lock()
                .is_ok_and(|m| !m.is_empty())
    }

    /// Block up to `timeout` draining background image decodes (useful for deterministic
    /// headless checks and `parity5` screenshot capture).
    pub fn wait_for_pending_images(&mut self, timeout: Duration) -> bool {
        let deadline = Instant::now() + timeout;
        loop {
            let (n, _) = self.drain_host_commands();
            if self.media_cache.pending_count() == 0 && n == 0 && !self.has_pending_host_commands() {
                return true;
            }
            if Instant::now() >= deadline {
                return self.media_cache.pending_count() == 0;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    pub fn set_bundle_dir(&mut self, dir: Option<PathBuf>) {
        if dir != self.bundle_dir {
            self.bundle_image_sizes = None;
        }
        // The bundle's fonts and `@font-face` manifest rules join the text measure (Windows),
        // matching Chromium's `@font-face` (WOFF2, variable `wght`, `unicode-range`, `local()`).
        if dir.as_deref() != self.bundle_dir.as_deref() && dir.is_some() {
            if let Some(d) = dir.as_deref() {
                let reg = crate::fonts::AppFontRegistry::from_bundle_dir(d);
                let faces = reg.font_face_set().clone();
                *self.state.app_fonts.borrow_mut() = reg;
                crate::text_measure::install_with_faces(Some(d), faces);
            } else {
                crate::text_measure::install(dir.as_deref());
            }
            unsafe {
                if !self.doc.root.is_null() {
                    mark_dirty(self.doc.root, bake_core::node::DIRTY_LAYOUT | bake_core::node::DIRTY_SUBTREE);
                }
            }
        }
        if dir.is_none() {
            *self.state.app_fonts.borrow_mut() = crate::fonts::AppFontRegistry::default();
        }
        self.bundle_dir = dir;
    }

    pub(crate) fn app_fonts(&self) -> Rc<RefCell<crate::fonts::AppFontRegistry>> {
        self.state.app_fonts.clone()
    }

    /// Record the attached native desktop window handle (`HWND` on Windows, `NSWindow *` on macOS)
    /// so `native.BakeDialogs` can present native system dialogs. Pass `0` when detached/headless.
    pub fn set_native_window(&self, raw_handle: usize) {
        self.state.native_window.store(raw_handle, Ordering::Release);
    }

    pub fn clear_native_window(&self) {
        self.state.native_window.store(0, Ordering::Release);
    }

    pub fn native_window(&self) -> usize {
        self.state.native_window.load(Ordering::Acquire)
    }

    pub(crate) fn present_image_picker(&mut self, cx: &gpui::App) {
        self.state.image_picker.present(cx, &self.state.host_handle);
    }

    /// Control whether `BakeGpuiRootElement` omits modal overlays (because `BakeGpuiView` renders
    /// them in a full-window overlay above the custom titlebar).
    pub fn set_separate_modal_layer(&mut self, separate: bool) {
        self.separate_modal_layer = separate;
    }

    pub fn separate_modal_layer(&self) -> bool {
        self.separate_modal_layer
    }

    /// Register a GPUI view factory using the same stable type ID as defineCustomView.
    pub fn register_view(&mut self, view: crate::ViewDefinition) -> Result<(), String> {
        if self.runtime.is_some() {
            return Err("register views before loading the bundle".into());
        }
        if view.name.is_empty() {
            return Err("expected a nonempty native view name".into());
        }
        let id = bake_core::custom_view::custom_view_type_id(view.name);
        if let Some(existing) = self.views.get(&id) {
            return Err(format!("native views {} and {} share type ID {id}", existing.name, view.name));
        }
        self.views.insert(id, view);
        Ok(())
    }

    /// Expose a module on this host before booting Hermes.
    pub fn register_module(&mut self, module: crate::ModuleDefinition) -> Result<(), String> {
        if self.runtime.is_some() {
            return Err("register modules before loading the bundle".into());
        }
        if self.state.modules.contains_key(module.name) {
            return Err(format!("duplicate native module: {}", module.name));
        }
        self.state.modules.insert(module.name, module);
        Ok(())
    }

    /// Install a custom native module handler invoked before built-in desktop modules.
    pub fn set_module_handler(&mut self, handler: DesktopModuleHandler) {
        self.state.module_handler = Some(handler);
        if let Some(rt) = &self.runtime {
            rt.set_global("__bakeDesktopCustomModules", &JsiValue::Bool(true));
        }
    }

    /// Returns a cloneable, thread-safe (`Send + Sync`) handle for settling async promises,
    /// emitting host events into Hermes, and requesting application quit.
    pub fn host_handle(&self) -> DesktopHostHandle {
        self.state.host_handle.clone()
    }

    pub fn has_custom_module_handler(&self) -> bool {
        self.state.module_handler.is_some()
    }

    pub fn has_pending_host_commands(&self) -> bool {
        self.state.cmd_pending.load(Ordering::Acquire)
    }

    fn dispatch_or_queue_host_event(&mut self, name: &str, payload: JsiValue) {
        let safe_name = name.replace('\0', "");
        if let Some(rt) = &self.runtime {
            rt.dispatch_host_event(&safe_name, &payload);
        } else {
            self.pending_host_events.push((safe_name, payload));
        }
    }

    /// Notify JS Page Visibility (`document.visibilityState` / `visibilitychange`) of a visibility
    /// transition. Duplicate states are ignored; transitions before Hermes boots are queued and
    /// flushed right after the initial commit.
    pub fn set_visibility(&mut self, visible: bool) {
        if visible == self.visibility_sent {
            return;
        }
        self.visibility_sent = visible;
        let payload = JsiValue::String(if visible { "visible" } else { "hidden" }.to_owned());
        self.dispatch_or_queue_host_event("__bakeVisibility", payload);
        if self.runtime.is_some() {
            self.commit_current();
        }
    }

    fn emit_visual_viewport(&mut self) {
        let w = self.doc.viewport_w as f64;
        let h = self.doc.viewport_h as f64;
        let (sx, sy) = if self.doc.root.is_null() {
            (0.0, 0.0)
        } else {
            unsafe { ((*self.doc.root).scroll_x as f64, (*self.doc.root).scroll_y as f64) }
        };
        let payload = JsiValue::Object(vec![
            ("width".to_owned(), JsiValue::Number(w)),
            ("height".to_owned(), JsiValue::Number(h)),
            ("offsetLeft".to_owned(), JsiValue::Number(0.0)),
            ("offsetTop".to_owned(), JsiValue::Number(0.0)),
            ("pageLeft".to_owned(), JsiValue::Number(sx)),
            ("pageTop".to_owned(), JsiValue::Number(sy)),
            ("scale".to_owned(), JsiValue::Number(1.0)),
        ]);
        self.visual_viewport_emitted = true;
        self.dispatch_or_queue_host_event("__bakeVisualViewport", payload);
    }

    /// Drain all queued [`HostCommand`]s sent through [`DesktopHostHandle`] (settling async
    /// promises, dispatching host events, and observing quit requests).
    /// Returns `(processed_count, should_quit)`.
    pub fn drain_host_commands(&mut self) -> (usize, bool) {
        let mut total_processed = 0usize;
        let mut should_quit = false;

        // Loop up to 8 passes so chained immediate promise settlements resolve cleanly.
        for _ in 0..8 {
            let mut batch = Vec::new();
            while let Ok(cmd) = self.state.cmd_rx.try_recv() {
                batch.push(cmd);
            }
            self.state.cmd_pending.store(false, Ordering::Release);
            if batch.is_empty() {
                break;
            }
            let mut pass_processed = 0usize;
            for cmd in batch {
                match cmd {
                    HostCommand::SettlePromise { epoch, req_id, result } => {
                        if let Some(rt) = self.runtime.as_ref().filter(|_| epoch == self.state.host_handle.epoch) {
                            self.state.image_picker.settled(req_id);
                            match &result {
                                Ok(val) => rt.settle_promise(req_id, Ok(val)),
                                Err(err) => {
                                    let safe = err.replace('\0', "");
                                    rt.settle_promise(req_id, Err(&safe));
                                }
                            }
                        }
                        pass_processed += 1;
                    }
                    HostCommand::SettleFetch {
                        epoch,
                        req_id,
                        status,
                        headers,
                        body,
                        error,
                    } => {
                        if let Some(rt) = self.runtime.as_ref().filter(|_| epoch == self.state.host_handle.epoch) {
                            let hdr_val = JsiValue::Object(
                                headers
                                    .into_iter()
                                    .map(|(k, v)| (k, JsiValue::String(v)))
                                    .collect(),
                            );
                            let safe_b = body.replace('\0', "");
                            let safe_e = error.map(|e| e.replace('\0', ""));
                            rt.settle_fetch(req_id, status, &hdr_val, &safe_b, safe_e.as_deref());
                        }
                        pass_processed += 1;
                    }
                    HostCommand::ImageDecoded { src, result } => {
                        self.apply_decoded_image_result(&src, &result);
                        pass_processed += 1;
                    }
                    HostCommand::SocketEvent { epoch, id, kind, data } => {
                        if epoch != self.state.host_handle.epoch || !self.state.sockets.contains_key(&id) {
                            continue;
                        }
                        if matches!(kind, "close" | "error") {
                            self.state.sockets.remove(&id);
                        }
                        let mut fields = vec![
                            ("id".into(), JsiValue::Number(id as f64)),
                            ("type".into(), JsiValue::String(kind.into())),
                        ];
                        if let JsiValue::Object(close) = data {
                            fields.extend(close);
                        } else {
                            fields.push(("data".into(), data));
                        }
                        self.dispatch_or_queue_host_event("WebSocket", JsiValue::Object(fields));
                        pass_processed += 1;
                    }
                    HostCommand::ViewEvent { epoch, layout_id, name, detail } => {
                        if let Some(rt) = self.runtime.as_ref().filter(|_| epoch == self.state.host_handle.epoch) {
                            // A layout ID includes the slot generation, so a recycled address cannot receive an old event.
                            let target = unsafe { find_live_node(self.doc.root, |n| u64::from(n.layout_id) == layout_id) };
                            if !target.is_null() {
                                rt.dispatch_event(target, &name, 0.0, Some(&detail));
                                pass_processed += 1;
                            }
                        }
                    }
                    HostCommand::EmitHostEvent { epoch, name, payload } => {
                        if epoch.is_none_or(|e| e == self.state.host_handle.epoch) {
                            self.dispatch_or_queue_host_event(&name, payload);
                        }
                        pass_processed += 1;
                    }
                    HostCommand::StreamChunk { stream_id, bytes } => {
                        let handled = self
                            .runtime
                            .as_ref()
                            .is_some_and(|rt| rt.dispatch_stream_chunk(stream_id, &bytes));
                        if !handled {
                            let text = String::from_utf8_lossy(&bytes).into_owned();
                            let payload = JsiValue::Object(vec![
                                ("id".to_owned(), JsiValue::Number(stream_id as f64)),
                                ("chunk".to_owned(), JsiValue::String(text)),
                            ]);
                            self.dispatch_or_queue_host_event("HttpStream.chunk", payload);
                        }
                        pass_processed += 1;
                    }
                    HostCommand::SetVisibility(visible) => {
                        if visible != self.visibility_sent {
                            self.set_visibility(visible);
                            pass_processed += 1;
                        }
                    }
                    HostCommand::A11yAction {
                        node_key,
                        action,
                        value,
                    } => {
                        if self.a11y_perform_action(node_key, &action, value.as_deref()) {
                            pass_processed += 1;
                        }
                    }
                    HostCommand::Quit => {
                        should_quit = true;
                        pass_processed += 1;
                    }
                    HostCommand::Dev(frame) => {
                        should_quit |= self.apply_dev_frame(frame);
                        pass_processed += 1;
                    }
                }
            }
            total_processed += pass_processed;
            if pass_processed > 0 {
                self.commit_current();
            }
            if should_quit {
                break;
            }
        }

        (total_processed, should_quit)
    }

    pub fn set_default_font_family(&mut self, family: Option<String>, single_face: bool) {
        self.state.default_font_family = family.map(SharedString::from);
        self.state.single_face_font = single_face;
        unsafe {
            if !self.doc.root.is_null() {
                mark_dirty(self.doc.root, bake_core::node::DIRTY_LAYOUT | bake_core::node::DIRTY_SUBTREE);
            }
        }
    }

    pub fn default_font_family(&self) -> Option<&str> {
        self.state.default_font_family.as_ref().map(|s| s.as_ref())
    }

    pub fn is_single_face_font(&self) -> bool {
        self.state.single_face_font
    }

    pub fn set_ellipsis_cmap_glyph(&mut self, gid: Option<u32>) {
        self.state.ellipsis_cmap_glyph = gid;
    }

    pub fn ellipsis_cmap_glyph(&self) -> Option<u32> {
        self.state.ellipsis_cmap_glyph
    }

    pub fn ensure_text_system(&mut self, ts: Arc<WindowTextSystem>) {
        if self.state.text_system.is_none() {
            self.state.text_system = Some(ts);
            unsafe {
                if !self.doc.root.is_null() {
                    mark_dirty(self.doc.root, bake_core::node::DIRTY_LAYOUT | bake_core::node::DIRTY_SUBTREE);
                }
            }
        }
    }

    pub fn set_environment(&mut self, dark: bool, dpr: f32, rtl: bool, locale: &str) {
        // Text is laid out in device px (zoom-for-DSF), as Chromium does at this scale.
        bake_text::TextSystem::set_device_scale(f64::from(dpr));
        unsafe { self.doc.set_environment(dark, dpr, rtl, locale) };
    }

    pub fn layout_dump_json(&self) -> String {
        let raw = unsafe { self.doc.layout_dump_json() };
        let Ok(mut val) = serde_json::from_str::<serde_json::Value>(&raw) else {
            return raw;
        };
        let font_name = self
            .state
            .default_font_family
            .as_ref()
            .map_or("system-ui", |s| s.as_ref())
            .to_owned();
        if let Some(nodes) = val.get_mut("nodes").and_then(|v| v.as_array_mut()) {
            for n in nodes.iter_mut() {
                if let Some(obj) = n.as_object_mut() {
                    let (is_text_role, is_btn, has_text) = {
                        let role = obj.get("role").and_then(|v| v.as_str()).unwrap_or("");
                        let txt = obj.get("text").and_then(|v| v.as_str()).unwrap_or("");
                        (
                            matches!(role, "text" | "styledButton" | "button"),
                            matches!(role, "styledButton" | "button"),
                            !txt.is_empty(),
                        )
                    };
                    if has_text && is_text_role {
                        obj.insert("font".into(), serde_json::Value::String(font_name.clone()));
                        let fs = obj.get("fontSize").and_then(|v| v.as_f64()).unwrap_or(16.0) as f32;
                        let lh = obj
                            .get("lineHeight")
                            .and_then(|v| v.as_str())
                            .and_then(|s| s.strip_suffix("px"))
                            .and_then(|s| s.parse::<f32>().ok())
                            .unwrap_or((fs * 1.2).max(1.0));
                        let h = obj
                            .get("rect")
                            .and_then(|v| v.as_array())
                            .and_then(|a| a.get(3))
                            .and_then(|v| v.as_f64())
                            .unwrap_or(lh as f64) as f32;
                        let est_lines = if is_btn {
                            1
                        } else {
                            (h / lh.max(1.0)).round().max(1.0) as u32
                        };
                        // The core reports the lines its text measure laid the text out in; the
                        // box height is only a fallback (padding or a fixed height make it taller).
                        obj.entry("lines").or_insert_with(|| serde_json::Value::from(est_lines));
                    }
                    obj.remove("node_ptr");
                    obj.remove("text_node_ptr");
                }
            }
        }
        if let Some(obj) = val.as_object_mut() {
            obj.insert(
                "source".into(),
                serde_json::Value::String(if cfg!(target_os = "macos") { "mac" } else { "windows" }.into()),
            );
        }
        val.to_string()
    }

    pub fn scroll_container_for_test(&mut self, test_id: Option<&str>, x: f32, y: f32) -> Option<(f32, f32)> {
        let target = match test_id {
            None | Some("root") => self.doc.root,
            Some(id) => {
                fn find_by_id(node: *mut Node, id: &str) -> *mut Node {
                    if node.is_null() {
                        return std::ptr::null_mut();
                    }
                    unsafe {
                        if (*node).removed {
                            return std::ptr::null_mut();
                        }
                        if (*node).id.as_deref() == Some(id)
                            || (*node).attributes.iter().any(|(k, v)| k == "data-testid" && v == id)
                        {
                            return node;
                        }
                        for &c in &(*node).children {
                            let hit = find_by_id(c, id);
                            if !hit.is_null() {
                                return hit;
                            }
                        }
                    }
                    std::ptr::null_mut()
                }
                find_by_id(self.doc.root, id)
            },
        };
        if target.is_null() {
            return None;
        }
        let (old_x, old_y) = unsafe { ((*target).scroll_x, (*target).scroll_y) };
        unsafe {
            if (*target).is_root {
                self.doc.set_scroll_offset(target, x, y);
            } else {
                self.doc.scroll_to(target, x, y, false);
            }
        }
        self.commit_current();
        let offset = unsafe { ((*target).scroll_x, (*target).scroll_y) };
        if target == self.doc.root {
            if offset.1 != old_y {
                self.notify_page_scroll(offset.1);
            }
        } else if offset.0 != old_x || offset.1 != old_y {
            if let Some(rt) = &self.runtime {
                let payload = JsiValue::Object(vec![
                    ("x".to_owned(), JsiValue::Number(offset.0 as f64)),
                    ("y".to_owned(), JsiValue::Number(offset.1 as f64)),
                ]);
                rt.dispatch_event(target, "scroll", offset.1 as f64, Some(&payload));
            }
            self.commit_current();
        }
        Some(offset)
    }

    /// Run a stateful parity5 test action (`tap`, `focus`, `fill`, `key`) after hydration.
    pub fn run_test_action(
        &mut self,
        kind: &str,
        target: Option<&str>,
        value: Option<&str>,
    ) -> Result<(), String> {
        fn subtree_text(node: *mut Node, out: &mut String) {
            if node.is_null() {
                return;
            }
            unsafe {
                if (*node).removed {
                    return;
                }
                if let Some(txt) = (*node).text.as_deref() {
                    let trimmed = txt.trim();
                    if !trimmed.is_empty() {
                        if !out.is_empty() && !out.ends_with(' ') {
                            out.push(' ');
                        }
                        out.push_str(trimmed);
                    }
                }
                for &c in &(*node).children {
                    subtree_text(c, out);
                }
            }
        }
        fn find_by_spec(root: *mut Node, spec: &str) -> *mut Node {
            if let Some(needle) = spec.strip_prefix("text:") {
                let mut interactive_hit: *mut Node = std::ptr::null_mut();
                let mut fallback_hit: *mut Node = std::ptr::null_mut();
                fn walk_text(
                    node: *mut Node,
                    needle: &str,
                    interactive_hit: &mut *mut Node,
                    fallback_hit: &mut *mut Node,
                ) {
                    if node.is_null() {
                        return;
                    }
                    unsafe {
                        if (*node).removed || (*node).computed.is_hidden() {
                            return;
                        }
                        let mut text = String::new();
                        subtree_text(node, &mut text);
                        let trimmed = text.split_whitespace().collect::<Vec<_>>().join(" ");
                        if trimmed == needle {
                            let is_interactive = matches!(
                                (*node).kind,
                                Tag::Button | Tag::Pressable | Tag::A | Tag::Input | Tag::Textarea | Tag::TextInput
                            ) || ((*node).handlers & HANDLER_PRESS) != 0
                                || (*node).attributes.iter().any(|(k, v)| {
                                    k == "role"
                                        && matches!(
                                            v.as_str(),
                                            "button" | "tab" | "combobox" | "menuitem" | "option"
                                        )
                                });
                            if is_interactive && interactive_hit.is_null() {
                                *interactive_hit = node;
                            }
                            *fallback_hit = node;
                        }
                        for &c in &(*node).children {
                            walk_text(c, needle, interactive_hit, fallback_hit);
                        }
                    }
                }
                walk_text(root, needle, &mut interactive_hit, &mut fallback_hit);
                return if !interactive_hit.is_null() {
                    interactive_hit
                } else {
                    fallback_hit
                };
            }
            fn find_by_id(node: *mut Node, id: &str) -> *mut Node {
                if node.is_null() {
                    return std::ptr::null_mut();
                }
                unsafe {
                    if (*node).removed {
                        return std::ptr::null_mut();
                    }
                    if (*node).id.as_deref() == Some(id)
                        || (*node).attributes.iter().any(|(k, v)| k == "data-testid" && v == id)
                    {
                        return node;
                    }
                    for &c in &(*node).children {
                        let hit = find_by_id(c, id);
                        if !hit.is_null() {
                            return hit;
                        }
                    }
                }
                std::ptr::null_mut()
            }
            find_by_id(root, spec)
        }
        fn abs_doc_rect(node: *mut Node) -> (f32, f32, f32, f32) {
            unsafe {
                let f = (*node).applied.frame.unwrap_or_default();
                let mut x = f.x;
                let mut y = f.y;
                let w = f.w;
                let h = f.h;
                let mut p = (*node).parent;
                while !p.is_null() {
                    let pf = (*p).applied.frame.unwrap_or_default();
                    x += pf.x - (*p).scroll_x;
                    y += pf.y - (*p).scroll_y;
                    p = (*p).parent;
                }
                (x, y, w, h)
            }
        }

        match kind {
            "tap" => {
                let spec = target.ok_or_else(|| "tap action missing target".to_owned())?;
                let node = find_by_spec(self.doc.root, spec);
                if node.is_null() {
                    return Err(format!("tap: no element matching {spec}"));
                }
                let vh = self.doc.viewport_h.max(1.0);
                let (mut x, mut y, w, h) = abs_doc_rect(node);
                if y + h > vh || y < 0.0 {
                    let desired = (y - vh * 0.4).max(0.0);
                    unsafe {
                        self.doc.set_scroll_offset(self.doc.root, 0.0, desired);
                    }
                    self.commit_current();
                    let rect = abs_doc_rect(node);
                    x = rect.0;
                    y = rect.1;
                }
                let cx = x + (w * 0.5).max(1.0);
                let cy = y + (h * 0.5).max(1.0);
                self.handle_pointer_down(cx, cy);
                self.handle_pointer_up(cx, cy);
                let handled = self.handle_click(cx, cy);
                if !handled {
                    let mut cur = node;
                    while !cur.is_null() {
                        let mask = unsafe { (*cur).handlers };
                        if (mask & HANDLER_PRESS) != 0 {
                            if let Some(rt) = &self.runtime {
                                rt.dispatch_event(cur, "press", 0.0, None);
                                self.commit_current();
                                break;
                            }
                        }
                        cur = unsafe { (*cur).parent };
                    }
                }
                Ok(())
            }
            "focus" => {
                let spec = target.ok_or_else(|| "focus action missing target".to_owned())?;
                let node = find_by_spec(self.doc.root, spec);
                if node.is_null() {
                    return Err(format!("focus: no element matching {spec}"));
                }
                self.set_focus_with_events(node, false);
                self.commit_current();
                Ok(())
            }
            "fill" => {
                let spec = target.ok_or_else(|| "fill action missing target".to_owned())?;
                let node = find_by_spec(self.doc.root, spec);
                if node.is_null() {
                    return Err(format!("fill: no element matching {spec}"));
                }
                self.set_focus_with_events(node, false);
                self.commit_text_mutation(node, value.unwrap_or("").to_owned(), true);
                self.commit_current();
                Ok(())
            }
            "key" => {
                let key = value.or(target).ok_or_else(|| "key action missing key".to_owned())?;
                self.handle_key_down(key, false);
                self.commit_current();
                Ok(())
            }
            other => Err(format!("unsupported parity5 action {other}")),
        }
    }

    pub fn load_stylesheet(&mut self, css: &str) {
        if !css.trim().is_empty() {
            unsafe { self.doc.load_stylesheet(css) };
        }
    }

    /// Auto-load `app.css` alongside `app.hbc` / `frame.baked` when present in `dir`.
    pub fn try_load_sibling_css(&mut self, dir: &Path) -> bool {
        if self.bundle_dir.is_none() {
            self.bundle_dir = Some(dir.to_path_buf());
        }
        let css_path = dir.join("app.css");
        if let Ok(css) = std::fs::read_to_string(&css_path) {
            if !css.trim().is_empty() {
                // Under its key, so a dev server's `css` frame for `app.css` replaces it in place.
                unsafe { self.doc.set_stylesheet("app.css", &css) };
                return true;
            }
        }
        false
    }

    pub fn set_screen(&mut self, screen: Option<String>) {
        self.active_screen = screen.and_then(|s| {
            let t = s.trim().to_string();
            if t.is_empty() { None } else { Some(t) }
        });
    }

    pub fn set_screen_params(&mut self, params_json: Option<&str>) {
        let parsed = params_json
            .map(bake_core::screen::parse_screen_params_json)
            .unwrap_or_default();
        self.active_screen_params_json = if parsed.is_empty() {
            None
        } else {
            Some(bake_core::screen::params_to_json(&parsed))
        };
    }

    pub fn active_screen_params_json(&self) -> Option<&str> {
        self.active_screen_params_json.as_deref()
    }

    pub fn set_screen_group_store_path(&mut self, path: PathBuf) {
        self.state.screen_group_store_path = Some(path);
    }

    pub fn active_screen_group(&self) -> Option<&str> {
        self.active_screen_group.as_deref()
    }

    pub fn active_screen(&self) -> Option<&str> {
        self.active_screen.as_deref()
    }

    /// Resolve launch screen + active group fail-closed (`explicit` + persisted `saved_group` ->
    /// `manifest.json`) and load its paired `.baked` frame if the screen is baked.
    pub fn resolve_and_load_screen_frame(
        &mut self,
        bundle_dir: &Path,
        bundle_bytes: &[u8],
        explicit_screen: Option<&str>,
    ) -> bake_core::screen::ResolvedScreen {
        if self.bundle_dir.is_none() {
            self.bundle_dir = Some(bundle_dir.to_path_buf());
        }
        if self.state.screen_group_store_path.is_none() {
            self.state.screen_group_store_path = Some(default_screen_group_store_path(bundle_dir));
        }
        let saved_group = self
            .state
            .screen_group_store_path
            .as_deref()
            .and_then(read_persisted_screen_group);
        let manifest_json = std::fs::read_to_string(bundle_dir.join("manifest.json")).ok();
        let resolved = bake_core::screen::resolve_screen(
            explicit_screen,
            saved_group.as_deref(),
            manifest_json.as_deref(),
        );
        self.active_screen = resolved.screen.clone();
        self.active_screen_group = resolved.group.clone();
        let raw_query = self
            .active_screen_params_json
            .as_deref()
            .map(bake_core::screen::parse_screen_params_json)
            .unwrap_or_default();
        let merged = bake_core::screen::build_frame_params(&resolved, &raw_query);
        self.active_screen_params_json = if merged.is_empty() {
            None
        } else {
            Some(bake_core::screen::params_to_json(&merged))
        };
        if let Some(ref rel) = resolved.frame_rel_path {
            let frame_path = bundle_dir.join(rel);
            if let Ok(bytes) = std::fs::read(&frame_path) {
                let _ = self.load_baked_first_frame(&bytes, Some(bundle_bytes));
            }
        }
        resolved
    }

    /// Cold-start step 1 (BEFORE Hermes): load `.baked` and lay out the first frame.
    pub fn load_baked_first_frame(
        &mut self,
        baked_bytes: &[u8],
        bundle_bytes: Option<&[u8]>,
    ) -> Result<CommitStats, BakedError> {
        let expected = bundle_bytes
            .filter(|b| b.len() >= 20)
            .map(compute_hbc_identity);
        load_baked_with_params(
            &mut self.doc,
            baked_bytes,
            expected,
            self.active_screen_params_json.as_deref(),
        )?;
        self.baked_loaded = true;
        let stats = self.commit_current();
        self.views_before_hermes = self.state.views_created;
        Ok(stats)
    }

    /// Cold-start step 2: boot Hermes, evaluate `.hbc`/`.js` bundle, adopt baked views,
    /// and record `views_created_on_adopt`.
    pub fn boot_hermes_and_eval(&mut self, bundle_bytes: &[u8], source_url: &str) -> Result<(), String> {
        self.boot_hermes_with_prelude(None, bundle_bytes, source_url)
    }

    /// Boot Hermes with an optional small JS prelude evaluated before `bundle_bytes`
    /// (e.g., injecting ephemeral test server URLs into `globalThis` without rebuilding `.hbc`).
    pub fn boot_hermes_with_prelude(
        &mut self,
        prelude_js: Option<&str>,
        bundle_bytes: &[u8],
        source_url: &str,
    ) -> Result<(), String> {
        let before = self.state.views_created;
        self.state.bundle_dir = self.bundle_dir.clone();
        let state_ptr: *mut SharedHostState = &mut *self.state;
        let jsi_env = JsiEnvC {
            ctx: state_ptr as *mut c_void,
            schedule_timeout: Some(gpui_schedule_timeout),
            cancel_timeout: Some(gpui_cancel_timeout),
            request_raf: Some(gpui_request_raf),
            cancel_raf: Some(gpui_cancel_raf),
            now_ms: Some(gpui_now_ms),
            console_log: Some(gpui_console_log),
            on_commit: Some(gpui_on_commit),
            fetch_start: Some(gpui_fetch_start),
            fetch_cancel: Some(gpui_fetch_cancel),
            invoke_module: Some(gpui_invoke_module),
            set_screen_group: Some(gpui_set_screen_group),
            platform_os: self._platform_cstr.as_ptr(),
            load_chunk: Some(gpui_load_chunk),
            ..Default::default()
        };
        let doc_ptr: *mut Doc = &mut *self.doc;
        let rt = unsafe {
            BakeRuntime::new(
                doc_ptr,
                &jsi_env,
                self.doc.viewport_w,
                self.doc.viewport_h,
                self.doc.dpr,
            )
        };
        if let Some(ref screen) = self.active_screen {
            rt.set_screen(Some(screen));
        }
        if let Some(ref group) = self.active_screen_group {
            rt.set_screen_group(Some(group));
        }
        if let Some(ref params_json) = self.active_screen_params_json {
            let parsed = bake_core::screen::parse_screen_params_json(params_json);
            if !parsed.is_empty() {
                let val = JsiValue::Object(
                    parsed
                        .into_iter()
                        .map(|(k, v)| (k, JsiValue::String(v)))
                        .collect(),
                );
                rt.set_screen_params(Some(&val));
            }
        }
        if !self.state.modules.is_empty() {
            let modules = self.state.modules.values()
                .map(|module| (module.name.to_owned(), module.bindings()))
                .collect();
            rt.set_global("__bakeDesktopModules", &JsiValue::Object(modules));
            if self.state.module_handler.is_some() {
                rt.set_global("__bakeDesktopCustomModules", &JsiValue::Bool(true));
            }
        }
        if self.state.module_handler.is_none() || !self.state.modules.is_empty() {
            rt.eval_bundle(include_bytes!("builtin_modules.js"), "builtin_modules.js")?;
        }
        if let Some(pre) = prelude_js {
            if !pre.trim().is_empty() {
                rt.eval_bundle(pre.as_bytes(), "prelude.js")?;
            }
        }
        rt.eval_bundle(bundle_bytes, source_url)?;
        self.runtime = Some(rt);
        self.flush_due_timers();
        self.commit_current();
        self.views_created_on_adopt = self.state.views_created.saturating_sub(before);

        // Flush any host events queued prior to Hermes boot (e.g. initial visibility),
        // then emit initial visualViewport state so JS listeners stay synced.
        let pending = std::mem::take(&mut self.pending_host_events);
        let had_pending = !pending.is_empty();
        if let Some(rt) = &self.runtime {
            for (name, payload) in pending {
                rt.dispatch_host_event(&name, &payload);
            }
        }
        if !self.visual_viewport_emitted {
            self.emit_visual_viewport();
        }
        if had_pending {
            self.commit_current();
        }
        Ok(())
    }

    pub fn set_viewport(&mut self, w: f32, h: f32, dpr: f32) {
        let changed =
            (self.doc.viewport_w - w).abs() > 0.5 || (self.doc.viewport_h - h).abs() > 0.5;
        self.doc.viewport_w = w;
        self.doc.viewport_h = h;
        self.doc.dpr = dpr;
        if let Some(rt) = &self.runtime {
            rt.update_viewport(w, h, dpr);
        }
        if changed || !self.visual_viewport_emitted {
            self.emit_visual_viewport();
        }
    }

    fn apply_decoded_image_result(&mut self, src: &str, result: &Result<(f32, f32), String>) {
        unsafe fn collect(node: *mut Node, src: &str, out: &mut Vec<*mut Node>) {
            if node.is_null() || (*node).removed {
                return;
            }
            if (*node).effective_view_kind() == VIEW_KIND_IMAGE
                && (*node).image_src.as_deref() == Some(src)
            {
                out.push(node);
            }
            for &c in &(*node).children {
                collect(c, src, out);
            }
        }
        let mut matched = Vec::new();
        unsafe { collect(self.doc.root, src, &mut matched) };
        for node_ptr in matched {
            let key = node_ptr as usize;
            if self
                .decoded_image_notified
                .get(&key)
                .is_some_and(|prev| prev == src)
            {
                continue;
            }
            self.decoded_image_notified.insert(key, src.to_owned());
            let has_load = (unsafe { (*node_ptr).handlers } & HANDLER_LOAD) != 0;
            match result {
                Ok((nw, nh)) => {
                    unsafe { self.doc.set_intrinsic_size(node_ptr, *nw, *nh) };
                    if has_load {
                        if let Some(rt) = &self.runtime {
                            let payload = JsiValue::Object(vec![
                                ("naturalWidth".to_owned(), JsiValue::Number(*nw as f64)),
                                ("naturalHeight".to_owned(), JsiValue::Number(*nh as f64)),
                            ]);
                            rt.dispatch_event(node_ptr, "load", 0.0, Some(&payload));
                        }
                    }
                }
                Err(msg) => {
                    if has_load {
                        if let Some(rt) = &self.runtime {
                            let payload = JsiValue::Object(vec![
                                ("error".to_owned(), JsiValue::String(msg.clone())),
                            ]);
                            rt.dispatch_event(node_ptr, "error", 0.0, Some(&payload));
                        }
                    }
                }
            }
        }
    }

    fn spawn_async_media_decode(&self, src: String) {
        if self.media_cache.mark_pending_if_absent(&src).is_some() {
            return;
        }
        let cache = self.media_cache.clone();
        let base_dir = self.bundle_dir.clone();
        let handle = self.state.host_handle.clone();
        std::thread::spawn(move || {
            match fetch_and_decode_media(&src, base_dir.as_deref()) {
                Ok(media) => {
                    let nat = media.natural_size();
                    cache.set_ready(&src, media);
                    handle.notify_image_decoded(src, Ok(nat));
                }
                Err(err) => {
                    cache.set_failed(&src, err.clone());
                    handle.notify_image_decoded(src, Err(err));
                }
            }
        });
    }

    fn sync_images(&mut self) -> Vec<ImageEvent> {
        unsafe fn walk(
            node: *mut Node,
            imgs: &mut Vec<(*mut Node, Option<String>)>,
            bg_urls: &mut Vec<String>,
        ) {
            if node.is_null() || (*node).removed {
                return;
            }
            if (*node).effective_view_kind() == VIEW_KIND_IMAGE {
                imgs.push((node, (*node).image_src.as_deref().map(ToOwned::to_owned)));
            }
            if let Some((url, _)) = &(*node).applied.background_image {
                if !url.is_empty() {
                    bg_urls.push(url.clone());
                }
            }
            for &c in &(*node).children {
                walk(c, imgs, bg_urls);
            }
        }
        let mut nodes = Vec::new();
        let mut bg_urls = Vec::new();
        unsafe { walk(self.doc.root, &mut nodes, &mut bg_urls) };
        let live: HashSet<usize> = nodes.iter().map(|&(n, _)| n as usize).collect();
        self.synced_images.retain(|k, _| live.contains(k));
        self.decoded_image_notified.retain(|k, _| live.contains(k));

        // Pre-warm remote CSS background-image URLs asynchronously
        for bg_url in bg_urls {
            if is_remote_url(&bg_url) && self.media_cache.get(&bg_url).is_none() {
                self.spawn_async_media_decode(bg_url);
            }
        }

        let mut events = Vec::new();
        for (node_ptr, src_opt) in nodes {
            let key = node_ptr as usize;
            let Some(src) = src_opt else {
                self.synced_images.remove(&key);
                self.decoded_image_notified.remove(&key);
                continue;
            };
            if self.synced_images.get(&key).is_some_and(|prev| prev == &src) {
                continue;
            }
            self.synced_images.insert(key, src.clone());
            self.decoded_image_notified.remove(&key);
            let has_load = (unsafe { (*node_ptr).handlers } & HANDLER_LOAD) != 0;

            // Reserve the image's box on the first layout, even if another node started its decode.
            if let (Some(dir), Some(file)) = (self.bundle_dir.as_deref(), src.strip_prefix("asset://")) {
                let sizes = self.bundle_image_sizes.get_or_insert_with(|| bundle_image_sizes(dir));
                if let Some(&(w, h)) = sizes.get(file.trim_start_matches('/')) {
                    unsafe { self.doc.set_intrinsic_size(node_ptr, w, h) };
                }
            }

            // Fast path: already decoded in SharedMediaCache
            if let Some(entry) = self.media_cache.get(&src) {
                match entry {
                    MediaCacheEntry::Ready(media) => {
                        let (nw, nh) = media.natural_size();
                        self.decoded_image_notified.insert(key, src.clone());
                        unsafe { self.doc.set_intrinsic_size(node_ptr, nw, nh) };
                        if has_load {
                            events.push(ImageEvent::Load { node: node_ptr, w: nw, h: nh });
                        }
                    }
                    MediaCacheEntry::Failed(msg) => {
                        self.decoded_image_notified.insert(key, src.clone());
                        if has_load {
                            events.push(ImageEvent::Error { node: node_ptr, msg });
                        }
                    }
                    MediaCacheEntry::Pending => {}
                }
                continue;
            }

            // Inline data:image/svg+xml is tiny pure-XML text (no raster decode or I/O) -> instant
            let inline_svg = src.trim().to_ascii_lowercase().starts_with("data:image/svg+xml");
            if !self.async_images || inline_svg {
                match load_source_bytes_ex(&src, self.bundle_dir.as_deref(), !self.async_images)
                    .and_then(|bytes| decode_media_from_bytes(&bytes))
                {
                    Ok(media) => {
                        let (nw, nh) = media.natural_size();
                        self.media_cache.set_ready(&src, media);
                        self.decoded_image_notified.insert(key, src.clone());
                        unsafe { self.doc.set_intrinsic_size(node_ptr, nw, nh) };
                        if has_load {
                            events.push(ImageEvent::Load { node: node_ptr, w: nw, h: nh });
                        }
                    }
                    Err(msg) => {
                        self.media_cache.set_failed(&src, msg.clone());
                        self.decoded_image_notified.insert(key, src.clone());
                        if has_load {
                            events.push(ImageEvent::Error { node: node_ptr, msg });
                        }
                    }
                }
            } else {
                // Non-blocking background decode for all raster, file, asset, and http(s) images!
                self.spawn_async_media_decode(src);
            }
        }
        events
    }

    pub fn commit_current(&mut self) -> CommitStats {
        let w = self.doc.viewport_w;
        let h = self.doc.viewport_h;
        let mut last_stats = CommitStats::default();
        for pass in 0..3 {
            let img_events = self.sync_images();
            last_stats = unsafe { self.doc.commit(w, h) };
            self.sync_virtual_lists();
            if img_events.is_empty() {
                break;
            }
            let Some(rt) = &self.runtime else {
                break;
            };
            let mut mutated = false;
            for ev in img_events {
                match ev {
                    ImageEvent::Load { node, w: nw, h: nh } => {
                        let payload = JsiValue::Object(vec![
                            ("naturalWidth".to_owned(), JsiValue::Number(nw as f64)),
                            ("naturalHeight".to_owned(), JsiValue::Number(nh as f64)),
                        ]);
                        if rt.dispatch_event(node, "load", 0.0, Some(&payload)) {
                            mutated = true;
                        }
                    }
                    ImageEvent::Error { node, msg } => {
                        let payload = JsiValue::Object(vec![
                            ("error".to_owned(), JsiValue::String(msg)),
                        ]);
                        if rt.dispatch_event(node, "error", 0.0, Some(&payload)) {
                            mutated = true;
                        }
                    }
                }
            }
            if !mutated || pass == 2 {
                last_stats = unsafe { self.doc.commit(w, h) };
                self.sync_virtual_lists();
                break;
            }
        }
        self.clamp_root_scroll();
        if let Some(tree) = self.a11y_tree() {
            self.a11y_tracker.observe(&tree);
        }
        last_stats
    }

    fn clamp_root_scroll(&mut self) {
        let root = self.doc.root;
        if root.is_null() {
            return;
        }
        unsafe {
            let content_h = self.doc.content_height();
            let max_y = (content_h.round() - self.doc.viewport_h).max(0.0);
            let cur_y = (*root).scroll_y;
            if cur_y > max_y + 0.01 || cur_y < 0.0 {
                let clamped_y = cur_y.clamp(0.0, max_y);
                let cur_x = (*root).scroll_x;
                self.doc.set_scroll_offset(root, cur_x, clamped_y);
            }
        }
    }

    pub fn sync_virtual_lists(&mut self) {
        unsafe fn walk(node: *mut Node, lists: &mut HashMap<usize, GpuiVirtualListState>) {
            if node.is_null() || (*node).removed {
                return;
            }
            if (*node).effective_view_kind() == VIEW_KIND_LIST {
                let count = (*node).computed.list_item_count as usize;
                let item_h = (*node).computed.list_item_height;
                let horiz = (*node).computed.list_horizontal;
                let pool = (*node).children.len();
                let entry = lists
                    .entry(node as usize)
                    .or_insert_with(|| GpuiVirtualListState::new(count, item_h, horiz, pool));
                entry.sync_config(count, item_h, horiz, pool);
            }
            for &c in &(*node).children {
                walk(c, lists);
            }
        }
        unsafe { walk(self.doc.root, &mut self.virtual_lists) };
    }

    pub fn build_scene(&mut self, w: f32, h: f32, dpr: f32) -> SceneFrame {
        if (self.doc.viewport_w - w).abs() > 0.5 || (self.doc.viewport_h - h).abs() > 0.5 {
            self.set_viewport(w, h, dpr);
        }
        self.commit_current();
        unsafe { build_scene_frame(&self.doc, &self.virtual_lists, &self.text_edits) }
    }

    /// Build the page scene, omitting modal top-layer overlays when `include_modal_overlays` is false.
    pub fn build_scene_split(
        &mut self,
        w: f32,
        h: f32,
        dpr: f32,
        include_modal_overlays: bool,
    ) -> SceneFrame {
        if (self.doc.viewport_w - w).abs() > 0.5 || (self.doc.viewport_h - h).abs() > 0.5 {
            self.set_viewport(w, h, dpr);
        }
        self.commit_current();
        unsafe {
            build_scene_frame_split(
                &self.doc,
                &self.virtual_lists,
                &self.text_edits,
                include_modal_overlays,
            )
        }
    }

    /// Build the full-window modal overlay scene spanning `(0, 0, win_w, win_h)` above GPUI chrome.
    pub fn build_modal_scene(&mut self, win_w: f32, win_h: f32) -> SceneFrame {
        self.doc.set_modal_viewport(win_w, win_h, 0.0, 0.0, 0.0, 0.0);
        self.commit_current();
        unsafe {
            build_modal_overlay_scene(
                &self.doc,
                &self.virtual_lists,
                &self.text_edits,
                win_w,
                win_h,
            )
        }
    }

    pub fn has_visible_native_header(&self) -> bool {
        !unsafe { collect_chrome_from_doc(&self.doc) }.0.is_empty()
    }

    pub fn set_external_chrome(&mut self, external_header: bool, external_tabbar: bool) {
        unsafe {
            self.doc.set_external_chrome(external_header, external_tabbar);
        }
    }

    pub fn chrome_headers(&self) -> Vec<crate::scene::HeaderPaint> {
        unsafe { collect_chrome_from_doc(&self.doc) }.0
    }

    pub fn chrome_tab_bars(&self) -> Vec<crate::scene::TabBarPaint> {
        unsafe { collect_chrome_from_doc(&self.doc) }.1
    }

    fn keyboard_press() -> JsiValue {
        JsiValue::Object(vec![("detail".to_owned(), JsiValue::Number(0.0))])
    }

    fn pointer_event_value(&self, x: f32, y: f32, buttons: u8) -> JsiValue {
        let (root_sx, root_sy) = if self.doc.root.is_null() {
            (0.0, 0.0)
        } else {
            unsafe { ((*self.doc.root).scroll_x, (*self.doc.root).scroll_y) }
        };
        let page_x = x + root_sx;
        let page_y = y + root_sy;
        JsiValue::Object(vec![
            ("pointerId".to_owned(), JsiValue::Number(1.0)),
            ("clientX".to_owned(), JsiValue::Number(x as f64)),
            ("clientY".to_owned(), JsiValue::Number(y as f64)),
            ("pageX".to_owned(), JsiValue::Number(page_x as f64)),
            ("pageY".to_owned(), JsiValue::Number(page_y as f64)),
            ("x".to_owned(), JsiValue::Number(x as f64)),
            ("y".to_owned(), JsiValue::Number(y as f64)),
            ("button".to_owned(), JsiValue::Number(0.0)),
            ("buttons".to_owned(), JsiValue::Number(buttons as f64)),
            ("pointerType".to_owned(), JsiValue::String("mouse".to_owned())),
        ])
    }

    fn resolve_touch_action_lock(hit: *mut Node) -> u8 {
        let mut cur = hit;
        while !cur.is_null() {
            let m = unsafe { (*cur).applied.handlers.unwrap_or((*cur).handlers) };
            if (m & HANDLER_TOUCH_ACTION_NONE) != 0 {
                return 1;
            }
            if (m & HANDLER_TOUCH_ACTION_PAN_X) != 0 {
                return 2;
            }
            if (m & HANDLER_TOUCH_ACTION_PAN_Y) != 0 {
                return 3;
            }
            cur = unsafe { (*cur).parent };
        }
        0
    }

    unsafe fn hit_test_desktop(&self, x: f32, y: f32) -> *mut Node {
        let hit = self.doc.hit_test(x, y);
        if self.virtual_lists.is_empty() {
            return hit;
        }
        // Check if (x, y) falls inside any virtualized List viewport with active scrolled slots
        let mut cur = hit;
        let mut list_node: *mut Node = std::ptr::null_mut();
        while !cur.is_null() {
            if (*cur).effective_view_kind() == VIEW_KIND_LIST {
                list_node = cur;
                break;
            }
            cur = (*cur).parent;
        }
        if list_node.is_null() {
            return hit;
        }
        let Some(vl) = self.virtual_lists.get(&(list_node as usize)) else {
            return hit;
        };
        let lr = bounding_client_rect(list_node);
        let local_x = x - lr.x;
        let local_y = y - lr.y;
        unsafe fn hit_test_slot_descendant(node: *mut Node, lx: f32, ly: f32) -> *mut Node {
            let n = &*node;
            if n.removed || n.computed.is_hidden() {
                return std::ptr::null_mut();
            }
            for &child in n.children.iter().rev() {
                let cn = &*child;
                if cn.removed || cn.computed.is_hidden() {
                    continue;
                }
                let cf = cn.applied.frame.unwrap_or_default();
                let cx = lx - cf.x;
                let cy = ly - cf.y;
                if cx >= 0.0 && cy >= 0.0 && cx <= cf.w && cy <= cf.h {
                    let deep = hit_test_slot_descendant(child, cx, cy);
                    if !deep.is_null() {
                        return deep;
                    }
                    return child;
                }
            }
            node
        }
        for (slot_idx, &slot_child) in (*list_node).children.iter().enumerate() {
            let Some((sx, sy)) = vl.slot_visual_offset(slot_idx) else {
                continue;
            };
            let sf = (*slot_child).applied.frame.unwrap_or_default();
            if local_x >= sx && local_x <= sx + sf.w && local_y >= sy && local_y <= sy + sf.h {
                return hit_test_slot_descendant(slot_child, local_x - sx, local_y - sy);
            }
        }
        hit
    }

    unsafe fn is_point_inside_top_layer_frame(node: *const Node, x: f32, y: f32) -> bool {
        if node.is_null() || (*node).removed {
            return false;
        }
        let mut ox = 0.0f32;
        let mut oy = 0.0f32;
        let mut cur = (*node).parent;
        while !cur.is_null() && !(*cur).is_root {
            let pf = (*cur).applied.frame.unwrap_or_default();
            ox += pf.x;
            oy += pf.y;
            cur = (*cur).parent;
        }
        let f = (*node).applied.frame.unwrap_or_default();
        let nx = ox + f.x + (*node).computed.transform.tx;
        let ny = oy + f.y + (*node).computed.transform.ty;
        x >= nx && y >= ny && x <= nx + f.w && y <= ny + f.h
    }

    unsafe fn is_descendant_of(mut node: *const Node, ancestor: *const Node) -> bool {
        while !node.is_null() {
            if node == ancestor {
                return true;
            }
            node = (*node).parent;
        }
        false
    }

    unsafe fn hit_test_sheet_descendant(node: *mut Node, lx: f32, ly: f32) -> *mut Node {
        let n = &*node;
        if n.removed || n.computed.is_hidden() {
            return std::ptr::null_mut();
        }
        for &child in n.children.iter().rev() {
            let cn = &*child;
            if cn.removed || cn.computed.is_hidden() {
                continue;
            }
            let cf = cn.applied.frame.unwrap_or_default();
            let cx = lx + n.scroll_x - cf.x;
            let cy = ly + n.scroll_y - cf.y;
            if cx >= 0.0 && cy >= 0.0 && cx <= cf.w && cy <= cf.h {
                let deep = Self::hit_test_sheet_descendant(child, cx, cy);
                if !deep.is_null() {
                    return deep;
                }
                return child;
            }
        }
        node
    }

    fn normalize_key_info(key: &str, key_char: Option<&str>) -> (String, String, u32) {
        let lower = key.to_ascii_lowercase();
        let printable_char = key_char.filter(|s| !s.is_empty() && !s.chars().all(|c| c.is_control()));
        match lower.as_str() {
            "enter" | "return" => ("Enter".to_owned(), "Enter".to_owned(), 13),
            "escape" | "esc" => ("Escape".to_owned(), "Escape".to_owned(), 27),
            "tab" => ("Tab".to_owned(), "Tab".to_owned(), 9),
            "backspace" => ("Backspace".to_owned(), "Backspace".to_owned(), 8),
            "delete" => ("Delete".to_owned(), "Delete".to_owned(), 46),
            "space" | " " => (" ".to_owned(), "Space".to_owned(), 32),
            "up" | "arrowup" => ("ArrowUp".to_owned(), "ArrowUp".to_owned(), 38),
            "down" | "arrowdown" => ("ArrowDown".to_owned(), "ArrowDown".to_owned(), 40),
            "left" | "arrowleft" => ("ArrowLeft".to_owned(), "ArrowLeft".to_owned(), 37),
            "right" | "arrowright" => ("ArrowRight".to_owned(), "ArrowRight".to_owned(), 39),
            "home" => ("Home".to_owned(), "Home".to_owned(), 36),
            "end" => ("End".to_owned(), "End".to_owned(), 35),
            "pageup" => ("PageUp".to_owned(), "PageUp".to_owned(), 33),
            "pagedown" => ("PageDown".to_owned(), "PageDown".to_owned(), 34),
            _ => {
                let mut chars = key.chars();
                if let (Some(ch), None) = (chars.next(), chars.next()) {
                    if ch.is_ascii_alphabetic() {
                        let up = ch.to_ascii_uppercase();
                        let k = printable_char.unwrap_or(key).to_owned();
                        return (k, format!("Key{up}"), up as u32);
                    }
                    if ch.is_ascii_digit() {
                        let k = printable_char.unwrap_or(key).to_owned();
                        return (k, format!("Digit{ch}"), ch as u32);
                    }
                    let k = printable_char.unwrap_or(key).to_owned();
                    let kc = k.chars().next().map(|c| c as u32).unwrap_or(0);
                    return (k.clone(), k, kc);
                }
                let k = printable_char.unwrap_or(key).to_owned();
                let kc = k.chars().next().map(|c| c as u32).unwrap_or(0);
                (k.clone(), k, kc)
            }
        }
    }

    fn key_event_value(key: &str, key_char: Option<&str>) -> (JsiValue, u32) {
        let (norm_key, code, key_code) = Self::normalize_key_info(key, key_char);
        let payload = JsiValue::Object(vec![
            ("key".to_owned(), JsiValue::String(norm_key)),
            ("code".to_owned(), JsiValue::String(code)),
            ("keyCode".to_owned(), JsiValue::Number(key_code as f64)),
            ("isComposing".to_owned(), JsiValue::Bool(false)),
        ]);
        (payload, key_code)
    }

    /// Resolve the GPUI OS mouse cursor for the currently hovered node, honoring explicit CSS
    /// `cursor` values (`pointer`, `text`, `not-allowed`, `default`, `grab`, `grabbing`,
    /// `crosshair`, resize cursors, `none`, etc.) and native interactive defaults (`<input>`/`<textarea>`
    /// -> `IBeam`, links -> `PointingHand`, disabled controls -> `Arrow`/`OperationNotAllowed`).
    pub fn hovered_cursor_style(&self) -> CursorStyle {
        let hit = self.doc.input.hovered;
        if hit.is_null() || unsafe { (*hit).removed } {
            return CursorStyle::Arrow;
        }
        unsafe {
            let is_disabled_node = |n: *const Node| -> bool {
                (*n).a11y.disabled || (*n).control.as_ref().is_some_and(|c| c.disabled)
            };
            let css_cursor = (*hit).computed.inherited.cursor;
            if css_cursor == 3 {
                return CursorStyle::OperationNotAllowed;
            }
            // Check whether the hovered node (or nearest interactive ancestor within modal) is disabled
            let mut cur = hit;
            let mut disabled_hit = false;
            while !cur.is_null() {
                if is_disabled_node(cur) {
                    disabled_hit = true;
                    break;
                }
                if self.doc.overlays.is_modal(cur) {
                    break;
                }
                cur = (*cur).parent;
            }
            if !disabled_hit {
                match css_cursor {
                    1 => return CursorStyle::PointingHand,
                    2 => return CursorStyle::IBeam,
                    4 => {
                        // Explicit `cursor: default` (e.g. `body { cursor: default }`): still show
                        // `IBeam` over text controls unless text control itself explicitly set default.
                        if Self::is_text_control(hit) {
                            return CursorStyle::IBeam;
                        }
                        return CursorStyle::Arrow;
                    }
                    5 => return CursorStyle::OpenHand,
                    6 => return CursorStyle::ClosedHand,
                    7 => return CursorStyle::Crosshair,
                    8 => return CursorStyle::ResizeLeftRight,
                    9 => return CursorStyle::ResizeUpDown,
                    10 => return CursorStyle::None,
                    11 => return CursorStyle::ClosedHand,
                    12 => return CursorStyle::DragCopy,
                    13 => return CursorStyle::DragLink,
                    14 => return CursorStyle::ContextualMenu,
                    _ => {}
                }
            }
            // `cursor: auto` (0) or disabled element fallback
            let mut anc = hit;
            while !anc.is_null() {
                if Self::is_text_control(anc) {
                    return if is_disabled_node(anc) {
                        CursorStyle::Arrow
                    } else {
                        CursorStyle::IBeam
                    };
                }
                if (*anc).kind == Tag::A {
                    return if is_disabled_node(anc) {
                        CursorStyle::Arrow
                    } else {
                        CursorStyle::PointingHand
                    };
                }
                if self.doc.overlays.is_modal(anc) {
                    break;
                }
                anc = (*anc).parent;
            }
        }
        CursorStyle::Arrow
    }

    unsafe fn nearest_focusable_ancestor(&self, mut cur: *mut Node) -> *mut Node {
        while !cur.is_null() {
            if !(*cur).removed && !(*cur).computed.is_hidden() {
                let disabled = (*cur).a11y.disabled
                    || (*cur).control.as_ref().is_some_and(|c| c.disabled);
                let focusable = !disabled
                    && (matches!(
                        (*cur).kind,
                        Tag::TextInput
                            | Tag::Input
                            | Tag::Textarea
                            | Tag::Button
                            | Tag::Pressable
                            | Tag::A
                            | Tag::Select
                            | Tag::Switch
                    ) || (*cur).tab_index.is_some());
                if focusable {
                    return cur;
                }
            }
            if self.doc.overlays.is_modal(cur) {
                break;
            }
            cur = (*cur).parent;
        }
        std::ptr::null_mut()
    }

    /// Route a pointer-down at logical `(x, y)`: focuses the clicked focusable control (and
    /// immediately places the caret inside text controls so click-and-drag selection works even
    /// from an unfocused field), sets `:active` CSS state, records `touch-action` scroll lock,
    /// and dispatches `pointerdown` to nearest `HANDLER_POINTER`.
    pub fn handle_pointer_down(&mut self, x: f32, y: f32) -> bool {
        self.pointer_down = true;
        let hit = unsafe { self.hit_test_desktop(x, y) };
        self.touch_action_lock = Self::resolve_touch_action_lock(hit);
        let prev_active = self.doc.input.active;
        let prev_focused = self.doc.input.focused;
        unsafe { self.doc.input.set_active(hit) };
        let mut changed = prev_active != hit;
        let over = self.nearest_pointer_node(hit);
        if self.report_pointer_over(over, x, y, false) {
            changed = true;
        }
        if !hit.is_null() {
            let focus_target = unsafe { self.nearest_focusable_ancestor(hit) };
            if !focus_target.is_null() {
                self.set_focus_with_events(focus_target, false);
                if unsafe { Self::is_text_control(focus_target) } {
                    self.place_caret_at_point_on_node(focus_target, x, y, false, 1);
                    changed = true;
                }
            } else if !prev_focused.is_null() {
                self.set_focus_with_events(std::ptr::null_mut(), false);
            }
            if self.doc.input.focused != prev_focused {
                changed = true;
            }
            let payload = self.pointer_event_value(x, y, 1);
            let mut cur = hit;
            while !cur.is_null() {
                let mask = unsafe { (*cur).handlers };
                if (mask & HANDLER_POINTER) != 0 {
                    if let Some(rt) = &self.runtime {
                        if rt.dispatch_event(cur, "pointerdown", 1.0, Some(&payload)) {
                            changed = true;
                        }
                    }
                    break;
                }
                if self.doc.overlays.is_modal(cur) {
                    break;
                }
                cur = unsafe { (*cur).parent };
            }
        } else if !prev_focused.is_null() {
            self.set_focus_with_events(std::ptr::null_mut(), false);
            changed = true;
        }
        if changed {
            self.commit_current();
        }
        changed
    }

    /// Route a pointer-move at logical `(x, y)`: updates `:hover` CSS state (triggering
    /// hover restyles/transitions) and dispatches `pointermove` when `HANDLER_POINTER` is bound.
    pub fn handle_pointer_move(&mut self, x: f32, y: f32, pressed: bool) -> bool {
        let prev_cursor = self.hovered_cursor_style();
        let hit = unsafe { self.hit_test_desktop(x, y) };
        let prev_hover = self.doc.input.hovered;
        unsafe { self.doc.input.set_hover(hit) };
        let mut changed = prev_hover != hit || self.hovered_cursor_style() != prev_cursor;
        let over = self.nearest_pointer_node(hit);
        if self.report_pointer_over(over, x, y, pressed) {
            changed = true;
        }

        let target = if !self.doc.input.pointer_capture.is_null() {
            self.doc.input.pointer_capture
        } else {
            hit
        };
        if !target.is_null() {
            let mut cur = target;
            while !cur.is_null() {
                let mask = unsafe { (*cur).handlers };
                if (mask & HANDLER_POINTER) != 0 {
                    if let Some(rt) = &self.runtime {
                        let payload = self.pointer_event_value(x, y, if pressed { 1 } else { 0 });
                        if rt.dispatch_event(cur, "pointermove", 1.0, Some(&payload)) {
                            changed = true;
                        }
                    }
                    break;
                }
                if self.doc.overlays.is_modal(cur) {
                    break;
                }
                cur = unsafe { (*cur).parent };
            }
        }
        if changed {
            self.commit_current();
        }
        changed
    }

    /// The nearest node with pointer handlers at or above `hit`, not past a modal top-layer root:
    /// the node a pointer event at `hit` goes to.
    fn nearest_pointer_node(&self, hit: *mut Node) -> *mut Node {
        let mut cur = hit;
        while !cur.is_null() {
            if (unsafe { (*cur).handlers } & HANDLER_POINTER) != 0 {
                return cur;
            }
            if self.doc.overlays.is_modal(cur) {
                break;
            }
            cur = unsafe { (*cur).parent };
        }
        std::ptr::null_mut()
    }

    /// Tells JS the mouse is now over `over` (the nearest node with pointer handlers, null: none)
    /// when that changed since the last report: the renderer sends the boundary events
    /// (pointerout/leave/over/enter) from it. Nothing is sent while the mouse stays over one node.
    fn report_pointer_over(&mut self, over: *mut Node, x: f32, y: f32, pressed: bool) -> bool {
        if over as usize == self.pointer_over {
            return false;
        }
        self.pointer_over = over as usize;
        let payload = self.pointer_event_value(x, y, if pressed { 1 } else { 0 });
        match &self.runtime {
            Some(rt) => rt.dispatch_event(over, "pointerover", 1.0, Some(&payload)),
            None => false,
        }
    }

    /// Sends a `wheel` (deltaMode 0: pixels, DOM signs: positive deltaY scrolls down) to the
    /// nearest node with `wheel` listeners at or above `hit`, not past a modal top-layer root.
    /// Returns whether a listener called preventDefault().
    fn dispatch_wheel(&mut self, hit: *mut Node, x: f32, y: f32, delta_x: f32, delta_y: f32) -> bool {
        let Some(rt) = &self.runtime else { return false };
        let mut cur = hit;
        while !cur.is_null() {
            if (unsafe { (*cur).handlers } & HANDLER_WHEEL) != 0 {
                let (sx, sy) = if self.doc.root.is_null() {
                    (0.0, 0.0)
                } else {
                    unsafe { ((*self.doc.root).scroll_x, (*self.doc.root).scroll_y) }
                };
                let payload = JsiValue::Object(vec![
                    ("deltaX".to_owned(), JsiValue::Number(delta_x as f64)),
                    ("deltaY".to_owned(), JsiValue::Number(delta_y as f64)),
                    ("deltaZ".to_owned(), JsiValue::Number(0.0)),
                    ("deltaMode".to_owned(), JsiValue::Number(0.0)),
                    ("clientX".to_owned(), JsiValue::Number(x as f64)),
                    ("clientY".to_owned(), JsiValue::Number(y as f64)),
                    ("pageX".to_owned(), JsiValue::Number((x + sx) as f64)),
                    ("pageY".to_owned(), JsiValue::Number((y + sy) as f64)),
                    ("x".to_owned(), JsiValue::Number(x as f64)),
                    ("y".to_owned(), JsiValue::Number(y as f64)),
                    ("buttons".to_owned(), JsiValue::Number(0.0)),
                    ("cancelable".to_owned(), JsiValue::Bool(true)),
                ]);
                return (rt.dispatch_event_flags(cur, "wheel", 0.0, Some(&payload)) & 2) != 0;
            }
            if self.doc.overlays.is_modal(cur) {
                break;
            }
            cur = unsafe { (*cur).parent };
        }
        false
    }

    /// The mouse left the host's area (the window): `:hover` clears and the pointer is over no
    /// node, as Chromium ends a mouse's hover when it leaves the page.
    pub fn handle_pointer_exit(&mut self, x: f32, y: f32) -> bool {
        let prev_hover = self.doc.input.hovered;
        unsafe { self.doc.input.set_hover(std::ptr::null_mut()) };
        let mut changed = !prev_hover.is_null();
        if self.report_pointer_over(std::ptr::null_mut(), x, y, false) {
            changed = true;
        }
        if changed {
            self.commit_current();
        }
        changed
    }

    /// Route a pointer-up at logical `(x, y)`: clears `:active` CSS state and dispatches
    /// `pointerup` to the nearest ancestor with `HANDLER_POINTER`.
    pub fn handle_pointer_up(&mut self, x: f32, y: f32) -> bool {
        self.pointer_down = false;
        self.touch_action_lock = 0;
        let hit = unsafe { self.hit_test_desktop(x, y) };
        let prev_active = self.doc.input.active;
        unsafe { self.doc.input.set_active(std::ptr::null_mut()) };
        let mut changed = !prev_active.is_null();

        let target = if !self.doc.input.pointer_capture.is_null() {
            self.doc.input.pointer_capture
        } else if !hit.is_null() {
            hit
        } else {
            prev_active
        };
        if !target.is_null() {
            let payload = self.pointer_event_value(x, y, 0);
            let mut cur = target;
            while !cur.is_null() {
                let mask = unsafe { (*cur).handlers };
                if (mask & HANDLER_POINTER) != 0 {
                    if let Some(rt) = &self.runtime {
                        if rt.dispatch_event(cur, "pointerup", 1.0, Some(&payload)) {
                            changed = true;
                        }
                    }
                    break;
                }
                if self.doc.overlays.is_modal(cur) {
                    break;
                }
                cur = unsafe { (*cur).parent };
            }
        }
        if changed {
            self.commit_current();
        }
        changed
    }

    /// Route a mouse click at logical `(x, y)` through chrome (`<Header>`/`<TabBar>`) first
    /// (skipped when a modal top-layer overlay is open), then `<dialog open>` sheet / popover /
    /// `bake-core` hit-test, native toggles, and ancestor `press` dispatch (clamped at modal root).
    pub fn handle_click(&mut self, x: f32, y: f32) -> bool {
        let has_modal = self.doc.has_modal();
        let inside = |f: Frame| x >= f.x && y >= f.y && x <= f.x + f.w && y <= f.y + f.h;

        if !has_modal {
            // Non-modal `<dialog open>` sheet: click outside dismisses, click inside hits sheet
            if let Some(sheet) = unsafe { find_open_sheet_node(&self.doc) } {
                let vp = Frame {
                    x: 0.0,
                    y: 0.0,
                    w: self.doc.viewport_w,
                    h: self.doc.viewport_h,
                };
                let sb = unsafe { compute_sheet_bounds(sheet, vp) };
                if !inside(sb) {
                    unsafe { self.doc.set_attr(sheet, "open", None) };
                    if let Some(rt) = &self.runtime {
                        rt.dispatch_event(sheet, "dismiss", 0.0, None);
                    }
                    self.commit_current();
                    return true;
                }
                let hit = unsafe { Self::hit_test_sheet_descendant(sheet, x - sb.x, y - sb.y) };
                return self.dispatch_click_on_hit(hit, x, y);
            }

            let (headers, tabbars) = unsafe { collect_chrome_from_doc(&self.doc) };

            for hdr in headers {
                for item in hdr.left_items.into_iter().chain(hdr.right_items.into_iter()) {
                    if !item.disabled && inside(item.hit_bounds) {
                        if let Some(rt) = &self.runtime {
                            let extra = JsiValue::String(item.id.clone());
                            let ok = rt.dispatch_event(hdr.node_ptr as *mut Node, "headeritem", 0.0, Some(&extra));
                            self.commit_current();
                            return ok;
                        }
                        return false;
                    }
                }
            }

            for tb in tabbars {
                for item in tb.items {
                    if !item.disabled && inside(item.hit_bounds) {
                        if let Some(rt) = &self.runtime {
                            let extra = JsiValue::String(item.id.clone());
                            let ok = rt.dispatch_event(tb.node_ptr as *mut Node, "tabselect", 0.0, Some(&extra));
                            self.commit_current();
                            return ok;
                        }
                        return false;
                    }
                }
            }
        }

        let hit = unsafe { self.hit_test_desktop(x, y) };

        // Light-dismiss non-modal auto popovers on outside click (NEVER light-dismiss modals!)
        if !has_modal {
            if let Some(top) = self.doc.overlays.entries.last().copied() {
                if top.light_dismiss && !top.is_modal && !top.node.is_null() {
                    let hit_in_popover = !hit.is_null() && unsafe { Self::is_descendant_of(hit, top.node) };
                    if !hit_in_popover {
                        unsafe { self.doc.hide_overlay(top.node) };
                        if let Some(rt) = &self.runtime {
                            rt.dispatch_event(top.node, "dismiss", 0.0, None);
                        }
                        self.commit_current();
                        return true;
                    }
                }
            }
        }

        self.dispatch_click_on_hit(hit, x, y)
    }

    fn dispatch_click_on_hit(&mut self, hit: *mut Node, x: f32, y: f32) -> bool {
        if hit.is_null() {
            self.set_focus_with_events(std::ptr::null_mut(), false);
            return false;
        }
        let focus_target = unsafe { self.nearest_focusable_ancestor(hit) };
        if !focus_target.is_null() {
            self.set_focus_with_events(focus_target, false);
            if unsafe { Self::is_text_control(focus_target) } {
                self.place_caret_at_point_on_node(focus_target, x, y, false, 1);
            }
        } else {
            self.set_focus_with_events(std::ptr::null_mut(), false);
        }
        unsafe {
            if let Some(ctrl) = &mut (*hit).control {
                if !ctrl.disabled
                    && matches!(ctrl.kind, ControlKind::Checkbox | ControlKind::Radio | ControlKind::Toggle)
                {
                    let next = match ctrl.kind {
                        ControlKind::Radio => true,
                        _ => !ctrl.checked,
                    };
                    if ctrl.checked != next {
                        ctrl.checked = next;
                        mark_dirty(hit, DIRTY_CONTROL | DIRTY_A11Y);
                        if let Some(rt) = &self.runtime {
                            let s = JsiValue::String(if next { "true" } else { "false" }.to_owned());
                            rt.dispatch_event(hit, "change", if next { 1.0 } else { 0.0 }, Some(&s));
                        }
                    }
                }
            }
        }
        let mut cur = hit;
        while !cur.is_null() {
            let mask = unsafe { (*cur).handlers };
            if (mask & HANDLER_PRESS) != 0 {
                if let Some(rt) = &self.runtime {
                    let ok = rt.dispatch_event(cur, "press", 0.0, None);
                    self.commit_current();
                    return ok;
                }
                return false;
            }
            // Stop ancestor bubbling at an open modal so clicks on a modal or its ::backdrop
            // never leak into inert page ancestors.
            if self.doc.overlays.is_modal(cur) {
                break;
            }
            cur = unsafe { (*cur).parent };
        }
        self.commit_current();
        false
    }

    /// Route a scroll wheel delta at `(x, y)` to the nearest ancestor `List` (native recycler)
    /// or `ScrollView`, enforcing CSS `touch-action: none | pan-x | pan-y` while pointer is pressed
    /// and locking background scroll while a modal overlay is open.
    pub fn handle_scroll(&mut self, x: f32, y: f32, mut delta_x: f32, mut delta_y: f32) -> bool {
        if self.pointer_down {
            match self.touch_action_lock {
                1 => return false,
                2 => {
                    delta_y = 0.0;
                    if delta_x.abs() < 0.01 {
                        return false;
                    }
                }
                3 => {
                    delta_x = 0.0;
                    if delta_y.abs() < 0.01 {
                        return false;
                    }
                }
                _ => {}
            }
        }

        let mut cur = unsafe { self.hit_test_desktop(x, y) };

        // Wheel over a modal's `::backdrop` (outside the modal box) must not scroll anything
        if let Some(top_modal) = self.doc.overlays.top_modal() {
            if cur == top_modal && !unsafe { Self::is_point_inside_top_layer_frame(top_modal, x, y) } {
                return false;
            }
        }

        // A `wheel` at the nearest node listening for it, before the scroll: preventDefault()
        // keeps the scroll from happening (Chromium's cancelable wheel).
        if self.dispatch_wheel(cur, x, y, delta_x, delta_y) {
            self.commit_current();
            return true;
        }

        while !cur.is_null() {
            let vk = unsafe { (*cur).effective_view_kind() };
            if vk == VIEW_KIND_LIST {
                let key = cur as usize;
                let frame = unsafe { (*cur).applied.frame.unwrap_or_default() };
                let events = if let Some(vl) = self.virtual_lists.get_mut(&key) {
                    let vp_len = if vl.horizontal { frame.w } else { frame.h };
                    let delta = if vl.horizontal { delta_x } else { delta_y };
                    let events = vl.scroll_by(delta, vp_len);
                    // The core places the slots in page coordinates (client rects, accessibility
                    // frames) at the rows this recycler bound them to, scrolled by its offset.
                    let (sx, sy) = if vl.horizontal { (vl.scroll_offset, 0.0) } else { (0.0, vl.scroll_offset) };
                    unsafe {
                        self.doc.set_scroll_offset(cur, sx, sy);
                        let slots = (*cur).children.clone();
                        for (i, slot) in slots.into_iter().enumerate() {
                            let row = vl.slot_to_row.get(i).copied().flatten().and_then(|r| u32::try_from(r).ok());
                            self.doc.set_list_slot_row(slot, row);
                        }
                    }
                    events
                } else {
                    Vec::new()
                };
                if let Some(rt) = &self.runtime {
                    for ev in events {
                        match ev {
                            SlotEvent::Bind { slot_index, row_pos } => {
                                let packed = (slot_index as f64) * 16777216.0 + (row_pos as f64);
                                rt.dispatch_event(cur, "bind", packed, None);
                            }
                            SlotEvent::Unbind { slot_index } => {
                                rt.dispatch_event(cur, "unbind", slot_index as f64, None);
                            }
                        }
                    }
                }
                self.commit_current();
                return true;
            }
            if vk == VIEW_KIND_SCROLL {
                // Within the reachable range, as Chromium clamps a scroller's offset; a scroller
                // already at its edge passes the scroll to the one around it (scroll chaining).
                let (_, (max_x, max_y)) = unsafe { self.doc.node_scroll_metrics(cur) };
                let (cur_x, cur_y) = unsafe { ((*cur).scroll_x, (*cur).scroll_y) };
                let next_x = (cur_x + delta_x).clamp(0.0, max_x.max(0.0));
                let next_y = (cur_y + delta_y).clamp(0.0, max_y.max(0.0));
                if next_x != cur_x || next_y != cur_y {
                    unsafe { self.doc.set_scroll_offset(cur, next_x, next_y) };
                    if let Some(rt) = &self.runtime {
                        let payload = JsiValue::Object(vec![
                            ("x".to_owned(), JsiValue::Number(next_x as f64)),
                            ("y".to_owned(), JsiValue::Number(next_y as f64)),
                        ]);
                        rt.dispatch_event(cur, "scroll", next_y as f64, Some(&payload));
                    }
                    self.commit_current();
                    return true;
                }
            }
            if self.doc.overlays.is_modal(cur) {
                break;
            }
            cur = unsafe { (*cur).parent };
        }

        // Respect modal/root scroll lock so the inert page behind a modal does not scroll
        if unsafe { self.doc.root_scroll_locked() } {
            return false;
        }

        // Fallback: vertical page scroll on document root when content exceeds viewport height
        let root = self.doc.root;
        if !root.is_null() {
            let content_h = unsafe { self.doc.content_height() };
            let max_y = (content_h - self.doc.viewport_h).max(0.0);
            if max_y > 0.5 {
                let prev_y = unsafe { (*root).scroll_y };
                let next_y = (prev_y + delta_y).clamp(0.0, max_y);
                if (next_y - prev_y).abs() > 0.01 {
                    unsafe { self.doc.set_scroll_offset(root, 0.0, next_y) };
                    self.notify_page_scroll(next_y);
                    return true;
                }
            }
        }
        false
    }

    fn notify_page_scroll(&mut self, y: f32) {
        if let Some(rt) = &self.runtime {
            let payload = JsiValue::Object(vec![
                ("y".to_owned(), JsiValue::Number(y as f64)),
                ("height".to_owned(), JsiValue::Number(self.doc.viewport_h as f64)),
            ]);
            rt.dispatch_host_event("scroll", &payload);
        }
        self.emit_visual_viewport();
    }

    unsafe fn is_text_control(node: *const Node) -> bool {
        if node.is_null() || (*node).removed {
            return false;
        }
        if let Some(ctrl) = &(*node).control {
            return matches!(ctrl.kind, ControlKind::TextInput | ControlKind::TextArea);
        }
        matches!((*node).kind, Tag::TextInput | Tag::Input | Tag::Textarea)
    }

    /// Transition focus with proper `blur`, `change` (when text changed while focused), and `focus` events.
    pub fn set_focus_with_events(&mut self, next: *mut Node, focus_visible: bool) {
        let prev = self.doc.input.focused;
        if prev == next {
            if !next.is_null() {
                unsafe { self.doc.focus_node(next, focus_visible) };
            }
            return;
        }
        if !prev.is_null() && unsafe { !(*prev).removed } {
            if let Some(ed) = self.text_edits.get_mut(&(prev as usize)) {
                ed.unmark_text();
            }
            if let Some((entry_ptr, entry_val)) = self.focused_value_on_entry.take() {
                if entry_ptr == prev as usize {
                    let cur_val = unsafe {
                        (*prev)
                            .control
                            .as_ref()
                            .map(|c| c.value.clone())
                            .unwrap_or_default()
                    };
                    if cur_val != entry_val {
                        if let Some(rt) = &self.runtime {
                            let extra = JsiValue::String(cur_val);
                            rt.dispatch_event(prev, "change", 0.0, Some(&extra));
                        }
                    }
                }
            }
            if let Some(rt) = &self.runtime {
                rt.dispatch_event(prev, "blur", 0.0, None);
            }
        }
        unsafe { self.doc.focus_node(next, focus_visible) };
        if !next.is_null() && unsafe { !(*next).removed } {
            if unsafe { Self::is_text_control(next) } {
                let val = unsafe {
                    (*next)
                        .control
                        .as_ref()
                        .map(|c| c.value.clone())
                        .unwrap_or_default()
                };
                self.focused_value_on_entry = Some((next as usize, val.clone()));
                self.text_edits
                    .entry(next as usize)
                    .or_insert_with(|| TextEditState::at_end(&val))
                    .clamp_to(&val);
                self.sync_control_selection(next);
            } else {
                self.focused_value_on_entry = None;
            }
            if let Some(rt) = &self.runtime {
                rt.dispatch_event(next, "focus", 0.0, None);
            }
        }
    }

    fn sync_control_selection(&mut self, node: *mut Node) {
        if node.is_null() {
            return;
        }
        unsafe {
            if let Some(ctrl) = &mut (*node).control {
                if let Some(ed) = self.text_edits.get_mut(&(node as usize)) {
                    ed.clamp_to(&ctrl.value);
                    let sel = ed.selection_range(&ctrl.value);
                    ctrl.selection_start = utf8_to_utf16_offset(&ctrl.value, sel.start) as u32;
                    ctrl.selection_end = utf8_to_utf16_offset(&ctrl.value, sel.end) as u32;
                }
            }
        }
    }

    fn commit_text_mutation(&mut self, node: *mut Node, new_val: String, fire_input: bool) -> bool {
        if node.is_null() {
            return false;
        }
        unsafe {
            self.doc.set_attr(node, "value", Some(&new_val));
        }
        self.sync_control_selection(node);
        let mut dispatched = false;
        if fire_input {
            if let Some(rt) = &self.runtime {
                let extra = JsiValue::String(new_val);
                dispatched = rt.dispatch_event(node, "input", 0.0, Some(&extra));
            }
            // Re-sync cursor/selection after JS `input` handler in case a controlled input
            // filtered or truncated `value` back to a shorter string.
            self.sync_control_selection(node);
        }
        self.commit_current();
        dispatched || true
    }

    pub fn focused_is_text_input(&self) -> bool {
        let focused = self.doc.input.focused;
        !focused.is_null() && unsafe { Self::is_text_control(focused) }
    }

    pub fn focused_text_edit_state(&self) -> Option<(String, TextEditState)> {
        let focused = self.doc.input.focused;
        if focused.is_null() || unsafe { !Self::is_text_control(focused) } {
            return None;
        }
        let val = unsafe {
            (*focused)
                .control
                .as_ref()
                .map(|c| c.value.clone())
                .unwrap_or_default()
        };
        let mut ed = self
            .text_edits
            .get(&(focused as usize))
            .cloned()
            .unwrap_or_else(|| TextEditState::at_end(&val));
        ed.clamp_to(&val);
        Some((val, ed))
    }

    /// Returns `(viewport_bounds, font_size, insets, is_multiline)` for the focused text input
    /// so GPUI's `EntityInputHandler::bounds_for_range` can anchor the OS IME candidate popup.
    pub fn focused_input_metrics(&self) -> Option<(Frame, f32, [f32; 4], bool)> {
        let focused = self.doc.input.focused;
        if focused.is_null() || unsafe { !Self::is_text_control(focused) } {
            return None;
        }
        unsafe {
            let b = bounding_client_rect(focused);
            let fs = (*focused).computed.inherited.font_size;
            let raw_insets = self.doc.layout.content_insets((*focused).layout_id);
            let insets = if raw_insets.iter().any(|&v| v > 0.0) {
                raw_insets
            } else {
                [6.0, 8.0, 6.0, 8.0]
            };
            let multiline = (*focused)
                .control
                .as_ref()
                .is_some_and(|c| c.kind == ControlKind::TextArea || c.multiline);
            Some((b, if fs > 0.0 { fs } else { 14.0 }, insets, multiline))
        }
    }

    /// Estimate character index for an x/y viewport coordinate inside a text control and move caret.
    pub fn place_caret_at_point(&mut self, x: f32, y: f32, extend: bool, click_count: usize) -> bool {
        let focused = self.doc.input.focused;
        if focused.is_null() || unsafe { !Self::is_text_control(focused) } {
            return false;
        }
        self.place_caret_at_point_on_node(focused, x, y, extend, click_count)
    }

    fn place_caret_at_point_on_node(
        &mut self,
        node: *mut Node,
        x: f32,
        y: f32,
        extend: bool,
        click_count: usize,
    ) -> bool {
        let (val, frame, fs, insets, multiline, text_align, letter_spacing) = unsafe {
            let Some(ctrl) = &(*node).control else {
                return false;
            };
            let b = bounding_client_rect(node);
            let raw_insets = self.doc.layout.content_insets((*node).layout_id);
            let insets = if raw_insets.iter().any(|&v| v > 0.0) {
                raw_insets
            } else {
                [6.0, 8.0, 6.0, 8.0]
            };
            let fs = (*node).computed.inherited.font_size;
            (
                ctrl.value.clone(),
                b,
                if fs > 0.0 { fs } else { 14.0 },
                insets,
                ctrl.kind == ControlKind::TextArea || ctrl.multiline,
                (*node).computed.inherited.text_align,
                (*node).computed.inherited.letter_spacing,
            )
        };
        let inner_w = (frame.w - insets[1] - insets[3]).max(0.0);
        let local_x_raw = x - frame.x - insets[3];
        let local_y = (y - frame.y - insets[0]).max(0.0);
        let byte_pos = self.byte_index_for_local_point(
            &val,
            local_x_raw,
            local_y,
            fs,
            multiline,
            inner_w,
            text_align,
            letter_spacing,
        );

        let ed = self
            .text_edits
            .entry(node as usize)
            .or_insert_with(|| TextEditState::at_end(&val));
        if click_count >= 3 {
            ed.select_all(&val);
        } else if click_count == 2 {
            let wr = word_range_at(&val, byte_pos);
            ed.set_selection(&val, wr.start, wr.end);
        } else {
            ed.set_cursor(&val, byte_pos, extend);
        }
        self.sync_control_selection(node);
        true
    }

    #[allow(clippy::too_many_arguments)]
    fn byte_index_for_local_point(
        &self,
        val: &str,
        local_x_raw: f32,
        local_y: f32,
        font_size: f32,
        multiline: bool,
        inner_w: f32,
        text_align: u8,
        letter_spacing: f32,
    ) -> usize {
        if val.is_empty() {
            return 0;
        }
        let lh = (font_size * 1.25).ceil().max(1.0);
        let target_line = if multiline {
            (local_y / lh).floor().max(0.0) as usize
        } else {
            0
        };
        let mut line_start = 0usize;
        let mut line_slice = val;
        if multiline {
            let mut cur_line = 0usize;
            for (idx, part) in val.split('\n').enumerate() {
                if idx == target_line {
                    line_slice = part;
                    break;
                }
                line_start += part.len() + 1;
                cur_line = idx + 1;
                line_slice = part;
            }
            if cur_line < target_line {
                line_start = val.len().saturating_sub(line_slice.len());
            }
        }
        let line_w = self.measure_single_line_tracked(line_slice, font_size, letter_spacing);
        let extra = (inner_w - line_w).max(0.0);
        let align_offset = match text_align {
            1 => extra * 0.5,
            2 => extra,
            _ => 0.0,
        };
        let local_x = (local_x_raw - align_offset).max(0.0);
        let mut best_off = line_slice.len();
        let mut prev_w = 0.0f32;
        for (b_idx, ch) in line_slice.char_indices() {
            let next_end = b_idx + ch.len_utf8();
            let w = self.measure_single_line_tracked(&line_slice[..next_end], font_size, letter_spacing);
            let mid = (prev_w + w) * 0.5;
            if local_x < mid {
                best_off = b_idx;
                break;
            }
            prev_w = w;
        }
        clamp_char_boundary(val, line_start + best_off)
    }

    pub fn measure_single_line_tracked(
        &self,
        text: &str,
        font_size: f32,
        letter_spacing: f32,
    ) -> f32 {
        if text.is_empty() {
            return 0.0;
        }
        if letter_spacing.abs() <= 0.01 {
            return self.measure_single_line(text, font_size);
        }
        let mut total = 0.0f32;
        let mut buf = [0u8; 4];
        for ch in text.chars() {
            let s = ch.encode_utf8(&mut buf);
            total += self.measure_single_line(s, font_size) + letter_spacing;
        }
        total.max(0.0)
    }

    pub fn measure_single_line(&self, text: &str, font_size: f32) -> f32 {
        if text.is_empty() {
            return 0.0;
        }
        if let Some(ts) = self.state.text_system.as_ref() {
            let family = self
                .state
                .default_font_family
                .clone()
                .unwrap_or_else(|| SharedString::from(".SystemUIFont"));
            let font = Font {
                family,
                features: FontFeatures::default(),
                fallbacks: None,
                weight: FontWeight::NORMAL,
                style: FontStyle::Normal,
            };
            let run = TextRun {
                len: text.len(),
                font,
                color: gpui::black(),
                background_color: None,
                underline: None,
                strikethrough: None,
            };
            return f32::from(
                ts.shape_line(SharedString::from(text.to_owned()), px(font_size), &[run], None)
                    .width,
            );
        }
        estimate_text_width(text, font_size, 400)
    }

    /// Compute the caret/selection bounding rect in viewport logical coords for a UTF-16 range
    /// (used by GPUI's `EntityInputHandler::bounds_for_range` for native IME candidate positioning).
    pub fn ime_bounds_for_utf16_range(&self, range_utf16: Range<usize>) -> Option<Frame> {
        let (val, _ed) = self.focused_text_edit_state()?;
        let (frame, fs, insets, multiline) = self.focused_input_metrics()?;
        let focused = self.doc.input.focused;
        let (text_align, letter_spacing) = if !focused.is_null() {
            unsafe {
                (
                    (*focused).computed.inherited.text_align,
                    (*focused).computed.inherited.letter_spacing,
                )
            }
        } else {
            (0, 0.0)
        };
        let u8_range = utf16_range_to_utf8(&val, range_utf16);
        let lh = (fs * 1.25).ceil().max(1.0);
        let (line_y, line_full, prefix, sel_slice) = if multiline {
            let line_idx = val[..u8_range.start].matches('\n').count();
            let ls = crate::text_edit::line_start(&val, u8_range.start);
            let le = crate::text_edit::line_end(&val, u8_range.start);
            let end_clamped = u8_range.end.min(le);
            (
                frame.y + insets[0] + (line_idx as f32) * lh,
                &val[ls..le],
                &val[ls..u8_range.start],
                &val[u8_range.start..end_clamped],
            )
        } else {
            let inner_h = (frame.h - insets[0] - insets[2]).max(lh);
            (
                frame.y + insets[0] + (inner_h - lh) * 0.5,
                val.as_str(),
                &val[..u8_range.start],
                &val[u8_range.start..u8_range.end],
            )
        };
        let inner_w = (frame.w - insets[1] - insets[3]).max(0.0);
        let line_w = self.measure_single_line_tracked(line_full, fs, letter_spacing);
        let extra = (inner_w - line_w).max(0.0);
        let align_offset = match text_align {
            1 => extra * 0.5,
            2 => extra,
            _ => 0.0,
        };
        let x0 = frame.x
            + insets[3]
            + align_offset
            + self.measure_single_line_tracked(prefix, fs, letter_spacing);
        let w = self
            .measure_single_line_tracked(sel_slice, fs, letter_spacing)
            .max(2.0);
        Some(Frame {
            x: x0,
            y: line_y,
            w,
            h: lh,
        })
    }

    /// Replace the entire value of the focused text input (legacy/direct helper; keeps cursor at end).
    pub fn handle_text_input(&mut self, text: &str) -> bool {
        let focused = self.doc.input.focused;
        if focused.is_null() {
            return false;
        }
        let ed = self
            .text_edits
            .entry(focused as usize)
            .or_insert_with(|| TextEditState::at_end(text));
        ed.anchor = text.len();
        ed.cursor = text.len();
        ed.marked_range = None;
        self.commit_text_mutation(focused, text.to_owned(), true)
    }

    /// Insert text at the current cursor/selection (or replace active IME composition).
    pub fn insert_text_at_cursor(&mut self, text: &str) -> bool {
        let focused = self.doc.input.focused;
        if focused.is_null() || unsafe { !Self::is_text_control(focused) } {
            return false;
        }
        let (mut val, read_only, max_len) = unsafe {
            let Some(ctrl) = &(*focused).control else {
                return false;
            };
            (ctrl.value.clone(), ctrl.read_only || ctrl.disabled, ctrl.max_length)
        };
        if read_only {
            return false;
        }
        let ed = self
            .text_edits
            .entry(focused as usize)
            .or_insert_with(|| TextEditState::at_end(&val));
        if ed.insert_text(&mut val, text, max_len) {
            return self.commit_text_mutation(focused, val, true);
        }
        false
    }

    // ---- GPUI EntityInputHandler (IME) bridge methods ----

    pub fn ime_text_for_range(&self, range_utf16: Range<usize>) -> Option<(String, Range<usize>)> {
        let (val, _) = self.focused_text_edit_state()?;
        let u8_r = utf16_range_to_utf8(&val, range_utf16);
        let adj = utf8_range_to_utf16(&val, u8_r.clone());
        Some((val[u8_r].to_owned(), adj))
    }

    pub fn ime_selected_text_range(&self) -> Option<(Range<usize>, bool)> {
        let (val, ed) = self.focused_text_edit_state()?;
        let sel = ed.selection_range(&val);
        Some((utf8_range_to_utf16(&val, sel), ed.is_reversed()))
    }

    pub fn ime_marked_text_range(&self) -> Option<Range<usize>> {
        let (val, ed) = self.focused_text_edit_state()?;
        ed.marked_range
            .as_ref()
            .map(|r| utf8_range_to_utf16(&val, r.clone()))
    }

    pub fn ime_unmark_text(&mut self) -> bool {
        let focused = self.doc.input.focused;
        if focused.is_null() {
            return false;
        }
        if let Some(ed) = self.text_edits.get_mut(&(focused as usize)) {
            if let Some(r) = ed.marked_range.take() {
                let committed = unsafe {
                    (*focused)
                        .control
                        .as_ref()
                        .map(|c| {
                            let s = clamp_char_boundary(&c.value, r.start);
                            let e = clamp_char_boundary(&c.value, r.end);
                            c.value[s..e].to_owned()
                        })
                        .unwrap_or_default()
                };
                if let Some(rt) = &self.runtime {
                    let extra = JsiValue::String(committed);
                    rt.dispatch_event(focused, "compositionend", 0.0, Some(&extra));
                }
                self.commit_current();
                return true;
            }
        }
        false
    }

    pub fn ime_replace_text_in_range(
        &mut self,
        range_utf16: Option<Range<usize>>,
        new_text: &str,
    ) -> bool {
        let focused = self.doc.input.focused;
        if focused.is_null() || unsafe { !Self::is_text_control(focused) } {
            return false;
        }
        let (mut val, read_only, max_len) = unsafe {
            let Some(ctrl) = &(*focused).control else {
                return false;
            };
            (ctrl.value.clone(), ctrl.read_only || ctrl.disabled, ctrl.max_length)
        };
        if read_only {
            return false;
        }
        let was_composing = self
            .text_edits
            .get(&(focused as usize))
            .is_some_and(|e| e.marked_range.is_some());
        let ed = self
            .text_edits
            .entry(focused as usize)
            .or_insert_with(|| TextEditState::at_end(&val));
        ed.replace_text_in_utf16_range(&mut val, range_utf16, new_text, max_len);
        if was_composing {
            if let Some(rt) = &self.runtime {
                let extra = JsiValue::String(new_text.to_owned());
                rt.dispatch_event(focused, "compositionend", 0.0, Some(&extra));
            }
        }
        self.commit_text_mutation(focused, val, true)
    }

    pub fn ime_replace_and_mark_text_in_range(
        &mut self,
        range_utf16: Option<Range<usize>>,
        new_text: &str,
        new_selected_utf16: Option<Range<usize>>,
    ) -> bool {
        let focused = self.doc.input.focused;
        if focused.is_null() || unsafe { !Self::is_text_control(focused) } {
            return false;
        }
        let (mut val, read_only, max_len) = unsafe {
            let Some(ctrl) = &(*focused).control else {
                return false;
            };
            (ctrl.value.clone(), ctrl.read_only || ctrl.disabled, ctrl.max_length)
        };
        if read_only {
            return false;
        }
        let was_composing = self
            .text_edits
            .get(&(focused as usize))
            .is_some_and(|e| e.marked_range.is_some());
        if !was_composing && !new_text.is_empty() {
            if let Some(rt) = &self.runtime {
                let extra = JsiValue::String(new_text.to_owned());
                rt.dispatch_event(focused, "compositionstart", 0.0, Some(&extra));
            }
        }
        let ed = self
            .text_edits
            .entry(focused as usize)
            .or_insert_with(|| TextEditState::at_end(&val));
        ed.replace_and_mark_text_in_utf16_range(
            &mut val,
            range_utf16,
            new_text,
            new_selected_utf16,
            max_len,
        );
        if let Some(rt) = &self.runtime {
            if !new_text.is_empty() {
                let extra = JsiValue::String(new_text.to_owned());
                rt.dispatch_event(focused, "compositionupdate", 0.0, Some(&extra));
            } else if was_composing {
                let extra = JsiValue::String(String::new());
                rt.dispatch_event(focused, "compositionend", 0.0, Some(&extra));
            }
        }
        self.commit_text_mutation(focused, val, true)
    }

    pub fn handle_key_down(&mut self, key: &str, shift: bool) -> bool {
        self.handle_key_down_full(key, shift, false, false, false, None, false)
    }

    /// Route a key-down event with optional printable character `key_char`.
    /// - Escape / BrowserBack dispatches `"closerequest"` to JS first (running the unified
    ///   CloseWatcher + modal `onCancel`/`preventDefault()` stack) before falling back to `doc.request_close()`.
    /// - Dispatches `"keydown"` with `{ key, code, keyCode, shiftKey, ctrlKey, altKey, metaKey, isComposing }`
    ///   BEFORE mutating text input on Backspace, printable `key_char`, Tab, or Enter, gating default
    ///   actions on `defaultPrevented` (`flags & 2 != 0`).
    pub fn handle_key_down_with_char(
        &mut self,
        key: &str,
        shift: bool,
        key_char: Option<&str>,
    ) -> bool {
        self.handle_key_down_full(key, shift, false, false, false, key_char, true)
    }

    /// Full desktop keyboard handler supporting Tab focus traversal, Escape close-watcher,
    /// caret/selection navigation (`ArrowLeft`/`Right`/`Up`/`Down`/`Home`/`End`), word jumps,
    /// `Backspace`/`Delete`, `Ctrl/Cmd + A/C/X/V/Z`, multiline `TextArea` newlines, and JS `keydown`.
    pub fn handle_key_down_with_modifiers(
        &mut self,
        key: &str,
        shift: bool,
        ctrl: bool,
        alt: bool,
        meta: bool,
    ) -> bool {
        self.handle_key_down_full(key, shift, ctrl, alt, meta, None, false)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn handle_key_down_full(
        &mut self,
        key: &str,
        shift: bool,
        ctrl: bool,
        alt: bool,
        meta: bool,
        key_char: Option<&str>,
        insert_printable: bool,
    ) -> bool {
        self.handle_key_down_outcome(key, shift, ctrl, alt, meta, key_char, insert_printable)
            .dirty
    }

    #[allow(clippy::too_many_arguments)]
    pub fn handle_key_down_outcome(
        &mut self,
        key: &str,
        shift: bool,
        ctrl: bool,
        alt: bool,
        meta: bool,
        key_char: Option<&str>,
        insert_printable: bool,
    ) -> KeyDownOutcome {
        let handled = KeyDownOutcome {
            dirty: true,
            stop_propagation: true,
        };
        let lower = key.to_ascii_lowercase();
        let primary = if cfg!(target_os = "macos") {
            meta
        } else {
            ctrl
        };
        let word_mod = if cfg!(target_os = "macos") { alt } else { ctrl };

        if lower == "escape" || lower == "browserback" {
            if let Some(rt) = &self.runtime {
                if !self.doc.root.is_null()
                    && rt.dispatch_event(self.doc.root, "closerequest", 0.0, None)
                {
                    self.commit_current();
                    return handled;
                }
            }
            let act = unsafe { self.doc.request_close() };
            if let bake_core::overlay::CloseAction::DismissNode { node, .. } = act {
                if let Some(rt) = &self.runtime {
                    rt.dispatch_event(node, "dismiss", 0.0, None);
                }
                self.commit_current();
                return handled;
            }
        }

        let focused = self.doc.input.focused;
        let is_composing = !focused.is_null()
            && self
                .text_edits
                .get(&(focused as usize))
                .is_some_and(|e| e.marked_range.is_some());
        let (norm_key, code, key_code) = Self::normalize_key_info(key, key_char);

        // Always dispatch JS keydown first with full key/code/keyCode/modifier metadata,
        // gating default actions on `defaultPrevented` (`flags & 2 != 0`).
        let mut js_handled = false;
        let mut default_prevented = false;
        if !focused.is_null() {
            if let Some(rt) = &self.runtime {
                let payload = JsiValue::Object(vec![
                    ("key".to_owned(), JsiValue::String(norm_key.clone())),
                    ("code".to_owned(), JsiValue::String(code)),
                    ("keyCode".to_owned(), JsiValue::Number(key_code as f64)),
                    ("shiftKey".to_owned(), JsiValue::Bool(shift)),
                    ("ctrlKey".to_owned(), JsiValue::Bool(ctrl)),
                    ("altKey".to_owned(), JsiValue::Bool(alt)),
                    ("metaKey".to_owned(), JsiValue::Bool(meta)),
                    ("isComposing".to_owned(), JsiValue::Bool(is_composing)),
                ]);
                let flags = rt.dispatch_event_flags(focused, "keydown", key_code as f64, Some(&payload));
                js_handled = (flags & 1) != 0;
                default_prevented = (flags & 2) != 0;
            }
        }

        if default_prevented {
            self.commit_current();
            return handled;
        }

        if lower == "tab" {
            let prev = self.doc.input.focused;
            let next = unsafe { self.doc.focus_next(shift) };
            if prev != next {
                if !prev.is_null() && unsafe { !(*prev).removed } {
                    if let Some(ed) = self.text_edits.get_mut(&(prev as usize)) {
                        ed.unmark_text();
                    }
                    if let Some((entry_ptr, entry_val)) = self.focused_value_on_entry.take() {
                        if entry_ptr == prev as usize {
                            let cur_val = unsafe {
                                (*prev)
                                    .control
                                    .as_ref()
                                    .map(|c| c.value.clone())
                                    .unwrap_or_default()
                            };
                            if cur_val != entry_val {
                                if let Some(rt) = &self.runtime {
                                    let extra = JsiValue::String(cur_val);
                                    rt.dispatch_event(prev, "change", 0.0, Some(&extra));
                                }
                            }
                        }
                    }
                    if let Some(rt) = &self.runtime {
                        rt.dispatch_event(prev, "blur", 0.0, None);
                    }
                }
                if !next.is_null() && unsafe { Self::is_text_control(next) } {
                    let val = unsafe {
                        (*next)
                            .control
                            .as_ref()
                            .map(|c| c.value.clone())
                            .unwrap_or_default()
                    };
                    self.focused_value_on_entry = Some((next as usize, val.clone()));
                    self.text_edits
                        .entry(next as usize)
                        .or_insert_with(|| TextEditState::at_end(&val))
                        .clamp_to(&val);
                    self.sync_control_selection(next);
                } else {
                    self.focused_value_on_entry = None;
                }
                if !next.is_null() {
                    if let Some(rt) = &self.runtime {
                        rt.dispatch_event(next, "focus", 0.0, None);
                    }
                }
            }
            self.commit_current();
            return handled;
        }

        if focused.is_null() {
            return KeyDownOutcome::default();
        }

        let is_text = unsafe { Self::is_text_control(focused) };
        if is_text {
            let (mut val, read_only, multiline, max_len) = unsafe {
                let Some(ctrl_state) = &(*focused).control else {
                    if js_handled {
                        self.commit_current();
                    }
                    return KeyDownOutcome {
                        dirty: js_handled,
                        stop_propagation: false,
                    };
                };
                (
                    ctrl_state.value.clone(),
                    ctrl_state.read_only || ctrl_state.disabled,
                    ctrl_state.kind == ControlKind::TextArea || ctrl_state.multiline,
                    ctrl_state.max_length,
                )
            };

            // Clipboard & selection shortcuts
            if primary {
                match lower.as_str() {
                    "a" => {
                        let ed = self
                            .text_edits
                            .entry(focused as usize)
                            .or_insert_with(|| TextEditState::at_end(&val));
                        ed.select_all(&val);
                        self.sync_control_selection(focused);
                        self.commit_current();
                        return handled;
                    }
                    "c" => {
                        let sel = self
                            .text_edits
                            .get(&(focused as usize))
                            .map(|ed| ed.selected_text(&val).to_owned())
                            .unwrap_or_default();
                        if !sel.is_empty() {
                            write_os_clipboard(&sel);
                            self.state.clipboard = sel;
                        }
                        return handled;
                    }
                    "x" => {
                        let sel = self
                            .text_edits
                            .get(&(focused as usize))
                            .map(|ed| ed.selected_text(&val).to_owned())
                            .unwrap_or_default();
                        if !sel.is_empty() {
                            write_os_clipboard(&sel);
                            self.state.clipboard = sel;
                            if !read_only {
                                let ed = self
                                    .text_edits
                                    .entry(focused as usize)
                                    .or_insert_with(|| TextEditState::at_end(&val));
                                if ed.backspace(&mut val, false) {
                                    self.commit_text_mutation(focused, val, true);
                                }
                            }
                        }
                        return handled;
                    }
                    "v" => {
                        if !read_only {
                            let clip = read_os_clipboard()
                                .unwrap_or_else(|| self.state.clipboard.clone());
                            let paste_text = if multiline {
                                clip.replace("\r\n", "\n")
                            } else {
                                clip.replace(['\r', '\n'], " ")
                            };
                            if !paste_text.is_empty() {
                                let ed = self
                                    .text_edits
                                    .entry(focused as usize)
                                    .or_insert_with(|| TextEditState::at_end(&val));
                                if ed.insert_text(&mut val, &paste_text, max_len) {
                                    self.commit_text_mutation(focused, val, true);
                                    return handled;
                                }
                            }
                        }
                        return handled;
                    }
                    "z" => {
                        if !read_only {
                            let ed = self
                                .text_edits
                                .entry(focused as usize)
                                .or_insert_with(|| TextEditState::at_end(&val));
                            if ed.undo(&mut val) {
                                self.commit_text_mutation(focused, val, true);
                                return handled;
                            }
                        }
                        return handled;
                    }
                    _ => {}
                }
            }

            // Caret / selection navigation & deletion
            match norm_key.as_str() {
                "ArrowLeft" => {
                    let ed = self
                        .text_edits
                        .entry(focused as usize)
                        .or_insert_with(|| TextEditState::at_end(&val));
                    if cfg!(target_os = "macos") && primary {
                        ed.move_home(&val, shift, multiline);
                    } else {
                        ed.move_left(&val, shift, word_mod);
                    }
                    self.sync_control_selection(focused);
                    self.commit_current();
                    return handled;
                }
                "ArrowRight" => {
                    let ed = self
                        .text_edits
                        .entry(focused as usize)
                        .or_insert_with(|| TextEditState::at_end(&val));
                    if cfg!(target_os = "macos") && primary {
                        ed.move_end(&val, shift, multiline);
                    } else {
                        ed.move_right(&val, shift, word_mod);
                    }
                    self.sync_control_selection(focused);
                    self.commit_current();
                    return handled;
                }
                "ArrowUp" if multiline => {
                    let ed = self
                        .text_edits
                        .entry(focused as usize)
                        .or_insert_with(|| TextEditState::at_end(&val));
                    ed.move_up(&val, shift);
                    self.sync_control_selection(focused);
                    self.commit_current();
                    return handled;
                }
                "ArrowDown" if multiline => {
                    let ed = self
                        .text_edits
                        .entry(focused as usize)
                        .or_insert_with(|| TextEditState::at_end(&val));
                    ed.move_down(&val, shift);
                    self.sync_control_selection(focused);
                    self.commit_current();
                    return handled;
                }
                "Home" => {
                    let ed = self
                        .text_edits
                        .entry(focused as usize)
                        .or_insert_with(|| TextEditState::at_end(&val));
                    ed.move_home(&val, shift, multiline);
                    self.sync_control_selection(focused);
                    self.commit_current();
                    return handled;
                }
                "End" => {
                    let ed = self
                        .text_edits
                        .entry(focused as usize)
                        .or_insert_with(|| TextEditState::at_end(&val));
                    ed.move_end(&val, shift, multiline);
                    self.sync_control_selection(focused);
                    self.commit_current();
                    return handled;
                }
                "Backspace" => {
                    if !read_only {
                        let ed = self
                            .text_edits
                            .entry(focused as usize)
                            .or_insert_with(|| TextEditState::at_end(&val));
                        if cfg!(target_os = "macos") && primary && ed.anchor == ed.cursor {
                            ed.move_home(&val, true, multiline);
                        }
                        if ed.backspace(&mut val, word_mod) {
                            self.commit_text_mutation(focused, val, true);
                            return handled;
                        }
                    }
                    return KeyDownOutcome {
                        dirty: js_handled,
                        stop_propagation: true,
                    };
                }
                "Delete" => {
                    if !read_only {
                        let ed = self
                            .text_edits
                            .entry(focused as usize)
                            .or_insert_with(|| TextEditState::at_end(&val));
                        if ed.delete_forward(&mut val, word_mod) {
                            self.commit_text_mutation(focused, val, true);
                            return handled;
                        }
                    }
                    return KeyDownOutcome {
                        dirty: js_handled,
                        stop_propagation: true,
                    };
                }
                "Enter" => {
                    // Multiline TextArea: Shift+Enter always inserts newline; plain Enter inserts
                    // newline unless a JS keydown handler already consumed it (e.g. chat submit).
                    if multiline && !read_only && (shift || !js_handled) {
                        let ed = self
                            .text_edits
                            .entry(focused as usize)
                            .or_insert_with(|| TextEditState::at_end(&val));
                        if ed.insert_text(&mut val, "\n", max_len) {
                            self.commit_text_mutation(focused, val, true);
                            return handled;
                        }
                    }
                    if !multiline {
                        if let Some(rt) = &self.runtime {
                            let extra = JsiValue::String(val);
                            let ok = rt.dispatch_event(focused, "submit", 0.0, Some(&extra))
                                || rt.dispatch_event(focused, "press", 0.0, Some(&Self::keyboard_press()));
                            if ok || js_handled {
                                self.commit_current();
                                return handled;
                            }
                        }
                    }
                    if js_handled {
                        self.commit_current();
                    }
                    return KeyDownOutcome {
                        dirty: js_handled,
                        stop_propagation: true,
                    };
                }
                _ => {}
            }

            if insert_printable && !ctrl && !meta {
                if let Some(ch) =
                    key_char.filter(|s| !s.is_empty() && !s.chars().all(|c| c.is_control()))
                {
                    if self.insert_text_at_cursor(ch) {
                        return handled;
                    }
                }
            }
            if js_handled {
                self.commit_current();
            }
            // Plain printable keys on a focused text input must keep propagating so OS IME
            // (`NSTextInputContext` / `WM_CHAR`) inserts or composes the text!
            return KeyDownOutcome {
                dirty: js_handled,
                stop_propagation: false,
            };
        } else if norm_key == "Enter" || norm_key == " " {
            // Keyboard activation for focused buttons, links, checkboxes, radios, toggles
            unsafe {
                if let Some(ctrl_state) = &mut (*focused).control {
                    if !ctrl_state.disabled
                        && matches!(
                            ctrl_state.kind,
                            ControlKind::Checkbox | ControlKind::Radio | ControlKind::Toggle
                        )
                    {
                        let next = match ctrl_state.kind {
                            ControlKind::Radio => true,
                            _ => !ctrl_state.checked,
                        };
                        if ctrl_state.checked != next {
                            ctrl_state.checked = next;
                            mark_dirty(focused, DIRTY_CONTROL | DIRTY_A11Y);
                            if let Some(rt) = &self.runtime {
                                let s = JsiValue::String(if next { "true" } else { "false" }.to_owned());
                                rt.dispatch_event(
                                    focused,
                                    "change",
                                    if next { 1.0 } else { 0.0 },
                                    Some(&s),
                                );
                            }
                            self.commit_current();
                            return handled;
                        }
                    }
                }
            }
            if let Some(rt) = &self.runtime {
                if rt.dispatch_event(focused, "press", 0.0, Some(&Self::keyboard_press())) {
                    self.commit_current();
                    return handled;
                }
            }
        }

        if js_handled {
            self.commit_current();
        }
        KeyDownOutcome {
            dirty: js_handled,
            stop_propagation: js_handled,
        }
    }

    pub fn handle_key_up(&mut self, key: &str, key_char: Option<&str>) -> bool {
        let focused = self.doc.input.focused;
        if focused.is_null() {
            return false;
        }
        if let Some(rt) = &self.runtime {
            let (payload, key_code) = Self::key_event_value(key, key_char);
            let ok = rt.dispatch_event(focused, "keyup", key_code as f64, Some(&payload));
            if ok {
                self.commit_current();
            }
            return ok;
        }
        false
    }

    // ---- Desktop Accessibility (a11y) API ----

    /// Build the current desktop semantic accessibility tree.
    pub fn a11y_tree(&self) -> Option<DesktopA11yNode> {
        unsafe { build_desktop_a11y_tree(&self.doc) }
    }

    /// Serialize the current desktop accessibility tree as JSON.
    pub fn a11y_tree_json(&self) -> String {
        self.a11y_tree()
            .map(|t| t.to_json_value().to_string())
            .unwrap_or_else(|| "null".to_owned())
    }

    /// Recorded `aria-live` announcements observed across commits.
    pub fn a11y_announcements(&self) -> &[A11yAnnouncement] {
        &self.a11y_tracker.announcements
    }

    /// Perform a semantic accessibility action (`"invoke"`, `"toggle"`, `"focus"`, `"setValue"`)
    /// on a live node identified by its `node_key` from [`Self::a11y_tree`].
    pub fn a11y_perform_action(
        &mut self,
        node_key: u64,
        action: &str,
        value: Option<&str>,
    ) -> bool {
        let target = unsafe {
            find_live_node(self.doc.root, |n| (n as *const Node as u64) & 0x0000_FFFF_FFFF_FFFF == node_key)
        };
        if target.is_null() {
            return false;
        }
        if unsafe { (*target).a11y.disabled || (*target).control.as_ref().is_some_and(|c| c.disabled) }
        {
            return false;
        }
        match action {
            "focus" => {
                self.set_focus_with_events(target, true);
                self.commit_current();
                true
            }
            "setValue" => {
                let text = value.unwrap_or("");
                self.set_focus_with_events(target, false);
                let ctrl_kind = unsafe { (*target).control.as_ref().map(|c| c.kind) };
                match ctrl_kind {
                    Some(ControlKind::Slider) => {
                        if let Ok(num) = text.trim().parse::<f64>() {
                            unsafe {
                                if let Some(ctrl) = &mut (*target).control {
                                    let clamped = num.clamp(ctrl.min, ctrl.max);
                                    ctrl.numeric_value = clamped;
                                    let s = if clamped.fract() == 0.0 {
                                        format!("{}", clamped as i64)
                                    } else {
                                        format!("{clamped}")
                                    };
                                    ctrl.value = s.clone();
                                    mark_dirty(target, DIRTY_CONTROL | DIRTY_A11Y);
                                    if let Some(rt) = &self.runtime {
                                        let extra = JsiValue::String(s);
                                        rt.dispatch_event(target, "input", clamped, Some(&extra));
                                        rt.dispatch_event(target, "change", clamped, Some(&extra));
                                    }
                                    self.commit_current();
                                    return true;
                                }
                            }
                        }
                        false
                    }
                    Some(ControlKind::Select) => {
                        unsafe {
                            if let Some(ctrl) = &mut (*target).control {
                                ctrl.value = text.to_owned();
                                mark_dirty(target, DIRTY_CONTROL | DIRTY_A11Y);
                                if let Some(rt) = &self.runtime {
                                    let extra = JsiValue::String(text.to_owned());
                                    rt.dispatch_event(target, "change", 0.0, Some(&extra));
                                }
                                self.commit_current();
                                return true;
                            }
                        }
                        false
                    }
                    _ => self.handle_text_input(text),
                }
            }
            "toggle" => {
                unsafe {
                    if let Some(ctrl) = &mut (*target).control {
                        if matches!(
                            ctrl.kind,
                            ControlKind::Checkbox | ControlKind::Radio | ControlKind::Toggle
                        ) {
                            let next = match ctrl.kind {
                                ControlKind::Radio => true,
                                _ => !ctrl.checked,
                            };
                            ctrl.checked = next;
                            mark_dirty(target, DIRTY_CONTROL | DIRTY_A11Y);
                            if let Some(rt) = &self.runtime {
                                let s = JsiValue::String(if next { "true" } else { "false" }.to_owned());
                                rt.dispatch_event(
                                    target,
                                    "change",
                                    if next { 1.0 } else { 0.0 },
                                    Some(&s),
                                );
                            }
                            self.commit_current();
                            return true;
                        }
                    }
                }
                if let Some(rt) = &self.runtime {
                    let ok = rt.dispatch_event(target, "press", 0.0, None);
                    self.commit_current();
                    return ok;
                }
                false
            }
            "invoke" => {
                self.set_focus_with_events(target, false);
                let mut cur = target;
                while !cur.is_null() {
                    if (unsafe { (*cur).handlers } & HANDLER_PRESS) != 0 {
                        if let Some(rt) = &self.runtime {
                            let ok = rt.dispatch_event(cur, "press", 0.0, None);
                            self.commit_current();
                            return ok;
                        }
                        return false;
                    }
                    cur = unsafe { (*cur).parent };
                }
                false
            }
            _ => false,
        }
    }

    pub fn flush_due_timers(&mut self) -> usize {
        let now = self.state.now_ms();
        let mut fired = 0;
        let mut due = Vec::new();
        let mut remaining = Vec::new();
        for mut t in self.state.timers.drain(..) {
            if t.fire_at_ms <= now {
                due.push(t.id);
                if t.repeat {
                    t.fire_at_ms = now + t.delay_ms.max(1.0);
                    remaining.push(t);
                }
            } else {
                remaining.push(t);
            }
        }
        self.state.timers = remaining;
        if let Some(rt) = &self.runtime {
            for id in due {
                rt.fire_timer(id);
                fired += 1;
            }
        }
        fired
    }

    pub fn flush_rafs(&mut self) -> usize {
        let now = self.state.now_ms();
        let rafs: Vec<u32> = std::mem::take(&mut self.state.rafs);
        let count = rafs.len();
        if let Some(rt) = &self.runtime {
            for id in rafs {
                rt.fire_raf(id, now);
            }
        }
        count
    }

    /// Advance CSS transitions and `@keyframes` animations to the host's monotonic clock,
    /// dispatching `transitionend`/`animationend` events and committing visual updates.
    /// Returns the number of animations still active (or `> 0` if a frame was stepped).
    pub fn tick_motion(&mut self) -> u32 {
        if self.doc.motion.is_empty() {
            return 0;
        }
        let now = self.state.now_ms();
        let completions = unsafe { self.doc.tick_motion(now) };
        if let Some(rt) = &self.runtime {
            for c in &completions {
                let ev_type = if c.is_animation {
                    "animationend"
                } else {
                    "transitionend"
                };
                let extra = JsiValue::String(c.name.clone());
                rt.dispatch_event(c.node, ev_type, c.elapsed_ms, Some(&extra));
            }
        }
        self.commit_current();
        self.doc.motion.active_count()
    }

    pub fn has_active_motion(&self) -> bool {
        !self.doc.motion.is_empty()
    }

    pub fn has_pending_rafs(&self) -> bool {
        !self.state.rafs.is_empty()
    }

    pub fn has_pending_timers_or_rafs(&self) -> bool {
        !self.state.timers.is_empty() || !self.state.rafs.is_empty()
    }

    pub fn ms_until_next_timer(&self) -> Option<f64> {
        if self.state.timers.is_empty() {
            return None;
        }
        let now = self.state.now_ms();
        self.state
            .timers
            .iter()
            .map(|t| (t.fire_at_ms - now).max(0.0))
            .fold(None, |acc: Option<f64>, v| {
                Some(acc.map_or(v, |a| a.min(v)))
            })
    }

    /// Auto-detect the page's top background color (ARGB) so the integrated custom titlebar
    /// blends seamlessly with light or dark apps.
    pub fn detect_page_background_argb(&self) -> u32 {
        unsafe fn find_bg(node: *const Node, depth: u8) -> Option<u32> {
            if node.is_null() || (*node).removed {
                return None;
            }
            let bg = (*node).computed.background_color;
            if ((bg >> 24) & 0xFF) >= 0xE0 {
                return Some(bg);
            }
            if depth >= 3 {
                return None;
            }
            for &c in &(*node).children {
                if !c.is_null() && !(*c).removed && !(*c).computed.is_hidden() {
                    if let Some(found) = find_bg(c, depth + 1) {
                        return Some(found);
                    }
                    // Only inspect the primary top container wrapper
                    break;
                }
            }
            None
        }
        unsafe { find_bg(self.doc.root, 0) }.unwrap_or(if self.doc.dark_mode {
            0xFF09090B
        } else {
            0xFFFFFFFF
        })
    }

    pub fn logs(&self) -> &[(i32, String)] {
        &self.state.logs
    }

    pub fn views_created(&self) -> u32 {
        self.state.views_created
    }

    pub fn last_commit_stats(&self) -> CommitStats {
        self.state.last_commit
    }
}

#[cfg(test)]
mod wrap_tests {
    use super::wrap_text_lines_styled;

    #[test]
    fn nowrap_ellipsis_truncates_by_glyph_preserving_space_before_ellipsis() {
        let measure = |s: &str| (s.chars().count() as f32) * 10.0;
        // "A far " (60) + "…" (10) = 70 <= 70; "A far t" (70) + "…" (10) = 80 > 70.
        let out = wrap_text_lines_styled("A far too long title", 70.0, 1, true, false, true, 0, measure);
        assert_eq!(out, vec![("A far ".to_owned(), true)]);
    }

    #[test]
    fn word_break_break_all_packs_next_word_prefix_onto_current_line() {
        let measure = |s: &str| (s.chars().count() as f32) * 10.0;
        let out = wrap_text_lines_styled("abc defghijkl", 80.0, 0, false, false, false, 1, measure);
        assert_eq!(
            out,
            vec![("abc defg".to_owned(), false), ("hijkl".to_owned(), false)]
        );
    }
}
