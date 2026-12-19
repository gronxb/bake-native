//! Font metric queries, text width measurement, IFC state lifecycle, and fallback
//! wrapped-whitespace collapsing for hosts without inline fragment rendering.

use bake_css::{CssVerticalAlign, Length};

use super::super::*;
use super::model::{ceil_layout_unit, round_dev};
use crate::layout::InlineRole;
use crate::node::InlineFragment;

impl Doc {
    /// Query Blink-rounded `(ascent, descent, line_height)` for `node`.
    pub(super) unsafe fn ifc_font_metrics(&self, node: *const Node) -> (f32, f32, f32) {
        let i = &(*node).computed.inherited;
        let dpr = self.dpr.max(1.0);
        let m = self.host.query_node_font_metrics(self.styled_font_metrics, node);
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
    pub(super) unsafe fn ifc_measure_text(&self, node: *const Node, text: &str) -> f32 {
        if text.is_empty() {
            return 0.0;
        }
        let i = &(*node).computed.inherited;
        let dpr = self.dpr.max(1.0);
        let families = super::super::text_measure::node_font_families(&*node);
        let fvn = crate::text_extras::inherited_font_variant_numeric(node);
        let raw_w = if let Some(sm) = self.styled_measure {
            if !families.is_empty() || fvn != 0 {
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
                    fvn,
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
    pub(super) unsafe fn ifc_space_width(&self, node: *const Node) -> f32 {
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
    pub(in crate::doc) unsafe fn clear_ifc_state(&mut self, node: *mut Node) {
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
    pub(in crate::doc) unsafe fn reset_ifc_height_overrides(&mut self, node: *mut Node) {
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

    pub(super) unsafe fn should_run_ifc(&self, para: *mut Node) -> bool {
        let p = &*para;
        if crate::layout::inline_role(p) != InlineRole::Paragraph {
            return false;
        }
        if p.computed.inherited.white_space != 0
            || (p.computed.number_of_lines == 0 && p.computed.text_overflow != 0)
        {
            return false;
        }
        let mut leaf_items = 0usize;
        let mut has_inline_text_or_box = false;
        count_ifc_leaves(p, &mut leaf_items, &mut has_inline_text_or_box);
        leaf_items >= 2 && has_inline_text_or_box
    }

    pub(super) unsafe fn collapse_wrapped_paragraph_leading_ws(
        &mut self,
        node: *mut Node,
        changed: &mut bool,
    ) {
        if node.is_null() || (*node).removed || (*node).computed.display == DISPLAY_NONE {
            return;
        }
        if !(*node).is_root
            && (*node).computed.inherited.direction == 0
            && self.should_run_ifc(node)
        {
            let p = &*node;
            let p_frame = self.layout.frame(p.layout_id);
            let pad_l = match p.computed.padding_left {
                Dim::Point(v) => v,
                _ => 0.0,
            };
            let pad_r = match p.computed.padding_right {
                Dim::Point(v) => v,
                _ => 0.0,
            };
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
                        if trimmed.len() < raw.len() && (!trimmed.is_empty() || prev_was_br) {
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
}

unsafe fn count_ifc_leaves(container: &Node, leaf_items: &mut usize, has_inline: &mut bool) {
    for &c in &container.children {
        if c.is_null() || (*c).removed || (*c).computed.display == DISPLAY_NONE {
            continue;
        }
        if matches!((*c).computed.position, POSITION_ABSOLUTE | POSITION_FIXED) {
            continue;
        }
        let cn = &*c;
        let non_atomic_inline = is_text_run(cn)
            || (cn.computed.display == DISPLAY_INLINE && !crate::layout::is_inline_replaced(cn));
        if non_atomic_inline {
            *has_inline = true;
            let has_in_flow_kids = cn.children.iter().any(|&k| {
                !k.is_null()
                    && !(*k).removed
                    && (*k).computed.display != DISPLAY_NONE
                    && !matches!((*k).computed.position, POSITION_ABSOLUTE | POSITION_FIXED)
            });
            if has_in_flow_kids {
                count_ifc_leaves(cn, leaf_items, has_inline);
            } else {
                *leaf_items += 1;
            }
        } else {
            *leaf_items += 1;
        }
    }
}

#[inline]
pub(super) fn node_vertical_align(n: &Node) -> (CssVerticalAlign, Length) {
    n.css_computed
        .as_deref()
        .map_or((CssVerticalAlign::Baseline, Length::Auto), |c| {
            (c.vertical_align, c.vertical_align_length)
        })
}

pub(super) unsafe fn subtree_has_non_empty_text(node: *const Node) -> bool {
    let n = &*node;
    if n.removed || n.computed.display == DISPLAY_NONE {
        return false;
    }
    if n.text.as_deref().is_some_and(|t| !t.trim().is_empty()) {
        return true;
    }
    n.children.iter().any(|&c| {
        !c.is_null()
            && !matches!((*c).computed.position, POSITION_ABSOLUTE | POSITION_FIXED)
            && subtree_has_non_empty_text(c)
    })
}

pub(super) unsafe fn collect_ifc_subtree_nodes(container: *mut Node, out: &mut Vec<*mut Node>) {
    let len = (*container).children.len();
    for i in 0..len {
        let c = *(*container).children.as_ptr().add(i);
        if c.is_null() || (*c).removed || (*c).computed.display == DISPLAY_NONE {
            continue;
        }
        if matches!((*c).computed.position, POSITION_ABSOLUTE | POSITION_FIXED) {
            continue;
        }
        out.push(c);
        let cn = &*c;
        if (is_text_run(cn)
            || (cn.computed.display == DISPLAY_INLINE && !crate::layout::is_inline_replaced(cn)))
            && !cn.children.is_empty()
        {
            collect_ifc_subtree_nodes(c, out);
        }
    }
}

pub(super) unsafe fn zero_omitted_ifc_subtree(
    node: *mut Node,
    placed: &std::collections::HashMap<*mut Node, (f32, f32, f32, f32)>,
) {
    if node.is_null() || (*node).removed || placed.contains_key(&node) {
        return;
    }
    (*node).ifc_frame = Some(Frame { x: 0.0, y: 0.0, w: 0.0, h: 0.0 });
    (*node).inline_line_count = 0;
    if (*node).effective_view_kind() == VIEW_KIND_TEXT {
        (*node).inline_fragments = vec![InlineFragment {
            text: String::new(),
            x: 0.0,
            y: 0.0,
            w: 0.0,
            h: 0.0,
            insets: [0.0; 4],
            line_idx: 0,
        }];
    }
    let len = (*node).children.len();
    for i in 0..len {
        let c = *(*node).children.as_ptr().add(i);
        if !c.is_null()
            && !(*c).removed
            && (*c).computed.display != DISPLAY_NONE
            && !matches!((*c).computed.position, POSITION_ABSOLUTE | POSITION_FIXED)
        {
            zero_omitted_ifc_subtree(c, placed);
        }
    }
}
