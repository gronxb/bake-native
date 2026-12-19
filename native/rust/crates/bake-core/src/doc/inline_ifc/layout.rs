//! Token collection and multi-run paragraph IFC layout pass on `Doc`.

use bake_css::{CssVerticalAlign, Length};

use super::super::*;
use super::metrics::{
    collect_ifc_subtree_nodes, node_vertical_align, subtree_has_non_empty_text,
    zero_omitted_ifc_subtree,
};
use super::model::{
    align_offset_x, break_tokens_into_lines, build_line_chunks, dim_px, line_extents,
    resolve_physical_align, round_dev, tokenize_normal_text, IfcToken, LineChunk, TokenKind,
};
use crate::layout::vertical_align::{
    resolve_line_vertical, IfcBoxSpec, IfcChunkVSpec, IfcFontRef,
};
use crate::node::InlineFragment;

impl Doc {
    /// Post-Taffy pass: lay out multi-run LTR `InlineRole::Paragraph` containers with word-level
    /// line breaking and Blink baseline alignment. Returns `true` if any auto-height paragraph's
    /// border-box height changed and requires one more Taffy pass to reposition following siblings.
    ///
    /// On hosts without fragment rendering (`!self.supports_inline_fragments`), collapses leading
    /// collapsible whitespace on `#text` runs that wrapped onto the start of a new line box
    /// (CSS Text §4.1.2) so following inline siblings do not shift right by one space advance.
    pub(in crate::doc) unsafe fn layout_inline_paragraphs(&mut self) -> bool {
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

        let is_non_atomic_inline = is_text_run(n)
            || (n.computed.display == DISPLAY_INLINE && !crate::layout::is_inline_replaced(n));
        if !is_non_atomic_inline {
            // Atomic inline (inline-block, inline-flex, img, svg, button, input, etc.)
            let raw = self.layout.frame(n.layout_id);
            let ml = dim_px(n.computed.margin_left);
            let mr = dim_px(n.computed.margin_right);
            let mt = dim_px(n.computed.margin_top);
            let mb = dim_px(n.computed.margin_bottom);
            let is_iblk = n.computed.display == DISPLAY_INLINE_BLOCK;
            let is_overflow_clipped =
                n.computed.overflow_x != 0 || n.computed.overflow_y != 0;
            let bottom_margin_baseline = crate::layout::is_inline_replaced(n)
                || (is_iblk && is_overflow_clipped)
                || !subtree_has_non_empty_text(node);
            let (asc, desc, lh) = self.ifc_font_metrics(node);
            let baseline = if bottom_margin_baseline {
                mt + raw.h + mb
            } else {
                let bt = n.computed.border_width_top;
                let pt = dim_px(n.computed.padding_top);
                let bb = n.computed.border_width_bottom;
                let pb = dim_px(n.computed.padding_bottom);
                let above = half_leading_above(lh - (asc + desc), self.dpr.max(1.0));
                let offset = if n.computed.display == DISPLAY_INLINE_FLEX
                    && crate::layout::atomic_inline_label(n)
                {
                    let inner_h = (raw.h - bt - pt - bb - pb).max(0.0);
                    crate::layout::flex_text_offset(&n.computed, 0.0, inner_h - lh).1
                } else {
                    0.0
                };
                mt + bt + pt + offset + above + asc
            };
            let (va, va_len) = node_vertical_align(n);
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
                    own_lh: lh,
                    va,
                    va_len,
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
            let (va, va_len) = node_vertical_align(n);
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
                        va,
                        va_len,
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
        let root_font = IfcFontRef {
            font_size: (*para).computed.inherited.font_size,
            ascent: strut_asc,
            descent: strut_desc,
            above: strut_above,
            below: strut_below,
            line_height: strut_lh,
        };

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

        let mut lines = break_tokens_into_lines(&tokens, avail_w);
        let clamp_lines = (*para).computed.number_of_lines as usize;
        let clamped = clamp_lines > 0 && lines.len() > clamp_lines;
        let has_break = tokens.iter().any(|t| matches!(t.kind, TokenKind::Break { .. }));
        // Only engage IFC overrides when the paragraph wraps (>= 2 lines), clamps, or contains a
        // forced break (`<br>`, which may trail collapsible whitespace that Taffy would otherwise
        // place onto a phantom second flex line), leaving plain single-line paragraphs on Taffy.
        if !clamped && lines.len() < 2 && !has_break {
            return false;
        }
        if clamped {
            lines.truncate(clamp_lines);
        }

        let is_rtl = (*para).computed.inherited.direction == 1;
        let text_align = (*para).computed.inherited.text_align;
        let css_text_align = (*para).css_computed.as_ref().map(|c| c.text_align);
        let physical_align = resolve_physical_align(is_rtl, text_align, css_text_align);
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

        let record_bound =
            |bounds: &mut std::collections::HashMap<*mut Node, (f32, f32, f32, f32)>,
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
        let record_line_idx =
            |nl: &mut std::collections::HashMap<*mut Node, Vec<u16>>, n: *mut Node, li: u16| {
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
            let mut chunks = build_line_chunks(&tokens, line_indices);

            // Re-measure merged multi-word text chunks so kerning matches Chromium exactly.
            for ch in &mut chunks {
                if let LineChunk::TextRun { node, text, w, .. } = ch {
                    *w = self.ifc_measure_text(*node, text);
                }
            }
            if clamped && li + 1 == lines.len() {
                super::clamp::truncate_clamped_line_chunks(&mut chunks, avail_w, |node, text| {
                    self.ifc_measure_text(node, text)
                });
            }

            // 2. Compute line width and resolve CSS 2.2 §10.8.1 vertical alignment for all
            //    ancestor inline boxes and chunks on this line.
            let mut total_w = 0.0f32;
            let mut line_ancestors: Vec<*mut Node> = Vec::new();
            let mut box_specs: Vec<IfcBoxSpec> = Vec::new();
            let mut chunk_vspecs: Vec<IfcChunkVSpec> = Vec::with_capacity(chunks.len());

            let mut ensure_ancestors = |ancs: &[*mut Node]| -> Option<usize> {
                let mut parent_box: Option<usize> = None;
                for &anc in ancs {
                    let idx = if let Some(pos) = line_ancestors.iter().position(|&a| a == anc) {
                        pos
                    } else {
                        let (a_asc, a_desc, a_lh) = self.ifc_font_metrics(anc);
                        let (a_above, a_below) = line_extents(a_asc, a_desc, a_lh, dpr);
                        let (a_va, a_va_len) = node_vertical_align(&*anc);
                        let pos = line_ancestors.len();
                        line_ancestors.push(anc);
                        box_specs.push(IfcBoxSpec {
                            parent_box,
                            va: a_va,
                            va_len: a_va_len,
                            font: IfcFontRef {
                                font_size: (*anc).computed.inherited.font_size,
                                ascent: a_asc,
                                descent: a_desc,
                                above: a_above,
                                below: a_below,
                                line_height: a_lh,
                            },
                        });
                        pos
                    };
                    parent_box = Some(idx);
                }
                parent_box
            };

            for ch in &chunks {
                match ch {
                    LineChunk::TextRun {
                        ancestors,
                        w,
                        trailing_space_w,
                        lead_space_w,
                        edge_l,
                        edge_r,
                        asc,
                        desc,
                        lh,
                        va,
                        va_len,
                        ..
                    } => {
                        total_w += *lead_space_w + *edge_l + *w + *edge_r + *trailing_space_w;
                        let parent_box = ensure_ancestors(ancestors);
                        let (ab, bl) = line_extents(*asc, *desc, *lh, dpr);
                        chunk_vspecs.push(IfcChunkVSpec {
                            parent_box,
                            va: *va,
                            va_len: *va_len,
                            above: ab,
                            below: bl,
                            own_line_h: *lh,
                            contributes: true,
                        });
                    }
                    LineChunk::Atomic {
                        ancestors,
                        w,
                        h,
                        ml,
                        mr,
                        mt,
                        mb,
                        baseline,
                        own_lh,
                        va,
                        va_len,
                        lead_space_w,
                        edge_l,
                        edge_r,
                        ..
                    } => {
                        total_w += *lead_space_w + *edge_l + *ml + *w + *mr + *edge_r;
                        let parent_box = ensure_ancestors(ancestors);
                        let ab = *baseline;
                        let bl = *mt + *h + *mb - *baseline;
                        chunk_vspecs.push(IfcChunkVSpec {
                            parent_box,
                            va: *va,
                            va_len: *va_len,
                            above: ab,
                            below: bl,
                            own_line_h: *own_lh,
                            contributes: true,
                        });
                    }
                    LineChunk::Break { .. } => {
                        chunk_vspecs.push(IfcChunkVSpec {
                            parent_box: None,
                            va: CssVerticalAlign::Baseline,
                            va_len: Length::Auto,
                            above: 0.0,
                            below: 0.0,
                            own_line_h: 0.0,
                            contributes: false,
                        });
                    }
                }
            }
            let resolved_v =
                resolve_line_vertical(cursor_y, root_font, &box_specs, &chunk_vspecs, dpr);
            let line_h = resolved_v.line_h;
            let align_x = align_offset_x(physical_align, avail_w, total_w);
            let mut x = origin_x + align_x;
            let mut rx = origin_x + align_x + total_w;

            // 3. Place each chunk on this line (left-to-right for LTR, right-to-left for RTL).
            for (ci, ch) in chunks.iter().enumerate() {
                let chunk_baseline = resolved_v.chunk_baselines[ci];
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
                        ..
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
                        let box_y = chunk_baseline - *asc - *pad_top;
                        let box_h = content_h + *pad_top + *pad_bottom;
                        let text_above = half_leading_above(*lh - content_h, dpr);
                        let frag_y = chunk_baseline - *asc - text_above;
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
                        record_bound(
                            &mut node_bounds,
                            *node,
                            box_x,
                            box_y,
                            box_x + box_w,
                            box_y + box_h,
                        );
                        record_line_idx(&mut node_lines, *node, li_u16);
                        for &anc in ancestors {
                            let an = &*anc;
                            let anc_idx = line_ancestors.iter().position(|&a| a == anc).unwrap();
                            let anc_bl = resolved_v.box_baselines[anc_idx];
                            let a_asc = box_specs[anc_idx].font.ascent;
                            let a_desc = box_specs[anc_idx].font.descent;
                            let a_pt =
                                dim_px(an.computed.padding_top) + an.computed.border_width_top;
                            let a_pb = dim_px(an.computed.padding_bottom)
                                + an.computed.border_width_bottom;
                            let ay0 = anc_bl - a_asc - a_pt;
                            let ay1 = anc_bl + a_desc + a_pb;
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
                        let y = chunk_baseline - *baseline + *mt;
                        record_bound(&mut node_bounds, *node, ax, y, ax + *w, y + *h);
                        for &anc in ancestors {
                            let an = &*anc;
                            let anc_idx = line_ancestors.iter().position(|&a| a == anc).unwrap();
                            let anc_bl = resolved_v.box_baselines[anc_idx];
                            let a_asc = box_specs[anc_idx].font.ascent;
                            let a_desc = box_specs[anc_idx].font.descent;
                            let a_pt =
                                dim_px(an.computed.padding_top) + an.computed.border_width_top;
                            let a_pb = dim_px(an.computed.padding_bottom)
                                + an.computed.border_width_bottom;
                            let ay0 = anc_bl - a_asc - a_pt;
                            let ay1 = anc_bl + a_desc + a_pb;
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
                            chunk_baseline - *asc,
                            bx,
                            chunk_baseline + *desc,
                        );
                    }
                }
            }
            cursor_y += line_h;
        }

        // Expand non-atomic inline ancestor bounds horizontally by their own padding + border.
        for (&n, b) in &mut node_bounds {
            if !raw_frags.contains_key(&n)
                && (*n).computed.display == DISPLAY_INLINE
                && !is_text_run(&*n)
                && !crate::layout::is_inline_replaced(&*n)
            {
                let pl = dim_px((*n).computed.padding_left) + (*n).computed.border_width_left;
                let pr = dim_px((*n).computed.padding_right) + (*n).computed.border_width_right;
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
            let (nx, ny) =
                node_bounds.get(&n).map_or((0.0, 0.0), |&(x0, y0, _, _)| (x0, y0));
            for f in &mut frags {
                f.x -= nx;
                f.y -= ny;
            }
            (*n).inline_fragments = frags;
        }
        for (n, ls) in node_lines {
            (*n).inline_line_count = ls.len() as u16;
        }
        if clamped {
            let mut visited: Vec<*mut Node> = Vec::new();
            collect_ifc_subtree_nodes(para, &mut visited);
            for n in visited {
                if !node_bounds.contains_key(&n) {
                    zero_omitted_ifc_subtree(n);
                }
            }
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
