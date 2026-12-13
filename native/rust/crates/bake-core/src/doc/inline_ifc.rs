//! Multi-run CSS Inline Formatting Context (IFC) layout for LTR `InlineRole::Paragraph` blocks.
//!
//! Splits multi-word text runs and non-atomic inline elements (`<em>`, `<strong>`, `<span>`,
//! `<code>`, `<b>`) at word boundaries across line boxes, collapses leading/trailing whitespace
//! per CSS Text 3 §4.1, aligns baselines and `text-align` to Blink's device-pixel metrics, and
//! populates `Node::ifc_frame`, `Node::inline_fragments`, and `Node::inline_line_count`.

use super::*;
use crate::layout::InlineRole;
use crate::node::InlineFragment;

/// One indivisible token emitted from an inline subtree prior to line breaking.
#[derive(Clone, Debug)]
struct IfcToken {
    kind: TokenKind,
    /// Enclosing non-atomic inline elements from outermost to innermost (excluding `para`).
    ancestors: Vec<*mut Node>,
    /// True when collapsible whitespace precedes this token in document order.
    leading_space: bool,
    /// Measured advance of a single space in the token's (or preceding text's) font.
    leading_space_w: f32,
    /// Left edge spacing (padding + border + margin) on the first token of an inline box.
    edge_left: f32,
    /// Right edge spacing (padding + border + margin) on the last token of an inline box.
    edge_right: f32,
}

#[derive(Clone, Debug)]
enum TokenKind {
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
fn dim_px(d: Dim) -> f32 {
    match d {
        Dim::Point(v) => v,
        Dim::Calc(px, _) => px,
        Dim::Auto | Dim::Percent(_) => 0.0,
    }
}

#[inline]
fn round_dev(v: f32, dpr: f32) -> f32 {
    let s = if dpr > 0.0 && dpr.is_finite() { f64::from(dpr) } else { 1.0 };
    ((f64::from(v) * s).round() / s) as f32
}

#[inline]
fn ceil_layout_unit(w: f32, dpr: f32) -> f32 {
    let units = dpr.max(1.0) * 64.0;
    (w * units).ceil() / units
}

/// Pure helper: vertical extents `(above_baseline, below_baseline)` for a line-box contributor.
fn line_extents(asc: f32, desc: f32, lh: f32, dpr: f32) -> (f32, f32) {
    let content = asc + desc;
    let above = half_leading_above(lh - content, dpr);
    let below = lh - content - above;
    (asc + above, desc + below)
}

impl Doc {
    /// Query Blink-rounded `(ascent, descent, line_height)` for `node`.
    unsafe fn ifc_font_metrics(&self, node: *const Node) -> (f32, f32, f32) {
        let i = &(*node).computed.inherited;
        let dpr = self.dpr.max(1.0);
        let families = super::text_measure::node_font_families(&*node);
        let m = self
            .styled_font_metrics
            .and_then(|fm| {
                if families.is_empty() {
                    None
                } else {
                    fm(self.host.ctx, families, i.font_size, i.font_weight, i.font_style != 0)
                }
            })
            .or_else(|| self.host.query_font_metrics(i.font_size, i.font_weight));
        let (asc, desc, nat_lh) = match m {
            Some(hm) => {
                let a = round_dev(hm.ascent.abs(), dpr);
                let d = round_dev(hm.descent.abs(), dpr);
                (a, d, (a + d).max(1.0))
            }
            None => {
                let lh = (i.font_size * 1.25).ceil().max(1.0);
                let a = (i.font_size * 0.85).round();
                let d = (lh - a).max(1.0);
                (a, d, lh)
            }
        };
        let lh = if i.line_height > 0.0 { i.line_height } else { nat_lh };
        (asc, desc, lh)
    }

    /// Measure single-line advance width of `text` in `node`'s font.
    unsafe fn ifc_measure_text(&self, node: *const Node, text: &str) -> f32 {
        if text.is_empty() {
            return 0.0;
        }
        let i = &(*node).computed.inherited;
        let dpr = self.dpr.max(1.0);
        let families = super::text_measure::node_font_families(&*node);
        let raw_w = if let Some(sm) = self.styled_measure {
            if !families.is_empty() {
                sm(
                    self.host.ctx,
                    families,
                    text,
                    i.font_size,
                    i.font_weight,
                    i.font_style != 0,
                    1,
                    f32::INFINITY,
                    i.word_break,
                )
                .map(|(w, _)| w)
            } else {
                None
            }
        } else {
            None
        }
        .unwrap_or_else(|| {
            if let Some(mf) = self.host.measure_text {
                let (mut ow, mut oh) = (0.0f32, 0.0f32);
                mf(
                    self.host.ctx,
                    text.as_ptr(),
                    text.len(),
                    i.font_size,
                    i.font_weight,
                    1,
                    f32::INFINITY,
                    &mut ow,
                    &mut oh,
                );
                ow
            } else {
                (text.chars().count() as f32) * i.font_size * 0.6
            }
        });
        let ls = i.letter_spacing;
        let extra = if ls.abs() > 0.001 {
            (text.chars().count() as f32) * ls
        } else {
            0.0
        };
        ceil_layout_unit((raw_w + extra).max(0.0), dpr)
    }

    /// Measure the advance width of a single inter-word space in `node`'s font.
    unsafe fn ifc_space_width(&self, node: *const Node) -> f32 {
        let w_ab = self.ifc_measure_text(node, "a b");
        let w_a = self.ifc_measure_text(node, "a");
        let w_b = self.ifc_measure_text(node, "b");
        let diff = w_ab - w_a - w_b;
        if diff > 0.5 {
            diff
        } else {
            self.ifc_measure_text(node, " ").max((*node).computed.inherited.font_size * 0.25)
        }
    }

    /// Clear previous IFC layout state across the subtree before a layout pass.
    pub(super) unsafe fn clear_ifc_state(&mut self, node: *mut Node) {
        if node.is_null() {
            return;
        }
        (*node).ifc_frame = None;
        (*node).inline_fragments.clear();
        (*node).inline_line_count = 0;
        let len = (*node).children.len();
        for i in 0..len {
            let c = *(*node).children.as_ptr().add(i);
            self.clear_ifc_state(c);
        }
    }

    /// Reset any previous IFC paragraph height overrides before a fresh Taffy pass.
    pub(super) unsafe fn reset_ifc_height_overrides(&mut self, node: *mut Node) {
        if node.is_null() {
            return;
        }
        if (*node).ifc_height_override.take().is_some() && (*node).computed.height == Dim::Auto {
            self.layout.set_height_override((*node).layout_id, None);
        }
        if (*node).collapsed_leading_ws {
            (*node).collapsed_leading_ws = false;
            (*node).dirty |= DIRTY_TEXT;
            self.layout.mark_dirty((*node).layout_id);
        }
        let len = (*node).children.len();
        for i in 0..len {
            let c = *(*node).children.as_ptr().add(i);
            self.reset_ifc_height_overrides(c);
        }
    }

    /// Post-Taffy pass: lay out multi-run LTR `InlineRole::Paragraph` containers with word-level
    /// line breaking and Blink baseline alignment. Returns `true` if any auto-height paragraph's
    /// border-box height changed and requires one more Taffy pass to reposition following siblings.
    ///
    /// On hosts without fragment rendering (`!self.supports_inline_fragments`), collapses leading
    /// collapsible whitespace on `#text` runs that wrapped onto the start of a new line box
    /// (CSS Text §4.1.2) so following inline siblings do not shift right by one space advance.
    pub(super) unsafe fn layout_inline_paragraphs(&mut self) -> bool {
        if self.root.is_null() {
            return false;
        }
        let root = self.root;
        if !self.supports_inline_fragments {
            let mut changed = false;
            self.collapse_wrapped_paragraph_leading_ws(root, &mut changed);
            return changed;
        }
        self.clear_ifc_state(root);
        let mut height_changed = false;
        self.visit_inline_paragraphs(root, &mut height_changed);
        height_changed
    }

    unsafe fn collapse_wrapped_paragraph_leading_ws(&mut self, node: *mut Node, changed: &mut bool) {
        if node.is_null() || (*node).removed || (*node).computed.display == DISPLAY_NONE {
            return;
        }
        if !(*node).is_root
            && (*node).computed.inherited.direction == 0
            && self.should_run_ifc(node)
        {
            let p = &*node;
            let p_frame = self.layout.frame(p.layout_id);
            let pad_l = match p.computed.padding_left { Dim::Point(v) => v, _ => 0.0 };
            let pad_r = match p.computed.padding_right { Dim::Point(v) => v, _ => 0.0 };
            let content_right = (p_frame.w - pad_r - p.computed.border_width_right).max(pad_l);
            let mut have_prev = false;
            let mut prev_was_br = false;
            let mut line_y = 0.0f32;
            let mut line_bottom = 0.0f32;
            let mut line_right = pad_l + p.computed.border_width_left;

            let len = p.children.len();
            for i in 0..len {
                let c = *p.children.as_ptr().add(i);
                if c.is_null() || (*c).removed || (*c).computed.display == DISPLAY_NONE {
                    continue;
                }
                if matches!((*c).computed.position, POSITION_ABSOLUTE | POSITION_FIXED) {
                    continue;
                }
                if (*c).kind == Tag::Br {
                    have_prev = true;
                    prev_was_br = true;
                    continue;
                }
                let cf = self.layout.frame((*c).layout_id);
                let wrapped = have_prev
                    && (prev_was_br
                        || (cf.y >= line_bottom - 2.0 && cf.y > line_y + 1.0)
                        || (cf.x < line_right - 1.0 && cf.y > line_y + 1.0));
                if wrapped
                    && is_text_run(&*c)
                    && !(*c).collapsed_leading_ws
                    && (*c).computed.inherited.white_space == 0
                {
                    if let Some(raw) = (*c).text.as_deref() {
                        let trimmed = raw.trim_start_matches(|ch: char| {
                            matches!(ch, ' ' | '\t' | '\n' | '\r' | '\x0c')
                        });
                        if trimmed.len() < raw.len() && !trimmed.is_empty() {
                            // Only collapse when the trimmed run still wraps to the new line
                            // (or follows an explicit `<br>`), preventing layout oscillation.
                            let stays_wrapped = prev_was_br || {
                                let trimmed_w = self.ifc_measure_text(c, trimmed);
                                line_right + trimmed_w > content_right - 0.5
                            };
                            if stays_wrapped {
                                (*c).collapsed_leading_ws = true;
                                (*c).dirty |= DIRTY_LAYOUT | DIRTY_TEXT;
                                self.layout.mark_dirty((*c).layout_id);
                                *changed = true;
                            }
                        }
                    }
                }
                if !have_prev || wrapped {
                    line_y = cf.y;
                    line_bottom = cf.y + cf.h;
                    line_right = cf.x + cf.w;
                } else {
                    line_bottom = line_bottom.max(cf.y + cf.h);
                    line_right = line_right.max(cf.x + cf.w);
                }
                have_prev = true;
                prev_was_br = false;
            }
            return;
        }
        let len = (*node).children.len();
        for i in 0..len {
            let c = *(*node).children.as_ptr().add(i);
            self.collapse_wrapped_paragraph_leading_ws(c, changed);
        }
    }

    unsafe fn visit_inline_paragraphs(&mut self, node: *mut Node, height_changed: &mut bool) {
        if node.is_null() || (*node).removed || (*node).computed.display == DISPLAY_NONE {
            return;
        }
        if !(*node).is_root && self.should_run_ifc(node) {
            if self.run_ifc_on_paragraph(node) {
                *height_changed = true;
            }
            return;
        }
        let len = (*node).children.len();
        for i in 0..len {
            let c = *(*node).children.as_ptr().add(i);
            self.visit_inline_paragraphs(c, height_changed);
        }
    }

    unsafe fn should_run_ifc(&self, para: *mut Node) -> bool {
        let p = &*para;
        if crate::layout::inline_role(p) != InlineRole::Paragraph {
            return false;
        }
        if p.computed.inherited.white_space != 0
            || p.computed.number_of_lines > 0
            || p.computed.text_overflow != 0
        {
            return false;
        }
        let mut visible_children = 0usize;
        let mut has_inline_text_or_box = false;
        for &c in &p.children {
            if c.is_null() || (*c).removed || (*c).computed.display == DISPLAY_NONE {
                continue;
            }
            if matches!((*c).computed.position, POSITION_ABSOLUTE | POSITION_FIXED) {
                continue;
            }
            visible_children += 1;
            if is_text_run(&*c) || (*c).computed.display == DISPLAY_INLINE {
                has_inline_text_or_box = true;
            }
        }
        visible_children >= 2 && has_inline_text_or_box
    }

    unsafe fn collect_ifc_tokens(
        &self,
        node: *mut Node,
        ancestors: &mut Vec<*mut Node>,
        out: &mut Vec<IfcToken>,
        pending_space: &mut Option<f32>,
    ) {
        let n = &*node;
        if n.removed || n.computed.display == DISPLAY_NONE {
            return;
        }
        if matches!(n.computed.position, POSITION_ABSOLUTE | POSITION_FIXED) {
            return;
        }
        if n.kind == Tag::Br {
            let (asc, desc, _) = self.ifc_font_metrics(node);
            *pending_space = None;
            out.push(IfcToken {
                kind: TokenKind::Break { node, asc, desc },
                ancestors: ancestors.clone(),
                leading_space: false,
                leading_space_w: 0.0,
                edge_left: 0.0,
                edge_right: 0.0,
            });
            return;
        }

        let is_non_atomic_inline = is_text_run(n) || n.computed.display == DISPLAY_INLINE;
        if !is_non_atomic_inline {
            // Atomic inline (inline-block, inline-flex, img, svg, button, input, etc.)
            let raw = self.layout.frame(n.layout_id);
            let ml = dim_px(n.computed.margin_left);
            let mr = dim_px(n.computed.margin_right);
            let mt = dim_px(n.computed.margin_top);
            let mb = dim_px(n.computed.margin_bottom);
            let has_text_content = n.text.as_deref().is_some_and(|t| !t.trim().is_empty())
                || n.children.iter().any(|&c| {
                    !c.is_null()
                        && !(*c).removed
                        && (*c).text.as_deref().is_some_and(|t| !t.trim().is_empty())
                });
            let baseline = if has_text_content {
                let (asc, desc, lh) = self.ifc_font_metrics(node);
                let bt = n.computed.border_width_top;
                let pt = dim_px(n.computed.padding_top);
                let above = half_leading_above(lh - (asc + desc), self.dpr.max(1.0));
                mt + bt + pt + above + asc
            } else {
                mt + raw.h + mb
            };
            let ls_w = pending_space.take().unwrap_or(0.0);
            out.push(IfcToken {
                kind: TokenKind::Atomic {
                    node,
                    w: raw.w,
                    h: raw.h,
                    ml,
                    mr,
                    mt,
                    mb,
                    baseline,
                },
                ancestors: ancestors.clone(),
                leading_space: ls_w > 0.0,
                leading_space_w: ls_w,
                edge_left: 0.0,
                edge_right: 0.0,
            });
            return;
        }

        // Leaf text run or leaf inline element (e.g. `<em>commit to</em>`, `<code>/all</code>`).
        let has_in_flow_children = n.children.iter().any(|&c| {
            !c.is_null()
                && !(*c).removed
                && (*c).computed.display != DISPLAY_NONE
                && !matches!((*c).computed.position, POSITION_ABSOLUTE | POSITION_FIXED)
        });
        if !has_in_flow_children {
            let raw_text = n.text.as_deref().unwrap_or("");
            if raw_text.is_empty() {
                return;
            }
            let transformed = apply_text_transform(raw_text, n.computed.inherited.text_transform);
            let (lead_ws, words, trail_ws) = tokenize_normal_text(transformed.as_ref());
            let space_w = self.ifc_space_width(node);
            if words.is_empty() {
                if lead_ws || trail_ws {
                    if pending_space.is_none() {
                        *pending_space = Some(space_w);
                    }
                    out.push(IfcToken {
                        kind: TokenKind::Space,
                        ancestors: ancestors.clone(),
                        leading_space: false,
                        leading_space_w: 0.0,
                        edge_left: 0.0,
                        edge_right: 0.0,
                    });
                }
                return;
            }
            let (asc, desc, lh) = self.ifc_font_metrics(node);
            let pl = dim_px(n.computed.padding_left) + n.computed.border_width_left;
            let pr = dim_px(n.computed.padding_right) + n.computed.border_width_right;
            let pt = dim_px(n.computed.padding_top) + n.computed.border_width_top;
            let pb = dim_px(n.computed.padding_bottom) + n.computed.border_width_bottom;
            let ml = dim_px(n.computed.margin_left);
            let mr = dim_px(n.computed.margin_right);

            let first_lead_w = if let Some(pw) = pending_space.take() {
                pw
            } else if lead_ws {
                space_w
            } else {
                0.0
            };
            let word_count = words.len();
            for (wi, word) in words.into_iter().enumerate() {
                let is_first = wi == 0;
                let is_last = wi + 1 == word_count;
                let word_w = self.ifc_measure_text(node, &word);
                let has_trail = !is_last || trail_ws;
                out.push(IfcToken {
                    kind: TokenKind::Word {
                        node,
                        text: word,
                        word_w,
                        trailing_space: has_trail,
                        trailing_space_w: if has_trail { space_w } else { 0.0 },
                        asc,
                        desc,
                        lh,
                        pad_top: pt,
                        pad_bottom: pb,
                        pad_left: if is_first { pl } else { 0.0 },
                        pad_right: if is_last { pr } else { 0.0 },
                    },
                    ancestors: ancestors.clone(),
                    leading_space: is_first && first_lead_w > 0.0,
                    leading_space_w: if is_first { first_lead_w } else { 0.0 },
                    edge_left: if is_first { ml + pl } else { 0.0 },
                    edge_right: if is_last { mr + pr } else { 0.0 },
                });
            }
            if trail_ws {
                // Already recorded as trailing_space on last word.
                *pending_space = None;
            }
            return;
        }

        // Non-atomic inline container (`<span class="outer">...</span>`, `<code>...</code>` with text child).
        let start_idx = out.len();
        ancestors.push(node);
        let len = n.children.len();
        for i in 0..len {
            let c = *n.children.as_ptr().add(i);
            self.collect_ifc_tokens(c, ancestors, out, pending_space);
        }
        ancestors.pop();
        if out.len() > start_idx {
            let pl = dim_px(n.computed.padding_left)
                + n.computed.border_width_left
                + dim_px(n.computed.margin_left);
            let pr = dim_px(n.computed.padding_right)
                + n.computed.border_width_right
                + dim_px(n.computed.margin_right);
            out[start_idx].edge_left += pl;
            if let Some(last) = out.last_mut() {
                last.edge_right += pr;
            }
        }
    }

    unsafe fn run_ifc_on_paragraph(&mut self, para: *mut Node) -> bool {
        let p_frame = self.layout.frame((*para).layout_id);
        let insets = self.layout.content_insets((*para).layout_id);
        let avail_w = (p_frame.w - insets[1] - insets[3]).max(0.0);
        if avail_w <= 0.5 {
            return false;
        }
        let dpr = self.dpr.max(1.0);
        let (strut_asc, strut_desc, strut_lh) = self.ifc_font_metrics(para);
        let (strut_above, strut_below) = line_extents(strut_asc, strut_desc, strut_lh, dpr);

        let mut tokens: Vec<IfcToken> = Vec::new();
        let mut ancestors: Vec<*mut Node> = Vec::new();
        let mut pending_space: Option<f32> = None;
        let child_len = (*para).children.len();
        for i in 0..child_len {
            let c = *(*para).children.as_ptr().add(i);
            self.collect_ifc_tokens(c, &mut ancestors, &mut tokens, &mut pending_space);
        }
        // Drop standalone Space tokens (their spacing was folded into pending_space / trailing_space).
        tokens.retain(|t| !matches!(t.kind, TokenKind::Space));
        if tokens.is_empty() {
            return false;
        }

        // Greedy line breaking against `avail_w`.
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
        // Only engage IFC overrides when the paragraph wraps (>= 2 lines), leaving single-line
        // paragraphs (e.g. `p.ifc.metrics`, simple nav items) on Taffy's existing layout.
        if lines.len() < 2 {
            return false;
        }

        let is_rtl = (*para).computed.inherited.direction == 1;
        let text_align = (*para).computed.inherited.text_align;
        let css_text_align = (*para).css_computed.as_ref().map(|c| c.text_align);
        let origin_x = insets[3];
        let mut cursor_y = insets[0];

        // Accumulate per-node bounding rects (in paragraph border-box space) and per-node
        // fragments (in paragraph border-box space, converted to node-local after unions settle).
        let mut node_bounds: std::collections::HashMap<*mut Node, (f32, f32, f32, f32)> =
            std::collections::HashMap::new();
        let mut node_lines: std::collections::HashMap<*mut Node, Vec<u16>> =
            std::collections::HashMap::new();
        let mut raw_frags: std::collections::HashMap<*mut Node, Vec<InlineFragment>> =
            std::collections::HashMap::new();

        let record_bound = |bounds: &mut std::collections::HashMap<*mut Node, (f32, f32, f32, f32)>,
                            n: *mut Node,
                            x0: f32,
                            y0: f32,
                            x1: f32,
                            y1: f32| {
            bounds
                .entry(n)
                .and_modify(|b| {
                    if x0 < b.0 { b.0 = x0; }
                    if y0 < b.1 { b.1 = y0; }
                    if x1 > b.2 { b.2 = x1; }
                    if y1 > b.3 { b.3 = y1; }
                })
                .or_insert((x0, y0, x1, y1));
        };
        let record_line_idx = |nl: &mut std::collections::HashMap<*mut Node, Vec<u16>>,
                               n: *mut Node,
                               li: u16| {
            let v = nl.entry(n).or_default();
            if !v.contains(&li) {
                v.push(li);
            }
        };

        for (li, line_indices) in lines.iter().enumerate() {
            let li_u16 = li as u16;
            if line_indices.is_empty() {
                cursor_y += strut_above + strut_below;
                continue;
            }
            // 1. Merge consecutive Word tokens belonging to the same `node` on this line so
            //    GPUI shapes the full per-line run with intact kerning.
            enum LineChunk {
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
                            });
                        }
                        prev_space = *trailing_space;
                    }
                    TokenKind::Atomic { node, w, h, ml, mr, mt, mb, baseline, .. } => {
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

            // Re-measure merged multi-word text chunks so kerning matches Chromium exactly.
            for ch in &mut chunks {
                if let LineChunk::TextRun { node, text, w, .. } = ch {
                    *w = self.ifc_measure_text(*node, text);
                }
            }

            // 2. Compute line height and baseline from strut + chunks.
            let mut max_above = strut_above;
            let mut max_below = strut_below;
            let mut total_w = 0.0f32;
            for ch in &chunks {
                match ch {
                    LineChunk::TextRun { w, trailing_space_w, lead_space_w, edge_l, edge_r, asc, desc, lh, .. } => {
                        total_w += *lead_space_w + *edge_l + *w + *edge_r + *trailing_space_w;
                        let (ab, bl) = line_extents(*asc, *desc, *lh, dpr);
                        if ab > max_above { max_above = ab; }
                        if bl > max_below { max_below = bl; }
                    }
                    LineChunk::Atomic { w, h, ml, mr, mt, mb, baseline, lead_space_w, edge_l, edge_r, .. } => {
                        total_w += *lead_space_w + *edge_l + *ml + *w + *mr + *edge_r;
                        let ab = *baseline;
                        let bl = (*mt + *h + *mb - *baseline).max(0.0);
                        if ab > max_above { max_above = ab; }
                        if bl > max_below { max_below = bl; }
                    }
                    LineChunk::Break { .. } => {}
                }
            }
            let line_h = round_dev(max_above + max_below, dpr);
            let line_baseline = cursor_y + max_above;
            let physical_align = if is_rtl && text_align != 1 {
                match css_text_align {
                    Some(bake_css::CssTextAlign::Left) => 0u8,
                    Some(bake_css::CssTextAlign::Right) => 2u8,
                    Some(bake_css::CssTextAlign::Center) => 1u8,
                    Some(bake_css::CssTextAlign::End) => 0u8,
                    Some(bake_css::CssTextAlign::Start | bake_css::CssTextAlign::Justify) | None => {
                        if text_align == 2 { 0u8 } else { 2u8 }
                    }
                }
            } else {
                text_align
            };
            let align_x = match physical_align {
                1 => ((avail_w - total_w) * 0.5).max(0.0),
                2 => (avail_w - total_w).max(0.0),
                _ => 0.0,
            };
            let mut x = origin_x + align_x;
            let mut rx = origin_x + align_x + total_w;

            // 3. Place each chunk on this line (left-to-right for LTR, right-to-left for RTL).
            for ch in &chunks {
                match ch {
                    LineChunk::TextRun {
                        node,
                        ancestors,
                        text,
                        w,
                        trailing_space_w,
                        lead_space_w,
                        edge_l,
                        edge_r,
                        asc,
                        desc,
                        lh,
                        pad_top,
                        pad_bottom,
                        pad_left,
                        pad_right,
                    } => {
                        let box_x = if is_rtl {
                            rx -= *lead_space_w + *edge_r + *w;
                            let bx = rx - *pad_left;
                            rx -= *edge_l + *trailing_space_w;
                            bx
                        } else {
                            x += *lead_space_w + *edge_l;
                            let bx = x - *pad_left;
                            x += *w + *edge_r + *trailing_space_w;
                            bx
                        };
                        let box_w = *w + *pad_left + *pad_right;
                        let content_h = *asc + *desc;
                        let box_y = line_baseline - *asc - *pad_top;
                        let box_h = content_h + *pad_top + *pad_bottom;
                        let text_above = half_leading_above(*lh - content_h, dpr);
                        let frag_y = line_baseline - *asc - text_above;
                        let frag_h = *lh;
                        let frag_insets = [
                            frag_y - box_y,
                            *pad_right,
                            (box_y + box_h) - (frag_y + frag_h),
                            *pad_left,
                        ];

                        raw_frags.entry(*node).or_default().push(InlineFragment {
                            text: text.clone(),
                            x: box_x,
                            y: box_y,
                            w: box_w,
                            h: box_h,
                            insets: frag_insets,
                            line_idx: li_u16,
                        });
                        record_bound(&mut node_bounds, *node, box_x, box_y, box_x + box_w, box_y + box_h);
                        record_line_idx(&mut node_lines, *node, li_u16);
                        for &anc in ancestors {
                            let an = &*anc;
                            let (a_asc, a_desc, _) = self.ifc_font_metrics(anc);
                            let a_pt = dim_px(an.computed.padding_top)
                                + an.computed.border_width_top;
                            let a_pb = dim_px(an.computed.padding_bottom)
                                + an.computed.border_width_bottom;
                            let ay0 = line_baseline - a_asc - a_pt;
                            let ay1 = line_baseline + a_desc + a_pb;
                            record_bound(&mut node_bounds, anc, box_x, ay0, box_x + box_w, ay1);
                            record_line_idx(&mut node_lines, anc, li_u16);
                        }
                    }
                    LineChunk::Atomic {
                        node,
                        ancestors,
                        w,
                        h,
                        ml,
                        mr,
                        mt,
                        baseline,
                        lead_space_w,
                        edge_l,
                        edge_r,
                        ..
                    } => {
                        let ax = if is_rtl {
                            rx -= *lead_space_w + *edge_r + *mr + *w;
                            let pos = rx;
                            rx -= *ml + *edge_l;
                            pos
                        } else {
                            x += *lead_space_w + *edge_l + *ml;
                            let pos = x;
                            x += *w + *mr + *edge_r;
                            pos
                        };
                        let y = line_baseline - *baseline + *mt;
                        record_bound(&mut node_bounds, *node, ax, y, ax + *w, y + *h);
                        for &anc in ancestors {
                            let an = &*anc;
                            let (a_asc, a_desc, _) = self.ifc_font_metrics(anc);
                            let a_pt = dim_px(an.computed.padding_top)
                                + an.computed.border_width_top;
                            let a_pb = dim_px(an.computed.padding_bottom)
                                + an.computed.border_width_bottom;
                            let ay0 = line_baseline - a_asc - a_pt;
                            let ay1 = line_baseline + a_desc + a_pb;
                            record_bound(&mut node_bounds, anc, ax, ay0, ax + *w, ay1);
                            record_line_idx(&mut node_lines, anc, li_u16);
                        }
                    }
                    LineChunk::Break { node, asc, desc } => {
                        let bx = if is_rtl { rx } else { x };
                        record_bound(
                            &mut node_bounds,
                            *node,
                            bx,
                            line_baseline - *asc,
                            bx,
                            line_baseline + *desc,
                        );
                    }
                }
            }
            cursor_y += line_h;
        }

        // Expand non-atomic inline ancestor bounds horizontally by their own padding + border.
        for (&n, b) in &mut node_bounds {
            if !raw_frags.contains_key(&n) && (*n).computed.display == DISPLAY_INLINE && !is_text_run(&*n) {
                let pl = dim_px((*n).computed.padding_left)
                    + (*n).computed.border_width_left;
                let pr = dim_px((*n).computed.padding_right)
                    + (*n).computed.border_width_right;
                b.0 -= pl;
                b.2 += pr;
            }
        }

        // 4. Write back `ifc_frame` (relative to each node's immediate DOM parent) and
        //    `inline_fragments` (relative to each node's own `ifc_frame` origin).
        for (&n, &(x0, y0, x1, y1)) in &node_bounds {
            let parent = (*n).parent;
            let (px, py) = if parent == para || parent.is_null() {
                (0.0, 0.0)
            } else if let Some(&(ax, ay, _, _)) = node_bounds.get(&parent) {
                (ax, ay)
            } else {
                (0.0, 0.0)
            };
            (*n).ifc_frame = Some(Frame {
                x: x0 - px,
                y: y0 - py,
                w: (x1 - x0).max(0.0),
                h: (y1 - y0).max(0.0),
            });
        }
        for (n, mut frags) in raw_frags {
            let (nx, ny) = node_bounds.get(&n).map_or((0.0, 0.0), |&(x0, y0, _, _)| (x0, y0));
            for f in &mut frags {
                f.x -= nx;
                f.y -= ny;
            }
            (*n).inline_fragments = frags;
        }
        for (n, ls) in node_lines {
            (*n).inline_line_count = ls.len() as u16;
        }

        // Feed the exact IFC height back into Taffy when an auto-height paragraph packs into a
        // different line count than Taffy's unsplit-child estimate so following siblings shift.
        let mut ifc_h = round_dev(cursor_y + insets[2], dpr);
        if let Dim::Point(min_h) = (*para).computed.min_height {
            ifc_h = ifc_h.max(min_h);
        }
        if let Dim::Point(max_h) = (*para).computed.max_height {
            ifc_h = ifc_h.min(max_h);
        }
        if (*para).computed.height == Dim::Auto && (ifc_h - p_frame.h).abs() > 0.25 {
            (*para).ifc_height_override = Some(ifc_h);
            self.layout.set_height_override((*para).layout_id, Some(ifc_h));
            return true;
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokenize_normal_text_collapses_whitespace_and_tracks_edges() {
        assert_eq!(
            tokenize_normal_text("  hello   world\n\tagain "),
            (true, vec!["hello".into(), "world".into(), "again".into()], true)
        );
        assert_eq!(tokenize_normal_text("   "), (true, Vec::<String>::new(), false));
        assert_eq!(
            tokenize_normal_text("commit to"),
            (false, vec!["commit".into(), "to".into()], false)
        );
    }

    #[test]
    fn multi_run_paragraph_splits_inline_span_across_lines_and_updates_height() {
        unsafe extern "C" fn measure_fixed(
            _ctx: *mut c_void,
            utf8: *const u8,
            len: usize,
            _font_size: f32,
            _weight: u16,
            _max_lines: u8,
            max_w: f32,
            out_w: *mut f32,
            out_h: *mut f32,
        ) {
            let s = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap_or("");
            let w = (s.chars().count() as f32) * 10.0;
            if max_w.is_finite() && w > max_w {
                let lines = (w / max_w.max(10.0)).ceil().max(1.0);
                *out_w = max_w;
                *out_h = lines * 20.0;
            } else {
                *out_w = w;
                *out_h = 20.0;
            }
        }
        unsafe extern "C" fn fixed_metrics(
            _ctx: *mut c_void,
            _font_size: f32,
            _weight: u16,
            out_asc: *mut f32,
            out_desc: *mut f32,
            out_nlh: *mut f32,
        ) -> u8 {
            *out_asc = 14.0;
            *out_desc = 4.0;
            *out_nlh = 20.0;
            1
        }
        unsafe {
            let mut doc = Doc::new(
                HostCallbacks {
                    measure_text: Some(measure_fixed),
                    font_metrics: Some(fixed_metrics),
                    ..Default::default()
                },
                std::ptr::null_mut(),
            );
            doc.supports_inline_fragments = true;
            doc.set_stylesheet(
                "test",
                "body, p { margin: 0; } p { display: block; width: 100px; line-height: 20px; } em { display: inline; } .after { display: block; height: 10px; }",
            );
            let p = doc.create_node(Tag::P);
            let t1 = doc.create_node(Tag::Text);
            doc.set_attr(t1, "data-bake-text", Some("1"));
            doc.set_text(t1, "alpha ");
            let em = doc.create_node(Tag::Em);
            doc.set_text(em, "beta gamma");
            let after = doc.create_node(Tag::Div);
            doc.set_attr(after, "class", Some("after"));
            doc.insert_node(p, t1, std::ptr::null_mut());
            doc.insert_node(p, em, std::ptr::null_mut());
            doc.insert_node(doc.root, p, std::ptr::null_mut());
            doc.insert_node(doc.root, after, std::ptr::null_mut());
            doc.commit(200.0, 200.0);

            // "alpha " (60px) + "beta" (40px) = 100px fits on line 1; "gamma" (50px) wraps to line 2.
            let em_ref = &*em;
            assert_eq!(em_ref.inline_fragments.len(), 2);
            assert_eq!(em_ref.inline_fragments[0].text, "beta");
            assert_eq!(em_ref.inline_fragments[1].text, "gamma");
            assert_eq!(em_ref.inline_line_count, 2);
            // Paragraph height converges to 2 lines (40px) and shifts `.after` to y = 40px.
            assert!(((*p).applied.frame.unwrap().h - 40.0).abs() < 0.5);
            assert!(((*after).applied.frame.unwrap().y - 40.0).abs() < 0.5);
        }
    }

    #[test]
    fn wrapped_text_run_collapses_leading_space_without_inline_fragments() {
        unsafe extern "C" fn measure_fixed(
            _ctx: *mut c_void,
            ptr: *const u8,
            len: usize,
            _font_size: f32,
            _weight: u16,
            _max_lines: u8,
            max_w: f32,
            out_w: *mut f32,
            out_h: *mut f32,
        ) {
            let s = std::str::from_utf8(std::slice::from_raw_parts(ptr, len)).unwrap_or("");
            let w = (s.chars().count() as f32) * 10.0;
            if max_w.is_finite() && w > max_w && max_w > 0.0 {
                let lines = (w / max_w).ceil().max(1.0);
                *out_w = max_w;
                *out_h = lines * 20.0;
            } else {
                *out_w = w;
                *out_h = 20.0;
            }
        }
        unsafe {
            let mut doc = Doc::new(
                HostCallbacks {
                    measure_text: Some(measure_fixed),
                    ..Default::default()
                },
                std::ptr::null_mut(),
            );
            assert!(!doc.supports_inline_fragments);
            doc.set_stylesheet(
                "test",
                "body, p { margin: 0; } p { display: block; width: 220px; line-height: 20px; } code, strong { display: inline; }",
            );
            let p = doc.create_node(Tag::P);
            let t0 = doc.create_node(Tag::Text);
            doc.set_attr(t0, "data-bake-text", Some("1"));
            doc.set_text(t0, "Numbers are "); // 120px
            let code = doc.create_node(Tag::Code);
            doc.set_text(code, "weekly"); // 60px -> total 180px on line 1 (40px left)
            let t1 = doc.create_node(Tag::Text);
            doc.set_attr(t1, "data-bake-text", Some("1"));
            doc.set_text(t1, " filtered to "); // 130px raw, 120px without leading space -> wraps to line 2
            let strong = doc.create_node(Tag::Strong);
            doc.set_text(strong, "new"); // 30px
            doc.insert_node(p, t0, std::ptr::null_mut());
            doc.insert_node(p, code, std::ptr::null_mut());
            doc.insert_node(p, t1, std::ptr::null_mut());
            doc.insert_node(p, strong, std::ptr::null_mut());
            doc.insert_node(doc.root, p, std::ptr::null_mut());
            doc.commit(300.0, 200.0);

            assert!((*t1).collapsed_leading_ws);
            let t1_f = (*t1).applied.frame.unwrap();
            let strong_f = (*strong).applied.frame.unwrap();
            // Leading space collapsed: "filtered to " is 120px (not 130px), so `strong` starts at x=120.
            assert!((t1_f.w - 120.0).abs() < 0.5, "expected t1.w=120, got {}", t1_f.w);
            assert!((strong_f.x - 120.0).abs() < 0.5, "expected strong.x=120, got {}", strong_f.x);
        }
    }
}
