//! CSS 2.2 §10.8.1 line-box strut room and CSS Flexbox §8.5 atomic inline-flex baseline
//! computation for inline paragraphs and mixed block containers.

use super::*;
use crate::tags::VIEW_KIND_VIEW;

/// Extra vertical room `(above, below)` that a block container's strut adds beyond the
/// combined ascent (`items_up`) and descent (`items_down`) of its inline items on a line.
#[inline]
pub(crate) fn strut_overhang(
    strut_up: f32,
    strut_down: f32,
    items_up: f32,
    items_down: f32,
) -> (f32, f32) {
    ((strut_up - items_up).max(0.0), (strut_down - items_down).max(0.0))
}

/// Cross-axis offset of a row flex item inside a flex container's content box.
/// Matches `StyleComputed` encoding (`align_items`: 2=end, 3=center; `align_self`: 0=auto,
/// 3=end, 4=center).
#[inline]
pub(crate) fn flex_cross_item_offset(
    container_align_items: u8,
    item_align_self: u8,
    free_cross: f32,
) -> f32 {
    if item_align_self == 4 || (item_align_self == 0 && container_align_items == 3) {
        free_cross / 2.0
    } else if item_align_self == 3 || (item_align_self == 0 && container_align_items == 2) {
        free_cross
    } else {
        0.0
    }
}

/// Adds a positive pixel delta to a `Dim` padding length while preserving percentages and `calc()`.
#[inline]
pub(crate) fn add_dim_px(d: Dim, extra: f32) -> Dim {
    match d {
        Dim::Point(v) => Dim::Point(v + extra),
        Dim::Percent(p) => Dim::Calc(extra, p),
        Dim::Calc(v, p) => Dim::Calc(v + extra, p),
        Dim::Math(id) => Dim::Math(id.add_px(f64::from(extra))),
        Dim::Auto => Dim::Point(extra),
    }
}

#[inline]
fn dim_px_or_zero(d: Dim) -> f32 {
    if let Dim::Point(v) = d { v } else { 0.0 }
}

#[inline]
fn is_in_flow_child(n: &Node) -> bool {
    !n.removed
        && n.computed.display != DISPLAY_NONE
        && !matches!(n.computed.position, POSITION_ABSOLUTE | POSITION_FIXED)
}

#[inline]
fn has_in_flow_children(n: &Node) -> bool {
    n.children.iter().any(|&c| !c.is_null() && unsafe { is_in_flow_child(&*c) })
}

#[inline]
fn is_uncontrolled_atomic_inline(n: &Node) -> bool {
    (crate::layout::is_inline_replaced(n)
        || matches!(n.computed.display, DISPLAY_INLINE_FLEX | DISPLAY_INLINE_BLOCK))
        && n.control.is_none()
}

#[inline]
fn is_trailing_non_control_atomic_inline(n: &Node) -> bool {
    is_uncontrolled_atomic_inline(n) && n.kind != Tag::Button
}

#[inline]
fn has_default_baseline_vertical_align(n: &Node) -> bool {
    n.css_computed
        .as_deref()
        .is_none_or(|cs| cs.vertical_align == bake_css::CssVerticalAlign::Baseline)
}

#[inline]
fn is_overflow_clipped(s: &StyleComputed) -> bool {
    s.overflow_x != 0 || s.overflow_y != 0
}

#[inline]
fn resolve_explicit_border_height(s: &StyleComputed, edges: f32) -> Option<f32> {
    match s.height {
        Dim::Point(h) if s.box_sizing == 0 => Some(h + edges),
        Dim::Point(h) => Some(h.max(edges)),
        _ => None,
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// Applies line-box strut overhang to `computed_for_layout` before syncing to Taffy:
    /// - For `InlineRole::Paragraph` containers, applies both top (`above`) and bottom (`below`)
    ///   strut room.
    /// - For mixed block containers (`InlineRole::None`, `height: auto`, unclipped) ending with
    ///   an anonymous line box of baseline-aligned atomic inline children (e.g. a trailing
    ///   `inline-flex` badge after a block heading), applies the trailing strut descent overhang
    ///   (`below`) to `padding_bottom` so Taffy's block margin-collapsing does not strip the
    ///   anonymous line box height.
    pub(super) unsafe fn apply_strut_room(
        &self,
        node: *mut Node,
        computed_for_layout: &mut StyleComputed,
    ) {
        if (*node).is_root || (*node).computed.display == DISPLAY_INLINE {
            return;
        }
        if crate::layout::inline_role(node) == crate::layout::InlineRole::Paragraph {
            if (*node).computed.height == Dim::Auto {
                if let Some((above, below)) = self.strut_room(node) {
                    if above > 0.0 {
                        computed_for_layout.padding_top =
                            add_dim_px(computed_for_layout.padding_top, above);
                    }
                    if below > 0.0 {
                        computed_for_layout.padding_bottom =
                            add_dim_px(computed_for_layout.padding_bottom, below);
                    }
                }
            }
            return;
        }
        let below = self.mixed_block_trailing_strut_below(node);
        if below > 0.0 {
            computed_for_layout.padding_bottom =
                add_dim_px(computed_for_layout.padding_bottom, below);
        }
    }

    /// How far a paragraph's strut reaches above and below its inline boxes on the first line:
    /// `(room above the boxes' highest baseline, room below their lowest descent)`, each at least
    /// 0. None without font metrics. Each inline box is taken as one line of its own font and
    /// line-height (its vertical padding and border take no room in the line).
    pub(super) unsafe fn strut_room(&self, node: *mut Node) -> Option<(f32, f32)> {
        let (sm, sl) = self.line_font(node)?;
        let parent_fs = (*node).computed.inherited.font_size;
        let strut_up = sm.baseline_in(sl, self.dpr);
        let strut_down = sl - strut_up;
        let (mut up, mut down) = (f32::NEG_INFINITY, f32::NEG_INFINITY);
        for &c in &(*node).children {
            if c.is_null() {
                continue;
            }
            let cn = &*c;
            if !is_in_flow_child(cn) {
                continue;
            }
            let (va, va_len) = cn
                .css_computed
                .as_deref()
                .map_or((bake_css::CssVerticalAlign::Baseline, bake_css::Length::Auto), |cs| {
                    (cs.vertical_align, cs.vertical_align_length)
                });
            if matches!(va, bake_css::CssVerticalAlign::Top | bake_css::CssVerticalAlign::Bottom) {
                continue;
            }
            let (base_up, base_down) = self.inline_item_line_extents(c)?;
            let (item_up, item_down) = if va == bake_css::CssVerticalAlign::Baseline {
                (base_up, base_down)
            } else if is_uncontrolled_atomic_inline(cn) {
                let mt = dim_px_or_zero(cn.computed.margin_top);
                let mb = dim_px_or_zero(cn.computed.margin_bottom);
                let total_h = base_up + base_down;
                let box_h = (total_h - mt - mb).max(0.0);
                let own_lh = self.line_font(c).map_or(cn.computed.inherited.line_height, |(_, l)| l);
                let shifted_border = crate::layout::vertical_align::vertical_align_baseline_shift(
                    va,
                    va_len,
                    base_up - mt,
                    box_h,
                    mt,
                    mb,
                    own_lh,
                    parent_fs,
                    Some((sm.ascent, sm.descent)),
                    self.dpr,
                );
                let shifted_up = shifted_border + mt;
                (shifted_up, total_h - shifted_up)
            } else {
                // Non-atomic `display: inline` child: vertical margins do not apply (CSS 2.2 §8.3).
                let own_lh = self.line_font(c).map_or(cn.computed.inherited.line_height, |(_, l)| l);
                let delta = crate::layout::vertical_align::vertical_align_delta(
                    va,
                    va_len,
                    base_up,
                    base_down,
                    own_lh,
                    parent_fs,
                    (sm.ascent, sm.descent),
                    self.dpr,
                );
                (base_up - delta, base_down + delta)
            };
            up = up.max(item_up);
            down = down.max(item_down);
        }
        if !up.is_finite() {
            return None;
        }
        Some(strut_overhang(strut_up, strut_down, up, down))
    }

    /// Strut descent overhang below a trailing anonymous line box of atomic inline children inside
    /// a mixed block container (`display: block | inline-block`, `height: auto`, `max-height: none`,
    /// `overflow: visible`).
    unsafe fn mixed_block_trailing_strut_below(&self, node: *mut Node) -> f32 {
        let n = &*node;
        if !matches!(n.computed.display, DISPLAY_BLOCK | DISPLAY_INLINE_BLOCK)
            || n.effective_view_kind() != VIEW_KIND_VIEW
            || n.computed.height != Dim::Auto
            || n.computed.max_height != Dim::Auto
            || is_overflow_clipped(&n.computed)
        {
            return 0.0;
        }
        let Some((sm, sl)) = self.line_font(node) else {
            return 0.0;
        };
        let strut_up = sm.baseline_in(sl, self.dpr);
        let strut_down = sl - strut_up;
        let mut down = f32::NEG_INFINITY;
        let mut found_atomic = false;
        let mut found_preceding_block = false;
        for &c in n.children.iter().rev() {
            if c.is_null() {
                continue;
            }
            let cn = &*c;
            if !is_in_flow_child(cn) {
                continue;
            }
            if is_trailing_non_control_atomic_inline(cn) {
                if !has_default_baseline_vertical_align(cn) {
                    return 0.0;
                }
                let Some((_, item_down)) = self.inline_item_line_extents(c) else {
                    return 0.0;
                };
                down = down.max(item_down);
                found_atomic = true;
                continue;
            }
            // Bail out on any controlled or non-atomic inline-level sibling on the same anonymous
            // line (`<button>`, `<input>`, `<select>`, `inline-grid`, `<span>`, text runs). Note
            // `css_bridge` maps UA `inline-block` `<button>` to `DISPLAY_FLEX` and `inline-grid`
            // to `DISPLAY_GRID`, so check `css_computed.display` as well.
            if crate::layout::is_inline_text(c)
                || matches!(
                    cn.computed.display,
                    DISPLAY_INLINE | DISPLAY_INLINE_BLOCK | DISPLAY_INLINE_FLEX
                )
                || cn.css_computed.as_deref().is_some_and(|cs| {
                    matches!(
                        cs.display,
                        bake_css::CssDisplay::Inline
                            | bake_css::CssDisplay::InlineBlock
                            | bake_css::CssDisplay::InlineFlex
                            | bake_css::CssDisplay::InlineGrid
                    )
                })
            {
                return 0.0;
            }
            found_preceding_block = true;
            break;
        }
        if !found_atomic || !found_preceding_block || !down.is_finite() {
            return 0.0;
        }
        (strut_down - down).max(0.0)
    }

    /// Estimates `(above_baseline, below_baseline)` line-box extents of an inline-level child `c`
    /// for strut calculation, following CSS 2.2 §10.8.1 and CSS Flexbox §8.5.
    unsafe fn inline_item_line_extents(&self, c: *const Node) -> Option<(f32, f32)> {
        let cn = &*c;
        if cn.control.is_some() {
            return None;
        }
        let (m, l) = self.line_font(c)?;
        if !is_uncontrolled_atomic_inline(cn) {
            let b = m.baseline_in(l, self.dpr);
            return Some((b, l - b));
        }

        let s = &cn.computed;
        let mt = dim_px_or_zero(s.margin_top);
        let mb = dim_px_or_zero(s.margin_bottom);
        let top = dim_px_or_zero(s.padding_top) + s.border_width_top;
        let edges = top + dim_px_or_zero(s.padding_bottom) + s.border_width_bottom;

        // CSS 2.2 §10.8.1: inline replaced elements, empty atomic inlines without in-flow line
        // boxes, and `inline-block` boxes with `overflow != visible` use their bottom margin edge
        // as their baseline (`above = mt + height + mb`, `below = 0`).
        let bottom_margin_baseline = crate::layout::is_inline_replaced(cn)
            || !subtree_has_text(c)
            || (s.display == DISPLAY_INLINE_BLOCK && is_overflow_clipped(s));
        if bottom_margin_baseline {
            let height = if crate::layout::is_inline_replaced(cn) || !subtree_has_text(c) {
                atomic_box_height_no_text(cn)
            } else {
                resolve_explicit_border_height(s, edges).unwrap_or(l + edges)
            };
            return Some((mt + height + mb, 0.0));
        }

        if s.display == DISPLAY_INLINE_FLEX {
            if matches!(s.flex_direction, 0 | 2) {
                if has_in_flow_children(cn) {
                    let (auto_inner_h, baseline_from_content_top) =
                        self.row_inline_flex_content_metrics(cn, s, (m, l), resolve_explicit_border_height(s, edges).map(|h| (h - edges).max(0.0)))?;
                    let height = resolve_explicit_border_height(s, edges).unwrap_or(auto_inner_h + edges);
                    let b = top + baseline_from_content_top;
                    return Some((mt + b, (height - b) + mb));
                }
                let height = resolve_explicit_border_height(s, edges).unwrap_or(l + edges);
                let inner_h = (height - edges).max(0.0);
                let b = top + m.baseline_in(l, self.dpr) + crate::layout::flex_text_offset(s, 0.0, inner_h - l).1;
                return Some((mt + b, (height - b) + mb));
            }
            // Column `inline-flex`: single direct-text item uses its own line box; multi-child
            // column flex containers have stacked cross-axis heights that depend on wrapping/gap,
            // so bail cleanly instead of synthesizing overhang from a single line height.
            if has_in_flow_children(cn) {
                return None;
            }
            let height = resolve_explicit_border_height(s, edges).unwrap_or(l + edges);
            let inner_h = (height - edges).max(0.0);
            let b = top + m.baseline_in(l, self.dpr) + crate::layout::flex_text_offset(s, 0.0, inner_h - l).1;
            return Some((mt + b, (height - b) + mb));
        }

        // `DISPLAY_INLINE_BLOCK` with visible overflow and text content.
        let height = resolve_explicit_border_height(s, edges).unwrap_or(l + edges);
        let b = top + m.baseline_in(l, self.dpr);
        Some((mt + b, (height - b) + mb))
    }

    /// Computes `(auto_inner_height, baseline_from_content_top)` for a row `inline-flex` container
    /// with in-flow child elements per CSS Flexbox §8.5:
    /// - If any flex items participate in baseline alignment (`align-items: baseline` or
    ///   `align-self: baseline`), returns their shared alignment baseline
    ///   (`max(item_mt + item_baseline)`).
    /// - Otherwise returns the alignment baseline of the first in-flow flex item in flex order,
    ///   shifted by cross-axis alignment inside `known_inner_h.unwrap_or(auto_inner_h)`.
    unsafe fn row_inline_flex_content_metrics(
        &self,
        cn: &Node,
        s: &StyleComputed,
        container_font: (HostFontMetrics, f32),
        known_inner_h: Option<f32>,
    ) -> Option<(f32, f32)> {
        let mut max_item_outer_h = 0.0f32;
        let mut shared_baseline = f32::NEG_INFINITY;
        let mut baseline_max_below = f32::NEG_INFINITY;
        let mut first_item: Option<(i32, u8, f32, f32, f32, f32)> = None;

        for &child in &cn.children {
            if child.is_null() || !is_in_flow_child(&*child) {
                continue;
            }
            let cs = &(*child).computed;
            let (item_mt, item_h, item_mb, item_b) =
                self.row_flex_item_metrics(child, container_font);
            max_item_outer_h = max_item_outer_h.max(item_mt + item_h + item_mb);

            let participates = cs.align_self == 5 || (cs.align_self == 0 && s.align_items == 4);
            if participates {
                shared_baseline = shared_baseline.max(item_mt + item_b);
                baseline_max_below = baseline_max_below.max((item_h + item_mb - item_b).max(0.0));
            }
            if first_item.map_or(true, |(ord, ..)| cs.order < ord) {
                first_item = Some((cs.order, cs.align_self, item_mt, item_h, item_mb, item_b));
            }
        }

        let (_, item_align_self, item_mt, item_h, item_mb, item_b) = first_item?;
        let baseline_group_h = if shared_baseline.is_finite() {
            shared_baseline + baseline_max_below
        } else {
            0.0
        };
        let auto_inner_h = max_item_outer_h.max(baseline_group_h);

        let baseline_from_content_top = if shared_baseline.is_finite() {
            shared_baseline
        } else {
            let inner_h = known_inner_h.unwrap_or(auto_inner_h);
            let offset = flex_cross_item_offset(
                s.align_items,
                item_align_self,
                inner_h - (item_h + item_mt + item_mb),
            );
            offset + item_mt + item_b
        };
        Some((auto_inner_h, baseline_from_content_top))
    }

    /// Returns `(margin_top, border_box_height, margin_bottom, baseline_from_border_top)` for a
    /// single in-flow row flex item. Non-text or overflow-clipped items synthesize their baseline
    /// at their bottom margin edge (`border_box_height + margin_bottom`).
    unsafe fn row_flex_item_metrics(
        &self,
        item: *const Node,
        container_font: (HostFontMetrics, f32),
    ) -> (f32, f32, f32, f32) {
        let item_n = &*item;
        let item_s = &item_n.computed;
        let item_mt = dim_px_or_zero(item_s.margin_top);
        let item_mb = dim_px_or_zero(item_s.margin_bottom);
        if !subtree_has_text(item) {
            let item_h = atomic_box_height_no_text(item_n);
            return (item_mt, item_h, item_mb, item_h + item_mb);
        }
        let (im, il) = self.line_font(item).unwrap_or(container_font);
        let item_top = dim_px_or_zero(item_s.padding_top) + item_s.border_width_top;
        let item_edges =
            item_top + dim_px_or_zero(item_s.padding_bottom) + item_s.border_width_bottom;
        let item_h = resolve_explicit_border_height(item_s, item_edges).unwrap_or(il + item_edges);
        if is_overflow_clipped(item_s) {
            return (item_mt, item_h, item_mb, item_h + item_mb);
        }
        (item_mt, item_h, item_mb, item_top + im.baseline_in(il, self.dpr))
    }
}

unsafe fn subtree_has_text(node: *const Node) -> bool {
    let n = &*node;
    if n.removed || n.computed.display == DISPLAY_NONE {
        return false;
    }
    if n.text.as_deref().is_some_and(|t| !t.is_empty()) {
        return true;
    }
    n.children.iter().any(|&c| {
        !c.is_null()
            && !matches!((*c).computed.position, POSITION_ABSOLUTE | POSITION_FIXED)
            && subtree_has_text(c)
    })
}

unsafe fn atomic_box_height_no_text(n: &Node) -> f32 {
    let s = &n.computed;
    let edges = dim_px_or_zero(s.padding_top)
        + s.border_width_top
        + dim_px_or_zero(s.padding_bottom)
        + s.border_width_bottom;
    resolve_explicit_border_height(s, edges).unwrap_or_else(|| {
        let intrinsic = n
            .image_natural_size
            .or_else(|| n.custom.as_ref().and_then(|c| c.intrinsic_size))
            .map(|(_, ih)| ih)
            .or_else(|| (n.kind == Tag::Video).then_some(150.0))
            .unwrap_or_else(|| max_non_text_child_height(n));
        intrinsic + edges
    })
}

unsafe fn max_non_text_child_height(n: &Node) -> f32 {
    n.children
        .iter()
        .filter(|&&c| !c.is_null() && is_in_flow_child(&*c) && !subtree_has_text(c))
        .map(|&c| atomic_box_height_no_text(&*c))
        .fold(0.0f32, f32::max)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strut_overhang_clamps_negative_differences_to_zero() {
        assert_eq!(strut_overhang(14.0, 4.0, 19.0, 3.0), (0.0, 1.0));
        assert_eq!(strut_overhang(14.0, 6.0, 16.0, 6.0), (0.0, 0.0));
        assert_eq!(strut_overhang(19.0, 5.0, 14.0, 5.0), (5.0, 0.0));
    }

    #[test]
    fn flex_cross_item_offset_respects_align_self_override() {
        // Container align-items: center (3), item align-self: auto (0) -> half free space
        assert_eq!(flex_cross_item_offset(3, 0, 2.0), 1.0);
        // Container align-items: flex-end (2), item align-self: auto (0) -> full free space
        assert_eq!(flex_cross_item_offset(2, 0, 6.0), 6.0);
        // Item align-self: flex-start (2) overrides container center (3)
        assert_eq!(flex_cross_item_offset(3, 2, 10.0), 0.0);
        // Item align-self: center (4) overrides container flex-start (1)
        assert_eq!(flex_cross_item_offset(1, 4, 10.0), 5.0);
        // Item align-self: flex-end (3) overrides container stretch (0)
        assert_eq!(flex_cross_item_offset(0, 3, 10.0), 10.0);
    }

    #[test]
    fn add_dim_px_preserves_dim_variants() {
        assert_eq!(add_dim_px(Dim::Auto, 2.0), Dim::Point(2.0));
        assert_eq!(add_dim_px(Dim::Point(4.0), 1.5), Dim::Point(5.5));
        assert_eq!(add_dim_px(Dim::Percent(10.0), 1.0), Dim::Calc(1.0, 10.0));
        assert_eq!(add_dim_px(Dim::Calc(2.0, 10.0), 3.0), Dim::Calc(5.0, 10.0));
    }
}
