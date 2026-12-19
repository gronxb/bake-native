//! Pure last-line ellipsis truncation for `-webkit-line-clamp` in multi-run CSS IFC layout.

use crate::node::Node;

use super::model::LineChunk;

const ELLIPSIS: &str = "\u{2026}";

#[inline]
fn chunk_total_width(ch: &LineChunk) -> f32 {
    match ch {
        LineChunk::TextRun {
            w,
            trailing_space_w,
            lead_space_w,
            edge_l,
            edge_r,
            ..
        } => *lead_space_w + *edge_l + *w + *edge_r + *trailing_space_w,
        LineChunk::Atomic {
            w,
            ml,
            mr,
            lead_space_w,
            edge_l,
            edge_r,
            ..
        } => *lead_space_w + *edge_l + *ml + *w + *mr + *edge_r,
        LineChunk::Break { .. } => 0.0,
    }
}

/// Truncates `chunks` on the final kept line of a `-webkit-line-clamp` IFC paragraph so that the
/// line ends with `…` (`U+2026`) and fits within `avail_w` (within `0.05` px rounding tolerance).
///
/// Pure function with explicit `measure` injection so it can be unit-tested without a `Doc`.
pub(super) fn truncate_clamped_line_chunks<F>(
    chunks: &mut Vec<LineChunk>,
    avail_w: f32,
    mut measure: F,
) where
    F: FnMut(*const Node, &str) -> f32,
{
    while matches!(chunks.last(), Some(LineChunk::Break { .. })) {
        chunks.pop();
    }

    while !chunks.is_empty() {
        let last_idx = chunks.len() - 1;
        let prefix_w: f32 = chunks[..last_idx].iter().map(chunk_total_width).sum();
        let prev_is_text = last_idx > 0 && matches!(chunks[last_idx - 1], LineChunk::TextRun { .. });

        match &mut chunks[last_idx] {
            LineChunk::Break { .. } => {
                chunks.pop();
            }
            LineChunk::Atomic { .. } => {
                if last_idx > 0 {
                    chunks.pop();
                } else {
                    return;
                }
            }
            LineChunk::TextRun {
                node,
                text,
                w,
                trailing_space_w,
                lead_space_w,
                edge_l,
                edge_r,
                ..
            } => {
                *trailing_space_w = 0.0;
                let node_ptr = *node as *const Node;
                let fixed_w = prefix_w + *lead_space_w + *edge_l + *edge_r;
                let mut kept = text.trim_end().to_owned();

                loop {
                    let mut cand = kept.clone();
                    cand.push_str(ELLIPSIS);
                    let cand_w = measure(node_ptr, &cand);
                    if fixed_w + cand_w <= avail_w + 0.05 {
                        // Avoid leaving a dangling space before a lone ellipsis when a preceding
                        // text chunk can carry the ellipsis cleanly without trailing whitespace.
                        if kept.is_empty() && prev_is_text {
                            break;
                        }
                        *text = cand;
                        *w = cand_w;
                        return;
                    }
                    if kept.is_empty() {
                        break;
                    }
                    kept.pop();
                    while kept.ends_with(char::is_whitespace) {
                        kept.pop();
                    }
                }

                if last_idx > 0 {
                    chunks.pop();
                } else {
                    *w = measure(node_ptr, ELLIPSIS);
                    *text = ELLIPSIS.to_owned();
                    return;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text_chunk(id: usize, text: &str, trail_w: f32) -> LineChunk {
        LineChunk::TextRun {
            node: id as *mut Node,
            ancestors: Vec::new(),
            text: text.to_owned(),
            w: (text.chars().count() as f32) * 10.0,
            trailing_space_w: trail_w,
            lead_space_w: 0.0,
            edge_l: 0.0,
            edge_r: 0.0,
            asc: 14.0,
            desc: 4.0,
            lh: 20.0,
            pad_top: 0.0,
            pad_bottom: 0.0,
            pad_left: 0.0,
            pad_right: 0.0,
            va: bake_css::CssVerticalAlign::Baseline,
            va_len: bake_css::Length::Auto,
        }
    }

    fn fixed_measure(_n: *const Node, s: &str) -> f32 {
        (s.chars().count() as f32) * 10.0
    }

    #[test]
    fn appends_ellipsis_when_chunk_already_fits() {
        let mut chunks = vec![text_chunk(1, "hello", 10.0)];
        truncate_clamped_line_chunks(&mut chunks, 100.0, fixed_measure);
        assert_eq!(chunks.len(), 1);
        let LineChunk::TextRun { text, w, trailing_space_w, .. } = &chunks[0] else {
            panic!("expected TextRun");
        };
        assert_eq!(text, "hello\u{2026}");
        assert_eq!(*w, 60.0);
        assert_eq!(*trailing_space_w, 0.0);
    }

    #[test]
    fn trims_last_chunk_char_by_char_to_fit_avail_w() {
        let mut chunks = vec![text_chunk(1, "alpha", 10.0), text_chunk(2, "gamma", 0.0)];
        // prefix_w = 50 + 10 = 60; avail = 90 -> room for 3 chars ("ga…") = 30px
        truncate_clamped_line_chunks(&mut chunks, 90.0, fixed_measure);
        assert_eq!(chunks.len(), 2);
        let LineChunk::TextRun { text, w, .. } = &chunks[1] else {
            panic!("expected TextRun");
        };
        assert_eq!(text, "ga\u{2026}");
        assert_eq!(*w, 30.0);
    }

    #[test]
    fn spills_ellipsis_onto_preceding_text_chunk_without_dangling_space() {
        let mut chunks = vec![text_chunk(1, "alpha", 10.0), text_chunk(2, "gamma", 0.0)];
        // prefix_w = 60, avail = 70 -> second chunk would only fit bare "…" after space,
        // so it drops and attaches ellipsis cleanly to "alpha…".
        truncate_clamped_line_chunks(&mut chunks, 70.0, fixed_measure);
        assert_eq!(chunks.len(), 1);
        let LineChunk::TextRun { text, w, .. } = &chunks[0] else {
            panic!("expected TextRun");
        };
        assert_eq!(text, "alpha\u{2026}");
        assert_eq!(*w, 60.0);
    }

    #[test]
    fn drops_trailing_break_and_handles_unicode_chars() {
        let mut chunks = vec![
            text_chunk(1, "안녕하세요세계", 0.0),
            LineChunk::Break { node: 2 as *mut Node, asc: 14.0, desc: 4.0 },
        ];
        truncate_clamped_line_chunks(&mut chunks, 50.0, fixed_measure);
        assert_eq!(chunks.len(), 1);
        let LineChunk::TextRun { text, w, .. } = &chunks[0] else {
            panic!("expected TextRun");
        };
        assert_eq!(text, "안녕하세\u{2026}");
        assert_eq!(*w, 50.0);
    }

    #[test]
    fn trims_dangling_whitespace_before_ellipsis_at_mid_chunk_word_boundary() {
        let mut chunks = vec![text_chunk(1, "alpha beta", 0.0)];
        // "alpha b…" is 80px (> 70px); popping 'b' leaves "alpha " which must strip trailing space
        // before appending "…", yielding "alpha…" (60px) instead of "alpha …" (70px).
        truncate_clamped_line_chunks(&mut chunks, 70.0, fixed_measure);
        assert_eq!(chunks.len(), 1);
        let LineChunk::TextRun { text, w, .. } = &chunks[0] else {
            panic!("expected TextRun");
        };
        assert_eq!(text, "alpha\u{2026}");
        assert_eq!(*w, 60.0);
    }
}
