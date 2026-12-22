//! Pure core ellipsis truncation, inline-box (pill) trimming, and exact LTR/RTL ellipsis placement.
//! Hosts never trim or position inline ellipses; they draw the emitted `is_ellipsis` fragment directly.
use super::PaintFragment;
use crate::style::Frame;
use bake_text::inline::BoxFragment;

/// Trims the final visible line of a paragraph so that `"…"` fits inside `[0, content_width]`,
/// trims or removes inline boxes (pills) cut by the ellipsis, and appends one core-positioned
/// `is_ellipsis` fragment at the inline-end edge (right for LTR, left for RTL).
///
/// Returns `true` when truncation occurred and an ellipsis fragment was appended.
#[allow(clippy::too_many_arguments)]
pub(super) fn apply_inline_ellipsis(
    fragments: &mut Vec<PaintFragment>,
    boxes: &mut Vec<BoxFragment>,
    last_line: usize,
    line_baseline: f32,
    line_ascent: f32,
    line_descent: f32,
    content_width: f32,
    rtl: bool,
    clamped: bool,
    ellipsis_w: f32,
    fallback_run: usize,
    mut measure_prefix: impl FnMut(usize, &str) -> f32,
) -> bool {
    let last_u32 = last_line as u32;
    let mut min_x = f32::INFINITY;
    let mut max_right = f32::NEG_INFINITY;
    let mut any_on_last = false;
    for f in fragments.iter().filter(|f| f.line == last_u32) {
        any_on_last = true;
        min_x = min_x.min(f.frame.x);
        max_right = max_right.max(f.frame.x + f.frame.w);
    }
    for b in boxes.iter().filter(|b| b.line == last_line) {
        any_on_last = true;
        min_x = min_x.min(b.x as f32);
        max_right = max_right.max((b.x + b.width) as f32);
    }
    if !any_on_last {
        return false;
    }

    let line_overflows = if rtl {
        min_x < -0.5 || max_right > content_width + 0.5
    } else {
        max_right > content_width + 0.5
    };
    if !clamped && !line_overflows {
        return false;
    }

    let ell_w = ellipsis_w.max(0.0).min(content_width.max(0.0));
    let mut ell_run = fallback_run;
    let mut ell_baseline = line_baseline;
    let mut ell_ascent = line_ascent;
    let mut ell_descent = line_descent;

    if !rtl {
        let cut_x = (content_width - ell_w).max(0.0);
        let mut kept: Vec<PaintFragment> = Vec::with_capacity(fragments.len() + 1);
        let mut last_indices: Vec<usize> = Vec::new();
        for (idx, f) in fragments.iter().enumerate() {
            if f.line == last_u32 {
                last_indices.push(idx);
            }
        }
        last_indices.sort_by(|&a, &b| {
            fragments[a]
                .frame
                .x
                .partial_cmp(&fragments[b].frame.x)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        for f in fragments.iter() {
            if f.line != last_u32 {
                kept.push(f.clone());
            }
        }
        let mut ell_x = 0.0f32;
        for idx in last_indices {
            let mut f = fragments[idx].clone();
            if f.frame.x >= cut_x {
                continue;
            }
            if f.frame.x + f.frame.w <= cut_x + 0.25 {
                ell_x = ell_x.max(f.frame.x + f.frame.w);
                ell_run = f.run;
                ell_baseline = f.baseline;
                ell_ascent = f.ascent;
                ell_descent = f.descent;
                kept.push(f);
            } else {
                let avail = (cut_x - f.frame.x).max(0.0);
                if let Some((prefix_bytes, prefix_w)) =
                    fit_prefix_bytes(&f.text, avail, |s| measure_prefix(f.run, s))
                {
                    let prefix = &f.text[..prefix_bytes];
                    let u16_len = prefix.encode_utf16().count() as u32;
                    f.utf8_end = f.utf8_start + prefix_bytes as u32;
                    f.utf16_end = f.utf16_start + u16_len;
                    f.text.truncate(prefix_bytes);
                    f.frame.w = prefix_w;
                    ell_x = ell_x.max(f.frame.x + prefix_w);
                    ell_run = f.run;
                    ell_baseline = f.baseline;
                    ell_ascent = f.ascent;
                    ell_descent = f.descent;
                    kept.push(f);
                }
            }
        }
        ell_x = ell_x.min(cut_x);
        // Trim or drop inline boxes (pills) cut by `ell_x` on `last_line`.
        boxes.retain_mut(|b| {
            if b.line != last_line {
                return true;
            }
            let cut = f64::from(ell_x);
            if b.x >= cut {
                return false;
            }
            if b.x + b.width > cut {
                b.width = (cut - b.x).max(0.0);
                b.last = false;
            }
            b.width > 0.0
        });
        kept.push(PaintFragment {
            run: ell_run,
            text: "…".to_owned(),
            frame: Frame {
                x: ell_x,
                y: ell_baseline - ell_ascent,
                w: ell_w,
                h: ell_ascent + ell_descent,
            },
            baseline: ell_baseline,
            ascent: ell_ascent,
            descent: ell_descent,
            utf8_start: 0,
            utf8_end: 0,
            utf16_start: 0,
            utf16_end: 0,
            line: last_u32,
            rtl: false,
            is_ellipsis: true,
        });
        *fragments = kept;
        return true;
    }

    // RTL: inline-end edge is on the LEFT (`x = 0.0`).
    let cut_x = ell_w.min(content_width.max(0.0));
    let mut kept: Vec<PaintFragment> = Vec::with_capacity(fragments.len() + 1);
    let mut last_indices: Vec<usize> = Vec::new();
    for (idx, f) in fragments.iter().enumerate() {
        if f.line == last_u32 {
            last_indices.push(idx);
        }
    }
    // Walk from inline-start (rightmost) to inline-end (leftmost).
    last_indices.sort_by(|&a, &b| {
        (fragments[b].frame.x + fragments[b].frame.w)
            .partial_cmp(&(fragments[a].frame.x + fragments[a].frame.w))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    for f in fragments.iter() {
        if f.line != last_u32 {
            kept.push(f.clone());
        }
    }
    let mut min_kept_x = content_width;
    let mut kept_any = false;
    for idx in last_indices {
        let mut f = fragments[idx].clone();
        let right = f.frame.x + f.frame.w;
        if right <= cut_x {
            continue;
        }
        if f.frame.x >= cut_x - 0.25 {
            min_kept_x = min_kept_x.min(f.frame.x);
            kept_any = true;
            ell_run = f.run;
            ell_baseline = f.baseline;
            ell_ascent = f.ascent;
            ell_descent = f.descent;
            kept.push(f);
        } else {
            let avail = (right - cut_x).max(0.0);
            if let Some((prefix_bytes, prefix_w)) =
                fit_prefix_bytes(&f.text, avail, |s| measure_prefix(f.run, s))
            {
                let prefix = &f.text[..prefix_bytes];
                let u16_len = prefix.encode_utf16().count() as u32;
                f.utf8_end = f.utf8_start + prefix_bytes as u32;
                f.utf16_end = f.utf16_start + u16_len;
                f.text.truncate(prefix_bytes);
                f.frame.x = right - prefix_w;
                f.frame.w = prefix_w;
                min_kept_x = min_kept_x.min(f.frame.x);
                kept_any = true;
                ell_run = f.run;
                ell_baseline = f.baseline;
                ell_ascent = f.ascent;
                ell_descent = f.descent;
                kept.push(f);
            }
        }
    }
    let ell_x = if kept_any {
        (min_kept_x - ell_w).max(0.0)
    } else {
        (content_width - ell_w).max(0.0)
    };
    let cut_edge = f64::from(ell_x + ell_w);
    boxes.retain_mut(|b| {
        if b.line != last_line {
            return true;
        }
        if b.x + b.width <= cut_edge {
            return false;
        }
        if b.x < cut_edge {
            let right = b.x + b.width;
            b.x = cut_edge;
            b.width = (right - cut_edge).max(0.0);
            b.last = false;
        }
        b.width > 0.0
    });
    kept.push(PaintFragment {
        run: ell_run,
        text: "…".to_owned(),
        frame: Frame {
            x: ell_x,
            y: ell_baseline - ell_ascent,
            w: ell_w,
            h: ell_ascent + ell_descent,
        },
        baseline: ell_baseline,
        ascent: ell_ascent,
        descent: ell_descent,
        utf8_start: 0,
        utf8_end: 0,
        utf16_start: 0,
        utf16_end: 0,
        line: last_u32,
        rtl: true,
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
    let boundaries: Vec<usize> = text.char_indices().skip(1).map(|(i, _)| i).chain(std::iter::once(text.len())).collect();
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
    fn ltr_trims_text_and_pill_box_to_fit_ellipsis_within_content_width() {
        let mut frags = vec![frag(0.0, 100.0, "0123456789", 0, false)];
        let mut boxes = vec![BoxFragment {
            inline_box: 0,
            line: 0,
            first: true,
            last: true,
            x: 0.0,
            y: 0.0,
            width: 108.0,
            height: 22.0,
        }];
        let truncated = apply_inline_ellipsis(
            &mut frags, &mut boxes, 0, 16.0, 14.0, 4.0,
            70.0, false, false, 10.0, 0, |_, s| s.chars().count() as f32 * 10.0,
        );
        assert!(truncated);
        assert_eq!(frags.len(), 2);
        assert_eq!(frags[0].text, "012345");
        assert_eq!(frags[0].frame.w, 60.0);
        assert!(frags[1].is_ellipsis);
        assert_eq!(frags[1].frame.x, 60.0);
        assert_eq!(frags[1].frame.w, 10.0);
        // Pill trimmed flush at 60px and right edge suppressed (`last == false`).
        assert_eq!(boxes.len(), 1);
        assert_eq!(boxes[0].width, 60.0);
        assert!(!boxes[0].last);
    }

    #[test]
    fn rtl_places_ellipsis_at_left_inline_end_and_trims_pill_left_edge() {
        let mut frags = vec![frag(-20.0, 100.0, "0123456789", 0, true)];
        let mut boxes = vec![BoxFragment {
            inline_box: 0,
            line: 0,
            first: true,
            last: true,
            x: -24.0,
            y: 0.0,
            width: 104.0,
            height: 22.0,
        }];
        let truncated = apply_inline_ellipsis(
            &mut frags, &mut boxes, 0, 16.0, 14.0, 4.0,
            80.0, true, false, 10.0, 0, |_, s| s.chars().count() as f32 * 10.0,
        );
        assert!(truncated);
        assert_eq!(frags.len(), 2);
        assert_eq!(frags[0].text, "0123456");
        assert_eq!(frags[0].frame.x, 10.0);
        assert_eq!(frags[0].frame.w, 70.0);
        assert!(frags[1].is_ellipsis);
        assert_eq!(frags[1].frame.x, 0.0);
        assert_eq!(frags[1].frame.w, 10.0);
        assert_eq!(boxes.len(), 1);
        assert_eq!(boxes[0].x, 10.0);
        assert_eq!(boxes[0].width, 70.0);
        assert!(!boxes[0].last);
    }
}
