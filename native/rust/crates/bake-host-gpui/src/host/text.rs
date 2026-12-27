//! Text width estimation, CSS-parity line wrapping, OpenType `cmap` lookup.

#![allow(unsafe_op_in_unsafe_fn)]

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

/// The size of a text for a host that has no font: [`measure_lines`] with the estimate.
pub(crate) fn estimate_text_size(text: &str, font_size: f32, weight: u16, max_lines: u8, max_w: f32) -> (f32, f32) {
    let measured = measure_lines(text, max_w, max_lines, 0, 1.0, |s| Some(estimate_text_width(s, font_size, weight)));
    let (width, lines) = measured.unwrap_or_default();
    (width.ceil(), lines as f32 * (font_size * 1.25).ceil().max(1.0))
}

/// Wrap `text` into lines and return `(line_text, has_ellipsis)` pairs.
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
    if nowrap && ellipsis && max_w.is_finite() {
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

    let limit_w = if max_w.is_finite() && (ellipsis || max_lines != 1) {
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
    out
}

/// Look up the raw OpenType `cmap` glyph ID for `ch` in TrueType/OpenType font bytes (before any
/// `GSUB` `locl` language substitution).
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
    let utf16: Vec<u16> = para.encode_utf16().collect();
    let mut byte_at = Vec::with_capacity(utf16.len() + 1);
    for (b, c) in para.char_indices() {
        for _ in 0..c.len_utf16() {
            byte_at.push(b);
        }
    }
    byte_at.push(para.len());
    let points = bake_text::wrap_points(&utf16, bake_text::WordBreak::from_code(word_break));
    points.into_iter().map(|at| byte_at[at]).collect()
}

/// The width of a box that hugs a text, CSS fit-content: the text's `own` width, without a soft line
/// break (max-content), but no more than the space there is. Only an infinite `max_w` is no limit.
pub(crate) fn fit_content(own: f32, max_w: f32) -> f32 {
    if max_w.is_finite() { own.min(max_w) } else { own }
}

/// The width ([`fit_content`]) and the number of lines of a text, broken as [`wrap_text_lines_styled`]
/// breaks it for the paint. The lines that `max_lines` cuts off count for the width, as in Chromium.
/// None: `measure` has no width for a paragraph.
pub(crate) fn measure_lines(
    text: &str,
    max_w: f32,
    max_lines: u8,
    word_break: u8,
    scale: f64,
    mut measure: impl FnMut(&str) -> Option<f32>,
) -> Option<(f32, usize)> {
    let room = bake_text::host_room(max_w, scale);
    let (mut own, mut count) = (0.0f32, 0usize);
    for para in text.split('\n') {
        let mut width = measure(para)?;
        if fit_content(width, room) < width {
            let mut lines = Vec::new();
            wrap_paragraph_pub(para, room, false, word_break, &mut |s| measure(s).unwrap_or(0.0), &mut lines);
            // Only the space at its end, which hangs, did not fit.
            if let [line] = lines.as_slice() {
                width = measure(line)?;
            }
            count += lines.len();
        } else {
            count += 1;
        }
        own = own.max(width);
    }
    if max_lines > 0 {
        count = count.min(usize::from(max_lines));
    }
    Some((fit_content(own, max_w), count))
}

/// A line without the spaces that hang at its end.
fn trim_hanging(line: &str) -> &str {
    line.trim_end_matches(|c: char| u16::try_from(u32::from(c)).is_ok_and(bake_text::hangs))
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
        let mut end = None;
        for &p in ops.iter().filter(|&&p| p > start) {
            if measure(trim_hanging(&para[start..p])) <= mw {
                end = Some(p);
            } else {
                break;
            }
        }
        let end = end.unwrap_or_else(|| {
            let next = ops.iter().copied().find(|&p| p > start).unwrap_or(para.len());
            let mut cut = start;
            for (i, c) in para[start..next].char_indices() {
                let to = start + i + c.len_utf8();
                // Spaces hang at the end of a line: never cut before one.
                if cut > start && !bake_text::hangs(c.encode_utf16(&mut [0; 2])[0]) && measure(&para[start..to]) > mw {
                    break;
                }
                cut = to;
            }
            cut
        });
        let slice = if preserve_spaces {
            &para[start..end]
        } else {
            trim_hanging(&para[start..end])
        };
        lines.push(slice.to_owned());
        start = end;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nowrap_ellipsis_truncates_by_glyph_preserving_space_before_ellipsis() {
        let measure = |s: &str| (s.chars().count() as f32) * 10.0;
        let out = wrap_text_lines_styled("A far too long title", 70.0, 1, true, false, true, 0, measure);
        assert_eq!(out, vec![("A far ".to_owned(), true)]);
    }

    /// Chromium 159.0.8154.6: only a document space and U+3000 hang at the end of a line.
    #[test]
    fn a_wide_space_counts_at_the_end_of_a_line() {
        let measure = |s: &str| (s.chars().count() as f32) * 10.0;
        let lines = |text: &str| -> Vec<String> {
            wrap_text_lines_styled(text, 30.0, 0, false, false, false, 0, measure).into_iter().map(|line| line.0).collect()
        };
        assert_eq!(lines("a b\u{2003}c"), ["a", "b\u{2003}c"]);
        assert_eq!(lines("a b\u{3000}c"), ["a b", "c"]);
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

    #[test]
    fn word_break_break_all_keeps_hyphen_opportunity_with_injected_zwsp() {
        let ops = wrap_opportunities("a\u{200B}-\u{200B}b", 1);
        assert_eq!(ops, vec![4, 8]);
        let measure = |s: &str| (s.chars().filter(|&c| c != '\u{200B}').count() as f32) * 10.0;
        let out = wrap_text_lines_styled("a\u{200B}-\u{200B}b", 10.0, 0, false, false, false, 1, measure);
        assert_eq!(
            out,
            vec![
                ("a\u{200B}".to_owned(), false),
                ("-\u{200B}".to_owned(), false),
                ("b".to_owned(), false),
            ]
        );
    }

    /// Chromium's places: `bake-core/src/doc/break_rules_chromium.tsv`.
    #[test]
    fn each_word_break_starts_its_lines_where_chromium_does() {
        let lines = |text: &str, word_break: u8| {
            let ends = wrap_opportunities(text, word_break).into_iter().chain([text.len()]);
            let lines = ends.scan(0, |from, to| Some(text[std::mem::replace(from, to)..to].trim_end().to_owned()));
            lines.collect::<Vec<_>>().join(" | ")
        };
        for (text, normal, break_all, keep_all) in [
            ("$64,231.50", "$64,231.50", "$6 | 4, | 2 | 3 | 1. | 5 | 0", "$64,231.50"),
            ("가-나", "가- | 나", "가- | 나", "가- | 나"),
            ("a(b", "a(b", "a | (b", "a(b"),
            ("人々", "人々", "人々", "人々"),
            ("가나", "가 | 나", "가 | 나", "가나"),
            ("e\u{301}a", "e\u{301}a", "e\u{301} | a", "e\u{301}a"),
        ] {
            assert_eq!([0, 1, 2].map(|mode| lines(text, mode)), [normal, break_all, keep_all], "{text}");
        }
    }

    #[test]
    fn estimate_text_width_handles_empty_weight_and_cjk() {
        assert_eq!(estimate_text_width("", 14.0, 400), 0.0);
        let reg = estimate_text_width("Hello", 14.0, 400);
        let bold = estimate_text_width("Hello", 14.0, 700);
        assert!(bold > reg);
        assert!(estimate_text_width("한글", 14.0, 400) > estimate_text_width("ii", 14.0, 400));
    }

    #[test]
    fn wrap_text_lines_appends_ellipsis_when_clamped() {
        let measure = |s: &str| (s.chars().count() as f32) * 10.0;
        let out = wrap_text_lines("hello world again", 80.0, 1, true, measure);
        assert_eq!(out, vec!["hello…".to_owned()]);
    }

    #[test]
    fn ttf_cmap_glyph_id_parses_format12_and_rejects_truncated_data() {
        assert_eq!(ttf_cmap_glyph_id(&[], 'A'), None);
        // Construct a minimal SFNT header with one `cmap` table containing a format 12 subtable
        // mapping U+2026..=U+2026 -> glyph 42.
        let mut ttf = Vec::new();
        ttf.extend_from_slice(&[0x00, 0x01, 0x00, 0x00]); // sfntVersion
        ttf.extend_from_slice(&1u16.to_be_bytes()); // numTables = 1
        ttf.extend_from_slice(&[0u8; 6]); // searchRange, entrySelector, rangeShift
        // Table record (16 bytes): tag "cmap", checksum 0, offset 28, length 40
        ttf.extend_from_slice(b"cmap");
        ttf.extend_from_slice(&0u32.to_be_bytes());
        ttf.extend_from_slice(&28u32.to_be_bytes());
        ttf.extend_from_slice(&40u32.to_be_bytes());
        // cmap header at offset 28: version 0, numTables 1
        ttf.extend_from_slice(&0u16.to_be_bytes());
        ttf.extend_from_slice(&1u16.to_be_bytes());
        // encoding record: platform 0, encoding 4, subtable offset 12 (relative to cmap = 40)
        ttf.extend_from_slice(&0u16.to_be_bytes());
        ttf.extend_from_slice(&4u16.to_be_bytes());
        ttf.extend_from_slice(&12u32.to_be_bytes());
        // format 12 subtable at offset 40: format=12, reserved=0, length=28, lang=0, nGroups=1
        ttf.extend_from_slice(&12u16.to_be_bytes());
        ttf.extend_from_slice(&0u16.to_be_bytes());
        ttf.extend_from_slice(&28u32.to_be_bytes());
        ttf.extend_from_slice(&0u32.to_be_bytes());
        ttf.extend_from_slice(&1u32.to_be_bytes());
        // group: start=0x2026, end=0x2026, startGlyphID=42
        ttf.extend_from_slice(&0x2026u32.to_be_bytes());
        ttf.extend_from_slice(&0x2026u32.to_be_bytes());
        ttf.extend_from_slice(&42u32.to_be_bytes());

        assert_eq!(ttf_cmap_glyph_id(&ttf, '\u{2026}'), Some(42));
        assert_eq!(ttf_cmap_glyph_id(&ttf, 'A'), None);
    }
}
