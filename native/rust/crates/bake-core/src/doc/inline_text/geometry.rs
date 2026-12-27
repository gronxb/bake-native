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

/// Padding and border: top, right, bottom, left.
pub(super) fn insets(s: &StyleComputed, basis: f32) -> [f64; 4] {
    let side = |padding, border| {
        f64::from(dim_px(padding, basis)) + if s.border_is_ring { 0. } else { f64::from(border) }
    };
    [
        side(s.padding_top, s.border_width_top),
        side(s.padding_right, s.border_width_right),
        side(s.padding_bottom, s.border_width_bottom),
        side(s.padding_left, s.border_width_left),
    ]
}

pub(super) fn basis_of(width: MeasureWidth) -> f32 {
    match width { MeasureWidth::Definite(w) => w, _ => 0. }
}

/// What the percentages in a text count from.
#[derive(Clone, Copy)]
pub(super) struct Space {
    /// For its texts, 0 if it is not definite. In an inline-block it is still the width of the text around it.
    pub basis: f32,
    /// For its images: the width of its own content.
    pub own: MeasureWidth,
    /// Only its width is asked for, or that of a box around it.
    intrinsic: bool,
}

impl Default for Space {
    fn default() -> Self {
        Self::new(MeasureWidth::MaxContent)
    }
}

impl Space {
    pub fn new(width: MeasureWidth) -> Self {
        Self { basis: basis_of(width), own: width, intrinsic: !matches!(width, MeasureWidth::Definite(_)) }
    }

    /// In an inline-block with the style `s`.
    pub fn inside(self, s: &StyleComputed) -> Self {
        let own = match (content_width(s, self.basis), self.own) {
            (Some(width), _) => MeasureWidth::Definite(width),
            (None, MeasureWidth::MinContent) => MeasureWidth::MinContent,
            (None, _) => MeasureWidth::MaxContent,
        };
        Self { own, intrinsic: self.intrinsic || own == MeasureWidth::MaxContent, ..self }
    }

    /// The percentage of an image is as `auto` for the `width` of its inline-block, and then it counts from that width
    /// (CSS Sizing 3 §5.2.1). `None` where only a width is asked for: inline-blocks in one another would double the work
    /// each time.
    pub fn settled(self, inside: Self, width: f32) -> Option<Self> {
        (!self.intrinsic && inside.intrinsic).then_some(Self { own: MeasureWidth::Definite(width), intrinsic: false, ..self })
    }
}

/// The width of the content of an inline-block, `None` when it comes from the content.
fn content_width(s: &StyleComputed, basis: f32) -> Option<f32> {
    if s.width == Dim::Auto {
        return None;
    }
    let [_, right, _, left] = insets(s, basis);
    let edges = if s.box_sizing == 0 { 0. } else { (left + right) as f32 };
    Some((dim_px(s.width, basis) - edges).max(0.))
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

pub(super) fn atomic(s: &StyleComputed, b: &InlineBox, basis: f32, layout: &InlineLayout) -> AtomicBox {
    let [y, xr, _, x] = insets(s, basis);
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
    let w = size(s.width, layout.width, x + xr);
    let h = size(s.height, layout.height, y + b.block_edges[1]);
    let baseline = layout.last_baseline().filter(|_| s.overflow_y == 0);
    margin_box(s, basis, (w, h), (x, y), baseline)
}

/// A box without lines, as a picture is.
pub(super) fn replaced(s: &StyleComputed, basis: f32, (w, h): (f32, f32)) -> AtomicBox {
    let [y, _, _, x] = insets(s, basis);
    margin_box(s, basis, (w.into(), h.into()), (x, y), None)
}

/// A border box with its margins. Without a `baseline` of its content, its bottom is the baseline (CSS 2.2 §10.8.1).
fn margin_box(
    s: &StyleComputed,
    basis: f32,
    (w, h): (f64, f64),
    (x, y): (f64, f64),
    baseline: Option<f64>,
) -> AtomicBox {
    let px = |d| f64::from(dim_px(d, basis));
    let [left, right] = [px(s.margin_left), px(s.margin_right)];
    let [top, bottom] = [px(s.margin_top), px(s.margin_bottom)];
    let height = top + h + bottom;
    let baseline = baseline.map_or(height, |baseline| top + y + baseline);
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
    .any(|v| v.is_relative())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_image_in_an_inline_block_counts_from_that_box_and_a_text_does_not() {
        let mut s = StyleComputed::resolve(Tag::Text, &Default::default(), Default::default(), 400., 300., 16.);
        let line = Space::new(MeasureWidth::Definite(300.));
        let auto = line.inside(&s);
        assert_eq!((auto.basis, auto.own), (300., MeasureWidth::MaxContent));
        let settled = line.settled(auto, 40.).unwrap();
        assert_eq!((settled.basis, settled.own), (300., MeasureWidth::Definite(40.)));
        assert!(auto.settled(auto.inside(&s), 40.).is_none(), "only the width of the box around it is asked for");
        assert_eq!(Space::new(MeasureWidth::MinContent).inside(&s).own, MeasureWidth::MinContent);
        s.width = Dim::Percent(50.);
        s.padding_left = Dim::Point(10.);
        for (box_sizing, own) in [(0, 150.), (1, 140.)] {
            s.box_sizing = box_sizing;
            assert_eq!(line.inside(&s).own, MeasureWidth::Definite(own));
            assert!(line.settled(line.inside(&s), 40.).is_none(), "its width is known");
            assert!(auto.settled(auto.inside(&s), 40.).is_none(), "a known width in a box without one");
        }
    }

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
        let a = atomic(&s, &b, 200., &InlineLayout::default());
        assert_eq!(a.rect.w, 26.);
    }
}
