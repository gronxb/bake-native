//! CSS 2.2 §10.6 and §10.8. Only atomic margin boxes contribute their edges
//! to line height. A normal span expands its painted border box instead.
use super::*;
use crate::sticky::dim_px;
use bake_text::inline::{AtomicMetrics, VerticalAlign};

pub(super) fn edges(s: &StyleComputed, basis: f32, parent: Option<usize>, style: &BlockStyle) -> InlineBox {
    let px = |d| f64::from(dim_px(d, basis));
    let border = |w| if s.border_is_ring { 0. } else { f64::from(w) };
    let pair = |left, right| if style.rtl { [right, left] } else { [left, right] };
    InlineBox {
        parent,
        style: style.text.clone(),
        line_height: style.line_height,
        vertical_align: VerticalAlign::Baseline,
        shaped_apart: false,
        rtl: style.rtl,
        margin: pair(px(s.margin_left), px(s.margin_right)),
        border: pair(border(s.border_width_left), border(s.border_width_right)),
        padding: pair(px(s.padding_left), px(s.padding_right)),
        block_edges: [
            px(s.padding_top) + border(s.border_width_top),
            px(s.padding_bottom) + border(s.border_width_bottom),
        ],
    }
}

pub(super) fn offset(s: &StyleComputed, basis: f32) -> (f64, f64) {
    if s.position != POSITION_RELATIVE {
        return (0., 0.);
    }
    let axis = |start, end| match start {
        Dim::Auto => -dim_px(end, basis) as f64,
        _ => dim_px(start, basis) as f64,
    };
    (axis(s.left, s.right), axis(s.top, s.bottom))
}

pub(super) struct AtomicBox {
    pub metrics: AtomicMetrics,
    pub rect: Frame,
    pub content: (f64, f64),
}

impl AtomicBox {
    /// The bottom of the box, from the top of its content.
    pub fn content_bottom(&self) -> f64 {
        f64::from(self.rect.y + self.rect.h) - self.content.1
    }
}

/// The box of an inline-block whose content is `width` wide when it has no `width`.
pub(super) fn atomic(s: &StyleComputed, b: &InlineBox, basis: f32, width: f64, layout: &InlineLayout) -> AtomicBox {
    let px = |d| f64::from(dim_px(d, basis));
    let border = |w| if s.border_is_ring { 0. } else { f64::from(w) };
    let [left, right] = [px(s.margin_left), px(s.margin_right)];
    let [top, bottom] = [px(s.margin_top), px(s.margin_bottom)];
    let x = px(s.padding_left) + border(s.border_width_left);
    let xr = px(s.padding_right) + border(s.border_width_right);
    let y = b.block_edges[0];
    let size = |specified, natural, edges| match specified {
        Dim::Auto => natural + edges,
        _ => {
            let value = f64::from(dim_px(specified, basis));
            if s.box_sizing == 0 {
                value + edges
            } else {
                value.max(edges)
            }
        }
    };
    let w = size(s.width, width, x + xr);
    let h = size(s.height, layout.height, y + b.block_edges[1]);
    let height = top + h + bottom;
    let baseline = match (s.overflow_y, layout.last_baseline()) {
        (0, Some(baseline)) => top + y + baseline,
        _ => height,
    };
    AtomicBox {
        metrics: AtomicMetrics {
            width: left + w + right,
            height,
            baseline,
        },
        rect: Frame {
            x: left as f32,
            y: top as f32,
            w: w as f32,
            h: h as f32,
        },
        content: (left + x, top + y),
    }
}

pub(super) fn depends_on_width(s: &StyleComputed) -> bool {
    [
        s.margin_left,
        s.margin_right,
        s.margin_top,
        s.margin_bottom,
        s.padding_left,
        s.padding_right,
        s.padding_top,
        s.padding_bottom,
        s.width,
        s.left,
        s.right,
    ]
    .iter()
    .any(|v| !matches!(v, Dim::Point(_) | Dim::Auto))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_percentages_require_new_edges_when_the_container_changes_width() {
        let mut s = StyleComputed::resolve(Tag::Text, &Default::default(), Default::default(), 400., 300., 16.);
        s.padding_right = Dim::Point(6.);
        assert!(!depends_on_width(&s));
        s.padding_left = Dim::Percent(10.);
        assert!(depends_on_width(&s));
        let b = edges(&s, 200., None, &BlockStyle::default());
        assert_eq!(b.padding, [20., 6.]);
        s.width = Dim::Point(20.);
        s.box_sizing = 1;
        let a = atomic(&s, &b, 200., 0., &InlineLayout::default());
        assert_eq!(a.rect.w, 26.);
    }
}
