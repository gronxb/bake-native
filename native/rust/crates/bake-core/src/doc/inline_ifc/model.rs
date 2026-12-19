//! Pure IFC token, line-breaking, chunk-merging, alignment, and vertical metric helpers.

use bake_css::{CssVerticalAlign, Length};

use super::super::{half_leading_above, Dim, Node};

/// One indivisible token emitted from an inline subtree prior to line breaking.
#[derive(Clone, Debug)]
pub(super) struct IfcToken {
    pub(super) kind: TokenKind,
    /// Enclosing non-atomic inline elements from outermost to innermost (excluding `para`).
    pub(super) ancestors: Vec<*mut Node>,
    /// True when collapsible whitespace precedes this token in document order.
    pub(super) leading_space: bool,
    /// Measured advance of a single space in the token's (or preceding text's) font.
    pub(super) leading_space_w: f32,
    /// Left edge spacing (padding + border + margin) on the first token of an inline box.
    pub(super) edge_left: f32,
    /// Right edge spacing (padding + border + margin) on the last token of an inline box.
    pub(super) edge_right: f32,
}

#[derive(Clone, Debug)]
pub(super) enum TokenKind {
    Word {
        node: *mut Node,
        text: String,
        word_w: f32,
        trailing_space: bool,
        trailing_space_w: f32,
        asc: f32,
        desc: f32,
        lh: f32,
        pad_top: f32,
        pad_bottom: f32,
        pad_left: f32,
        pad_right: f32,
        va: CssVerticalAlign,
        va_len: Length,
    },
    Space,
    Atomic {
        node: *mut Node,
        w: f32,
        h: f32,
        ml: f32,
        mr: f32,
        mt: f32,
        mb: f32,
        baseline: f32,
        own_lh: f32,
        va: CssVerticalAlign,
        va_len: Length,
    },
    Break {
        node: *mut Node,
        asc: f32,
        desc: f32,
    },
}

/// One merged run or atomic item placed onto a single line box.
pub(super) enum LineChunk {
    TextRun {
        node: *mut Node,
        ancestors: Vec<*mut Node>,
        text: String,
        w: f32,
        trailing_space_w: f32,
        lead_space_w: f32,
        edge_l: f32,
        edge_r: f32,
        asc: f32,
        desc: f32,
        lh: f32,
        pad_top: f32,
        pad_bottom: f32,
        pad_left: f32,
        pad_right: f32,
        va: CssVerticalAlign,
        va_len: Length,
    },
    Atomic {
        node: *mut Node,
        ancestors: Vec<*mut Node>,
        w: f32,
        h: f32,
        ml: f32,
        mr: f32,
        mt: f32,
        mb: f32,
        baseline: f32,
        own_lh: f32,
        va: CssVerticalAlign,
        va_len: Length,
        lead_space_w: f32,
        edge_l: f32,
        edge_r: f32,
    },
    Break {
        node: *mut Node,
        asc: f32,
        desc: f32,
    },
}

/// Pure whitespace-collapsing tokenizer for CSS `white-space: normal`.
/// Returns `(leading_space, words, trailing_space)`.
pub(crate) fn tokenize_normal_text(raw: &str) -> (bool, Vec<String>, bool) {
    let mut leading_space = false;
    let mut trailing_space = false;
    let mut words: Vec<String> = Vec::new();
    let mut cur = String::new();
    let mut saw_non_ws = false;
    for ch in raw.chars() {
        if ch.is_ascii_whitespace() {
            if !saw_non_ws {
                leading_space = true;
            } else if !cur.is_empty() {
                words.push(std::mem::take(&mut cur));
                trailing_space = true;
            }
        } else {
            saw_non_ws = true;
            trailing_space = false;
            cur.push(ch);
        }
    }
    if !cur.is_empty() {
        words.push(cur);
    }
    (leading_space, words, trailing_space)
}

#[inline]
pub(super) fn dim_px(d: Dim) -> f32 {
    match d {
        Dim::Point(v) => v,
        Dim::Calc(px, _) => px,
        Dim::Math(id) => id.eval(0.0) as f32,
        Dim::Auto | Dim::Percent(_) => 0.0,
    }
}

#[inline]
pub(super) fn round_dev(v: f32, dpr: f32) -> f32 {
    let s = if dpr > 0.0 && dpr.is_finite() { f64::from(dpr) } else { 1.0 };
    ((f64::from(v) * s).round() / s) as f32
}

#[inline]
pub(super) fn ceil_layout_unit(w: f32, dpr: f32) -> f32 {
    let units = dpr.max(1.0) * 64.0;
    (w * units).ceil() / units
}

/// Pure helper: vertical extents `(above_baseline, below_baseline)` for a line-box contributor.
pub(super) fn line_extents(asc: f32, desc: f32, lh: f32, dpr: f32) -> (f32, f32) {
    let content = asc + desc;
    let above = half_leading_above(lh - content, dpr);
    let below = lh - content - above;
    (asc + above, desc + below)
}

/// Resolves logical/physical CSS `text-align` to physical alignment (`0 = left`, `1 = center`, `2 = right`).
pub(super) fn resolve_physical_align(
    is_rtl: bool,
    text_align: u8,
    css_text_align: Option<bake_css::CssTextAlign>,
) -> u8 {
    if is_rtl && text_align != 1 {
        match css_text_align {
            Some(bake_css::CssTextAlign::Left) => 0u8,
            Some(bake_css::CssTextAlign::Right) => 2u8,
            Some(bake_css::CssTextAlign::Center) => 1u8,
            Some(bake_css::CssTextAlign::End) => 0u8,
            Some(bake_css::CssTextAlign::Start | bake_css::CssTextAlign::Justify) | None => {
                if text_align == 2 {
                    0u8
                } else {
                    2u8
                }
            }
        }
    } else {
        text_align
    }
}

/// Horizontal starting offset inside `avail_w` for a line of width `total_w`.
pub(super) fn align_offset_x(physical_align: u8, avail_w: f32, total_w: f32) -> f32 {
    match physical_align {
        1 => ((avail_w - total_w) * 0.5).max(0.0),
        2 => (avail_w - total_w).max(0.0),
        _ => 0.0,
    }
}

/// Greedy line breaking of `tokens` against `avail_w`.
/// Returns token index lists per line.
pub(super) fn break_tokens_into_lines(tokens: &[IfcToken], avail_w: f32) -> Vec<Vec<usize>> {
    let mut lines: Vec<Vec<usize>> = vec![Vec::new()];
    let mut cur_x = 0.0f32;
    let mut prev_had_trailing_space = false;

    for (ti, tok) in tokens.iter().enumerate() {
        match &tok.kind {
            TokenKind::Break { .. } => {
                lines.last_mut().unwrap().push(ti);
                lines.push(Vec::new());
                cur_x = 0.0;
                prev_had_trailing_space = false;
            }
            TokenKind::Word { word_w, trailing_space, trailing_space_w, .. } => {
                let line_empty = lines.last().unwrap().is_empty();
                let lead = if !line_empty && !prev_had_trailing_space && tok.leading_space {
                    tok.leading_space_w
                } else {
                    0.0
                };
                let needed = lead + tok.edge_left + *word_w + tok.edge_right;
                if !line_empty && cur_x + needed > avail_w + 0.05 {
                    lines.push(Vec::new());
                    let first_needed = tok.edge_left + *word_w + tok.edge_right;
                    lines.last_mut().unwrap().push(ti);
                    cur_x = first_needed + if *trailing_space { *trailing_space_w } else { 0.0 };
                } else {
                    lines.last_mut().unwrap().push(ti);
                    cur_x += needed + if *trailing_space { *trailing_space_w } else { 0.0 };
                }
                prev_had_trailing_space = *trailing_space;
            }
            TokenKind::Atomic { w, ml, mr, .. } => {
                let line_empty = lines.last().unwrap().is_empty();
                let lead = if !line_empty && !prev_had_trailing_space && tok.leading_space {
                    tok.leading_space_w
                } else {
                    0.0
                };
                let box_w = *ml + *w + *mr;
                let needed = lead + tok.edge_left + box_w + tok.edge_right;
                if !line_empty && cur_x + needed > avail_w + 0.05 {
                    lines.push(Vec::new());
                    lines.last_mut().unwrap().push(ti);
                    cur_x = tok.edge_left + box_w + tok.edge_right;
                } else {
                    lines.last_mut().unwrap().push(ti);
                    cur_x += needed;
                }
                prev_had_trailing_space = false;
            }
            TokenKind::Space => {}
        }
    }
    // CSS Text 3 / Blink: a forced line break (`<br>`) terminates the current line and opens a
    // pending next line, which is NOT materialized at the end of the block if no further inline
    // content or break follows.
    if lines.len() > 1 && lines.last().is_some_and(Vec::is_empty) {
        lines.pop();
    }
    lines
}

/// Merges consecutive `Word` tokens belonging to the same `node` on a single line so shaping
/// preserves kerning, and collapses trailing space at line end or before `<br>`.
pub(super) fn build_line_chunks(tokens: &[IfcToken], line_indices: &[usize]) -> Vec<LineChunk> {
    let mut chunks: Vec<LineChunk> = Vec::new();
    let mut prev_space = false;
    for (pos_in_line, &ti) in line_indices.iter().enumerate() {
        let tok = &tokens[ti];
        let is_first_on_line = pos_in_line == 0;
        let is_last_on_line = pos_in_line + 1 == line_indices.len()
            || matches!(tokens[line_indices[pos_in_line + 1]].kind, TokenKind::Break { .. });
        match &tok.kind {
            TokenKind::Word {
                node,
                text,
                word_w,
                trailing_space,
                trailing_space_w,
                asc,
                desc,
                lh,
                pad_top,
                pad_bottom,
                pad_left,
                pad_right,
                va,
                va_len,
                ..
            } => {
                let lead = if !is_first_on_line && !prev_space && tok.leading_space {
                    tok.leading_space_w
                } else {
                    0.0
                };
                let trail_w = if *trailing_space && !is_last_on_line {
                    *trailing_space_w
                } else {
                    0.0
                };
                let merged = if let Some(LineChunk::TextRun {
                    node: prev_n,
                    text: prev_t,
                    trailing_space_w: prev_tw,
                    edge_r: prev_er,
                    pad_right: prev_pr,
                    ..
                }) = chunks.last_mut()
                {
                    if *prev_n == *node && tok.edge_left == 0.0 {
                        prev_t.push(' ');
                        prev_t.push_str(text);
                        *prev_tw = trail_w;
                        *prev_er = tok.edge_right;
                        *prev_pr = *pad_right;
                        true
                    } else {
                        false
                    }
                } else {
                    false
                };
                if !merged {
                    chunks.push(LineChunk::TextRun {
                        node: *node,
                        ancestors: tok.ancestors.clone(),
                        text: text.clone(),
                        w: *word_w,
                        trailing_space_w: trail_w,
                        lead_space_w: lead,
                        edge_l: tok.edge_left,
                        edge_r: tok.edge_right,
                        asc: *asc,
                        desc: *desc,
                        lh: *lh,
                        pad_top: *pad_top,
                        pad_bottom: *pad_bottom,
                        pad_left: *pad_left,
                        pad_right: *pad_right,
                        va: *va,
                        va_len: *va_len,
                    });
                }
                prev_space = *trailing_space;
            }
            TokenKind::Atomic { node, w, h, ml, mr, mt, mb, baseline, own_lh, va, va_len, .. } => {
                let lead = if !is_first_on_line && !prev_space && tok.leading_space {
                    tok.leading_space_w
                } else {
                    0.0
                };
                chunks.push(LineChunk::Atomic {
                    node: *node,
                    ancestors: tok.ancestors.clone(),
                    w: *w,
                    h: *h,
                    ml: *ml,
                    mr: *mr,
                    mt: *mt,
                    mb: *mb,
                    baseline: *baseline,
                    own_lh: *own_lh,
                    va: *va,
                    va_len: *va_len,
                    lead_space_w: lead,
                    edge_l: tok.edge_left,
                    edge_r: tok.edge_right,
                });
                prev_space = false;
            }
            TokenKind::Break { node, asc, desc, .. } => {
                chunks.push(LineChunk::Break { node: *node, asc: *asc, desc: *desc });
                prev_space = false;
            }
            TokenKind::Space => {}
        }
    }
    chunks
}

#[cfg(test)]
mod tests {
    use super::*;

    fn word_tok(node_id: usize, text: &str, w: f32, trail: bool) -> IfcToken {
        IfcToken {
            kind: TokenKind::Word {
                node: node_id as *mut Node,
                text: text.to_owned(),
                word_w: w,
                trailing_space: trail,
                trailing_space_w: if trail { 10.0 } else { 0.0 },
                asc: 14.0,
                desc: 4.0,
                lh: 20.0,
                pad_top: 0.0,
                pad_bottom: 0.0,
                pad_left: 0.0,
                pad_right: 0.0,
                va: CssVerticalAlign::Baseline,
                va_len: Length::Auto,
            },
            ancestors: Vec::new(),
            leading_space: false,
            leading_space_w: 0.0,
            edge_left: 0.0,
            edge_right: 0.0,
        }
    }

    #[test]
    fn tokenize_normal_text_collapses_whitespace_and_tracks_edges() {
        assert_eq!(
            tokenize_normal_text("  hello   world\n\tagain "),
            (true, vec!["hello".into(), "world".into(), "again".into()], true)
        );
        assert_eq!(tokenize_normal_text("   "), (true, Vec::<String>::new(), false));
        assert_eq!(tokenize_normal_text(""), (false, Vec::<String>::new(), false));
        assert_eq!(
            tokenize_normal_text("commit to"),
            (false, vec!["commit".into(), "to".into()], false)
        );
    }

    #[test]
    fn physical_align_and_offset_handle_ltr_and_rtl() {
        use bake_css::CssTextAlign;
        assert_eq!(resolve_physical_align(false, 0, Some(CssTextAlign::Start)), 0);
        assert_eq!(resolve_physical_align(false, 2, Some(CssTextAlign::End)), 2);
        assert_eq!(resolve_physical_align(true, 0, Some(CssTextAlign::Start)), 2);
        assert_eq!(resolve_physical_align(true, 0, Some(CssTextAlign::Left)), 0);
        assert_eq!(resolve_physical_align(true, 2, Some(CssTextAlign::End)), 0);
        assert_eq!(resolve_physical_align(true, 1, Some(CssTextAlign::Center)), 1);

        assert_eq!(align_offset_x(0, 100.0, 40.0), 0.0);
        assert_eq!(align_offset_x(1, 100.0, 40.0), 30.0);
        assert_eq!(align_offset_x(2, 100.0, 40.0), 60.0);
        assert_eq!(align_offset_x(2, 30.0, 50.0), 0.0);
    }

    #[test]
    fn break_tokens_wraps_greedily_and_handles_explicit_breaks() {
        let mut tokens = vec![
            word_tok(1, "alpha", 50.0, true),
            word_tok(2, "beta", 40.0, true),
            word_tok(2, "gamma", 50.0, false),
        ];
        let lines = break_tokens_into_lines(&tokens, 100.0);
        assert_eq!(lines, vec![vec![0, 1], vec![2]]);

        // Explicit <br> forces a line break even when room remains
        tokens.insert(
            1,
            IfcToken {
                kind: TokenKind::Break { node: 99 as *mut Node, asc: 14.0, desc: 4.0 },
                ancestors: Vec::new(),
                leading_space: false,
                leading_space_w: 0.0,
                edge_left: 0.0,
                edge_right: 0.0,
            },
        );
        let lines_br = break_tokens_into_lines(&tokens, 300.0);
        assert_eq!(lines_br, vec![vec![0, 1], vec![2, 3]]);
    }

    #[test]
    fn break_tokens_trailing_and_sole_breaks_do_not_materialize_extra_empty_line() {
        let br = |id: usize| IfcToken {
            kind: TokenKind::Break { node: id as *mut Node, asc: 14.0, desc: 4.0 },
            ancestors: Vec::new(),
            leading_space: false,
            leading_space_w: 0.0,
            edge_left: 0.0,
            edge_right: 0.0,
        };
        // <p>Hello<br /></p> -> 1 line
        assert_eq!(
            break_tokens_into_lines(&[word_tok(1, "Hello", 50.0, false), br(2)], 200.0),
            vec![vec![0, 1]]
        );
        // <p>Hello<br /><br /></p> -> 2 lines (NOT 3)
        assert_eq!(
            break_tokens_into_lines(&[word_tok(1, "Hello", 50.0, false), br(2), br(3)], 200.0),
            vec![vec![0, 1], vec![2]]
        );
        // <p><br /></p> -> 1 line; <p><br /><br /></p> -> 2 lines
        assert_eq!(break_tokens_into_lines(&[br(1)], 200.0), vec![vec![0]]);
        assert_eq!(break_tokens_into_lines(&[br(1), br(2)], 200.0), vec![vec![0], vec![1]]);
        // <p>Hello<br /><br />World</p> -> 3 lines
        assert_eq!(
            break_tokens_into_lines(
                &[word_tok(1, "Hello", 50.0, false), br(2), br(3), word_tok(4, "World", 50.0, false)],
                200.0,
            ),
            vec![vec![0, 1], vec![2], vec![3]]
        );
        // Wrapped text (2 lines) + trailing <br> -> 2 lines; + <br><br> -> 3 lines
        let wrapped = [
            word_tok(1, "alpha", 60.0, true),
            word_tok(1, "beta", 60.0, false),
            br(2),
        ];
        assert_eq!(break_tokens_into_lines(&wrapped, 100.0), vec![vec![0], vec![1, 2]]);
        let wrapped_two = [
            word_tok(1, "alpha", 60.0, true),
            word_tok(1, "beta", 60.0, false),
            br(2),
            br(3),
        ];
        assert_eq!(break_tokens_into_lines(&wrapped_two, 100.0), vec![vec![0], vec![1, 2], vec![3]]);
    }

    #[test]
    fn build_line_chunks_merges_same_node_words_and_trims_line_end_space() {
        let tokens = vec![
            word_tok(1, "one", 30.0, true),
            word_tok(1, "two", 30.0, true),
            word_tok(2, "three", 50.0, true),
        ];
        let chunks = build_line_chunks(&tokens, &[0, 1, 2]);
        assert_eq!(chunks.len(), 2);
        match &chunks[0] {
            LineChunk::TextRun { text, trailing_space_w, .. } => {
                assert_eq!(text, "one two");
                assert_eq!(*trailing_space_w, 10.0);
            }
            _ => panic!("expected TextRun"),
        }
        match &chunks[1] {
            LineChunk::TextRun { text, trailing_space_w, .. } => {
                assert_eq!(text, "three");
                assert_eq!(*trailing_space_w, 0.0, "last chunk on line drops trailing space");
            }
            _ => panic!("expected TextRun"),
        }
    }

    #[test]
    fn rounding_and_line_extents_preserve_line_height() {
        assert_eq!(round_dev(1.25, 2.0), 1.5);
        assert_eq!(round_dev(1.25, 0.0), 1.0);
        let (above, below) = line_extents(14.0, 4.0, 20.0, 1.0);
        assert!((above + below - 20.0).abs() < 1e-5);
        assert!(ceil_layout_unit(10.001, 1.0) >= 10.001);
    }
}
