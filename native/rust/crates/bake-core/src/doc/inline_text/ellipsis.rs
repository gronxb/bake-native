//! Pure CSS Overflow 4 §4.1 inline ellipsis truncation, pill trimming, and exact placement.
//! Single unified inline-coordinate pass for both LTR and RTL (mirrored around `content_width`).
//! Hosts never trim or position inline ellipses; they draw the emitted `is_ellipsis` fragment
//! styled with the block's run and aligned to the line's baseline.
use super::{measure_inline_str, PaintFragment, ParagraphState};
use crate::doc::{DocHooks, StyledFontMetricsFn, StyledMeasureFn};
use crate::node::Node;
use crate::style::Frame;
use bake_host::NativeHostConfig;
use bake_text::inline::BoxFragment;

/// Computes atomic inline ancestry for boxes & fragments on `p`, measures the block's `"…"` and
/// font metrics, and runs `apply_inline_ellipsis` in place.
#[allow(clippy::too_many_arguments)]
pub(super) unsafe fn apply_paragraph_ellipsis(
    p: &mut ParagraphState,
    ptr: *mut Node,
    width: f32,
    hooks: &DocHooks,
    metrics: &mut crate::doc::measurement::Measurement<impl NativeHostConfig>,
    styled: Option<StyledMeasureFn>,
    font: Option<StyledFontMetricsFn>,
) -> bool {
    let want_text_overflow_ell = (*ptr).computed.text_overflow == 1;
    if (!p.clamped && !want_text_overflow_ell) || p.layout.lines.is_empty() {
        return false;
    }
    let last_line = p.layout.lines.len() - 1;
    let line_box = p.layout.lines[last_line];
    let rtl = (*ptr).computed.inherited.direction == 1;

    let mut is_atomic = vec![false; p.boxes.len()];
    for atom in &p.atoms {
        if atom.index < is_atomic.len() {
            is_atomic[atom.index] = true;
        }
    }
    let mut box_atomic_root = vec![None; p.boxes.len()];
    for i in 0..p.boxes.len() {
        let mut root_atom = None;
        let mut cur = Some(i);
        while let Some(ci) = cur {
            if is_atomic[ci] {
                root_atom = Some(ci);
            }
            cur = p.boxes[ci].1;
        }
        box_atomic_root[i] = root_atom;
    }
    let frag_atomic_root: Vec<Option<usize>> = p
        .paint
        .iter()
        .map(|f| {
            let mut node = p.runs[f.run].node;
            let mut root_atom = None;
            while !node.is_null() && node != ptr {
                if let Some(bi) = p.boxes.iter().position(|&(n, _)| n == node)
                    && let Some(ra) = box_atomic_root[bi]
                {
                    root_atom = Some(ra);
                }
                node = (*node).parent;
            }
            root_atom
        })
        .collect();

    let ell_w = measure_inline_str(&*ptr, "…", metrics, styled);
    let (block_ascent, block_descent) = hooks
        .query_node_font_metrics(font, &*ptr)
        .map(|fm| (fm.ascent, fm.descent))
        .unwrap_or_else(|| {
            let fs = (*ptr).computed.inherited.font_size;
            (fs * 0.8, fs * 0.25)
        });
    let line_baseline = line_box.baseline as f32;
    let block_run = p.runs.len();
    let run_nodes: Vec<*mut Node> = p.runs.iter().map(|r| r.node).collect();
    apply_inline_ellipsis(
        &mut p.paint,
        &mut p.layout.boxes,
        &box_atomic_root,
        &frag_atomic_root,
        last_line,
        line_baseline,
        block_ascent,
        block_descent,
        width,
        rtl,
        p.clamped,
        want_text_overflow_ell,
        ell_w,
        block_run,
        |run_idx, prefix| {
            let rn = run_nodes.get(run_idx).copied().unwrap_or(ptr);
            measure_inline_str(&*rn, prefix, metrics, styled)
        },
    )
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

/// Trims the final visible line of a paragraph per CSS Overflow 4 §4.1:
/// - Triggers when `clamped || (text_overflow_ellipsis && line_overflows)`.
/// - Keeps at least the first character or first atomic inline on the line (clipped, never hidden).
/// - Hides subsequent atomic inlines whole if they do not fit before the ellipsis.
/// - Cuts non-atomic inline pills cleanly at the overflow edge with inline-end border suppressed.
/// - Appends ONE core-positioned `is_ellipsis` fragment using `block_run` (the block's style)
///   and `line_baseline` (the line's baseline).
#[allow(clippy::too_many_arguments)]
pub(super) fn apply_inline_ellipsis(
    fragments: &mut Vec<PaintFragment>,
    boxes: &mut Vec<BoxFragment>,
    box_atomic_root: &[Option<usize>],
    frag_atomic_root: &[Option<usize>],
    last_line: usize,
    line_baseline: f32,
    block_ascent: f32,
    block_descent: f32,
    content_width: f32,
    rtl: bool,
    clamped: bool,
    text_overflow_ellipsis: bool,
    ellipsis_w: f32,
    block_run: usize,
    mut measure_prefix: impl FnMut(usize, &str) -> f32,
) -> bool {
    let last_u32 = last_line as u32;
    let mut max_end = f32::NEG_INFINITY;
    let mut any_on_last = false;
    for f in fragments.iter().filter(|f| f.line == last_u32) {
        any_on_last = true;
        let (_, e) = to_inline(f.frame.x, f.frame.w, content_width, rtl);
        max_end = max_end.max(e);
    }
    for b in boxes.iter().filter(|b| b.line == last_line) {
        any_on_last = true;
        let (_, e) = to_inline(b.x as f32, b.width as f32, content_width, rtl);
        max_end = max_end.max(e);
    }
    if !any_on_last {
        return false;
    }

    let line_overflows = max_end > content_width + 0.5;
    if !clamped && !(text_overflow_ellipsis && line_overflows) {
        return false;
    }

    let ell_w = ellipsis_w.max(0.0);
    let cut = (content_width - ell_w).max(0.0);

    // Group last-line fragments into ordered inline items (atomic inline units vs splittable text).
    let mut items: Vec<LineItem> = Vec::new();
    let mut atomic_slots: Vec<(usize, usize)> = Vec::new(); // (root_box, items_idx)
    for b in boxes.iter().filter(|b| b.line == last_line) {
        if box_atomic_root.get(b.inline_box).copied().flatten() == Some(b.inline_box) {
            let (start, end) = to_inline(b.x as f32, b.width as f32, content_width, rtl);
            let idx = items.len();
            items.push(LineItem::Atomic {
                root_box: b.inline_box,
                start,
                end,
                frags: Vec::new(),
            });
            atomic_slots.push((b.inline_box, idx));
        }
    }
    for (idx, f) in fragments.iter().enumerate() {
        if f.line != last_u32 {
            continue;
        }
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
    items.sort_by(|a, b| a.start().partial_cmp(&b.start()).unwrap_or(std::cmp::Ordering::Equal));

    let mut kept: Vec<PaintFragment> = Vec::with_capacity(fragments.len() + 1);
    for f in fragments.iter() {
        if f.line != last_u32 {
            kept.push(f.clone());
        }
    }
    let mut kept_atomics: Vec<usize> = Vec::new();
    let mut kept_any = false;
    let mut ell_start = 0.0f32;

    for item in items {
        match item {
            LineItem::Atomic { root_box, start, end, frags } => {
                // Keep whole if it fits before `cut`, OR if it is the very first element on the line
                // (CSS Overflow 4 §4.1: first atomic inline is clipped rather than ellipsed away).
                if end <= cut + 0.25 || !kept_any {
                    kept_atomics.push(root_box);
                    for fi in frags {
                        kept.push(fragments[fi].clone());
                    }
                    ell_start = ell_start.max(end);
                    kept_any = true;
                }
                let _ = start;
            }
            LineItem::Text { frag, start, end } => {
                if end <= cut + 0.25 {
                    kept.push(fragments[frag].clone());
                    ell_start = ell_start.max(end);
                    kept_any = true;
                } else if start < cut || !kept_any {
                    let mut f = fragments[frag].clone();
                    let avail = (cut - start).max(0.0);
                    let fit = fit_prefix_bytes(&f.text, avail, |s| measure_prefix(f.run, s))
                        .or_else(|| {
                            // CSS Overflow 4 §4.1: first character on the line is clipped rather
                            // than ellipsed away when the container is narrower than char + `…`.
                            if !kept_any {
                                let first_len = f.text.chars().next().map_or(0, char::len_utf8);
                                if first_len > 0 {
                                    let w = measure_prefix(f.run, &f.text[..first_len]);
                                    return Some((first_len, w));
                                }
                            }
                            None
                        });
                    if let Some((prefix_bytes, prefix_w)) = fit {
                        let prefix = &f.text[..prefix_bytes];
                        let u16_len = prefix.encode_utf16().count() as u32;
                        f.utf8_end = f.utf8_start + prefix_bytes as u32;
                        f.utf16_end = f.utf16_start + u16_len;
                        f.text.truncate(prefix_bytes);
                        let (px, pw) = to_physical(start, start + prefix_w, content_width, rtl);
                        f.frame.x = px;
                        f.frame.w = pw;
                        ell_start = ell_start.max(start + prefix_w);
                        kept_any = true;
                        kept.push(f);
                    }
                }
            }
        }
    }

    // Update last-line boxes: drop hidden atomics whole; clip non-atomic pills at the cut edge
    // with their inline-end border/corners suppressed (`last = false`), matching Chromium.
    let pill_limit = (ell_start + ell_w).min(content_width.max(ell_start));
    boxes.retain_mut(|b| {
        if b.line != last_line {
            return true;
        }
        if let Some(root_box) = box_atomic_root.get(b.inline_box).copied().flatten() {
            return kept_atomics.contains(&root_box);
        }
        let (bs, be) = to_inline(b.x as f32, b.width as f32, content_width, rtl);
        if bs >= ell_start {
            return false;
        }
        if be > ell_start {
            let trimmed_end = be.min(pill_limit);
            let (px, pw) = to_physical(bs, trimmed_end, content_width, rtl);
            b.x = f64::from(px);
            b.width = f64::from(pw);
            b.last = false;
        }
        b.width > 0.0
    });

    let (ell_x, _) = to_physical(ell_start, ell_start + ell_w, content_width, rtl);
    kept.push(PaintFragment {
        run: block_run,
        text: "…".to_owned(),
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
    *fragments = kept;
    true
}

/// Binary-search the longest non-empty UTF-8 char-boundary prefix of `text` whose measured width
/// is `<= avail`. Returns `Some((byte_len, width))` or `None` if even the first char overflows.
fn fit_prefix_bytes(text: &str, avail: f32, mut measure: impl FnMut(&str) -> f32) -> Option<(usize, f32)> {
    if avail <= 0.0 || text.is_empty() {
        return None;
    }
    let boundaries: Vec<usize> = text
        .char_indices()
        .skip(1)
        .map(|(i, _)| i)
        .chain(std::iter::once(text.len()))
        .collect();
    let mut lo = 0usize;
    let mut hi = boundaries.len();
    let mut best: Option<(usize, f32)> = None;
    while lo < hi {
        let mid = (lo + hi) / 2;
        let bytes = boundaries[mid];
        let w = measure(&text[..bytes]);
        if w <= avail + 0.05 {
            best = Some((bytes, w));
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    best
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

    #[test]
    fn ltr_and_rtl_unified_pass_trims_text_and_pill_and_uses_block_run_and_line_baseline() {
        // LTR cut inside pill
        let mut frags = vec![frag(0.0, 100.0, "0123456789", 0, false)];
        let mut boxes = vec![BoxFragment {
            inline_box: 0, line: 0, first: true, last: true,
            x: 0.0, y: 0.0, width: 108.0, height: 22.0,
        }];
        let ok = apply_inline_ellipsis(
            &mut frags, &mut boxes, &[None], &[None], 0, 18.0, 13.0, 4.0,
            70.0, false, false, true, 10.0, 99, |_, s| s.chars().count() as f32 * 10.0,
        );
        assert!(ok);
        assert_eq!(frags.len(), 2);
        assert_eq!(frags[0].text, "012345");
        assert!(frags[1].is_ellipsis);
        assert_eq!(frags[1].run, 99, "ellipsis must use block run index");
        assert_eq!(frags[1].baseline, 18.0, "ellipsis must use line baseline");
        assert_eq!(frags[1].frame.x, 60.0);
        assert!(!boxes[0].last);
        assert!(boxes[0].x + boxes[0].width <= 70.0 + 0.01);

        // RTL cut inside pill (exact mirror)
        let mut rfrags = vec![frag(-20.0, 100.0, "0123456789", 0, true)];
        let mut rboxes = vec![BoxFragment {
            inline_box: 0, line: 0, first: true, last: true,
            x: -24.0, y: 0.0, width: 104.0, height: 22.0,
        }];
        let rok = apply_inline_ellipsis(
            &mut rfrags, &mut rboxes, &[None], &[None], 0, 18.0, 13.0, 4.0,
            80.0, true, false, true, 10.0, 99, |_, s| s.chars().count() as f32 * 10.0,
        );
        assert!(rok);
        assert_eq!(rfrags[0].text, "0123456");
        assert_eq!(rfrags[0].frame.x, 10.0);
        assert!(rfrags[1].is_ellipsis);
        assert_eq!(rfrags[1].frame.x, 0.0);
        assert!(!rboxes[0].last);
        assert!(rboxes[0].x >= 0.0);
    }

    #[test]
    fn atomic_inline_at_cut_is_hidden_whole_and_first_char_or_atomic_is_never_ellipsed_away() {
        // 1) Atomic inline-block at cut edge after "Hi " (width 30) -> hidden WHOLE, never partially trimmed.
        let mut frags = vec![frag(0.0, 30.0, "Hi ", 0, false), frag(36.0, 60.0, "ATOMIC", 0, false)];
        let mut boxes = vec![BoxFragment {
            inline_box: 0, line: 0, first: true, last: true,
            x: 30.0, y: 0.0, width: 72.0, height: 22.0,
        }];
        let ok = apply_inline_ellipsis(
            &mut frags, &mut boxes, &[Some(0)], &[None, Some(0)], 0, 16.0, 14.0, 4.0,
            70.0, false, false, true, 10.0, 2, |_, s| s.chars().count() as f32 * 10.0,
        );
        assert!(ok);
        assert_eq!(boxes.len(), 0, "overflowing atomic inline-block must be hidden whole");
        assert_eq!(frags.len(), 2, "only 'Hi ' + ellipsis remain");
        assert_eq!(frags[0].text, "Hi ");
        assert!(frags[1].is_ellipsis);
        assert_eq!(frags[1].frame.x, 30.0);

        // 2) Very narrow box (15px) with text "WXYZ" (10px/char) + 10px ellipsis -> keeps first char 'W'!
        let mut nfrags = vec![frag(0.0, 40.0, "WXYZ", 0, false)];
        let mut nboxes = Vec::new();
        let nok = apply_inline_ellipsis(
            &mut nfrags, &mut nboxes, &[], &[None], 0, 16.0, 14.0, 4.0,
            15.0, false, false, true, 10.0, 1, |_, s| s.chars().count() as f32 * 10.0,
        );
        assert!(nok);
        assert_eq!(nfrags.len(), 2);
        assert_eq!(nfrags[0].text, "W", "first character must be clipped, never ellipsed away");
        assert!(nfrags[1].is_ellipsis);
        assert_eq!(nfrags[1].frame.x, 10.0);

        // 3) Very narrow box (20px) whose VERY FIRST item is a 50px atomic inline -> kept whole (clipped)!
        let mut afrags = vec![frag(4.0, 40.0, "CHIP", 0, false)];
        let mut aboxes = vec![BoxFragment {
            inline_box: 0, line: 0, first: true, last: true,
            x: 0.0, y: 0.0, width: 50.0, height: 22.0,
        }];
        let aok = apply_inline_ellipsis(
            &mut afrags, &mut aboxes, &[Some(0)], &[Some(0)], 0, 16.0, 14.0, 4.0,
            20.0, false, false, true, 10.0, 1, |_, s| s.chars().count() as f32 * 10.0,
        );
        assert!(aok);
        assert_eq!(aboxes.len(), 1, "first atomic inline on line must be kept (clipped, not hidden)");
        assert_eq!(afrags.len(), 2);
        assert_eq!(afrags[0].text, "CHIP");
        assert!(afrags[1].is_ellipsis);
    }
}
