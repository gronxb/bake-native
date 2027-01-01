//! Pure CSS Overflow 4 §4.1 inline ellipsis truncation, pill trimming, and exact placement.
//! Single unified inline-coordinate pass for both LTR and RTL (mirrored around `content_width`).
//! Hosts never trim or position inline ellipses; they draw the emitted `is_ellipsis` fragment
//! styled with the block's run and aligned to the line's baseline.
use super::known_widths::{CutBox, KnownWidths, WordCut, WordWidths};
use super::shaping::word_advances;
use super::{measure_inline_str, style, PaintFragment, ParagraphState};
use crate::doc::measurement::Measurement;
use crate::doc::text_sign::Sign;
use crate::doc::{DocHooks, EllipsisWidthFn, StyledFontMetricsFn, StyledMeasureFn};
use crate::node::Node;
use crate::style::Frame;
use bake_host::NativeHostConfig;
use bake_text::inline::{BoxFragment, InlineLine};
use bake_text::{TextSystem, cluster_boundary, hangs};
use std::ops::Range;

/// How much wider than its room a part may be when it was measured alone: each measure has a rounding of its own.
pub const PROBE_SLACK: f32 = 0.05;

/// The sign a cut line of `n` ends in and its width, as Blink sets it up: the font's glyphs for it
/// without the forms of a script, and no letter spacing.
unsafe fn measure_ellipsis(
    n: &Node,
    m: &mut Measurement<impl NativeHostConfig>,
    styled: Option<StyledMeasureFn>,
    own: Option<EllipsisWidthFn>,
) -> (Sign, f32) {
    if TextSystem::installed().is_some() {
        return Sign::installed(&style(n, m.dpr).text);
    }
    let sign = m.sign(n, own);
    let i = &n.computed.inherited;
    let numeric = crate::text_extras::inherited_font_variant_numeric(n);
    let width = m.ellipsis(n, numeric, |m| {
        if let Some(width) = own.and_then(|width| m.ellipsis_width(width, n, sign.text(), numeric)) {
            return width;
        }
        styled
            .and_then(|measure| m.styled(measure, n, sign.text(), 1, f32::INFINITY, numeric))
            .unwrap_or_else(|| m.measure(Some(n), sign.text(), i.font_size, i.font_weight, 1, f32::INFINITY))
            .0
    });
    (sign, width)
}

/// Measures the block's sign and font metrics and runs `apply_inline_ellipsis` in place, only when
/// a line needs an ellipsis. A paragraph without one is not measured.
#[allow(clippy::too_many_arguments)]
pub(super) unsafe fn apply_paragraph_ellipsis(
    p: &mut ParagraphState,
    ptr: *mut Node,
    width: f32,
    hooks: &DocHooks,
    metrics: &mut Measurement<impl NativeHostConfig>,
    styled: Option<StyledMeasureFn>,
    font: Option<StyledFontMetricsFn>,
    own: Option<EllipsisWidthFn>,
) -> bool {
    p.hidden_boxes.clear();
    let advances = p.word_advances.take();
    let text_overflow = (*ptr).computed.text_overflow == 1;
    // `text-overflow` cuts every line that is too wide, a clamp only the last one.
    let last = p.layout.lines.len().wrapping_sub(1);
    let clamped = p.clamped;
    let needs = |(i, line): (usize, &InlineLine)| needs_ellipsis(line, width, clamped && i == last, text_overflow);
    let Some(first) = p.layout.lines.iter().enumerate().position(needs) else { return false };
    let rtl = (*ptr).computed.inherited.direction == 1;
    let sign = measure_ellipsis(&*ptr, metrics, styled, own);
    let (block_ascent, block_descent) = hooks
        .kept_font_metrics(font, &*ptr, metrics.fonts, metrics.dpr)
        .map(|fm| (fm.ascent, fm.descent))
        .unwrap_or_else(|| {
            let fs = (*ptr).computed.inherited.font_size;
            (fs * 0.8, fs * 0.25)
        });
    // Another width of the box cuts the same word again, without a layout of its text before.
    let cut_box = CutBox { width, ellipsis: sign.1, dpr: metrics.dpr };
    let known = match p.word_cut.filter(|cut| cut.in_box == cut_box) {
        _ if !p.one_word => None,
        Some(cut) => Some(WordWidths::Cut(cut)),
        None => advances.or_else(|| word_advances(&*ptr, &p.runs[0].text, metrics)).map(|advances| {
            WordWidths::All(KnownWidths::new(advances, (*ptr).computed.inherited.letter_spacing, metrics.dpr))
        }),
    };
    let slack = if known.is_some() { cut_box.slack() } else { PROBE_SLACK };
    let mut cut = false;
    for i in first..=last {
        let line = p.layout.lines[i];
        if !needs((i, &line)) {
            continue;
        }
        // Without an atomic inline there is no root to look up: empty lists say so. A line cut before has
        // moved the fragments.
        let (box_atomic_root, frag_atomic_root) =
            if p.atoms.is_empty() { Default::default() } else { atomic_roots(p, ptr) };
        let runs = &p.runs;
        cut |= apply_inline_ellipsis(
            &mut p.paint,
            &p.layout.boxes,
            &mut p.hidden_boxes,
            &box_atomic_root,
            &frag_atomic_root,
            i,
            &line,
            block_ascent,
            block_descent,
            width,
            rtl,
            clamped && i == last,
            text_overflow,
            sign,
            runs.len(),
            slack,
            |run, part, rtl| match &known {
                Some(known) => known.of(part),
                None => measure_inline_str(&*runs[run].node, part, rtl, metrics, styled),
            },
        );
    }
    if known.is_some() {
        let kept = p.paint.first().filter(|f| !f.is_ellipsis);
        p.word_cut = kept.map(|f| WordCut { in_box: cut_box, end: f.text.len(), width: f.frame.w });
    }
    if first < last {
        // Each "…" was added at the end: put it back into its line.
        p.paint.sort_by_key(|f| f.line);
    }
    cut
}

/// The outermost atomic inline around each box and each fragment of `p`, itself included.
unsafe fn atomic_roots(p: &ParagraphState, ptr: *mut Node) -> (Vec<Option<usize>>, Vec<Option<usize>>) {
    let mut roots: Vec<Option<usize>> = vec![None; p.boxes.len()];
    for atom in &p.atoms {
        roots[atom.index] = Some(atom.index);
    }
    // A parent comes before its children, so its root is final here.
    for i in 0..roots.len() {
        roots[i] = p.boxes[i].1.and_then(|parent| roots[parent]).or(roots[i]);
    }
    let of_fragment = |f: &PaintFragment| {
        // The "…" of an earlier line belongs to the block itself.
        if f.is_ellipsis {
            return None;
        }
        let mut node = p.runs[f.run].node;
        while !node.is_null() && node != ptr {
            if let Some(i) = p.boxes.iter().position(|&(n, _)| n == node) {
                return roots[i];
            }
            node = (*node).parent;
        }
        None
    };
    let fragments = p.paint.iter().map(of_fragment).collect();
    (roots, fragments)
}

/// A clamped line always ends in an ellipsis, `text-overflow` only one that overflows.
fn needs_ellipsis(line: &InlineLine, content_width: f32, clamped: bool, text_overflow: bool) -> bool {
    clamped || (text_overflow && line.width as f32 > content_width + 0.5)
}

#[inline]
fn to_inline(x: f32, w: f32, content_width: f32, rtl: bool) -> (f32, f32) {
    if rtl {
        (content_width - (x + w), content_width - x)
    } else {
        (x, x + w)
    }
}

#[inline]
fn to_physical(start: f32, end: f32, content_width: f32, rtl: bool) -> (f32, f32) {
    let w = (end - start).max(0.0);
    let x = if rtl { content_width - end } else { start };
    (x, w)
}

enum LineItem {
    /// Indivisible atomic inline (`inline-block` / `inline-flex` / replaced box): hidden whole if
    /// it does not fit, except when it is the very first item on the line (clipped instead).
    Atomic {
        root_box: usize,
        start: f32,
        end: f32,
        frags: Vec<usize>,
    },
    /// Splittable inline text fragment outside any atomic inline.
    Text {
        frag: usize,
        start: f32,
        end: f32,
    },
}

impl LineItem {
    fn start(&self) -> f32 {
        match *self {
            LineItem::Atomic { start, .. } | LineItem::Text { start, .. } => start,
        }
    }
}

/// Ends the line `last_line` in an ellipsis per CSS Overflow 4 §4.1, measured against Chromium:
/// - Triggers when `clamped || (text_overflow_ellipsis && line_overflows)`.
/// - The room is counted from the line's own start, so `text-align` never costs characters. A
///   clamped line with room keeps everything and the ellipsis follows the whole line, inline-box
///   edges included. The line is not aligned again: an end-aligned one overflows by the ellipsis.
/// - Otherwise items are kept in order up to the first one that does not fit: text is cut at a
///   grapheme boundary, an atomic inline is hidden whole. Nothing after it is shown.
///   A hidden atomic inline keeps its place in the layout: its boxes are only added to `hidden`.
///   Known limit, not a Chromium match: with a negative margin Chromium can keep the pulled-back
///   item and draw `…` over earlier text. Measured in Chromium 159 in a 150px box: text inked to
///   146.75, then "x" with `margin-left: -100px`, then an 80px `inline-block`. Chromium keeps the
///   whole text and "x" (ink 109.5..116.25), and puts `…` at 116.75..133.7, over that text. Here
///   the text is cut before the ellipsis and "x" is not shown.
/// - Keeps at least the first grapheme or first atomic inline on the line (clipped, never hidden).
/// - Non-atomic inline boxes keep their size; `text-overflow` only clips them where the block
///   clips its overflow (`boxes::clip_to_overflow_edge`).
/// - Appends ONE core-positioned `is_ellipsis` fragment using `block_run` (the block's style)
///   and the line's baseline.
#[allow(clippy::too_many_arguments)]
pub(super) fn apply_inline_ellipsis(
    fragments: &mut Vec<PaintFragment>,
    boxes: &[BoxFragment],
    hidden: &mut Vec<usize>,
    box_atomic_root: &[Option<usize>],
    frag_atomic_root: &[Option<usize>],
    last_line: usize,
    line: &InlineLine,
    block_ascent: f32,
    block_descent: f32,
    content_width: f32,
    rtl: bool,
    clamped: bool,
    text_overflow_ellipsis: bool,
    (sign, sign_w): (Sign, f32),
    block_run: usize,
    slack: f32,
    mut measure_part: impl FnMut(usize, &str, bool) -> f32,
) -> bool {
    let last_u32 = last_line as u32;
    if !fragments.iter().any(|f| f.line == last_u32) && !boxes.iter().any(|b| b.line == last_line) {
        return false;
    }
    let line_width = line.width as f32;
    if !needs_ellipsis(line, content_width, clamped, text_overflow_ellipsis) {
        return false;
    }

    let ell_w = sign_w.max(0.0);
    let (line_start, line_end) = to_inline(line.x as f32, line_width, content_width, rtl);
    let cut = line_start + (content_width - ell_w).max(0.0);
    let ell_start = if line_end <= cut + 0.25 {
        line_end
    } else {
        let items = line_items(fragments, boxes, box_atomic_root, frag_atomic_root, last_line, content_width, rtl);
        let mut keep: Vec<bool> = fragments.iter().map(|f| f.line != last_u32).collect();
        let mut kept_atomics: Vec<usize> = Vec::new();
        let mut kept_any = false;
        let mut kept_end = line_start;
        for item in items {
            match item {
                LineItem::Atomic { root_box, end, frags, .. } => {
                    let fits = end <= cut + 0.25;
                    if !fits && kept_any {
                        break;
                    }
                    kept_atomics.push(root_box);
                    for fi in frags {
                        keep[fi] = true;
                    }
                    kept_end = kept_end.max(end);
                    kept_any = true;
                    if !fits {
                        break;
                    }
                }
                LineItem::Text { frag, start, end } => {
                    if end <= cut + 0.25 {
                        keep[frag] = true;
                        kept_end = kept_end.max(end);
                        kept_any = true;
                        continue;
                    }
                    let f = &mut fragments[frag];
                    let (run, piece_rtl) = (f.run, f.rtl);
                    // The text stays where it is, so the letters at the end of the line go: the last
                    // ones of a piece in the line's direction, the first ones of any other piece.
                    let keep_last = piece_rtl != rtl;
                    if let Some((kept, w)) =
                        fit_piece(&f.text, end - start, cut - start, slack, !kept_any, keep_last, |s| {
                            measure_part(run, s, piece_rtl)
                        })
                    {
                        let utf16 = |s: &str| s.encode_utf16().count() as u32;
                        f.utf8_end = f.utf8_start + kept.end as u32;
                        f.utf8_start += kept.start as u32;
                        f.utf16_start += utf16(&f.text[..kept.start]);
                        f.text = f.text[kept].to_owned();
                        f.utf16_end = f.utf16_start + utf16(&f.text);
                        (f.frame.x, f.frame.w) = to_physical(start, start + w, content_width, rtl);
                        // As in `split_trailing_space`: the space of a right-to-left piece is on its own.
                        // A piece that keeps its last letters has no such space.
                        let text = f.text.trim_end_matches(|c: char| u16::try_from(c as u32).is_ok_and(hangs)).len();
                        if f.rtl && text > 0 && text < f.text.len() {
                            let width = measure_part(run, &f.text[..text], piece_rtl).min(w);
                            let space = split_piece(f, text, width);
                            fragments.push(space);
                        }
                        keep[frag] = true;
                        kept_end = kept_end.max(start + w);
                    }
                    break;
                }
            }
        }
        let mut keep = keep.into_iter();
        fragments.retain(|_| keep.next().unwrap_or(true));
        let is_hidden = |b: &BoxFragment| {
            let root = box_atomic_root.get(b.inline_box).copied().flatten();
            b.line == last_line && root.is_some_and(|root| !kept_atomics.contains(&root))
        };
        hidden.extend(boxes.iter().enumerate().filter(|(_, b)| is_hidden(b)).map(|(i, _)| i));
        kept_end
    };

    let line_baseline = line.baseline as f32;
    let (ell_x, _) = to_physical(ell_start, ell_start + ell_w, content_width, rtl);
    fragments.push(PaintFragment {
        run: block_run,
        text: sign.text().to_owned(),
        frame: Frame {
            x: ell_x,
            y: line_baseline - block_ascent,
            w: ell_w,
            h: block_ascent + block_descent,
        },
        baseline: line_baseline,
        ascent: block_ascent,
        descent: block_descent,
        utf8_start: 0,
        utf8_end: 0,
        utf16_start: 0,
        utf16_end: 0,
        line: last_u32,
        rtl,
        is_ellipsis: true,
    });
    true
}

/// Cuts a right-to-left piece after `bytes`, `width` wide, and gives the rest, on its left.
fn split_piece(f: &mut PaintFragment, bytes: usize, width: f32) -> PaintFragment {
    let mut rest = f.clone();
    rest.text = f.text.split_off(bytes);
    rest.frame.w = f.frame.w - width;
    f.frame.x += rest.frame.w;
    f.frame.w = width;
    f.utf8_end = f.utf8_start + bytes as u32;
    f.utf16_end = f.utf16_start + f.text.encode_utf16().count() as u32;
    (rest.utf8_start, rest.utf16_start) = (f.utf8_end, f.utf16_end);
    rest
}

/// The last line's items (atomic inlines, and text outside them) from inline start to end.
fn line_items(
    fragments: &[PaintFragment],
    boxes: &[BoxFragment],
    box_atomic_root: &[Option<usize>],
    frag_atomic_root: &[Option<usize>],
    last_line: usize,
    content_width: f32,
    rtl: bool,
) -> Vec<LineItem> {
    let mut items: Vec<LineItem> = Vec::new();
    let mut atomic_slots: Vec<(usize, usize)> = Vec::new(); // (root_box, items_idx)
    for b in boxes.iter().filter(|b| b.line == last_line) {
        if box_atomic_root.get(b.inline_box).copied().flatten() == Some(b.inline_box) {
            let (start, end) = to_inline(b.x as f32, b.width as f32, content_width, rtl);
            atomic_slots.push((b.inline_box, items.len()));
            items.push(LineItem::Atomic { root_box: b.inline_box, start, end, frags: Vec::new() });
        }
    }
    for (idx, f) in fragments.iter().enumerate().filter(|(_, f)| f.line == last_line as u32) {
        if let Some(root_box) = frag_atomic_root.get(idx).copied().flatten()
            && let Some(&(_, slot)) = atomic_slots.iter().find(|&&(rb, _)| rb == root_box)
        {
            if let LineItem::Atomic { frags, .. } = &mut items[slot] {
                frags.push(idx);
            }
            continue;
        }
        let (start, end) = to_inline(f.frame.x, f.frame.w, content_width, rtl);
        items.push(LineItem::Text { frag: idx, start, end });
    }
    items.sort_by(|a, b| a.start().total_cmp(&b.start()));
    items
}

/// The longest part of `text` (`width` wide) from its first letter on, or up to its last one with
/// `keep_last`, cut at a grapheme boundary (`bake_text::cluster_boundary`, the rule line breaking
/// uses) and no wider than `avail` and `slack`: its bytes and its width. When not even one grapheme fits, that
/// grapheme if `keep_one`, else `None`. A host that cuts a line itself uses it too.
pub fn fit_piece(
    text: &str,
    width: f32,
    avail: f32,
    slack: f32,
    keep_one: bool,
    keep_last: bool,
    mut measure: impl FnMut(&str) -> f32,
) -> Option<(Range<usize>, f32)> {
    if text.is_empty() || (avail <= 0.0 && !keep_one) {
        return None;
    }
    // The byte ends of the graphemes. Every ASCII character is a grapheme, except in "\r\n".
    let ascii = text.is_ascii() && !text.contains('\r');
    let mut ends: Vec<usize> = Vec::new();
    if !ascii {
        let units: Vec<u16> = text.encode_utf16().collect();
        // The regional indicators in a row before `at`. Two of them are a flag. `cluster_boundary` looks back for the
        // first one each time.
        let mut indicators = 0;
        let mut at = 0;
        for (byte, c) in text.char_indices() {
            let indicator = matches!(c, '\u{1F1E6}'..='\u{1F1FF}');
            let boundary = if indicator && indicators > 0 { indicators % 2 == 0 } else { cluster_boundary(&units, &[], at) };
            if boundary {
                ends.push(byte);
            }
            indicators = if indicator { indicators + 1 } else { 0 };
            at += c.len_utf16();
        }
        ends.push(text.len());
    }
    let count = if ascii { text.len() } else { ends.len() };
    let end = |i: usize| if ascii { i + 1 } else { ends[i] };
    // The part with `i + 1` graphemes.
    let part = |i: usize| match count - 1 - i {
        _ if !keep_last => 0..end(i),
        0 => 0..text.len(),
        gone => end(gone - 1)..text.len(),
    };
    // Every probe measures text. Start where the average character width puts the cut, and go on with
    // the room that the last probe left. Letters far from the average need more: then halve what is left.
    let average = width / count as f32;
    let (mut lo, mut hi) = (0, count);
    let mut mid = ((avail / average) as usize).min(count - 1);
    let mut probes = 0;
    let mut best = None;
    while lo < hi {
        let w = measure(&text[part(mid)]);
        probes += 1;
        let guess = (mid as f32 + ((avail - w) / average).round()) as usize;
        if w <= avail + slack {
            best = Some((part(mid), w));
            lo = mid + 1;
        } else {
            hi = mid;
        }
        mid = if probes < 4 { guess.clamp(lo, hi.max(lo + 1) - 1) } else { (lo + hi) / 2 };
    }
    best.or_else(|| keep_one.then(|| (part(0), measure(&text[part(0)]))))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frag(x: f32, w: f32, text: &str, line: u32, rtl: bool) -> PaintFragment {
        PaintFragment {
            run: 0,
            text: text.to_owned(),
            frame: Frame { x, y: 0.0, w, h: 20.0 },
            baseline: 16.0,
            ascent: 14.0,
            descent: 4.0,
            utf8_start: 0,
            utf8_end: text.len() as u32,
            utf16_start: 0,
            utf16_end: text.encode_utf16().count() as u32,
            line,
            rtl,
            is_ellipsis: false,
        }
    }

    fn line(x: f64, width: f64, baseline: f64) -> InlineLine {
        InlineLine { start: 0, end: 0, top: 0.0, height: 20.0, baseline, x, width }
    }

    fn pill(x: f64, width: f64) -> BoxFragment {
        BoxFragment { inline_box: 0, line: 0, first: true, last: true, x, y: 0.0, width, height: 22.0 }
    }

    /// 10px per code point, a 10px ellipsis, no atomic inlines.
    fn run(
        frags: &mut Vec<PaintFragment>,
        boxes: &[BoxFragment],
        l: InlineLine,
        content_width: f32,
        rtl: bool,
        clamped: bool,
    ) -> bool {
        let (no_boxes, no_frags) = (vec![None; boxes.len()], vec![None; frags.len()]);
        apply_inline_ellipsis(
            frags, boxes, &mut Vec::new(), &no_boxes, &no_frags, 0, &l, 14.0, 4.0,
            content_width, rtl, clamped, true, (Sign::Ellipsis, 10.0), 9, PROBE_SLACK, |_, s, _| s.chars().count() as f32 * 10.0,
        )
    }

    #[test]
    fn a_cut_never_splits_a_grapheme() {
        const FAMILY: &str = "👨‍👩‍👧‍👦"; // seven code points
        // 45px of room holds two whole "e" + combining acute, 35px one and a half.
        let mut frags = vec![frag(0.0, 80.0, "e\u{301}e\u{301}e\u{301}e\u{301}", 0, false)];
        assert!(run(&mut frags, &[], line(0.0, 80.0, 16.0), 45.0 + 10.0, false, false));
        assert_eq!(frags[0].text, "e\u{301}e\u{301}");
        let mut frags = vec![frag(0.0, 80.0, "e\u{301}e\u{301}e\u{301}e\u{301}", 0, false)];
        assert!(run(&mut frags, &[], line(0.0, 80.0, 16.0), 35.0 + 10.0, false, false));
        assert_eq!(frags[0].text, "e\u{301}", "the third code point must not lose its accent");
        assert_eq!((frags[0].utf8_end, frags[0].utf16_end, frags[0].frame.w), (3, 2, 20.0));

        // Joined emoji: 100px of room holds one family and three code points of the next.
        let two = FAMILY.repeat(2);
        let mut frags = vec![frag(0.0, 140.0, &two, 0, false)];
        assert!(run(&mut frags, &[], line(0.0, 140.0, 16.0), 110.0, false, false));
        assert_eq!(frags[0].text, FAMILY);
        assert_eq!(frags[1].frame.x, 70.0);

        // The kept first character is a whole grapheme too.
        for text in [two.as_str(), "e\u{301}e\u{301}e\u{301}"] {
            let w = text.chars().count() as f32 * 10.0;
            let mut frags = vec![frag(0.0, w, text, 0, false)];
            assert!(run(&mut frags, &[], line(0.0, f64::from(w), 16.0), 15.0, false, false));
            let first = if text == two { FAMILY } else { "e\u{301}" };
            assert_eq!(frags[0].text, first);
        }
    }

    #[test]
    fn a_cut_keeps_the_longest_part_that_fits_and_takes_few_measurements() {
        // "i" is 2px, "W" 20px, anything else 10px: averages that point well off the cut too.
        let width = |s: &str| s.chars().map(|c| match c { 'i' => 2.0, 'W' => 20.0, _ => 10.0 }).sum::<f32>();
        let (thin_first, wide_first) = ("i".repeat(60) + &"W".repeat(60), "W".repeat(60) + &"i".repeat(60));
        for text in ["abcdefghij", "가나다라마바사", thin_first.as_str(), wide_first.as_str()] {
            let full = width(text);
            for (tenth, keep_last) in (0..=11).flat_map(|t| [(t, false), (t, true)]) {
                let avail = full * tenth as f32 / 10.0;
                let mut probes = 0;
                let cut = fit_piece(text, full, avail, PROBE_SLACK, false, keep_last, |s| {
                    probes += 1;
                    width(s)
                });
                let fits = |part: &Range<usize>| width(&text[part.clone()]) <= avail + 0.05;
                let mut parts = text.char_indices().map(|(at, c)| if keep_last { at..text.len() } else { 0..at + c.len_utf8() });
                let want = if keep_last { parts.find(fits) } else { parts.filter(fits).last() };
                assert_eq!(cut.map(|(part, _)| part), want.filter(|_| avail > 0.0), "{text} {avail} {keep_last}");
                assert!(probes <= 16, "{text} {avail}: {probes} measurements");
                if full == 10.0 * text.chars().count() as f32 {
                    assert!(probes <= 4, "{text} {avail}: {probes} measurements");
                }
            }
        }
    }

    #[test]
    fn aligned_clamped_line_counts_room_from_its_own_start() {
        // (rtl, physical x of a 50px line in a 150px box, ellipsis x). Chromium leaves the line
        // where `text-align` put it and draws the ellipsis after it, past the edge if need be.
        for (rtl, x, ell_x) in [
            (false, 0.0, 50.0),
            (false, 50.0, 100.0),
            (false, 100.0, 150.0),
            (true, 100.0, 90.0),
            (true, 50.0, 40.0),
            (true, 0.0, -10.0),
        ] {
            let mut frags = vec![frag(x, 50.0, "Short", 0, rtl)];
            assert!(run(&mut frags, &[], line(x.into(), 50.0, 16.0), 150.0, rtl, true));
            assert_eq!(frags[0].text, "Short", "rtl {rtl} x {x}");
            assert_eq!((frags[0].frame.x, frags[1].frame.x), (x, ell_x), "rtl {rtl} x {x}");
        }
        // Only 5px left on the line: one character goes, and the rest stays where it was.
        for (rtl, x, kept_x, ell_x) in [(false, 5.0, 5.0, 135.0), (true, 0.0, 10.0, 0.0)] {
            let mut frags = vec![frag(x, 140.0, "0123456789abcd", 0, rtl)];
            assert!(run(&mut frags, &[], line(x.into(), 140.0, 16.0), 145.0, rtl, true));
            assert_eq!(frags[0].text, "0123456789abc");
            assert_eq!((frags[0].frame.x, frags[1].frame.x), (kept_x, ell_x), "rtl {rtl}");
        }
    }

    #[test]
    fn clamped_line_with_room_puts_the_ellipsis_after_the_closing_pill_edge() {
        for (rtl, text_x, pill_x, ell_x) in [(false, 7.0, 0.0, 54.0), (true, 103.0, 96.0, 86.0)] {
            let mut frags = vec![frag(text_x, 40.0, "Pill", 0, rtl)];
            let boxes = [pill(pill_x, 54.0)];
            assert!(run(&mut frags, &boxes, line(pill_x, 54.0, 16.0), 150.0, rtl, true));
            assert_eq!(boxes, [pill(pill_x, 54.0)]);
            assert_eq!(frags[1].frame.x, ell_x, "rtl {rtl}");
        }
    }

    #[test]
    fn a_piece_ends_between_two_flags_and_never_in_one() {
        // One more letter in each part. The last indicator has no second one.
        for parts in [vec!["🇰🇷", "🇯🇵", "a", "🇩🇪", "🇫🇷", "🇦"], vec!["e\u{301}", "🇦🇧", "🇨", "x", "🇩🇪", "가"], vec!["👩‍🚀", "🇦\u{301}", "🇨🇩", "🇪"]] {
            let text = parts.concat();
            let width = |s: &str| s.len() as f32;
            for kept in 1..parts.len() {
                let (first, last) = (parts[..kept].concat(), parts[parts.len() - kept..].concat());
                // With one byte of room less, the part is one letter shorter.
                for (room, letters) in [(first.len(), kept), (first.len() - 1, kept - 1)] {
                    let found = fit_piece(&text, width(&text), room as f32, 0.0, false, false, width);
                    let end = parts[..letters].concat().len();
                    assert_eq!(found.map(|(part, _)| part), (letters > 0).then_some(0..end), "{text}, {room}");
                }
                let found = fit_piece(&text, width(&text), last.len() as f32, 0.0, false, true, width);
                assert_eq!(found.map(|(part, _)| part), Some(text.len() - last.len()..text.len()), "{text}, last {kept}");
            }
        }
    }

    #[test]
    fn nothing_after_the_first_item_that_does_not_fit_is_shown() {
        // 0..200 text, then "x" pulled back over it to 50..60 and 20px of text at 60..80: both
        // would fit before the cut at 90 if the pass went on after the wide text.
        for (rtl, wide_x, x_x, tail_x) in [(false, 0.0, 50.0, 60.0), (true, -100.0, 40.0, 20.0)] {
            let mut frags = vec![
                frag(wide_x, 200.0, "0123456789abcdefghij", 0, rtl),
                frag(x_x, 10.0, "x", 0, rtl),
                frag(tail_x, 20.0, "yz", 0, rtl),
            ];
            assert!(run(&mut frags, &[], line(wide_x.into(), 200.0, 16.0), 100.0, rtl, false));
            let shown: Vec<&str> = frags.iter().map(|f| f.text.as_str()).collect();
            assert_eq!(shown, ["012345678", "…"], "rtl {rtl}");
        }
        // The same with an atomic inline that does not fit before a pulled-back one that does.
        let mut frags = vec![frag(0.0, 40.0, "Hey ", 0, false)];
        let chip = |inline_box, x, width| BoxFragment { inline_box, ..pill(x, width) };
        let boxes = [chip(0, 40.0, 130.0), chip(1, 60.0, 20.0)];
        let mut hidden = Vec::new();
        assert!(apply_inline_ellipsis(
            &mut frags, &boxes, &mut hidden, &[Some(0), Some(1)], &[None], 0, &line(0.0, 170.0, 16.0), 14.0, 4.0,
            100.0, false, false, true, (Sign::Ellipsis, 10.0), 9, PROBE_SLACK, |_, s, _| s.chars().count() as f32 * 10.0,
        ));
        assert_eq!(hidden, [0, 1]);
        assert_eq!(frags[1].frame.x, 40.0);
    }

    #[test]
    fn ltr_and_rtl_unified_pass_trims_text_keeps_pill_and_uses_block_run_and_line_baseline() {
        // LTR cut inside pill
        let mut frags = vec![frag(0.0, 100.0, "0123456789", 0, false)];
        let boxes = [BoxFragment {
            inline_box: 0, line: 0, first: true, last: true,
            x: 0.0, y: 0.0, width: 108.0, height: 22.0,
        }];
        let ok = apply_inline_ellipsis(
            &mut frags, &boxes, &mut Vec::new(), &[None], &[None], 0, &line(0.0, 108.0, 18.0), 13.0, 4.0,
            70.0, false, false, true, (Sign::Ellipsis, 10.0), 99, PROBE_SLACK, |_, s, _| s.chars().count() as f32 * 10.0,
        );
        assert!(ok);
        assert_eq!(frags.len(), 2);
        assert_eq!(frags[0].text, "012345");
        assert!(frags[1].is_ellipsis);
        assert_eq!(frags[1].run, 99, "ellipsis must use block run index");
        assert_eq!(frags[1].baseline, 18.0, "ellipsis must use line baseline");
        assert_eq!(frags[1].frame.x, 60.0);
        // Chromium leaves the pill's box alone; the block's overflow clip cuts it.
        assert_eq!((boxes[0].x, boxes[0].width, boxes[0].last), (0.0, 108.0, true));

        // RTL cut inside pill (exact mirror)
        let mut rfrags = vec![frag(-20.0, 100.0, "0123456789", 0, true)];
        let rboxes = [BoxFragment {
            inline_box: 0, line: 0, first: true, last: true,
            x: -24.0, y: 0.0, width: 104.0, height: 22.0,
        }];
        let rok = apply_inline_ellipsis(
            &mut rfrags, &rboxes, &mut Vec::new(), &[None], &[None], 0, &line(-24.0, 104.0, 18.0), 13.0, 4.0,
            80.0, true, false, true, (Sign::Ellipsis, 10.0), 99, PROBE_SLACK, |_, s, _| s.chars().count() as f32 * 10.0,
        );
        assert!(rok);
        assert_eq!(rfrags[0].text, "0123456");
        assert_eq!(rfrags[0].frame.x, 10.0);
        assert!(rfrags[1].is_ellipsis);
        assert_eq!(rfrags[1].frame.x, 0.0);
        assert_eq!((rboxes[0].x, rboxes[0].width, rboxes[0].last), (-24.0, 104.0, true));
    }

    #[test]
    fn atomic_inline_at_cut_is_hidden_whole_and_first_char_or_atomic_is_never_ellipsed_away() {
        // 1) Atomic inline-block at cut edge after "Hi " (width 30) -> hidden WHOLE, never partially trimmed.
        let mut frags = vec![frag(0.0, 30.0, "Hi ", 0, false), frag(36.0, 60.0, "ATOMIC", 0, false)];
        let mut hidden = Vec::new();
        let boxes = [BoxFragment {
            inline_box: 0, line: 0, first: true, last: true,
            x: 30.0, y: 0.0, width: 72.0, height: 22.0,
        }];
        let ok = apply_inline_ellipsis(
            &mut frags, &boxes, &mut hidden, &[Some(0)], &[None, Some(0)], 0, &line(0.0, 102.0, 16.0), 14.0, 4.0,
            70.0, false, false, true, (Sign::Ellipsis, 10.0), 2, PROBE_SLACK, |_, s, _| s.chars().count() as f32 * 10.0,
        );
        assert!(ok);
        assert_eq!(hidden, [0], "overflowing atomic inline-block must be hidden whole");
        assert_eq!(frags.len(), 2, "only 'Hi ' + ellipsis remain");
        assert_eq!(frags[0].text, "Hi ");
        assert!(frags[1].is_ellipsis);
        assert_eq!(frags[1].frame.x, 30.0);

        // 2) Very narrow box (15px) with text "WXYZ" (10px/char) + 10px ellipsis -> keeps first char 'W'!
        let mut nfrags = vec![frag(0.0, 40.0, "WXYZ", 0, false)];
        let nok = apply_inline_ellipsis(
            &mut nfrags, &[], &mut Vec::new(), &[], &[None], 0, &line(0.0, 40.0, 16.0), 14.0, 4.0,
            15.0, false, false, true, (Sign::Ellipsis, 10.0), 1, PROBE_SLACK, |_, s, _| s.chars().count() as f32 * 10.0,
        );
        assert!(nok);
        assert_eq!(nfrags.len(), 2);
        assert_eq!(nfrags[0].text, "W", "first character must be clipped, never ellipsed away");
        assert!(nfrags[1].is_ellipsis);
        assert_eq!(nfrags[1].frame.x, 10.0);

        // 3) Very narrow box (20px) whose VERY FIRST item is a 50px atomic inline -> kept whole (clipped)!
        let mut afrags = vec![frag(4.0, 40.0, "CHIP", 0, false)];
        let mut ahidden = Vec::new();
        let aboxes = [BoxFragment {
            inline_box: 0, line: 0, first: true, last: true,
            x: 0.0, y: 0.0, width: 50.0, height: 22.0,
        }];
        let aok = apply_inline_ellipsis(
            &mut afrags, &aboxes, &mut ahidden, &[Some(0)], &[Some(0)], 0, &line(0.0, 50.0, 16.0), 14.0, 4.0,
            20.0, false, false, true, (Sign::Ellipsis, 10.0), 1, PROBE_SLACK, |_, s, _| s.chars().count() as f32 * 10.0,
        );
        assert!(aok);
        assert!(ahidden.is_empty(), "first atomic inline on line must be kept (clipped, not hidden)");
        assert_eq!(afrags.len(), 2);
        assert_eq!(afrags[0].text, "CHIP");
        assert!(afrags[1].is_ellipsis);
    }
}
