//! CSS `list-style-type` counter formatting and outside list marker synthesis (`GeneratedKind::Marker`).

use std::sync::Arc;

use bake_css::{
    ComputedStyle as CssComputed, CssDisplay, CssPointerEvents, CssPosition, CssUserSelect,
    CssWhiteSpace,
};

use crate::layout::LayoutEngine;
use crate::node::{GeneratedKind, Node};
use crate::tags::Tag;

/// Formats a CSS Lists 3 / Counter Styles 3 marker string for `list_style_type` and 1-based `index`.
/// Returns `None` for `"none"` or any unsupported counter style.
pub fn format_list_marker(list_style_type: &str, index: i32) -> Option<String> {
    match list_style_type {
        "none" => None,
        "disc" => Some("\u{2022}".to_owned()),
        "circle" => Some("\u{25E6}".to_owned()),
        "square" => Some("\u{25AA}".to_owned()),
        "decimal" => Some(format!("{index}.")),
        "decimal-leading-zero" => {
            if (0..=9).contains(&index) {
                Some(format!("0{index}."))
            } else if (-9..=-1).contains(&index) {
                Some(format!("-0{}.", index.abs()))
            } else {
                Some(format!("{index}."))
            }
        }
        "lower-alpha" | "lower-latin" => Some(format!("{}.", format_alpha(index, false))),
        "upper-alpha" | "upper-latin" => Some(format!("{}.", format_alpha(index, true))),
        "lower-roman" => Some(format!("{}.", format_roman(index, false))),
        "upper-roman" => Some(format!("{}.", format_roman(index, true))),
        _ => None,
    }
}

/// Bijective base-26 alphabetic counter (CSS Counter Styles 3 §3.1.4). Falls back to decimal for <= 0.
fn format_alpha(n: i32, upper: bool) -> String {
    if n <= 0 {
        return n.to_string();
    }
    let base = if upper { b'A' } else { b'a' };
    let mut val = n as u32;
    let mut chars = Vec::new();
    while val > 0 {
        val -= 1;
        chars.push((base + (val % 26) as u8) as char);
        val /= 26;
    }
    chars.reverse();
    chars.into_iter().collect()
}

/// Additive Roman numerals for `1..=3999` (CSS Counter Styles 3 §6.1). Falls back to decimal outside range.
fn format_roman(n: i32, upper: bool) -> String {
    if !(1..=3999).contains(&n) {
        return n.to_string();
    }
    const TABLE: &[(i32, &str)] = &[
        (1000, "M"),
        (900, "CM"),
        (500, "D"),
        (400, "CD"),
        (100, "C"),
        (90, "XC"),
        (50, "L"),
        (40, "XL"),
        (10, "X"),
        (9, "IX"),
        (5, "V"),
        (4, "IV"),
        (1, "I"),
    ];
    let mut rem = n;
    let mut out = String::new();
    for &(v, sym) in TABLE {
        while rem >= v {
            out.push_str(sym);
            rem -= v;
        }
    }
    if !upper {
        out.make_ascii_lowercase();
    }
    out
}

/// Computes the 1-based ordinal value of a `display: list-item` node within its parent list,
/// honoring `<ol start="...">`, `<ol reversed>`, and `<li value="...">` per HTML §4.4.5.
///
/// # Safety
/// `li` and its parent/sibling nodes must be valid pointers.
pub unsafe fn compute_list_item_ordinal(li: *const Node) -> i32 {
    if li.is_null() {
        return 1;
    }
    let parent = (*li).parent;
    if parent.is_null() {
        return parse_int_attr(&*li, "value").unwrap_or(1);
    }
    let p = &*parent;
    let is_ol = p.kind == Tag::Ol;
    let reversed = is_ol && p.get_attr("reversed").is_some();

    let list_items: Vec<*mut Node> = p
        .children
        .iter()
        .copied()
        .filter(|&c| {
            !c.is_null()
                && !(*c).removed
                && !(*c).is_generated()
                && is_list_item_node(&*c)
        })
        .collect();

    let start = if is_ol {
        parse_int_attr(p, "start").unwrap_or_else(|| if reversed { list_items.len() as i32 } else { 1 })
    } else {
        1
    };
    let step = if reversed { -1 } else { 1 };

    let mut current = start;
    for (idx, &item) in list_items.iter().enumerate() {
        if let Some(explicit) = parse_int_attr(&*item, "value") {
            current = explicit;
        } else if idx > 0 {
            current = current.saturating_add(step);
        }
        if item as *const Node == li {
            return current;
        }
    }
    1
}

fn parse_int_attr(node: &Node, name: &str) -> Option<i32> {
    node.get_attr(name)?.trim().parse::<i32>().ok()
}

pub(crate) fn is_list_item_node(n: &Node) -> bool {
    if let Some(cs) = n.css_computed.as_deref() {
        cs.display == CssDisplay::ListItem
    } else {
        n.kind == Tag::Li
    }
}

/// Builds the computed CSS style for an outside list marker (`GeneratedKind::Marker`), inheriting
/// typography and color from the list item while keeping it out-of-flow and non-interactive.
pub(crate) fn build_marker_css(base_css: &CssComputed) -> Arc<CssComputed> {
    let mut m = CssComputed::default();
    m.color = base_css.color;
    m.color_scheme = base_css.color_scheme;
    m.font_family = base_css.font_family.clone();
    m.font_size = base_css.font_size;
    m.font_size_keyword_factor = base_css.font_size_keyword_factor;
    m.font_weight = base_css.font_weight;
    m.italic = base_css.italic;
    m.font_synthesis_weight = base_css.font_synthesis_weight;
    m.font_synthesis_style = base_css.font_synthesis_style;
    m.font_smoothing = base_css.font_smoothing;
    m.line_height = base_css.line_height;
    m.direction = base_css.direction;
    m.visibility = base_css.visibility;
    m.display = CssDisplay::Block;
    m.position = CssPosition::Absolute;
    m.white_space = CssWhiteSpace::Nowrap;
    let c1 = m.c1.write();
    c1.pointer_events = CssPointerEvents::None;
    c1.user_select = CssUserSelect::None;
    c1.font_variant_numeric = base_css.c1.font_variant_numeric;
    m.normalize_rare();
    Arc::new(m)
}

/// Computes the gap between the outside marker's trailing edge and the list item's content start edge.
#[inline]
pub(crate) fn outside_marker_gap(list_style_type: &str, font_size: f32) -> f32 {
    let factor = match list_style_type {
        "disc" | "circle" | "square" => 0.45,
        _ => 0.35,
    };
    (font_size * factor).round().max(4.0)
}

/// Returns `true` if `node` is a `GeneratedKind::Marker`.
#[inline]
#[allow(dead_code)]
pub(crate) unsafe fn is_marker_node(node: *const Node) -> bool {
    !node.is_null() && (*node).generated == Some(GeneratedKind::Marker)
}

impl<H: bake_host::NativeHostConfig> super::Doc<H> {
    /// Measures and places outside list markers (`GeneratedKind::Marker`) directly relative to
    /// their parent `<li>` border box (`ifc_frame`), without disturbing `<li>` flow layout.
    pub(super) unsafe fn layout_list_markers<F>(layout: &crate::layout::TaffyLayout, root: *mut Node, measure: &mut F)
    where
        F: FnMut(*mut Node, crate::layout::MeasureWidth) -> (f32, f32),
    {
        if root.is_null() {
            return;
        }
        let mut stack = vec![root];
        while let Some(node) = stack.pop() {
            if node.is_null() || (*node).removed {
                continue;
            }
            if (*node).generated == Some(GeneratedKind::Marker) {
                let li = (*node).parent;
                if li.is_null() || (*li).removed || (*li).computed.is_hidden() {
                    continue;
                }
                let li_frame = layout.frame((*li).layout_id);
                let [in_t, _in_r, _in_b, _in_l] = layout.content_insets((*li).layout_id);
                let (mw, mh) = measure(node, crate::layout::MeasureWidth::MaxContent);
                let font_size = (*node).computed.inherited.font_size;
                let list_type = (*li)
                    .css_computed
                    .as_deref()
                    .map(|c| c.list_style_type.as_str())
                    .unwrap_or("disc");
                let gap = outside_marker_gap(list_type, font_size);
                let rtl = (*li).computed.inherited.direction == 1;
                let x = if rtl {
                    li_frame.w + gap
                } else {
                    -gap - mw
                };
                let y = in_t;
                let next_frame = crate::style::Frame { x, y, w: mw, h: mh };
                if (*node).ifc_frame != Some(next_frame) {
                    (*node).ifc_frame = Some(next_frame);
                    (*node).dirty |= crate::node::DIRTY_LAYOUT;
                }
                continue;
            }
            for &c in (*node).children.iter().rev() {
                stack.push(c);
            }
        }
    }

    /// Re-evaluates outside marker text for every `display: list-item` child of `container`
    /// after all children have computed their CSS styles (fixes `<ol reversed>` initial pass
    /// and dynamic `display: none` / `display: block` sibling toggles).
    pub(super) unsafe fn sync_list_marker_ordinals(&mut self, container: *mut Node) {
        if container.is_null() || (*container).removed {
            return;
        }
        let has_list_items = (*container)
            .children
            .iter()
            .any(|&c| !c.is_null() && !(*c).removed && !(*c).is_generated() && is_list_item_node(&*c));
        if !has_list_items {
            return;
        }
        let kids = (*container).children.clone();
        for li in kids {
            if li.is_null() || (*li).removed || (*li).is_generated() || !is_list_item_node(&*li) {
                continue;
            }
            let Some(base_css) = (*li).css_computed.as_deref() else { continue };
            if base_css.display != CssDisplay::ListItem || base_css.list_style_type == "none" {
                continue;
            }
            let Some(marker) = (*li)
                .children
                .iter()
                .copied()
                .find(|&c| !c.is_null() && (*c).generated == Some(GeneratedKind::Marker))
            else {
                continue;
            };
            let ordinal = compute_list_item_ordinal(li);
            let want_text = format_list_marker(&base_css.list_style_type, ordinal)
                .map(String::into_boxed_str);
            if (*marker).text != want_text {
                (*marker).text = want_text;
                (*marker).dirty |= crate::node::DIRTY_TEXT | crate::node::DIRTY_LAYOUT;
                self.layout.mark_dirty((*marker).layout_id);
                self.layout_state.invalidate();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_bullet_and_counter_list_markers() {
        assert_eq!(format_list_marker("none", 1), None);
        assert_eq!(format_list_marker("disc", 1).as_deref(), Some("\u{2022}"));
        assert_eq!(format_list_marker("circle", 1).as_deref(), Some("\u{25E6}"));
        assert_eq!(format_list_marker("square", 1).as_deref(), Some("\u{25AA}"));
        assert_eq!(format_list_marker("decimal", 1).as_deref(), Some("1."));
        assert_eq!(format_list_marker("decimal", 12).as_deref(), Some("12."));
        assert_eq!(format_list_marker("decimal-leading-zero", 0).as_deref(), Some("00."));
        assert_eq!(format_list_marker("decimal-leading-zero", 7).as_deref(), Some("07."));
        assert_eq!(format_list_marker("decimal-leading-zero", 10).as_deref(), Some("10."));
        assert_eq!(format_list_marker("decimal-leading-zero", -3).as_deref(), Some("-03."));
        assert_eq!(format_list_marker("lower-alpha", 1).as_deref(), Some("a."));
        assert_eq!(format_list_marker("lower-latin", 26).as_deref(), Some("z."));
        assert_eq!(format_list_marker("lower-alpha", 27).as_deref(), Some("aa."));
        assert_eq!(format_list_marker("upper-alpha", 28).as_deref(), Some("AB."));
        assert_eq!(format_list_marker("lower-alpha", 0).as_deref(), Some("0."));
        assert_eq!(format_list_marker("lower-roman", 4).as_deref(), Some("iv."));
        assert_eq!(format_list_marker("upper-roman", 1994).as_deref(), Some("MCMXCIV."));
        assert_eq!(format_list_marker("upper-roman", 4000).as_deref(), Some("4000."));
        assert_eq!(format_list_marker("hebrew", 1), None);
    }
}
