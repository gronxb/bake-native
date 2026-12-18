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
fn is_uncontrolled_atomic_inline(n: &Node) -> bool {
    (crate::layout::is_inline_replaced(n)
        || matches!(n.computed.display, DISPLAY_INLINE_FLEX | DISPLAY_INLINE_BLOCK))
        && n.control.is_none()
}

#[inline]
fn has_default_baseline_vertical_align(n: &Node) -> bool {
    n.css_computed
        .as_deref()
        .is_none_or(|cs| cs.vertical_align == bake_css::CssVerticalAlign::Baseline)
}

impl Doc {
    /// Applies line-box strut overhang to `computed_for_layout` before syncing to Taffy:
    /// - For `InlineRole::Paragraph` containers, applies both top (`above`) and bottom (`below`)
    ///   strut room.
    /// - For mixed block containers (`InlineRole::None`, `height: auto`) ending with an anonymous
    ///   line box of baseline-aligned atomic inline children (e.g. a trailing `inline-flex` badge
    ///   after a block heading), applies the trailing strut descent overhang (`below`) to
    ///   `padding_bottom` so Taffy's block margin-collapsing does not strip the anonymous line box
    ///   height.
    pub(super) unsafe fn apply_strut_room(
        &self,
        node: *mut Node,
        computed_for_layout: &mut StyleComputed,
    ) {
        if (*node).is_root || (*node).computed.display == DISPLAY_INLINE {
            return;
        }
        if crate::layout::inline_role(node) == crate::layout::InlineRole::Paragraph {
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
        let strut_up = sm.baseline_in(sl, self.dpr);
        let strut_down = sl - strut_up;
        let (mut up, mut down) = (f32::NEG_INFINITY, f32::NEG_INFINITY);
        for &c in &(*node).children {
            let cn = &*c;
            if !is_in_flow_child(cn) {
                continue;
            }
            let (b, height) = self.inline_item_baseline_and_height(c)?;
            up = up.max(b);
            down = down.max(height - b);
        }
        if !up.is_finite() {
            return None;
        }
        Some(strut_overhang(strut_up, strut_down, up, down))
    }

    /// Strut descent overhang below a trailing anonymous line box of atomic inline children inside
    /// a mixed block container (`display: block | inline-block`, `height: auto`).
    unsafe fn mixed_block_trailing_strut_below(&self, node: *mut Node) -> f32 {
        let n = &*node;
        if !matches!(n.computed.display, DISPLAY_BLOCK | DISPLAY_INLINE_BLOCK)
            || n.effective_view_kind() != VIEW_KIND_VIEW
            || n.computed.height != Dim::Auto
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
        for &c in n.children.iter().rev() {
            if c.is_null() {
                continue;
            }
            let cn = &*c;
            if !is_in_flow_child(cn) {
                continue;
            }
            if is_uncontrolled_atomic_inline(cn) {
                if !has_default_baseline_vertical_align(cn) {
                    return 0.0;
                }
                let Some((b, height)) = self.inline_item_baseline_and_height(c) else {
                    return 0.0;
                };
                down = down.max(height - b);
                found_atomic = true;
                continue;
            }
            // If a non-atomic inline sibling precedes the trailing atomic inline on the same
            // anonymous line, do not synthesize a separate atomic-only strut overhang.
            if crate::layout::is_inline_text(c) || cn.computed.display == DISPLAY_INLINE {
                return 0.0;
            }
            break;
        }
        if !found_atomic || !down.is_finite() {
            return 0.0;
        }
        (strut_down - down).max(0.0)
    }

    /// Estimates `(baseline_from_top, box_height)` of an inline-level child `c` for line-box
    /// strut calculation, following CSS 2.2 §10.8.1 and CSS Flexbox §8.5.
    unsafe fn inline_item_baseline_and_height(&self, c: *const Node) -> Option<(f32, f32)> {
        let cn = &*c;
        let (m, l) = self.line_font(c)?;
        let mut b = m.baseline_in(l, self.dpr);
        let mut height = l;
        if is_uncontrolled_atomic_inline(cn) {
            let s = &cn.computed;
            let top = dim_px_or_zero(s.padding_top) + s.border_width_top;
            let edges = top + dim_px_or_zero(s.padding_bottom) + s.border_width_bottom;
            if crate::layout::is_inline_replaced(cn) || !subtree_has_text(c) {
                // CSS 2.2 §10.8.1: inline replaced elements and empty atomic inlines
                // without in-flow line boxes use their bottom edge as their baseline.
                height = atomic_box_height_no_text(cn);
                b = height;
            } else {
                height = match s.height {
                    Dim::Point(h) if s.box_sizing == 0 => h + edges,
                    Dim::Point(h) => h.max(edges),
                    _ => {
                        let inner_h = if s.display == DISPLAY_INLINE_FLEX
                            && matches!(s.flex_direction, 0 | 2)
                        {
                            l.max(self.max_flex_item_height(cn))
                        } else {
                            l
                        };
                        inner_h + edges
                    }
                };
                let inner_h = (height - edges).max(0.0);
                if s.display == DISPLAY_INLINE_FLEX && matches!(s.flex_direction, 0 | 2) {
                    if let Some(flex_b) =
                        self.row_inline_flex_baseline(cn, s, top, inner_h, (m, l))
                    {
                        b = flex_b;
                    } else {
                        b = top + b + crate::layout::flex_text_offset(s, 0.0, inner_h - l).1;
                    }
                } else {
                    b += top;
                    if s.display == DISPLAY_INLINE_FLEX {
                        b += crate::layout::flex_text_offset(s, 0.0, inner_h - l).1;
                    }
                }
            }
        }
        Some((b, height))
    }

    /// CSS Flexbox §8.5 first baseline for a row `inline-flex` container with element flex items:
    /// uses the first in-flow item participating in baseline alignment, or else the first in-flow
    /// flex item in flex-order. Returns `None` when the container has no in-flow child elements
    /// (direct-text anonymous flex item).
    unsafe fn row_inline_flex_baseline(
        &self,
        cn: &Node,
        s: &StyleComputed,
        top: f32,
        inner_h: f32,
        container_font: (HostFontMetrics, f32),
    ) -> Option<f32> {
        let mut baseline_item: Option<*mut Node> = None;
        let mut first_item: Option<(*mut Node, i32)> = None;
        for &child in &cn.children {
            if child.is_null() || !is_in_flow_child(&*child) {
                continue;
            }
            let cs = &(*child).computed;
            let participates = cs.align_self == 5 || (cs.align_self == 0 && s.align_items == 4);
            if participates {
                if baseline_item.map_or(true, |prev| cs.order < (*prev).computed.order) {
                    baseline_item = Some(child);
                }
            }
            if first_item.map_or(true, |(_, ord)| cs.order < ord) {
                first_item = Some((child, cs.order));
            }
        }
        let item = baseline_item.or_else(|| first_item.map(|(ptr, _)| ptr))?;
        let item_n = &*item;
        let item_s = &item_n.computed;
        let item_mt = dim_px_or_zero(item_s.margin_top);
        let item_mb = dim_px_or_zero(item_s.margin_bottom);
        if !subtree_has_text(item) {
            let item_h = atomic_box_height_no_text(item_n);
            let offset =
                flex_cross_item_offset(s.align_items, item_s.align_self, inner_h - (item_h + item_mt + item_mb));
            Some(top + offset + item_mt + item_h)
        } else {
            let (im, il) = self.line_font(item).unwrap_or(container_font);
            let item_top = dim_px_or_zero(item_s.padding_top) + item_s.border_width_top;
            let item_edges =
                item_top + dim_px_or_zero(item_s.padding_bottom) + item_s.border_width_bottom;
            let item_h = match item_s.height {
                Dim::Point(h) if item_s.box_sizing == 0 => h + item_edges,
                Dim::Point(h) => h.max(item_edges),
                _ => il + item_edges,
            };
            let offset =
                flex_cross_item_offset(s.align_items, item_s.align_self, inner_h - (item_h + item_mt + item_mb));
            Some(top + offset + item_mt + item_top + im.baseline_in(il, self.dpr))
        }
    }

    unsafe fn max_flex_item_height(&self, n: &Node) -> f32 {
        let mut max_h = 0.0f32;
        for &c in &n.children {
            if c.is_null() || !is_in_flow_child(&*c) {
                continue;
            }
            let cn = &*c;
            let cs = &cn.computed;
            let mt = dim_px_or_zero(cs.margin_top);
            let mb = dim_px_or_zero(cs.margin_bottom);
            let h = if !subtree_has_text(c) {
                atomic_box_height_no_text(cn)
            } else {
                let edges = dim_px_or_zero(cs.padding_top)
                    + cs.border_width_top
                    + dim_px_or_zero(cs.padding_bottom)
                    + cs.border_width_bottom;
                match cs.height {
                    Dim::Point(v) if cs.box_sizing == 0 => v + edges,
                    Dim::Point(v) => v.max(edges),
                    _ => self.line_font(c).map_or(0.0, |(_, l)| l) + edges,
                }
            };
            max_h = max_h.max(mt + h + mb);
        }
        max_h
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
    match s.height {
        Dim::Point(h) if s.box_sizing == 0 => h + edges,
        Dim::Point(h) => h.max(edges),
        _ => {
            let intrinsic = n
                .image_natural_size
                .or_else(|| n.custom.as_ref().and_then(|c| c.intrinsic_size))
                .map(|(_, ih)| ih)
                .or_else(|| (n.kind == Tag::Video).then_some(150.0))
                .unwrap_or_else(|| max_non_text_child_height(n));
            intrinsic + edges
        }
    }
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
