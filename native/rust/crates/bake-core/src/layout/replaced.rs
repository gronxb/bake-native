//! A picture outside Taffy's tree: a line of text holds it, and it gets its size with CSS 2.2 §10.3.2 and §10.4.
use super::{MeasureWidth, device_grid::DeviceGrid, set_math_grid, to_taffy_style};
use crate::node::Node;
use crate::style::{AspectRatio, StyleComputed};
use crate::tags::Tag;
use taffy::{BoxSizing, MaybeResolve, ResolveOrZero, Size, resolve_length_percentage_calc as calc};

/// What `aspect-ratio: auto` is for a box that has a natural size (CSS Sizing 4 §5.1).
pub(crate) fn use_natural_ratio(node: &Node, style: &mut StyleComputed) {
    let natural = match node.kind {
        Tag::Image => node.image_natural_size,
        Tag::Svg => node.custom.as_ref().and_then(|c| c.intrinsic_size),
        _ => None,
    };
    let natural = natural.filter(|&(w, h)| w > 0.0 && h > 0.0).map(|(w, h)| w / h);
    if let Some(ratio) = style.aspect_ratio.used(natural) {
        style.aspect_ratio = AspectRatio::Fixed(ratio);
    }
}

/// The border box of the image `node` in a line, in CSS pixels. A percentage of the width counts from `available`.
/// Without a definite one it is as `auto`, and the box can become as narrow as its other styles let it (CSS Sizing 3 §5.2.2).
/// A percentage of the height is always as `auto`: a line has no definite height.
///
/// # Safety
/// `node` must be live.
pub(crate) unsafe fn replaced_size(node: *mut Node, available: MeasureWidth, dpr: f32) -> (f32, f32) {
    let node = &*node;
    let grid = DeviceGrid::new(dpr);
    set_math_grid(grid);
    let style = to_taffy_style(&node.computed, node.css_computed.as_deref(), false, false, 0.0, 0.0, grid);
    let width = match available {
        MeasureWidth::Definite(w) => Some(grid.measured(w)),
        MeasureWidth::MinContent | MeasureWidth::MaxContent => None,
    };
    let parent = Size { width, height: None };
    let edges = (style.padding.resolve_or_zero(width, calc) + style.border.resolve_or_zero(width, calc)).sum_axes();
    let outside = if style.box_sizing == BoxSizing::ContentBox { edges } else { Size::ZERO };
    let border_box = |size: Size<Option<f32>>| Size {
        width: size.width.map(|v| (v + outside.width).max(edges.width)),
        height: size.height.map(|v| (v + outside.height).max(edges.height)),
    };
    let natural = node.image_natural_size.map(|(w, h)| (grid.picture(w), grid.picture(h)));
    let natural_ratio = natural.filter(|&(w, h)| w > 0.0 && h > 0.0).map(|(w, h)| w / h);
    // A ratio of the picture, or one with `auto`, is one of the content (CSS Sizing 4 §5.1).
    let ratio_edges = if matches!(node.computed.aspect_ratio, AspectRatio::Fixed(_)) { outside } else { edges };
    let c = &node.computed;
    let shrinks = available == MeasureWidth::MinContent && (c.width.is_relative() || c.max_width.is_relative());
    let mut size = style.size.maybe_resolve(parent, calc);
    if shrinks {
        size.width = Some(0.);
    }
    let (w, h) = Limits {
        min: border_box(style.min_size.maybe_resolve(parent, calc)).map(|v| v.unwrap_or(0.0)),
        max: border_box(style.max_size.maybe_resolve(parent, calc)).map(|v| v.unwrap_or(f32::INFINITY)),
        ratio: node.computed.aspect_ratio.used(natural_ratio).filter(|r| *r > 0.0),
        edges: ratio_edges,
        grid,
    }
    .used(
        border_box(size),
        natural.map_or(edges, |(w, h)| Size { width: w + edges.width, height: h + edges.height }),
    );
    (grid.css(w), grid.css(h))
}

/// What limits a border box, in device pixels. `edges`: the part of the box that `ratio` leaves out.
struct Limits {
    min: Size<f32>,
    max: Size<f32>,
    ratio: Option<f32>,
    edges: Size<f32>,
    grid: DeviceGrid,
}

impl Limits {
    fn width(&self, w: f32) -> f32 {
        w.min(self.max.width).max(self.min.width)
    }

    fn height(&self, h: f32) -> f32 {
        h.min(self.max.height).max(self.min.height)
    }

    /// The width that goes with the height `h`, and `old` without a ratio.
    fn width_for(&self, h: f32, old: f32) -> f32 {
        self.ratio.map_or(old, |r| self.grid.cut_device((h - self.edges.height).max(0.0) * r) + self.edges.width)
    }

    fn height_for(&self, w: f32, old: f32) -> f32 {
        self.ratio.map_or(old, |r| self.grid.cut_device((w - self.edges.width).max(0.0) / r) + self.edges.height)
    }

    /// The used border box of a replaced element with `size` (None: `auto`) and the border box it has by itself.
    fn used(&self, size: Size<Option<f32>>, natural: Size<f32>) -> (f32, f32) {
        match (size.width, size.height) {
            (Some(w), Some(h)) => (self.width(w), self.height(h)),
            (Some(w), None) => {
                let w = self.width(w);
                (w, self.height(self.height_for(w, natural.height)))
            }
            (None, Some(h)) => {
                let h = self.height(h);
                (self.width(self.width_for(h, natural.width)), h)
            }
            (None, None) => {
                // Blink takes the height from the width, and then the width from that height.
                let h = self.height_for(natural.width, natural.height);
                self.keep_ratio(self.width_for(h, natural.width), h)
            }
        }
    }

    /// The table of CSS 2.2 §10.4 for a box of `w` x `h` with `width: auto` and `height: auto`.
    fn keep_ratio(&self, w: f32, h: f32) -> (f32, f32) {
        let min = self.min;
        let max = Size { width: self.max.width.max(min.width), height: self.max.height.max(min.height) };
        // Which limit is the nearer one is a question for the part of the box that has the ratio.
        let ratio_box = |s: Size<f32>| Size { width: (s.width - self.edges.width).max(0.0), height: (s.height - self.edges.height).max(0.0) };
        let (own, least, most) = (ratio_box(Size { width: w, height: h }), ratio_box(min), ratio_box(max));
        let by_width = |to: f32| (to, self.height(self.height_for(to, h)));
        let by_height = |to: f32| (self.width(self.width_for(to, w)), to);
        match (w > max.width, w < min.width, h > max.height, h < min.height) {
            (true, _, true, _) if most.width * own.height <= most.height * own.width => by_width(max.width),
            (true, _, true, _) => by_height(max.height),
            (_, true, _, true) if least.width * own.height <= least.height * own.width => by_height(min.height),
            (_, true, _, true) => by_width(min.width),
            (_, true, true, _) => (min.width, max.height),
            (true, _, _, true) => (max.width, min.height),
            (true, ..) => by_width(max.width),
            (_, true, ..) => by_width(min.width),
            (_, _, true, _) => by_height(max.height),
            (_, _, _, true) => by_height(min.height),
            _ => (w, h),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::doc::Doc;
    use bake_host::MockHostConfig;

    /// The size of a picture of 200 x 100.
    fn size(style: &str, available: MeasureWidth) -> (f32, f32) {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let image = doc.create_node(Tag::Image);
            doc.set_attr(image, "style", Some(style));
            doc.set_intrinsic_size(image, 200., 100.);
            doc.insert_node(doc.root, image, std::ptr::null_mut());
            doc.commit(400., 300.);
            replaced_size(image, available, 1.)
        }
    }

    /// A picture of 200 x 100 in a block of `width: 120px`, with `box-sizing: border-box`, in Chromium 159.0.8154.6.
    #[test]
    fn limits_and_edges_give_chromiums_size() {
        for (style, want) in [
            ("max-height:10px", (20., 10.)),
            ("max-width:20%", (24., 12.)),
            ("max-width:50px;max-height:10px", (20., 10.)),
            ("max-width:10px;max-height:10px", (10., 5.)),
            ("min-height:150px", (300., 150.)),
            ("min-width:300px", (300., 150.)),
            ("min-width:300px;min-height:200px", (400., 200.)),
            ("max-width:50px;min-height:80px", (50., 80.)),
            ("min-width:300px;max-height:60px", (300., 60.)),
            ("max-width:50px;padding:0 5px", (50., 20.)),
            ("max-height:30px;padding:5px 0", (40., 30.)),
            ("width:50px;padding:0 5px;aspect-ratio:2", (50., 25.)),
            ("width:50px;padding:0 5px;aspect-ratio:1", (50., 50.)),
            ("width:50px;max-height:10px", (50., 10.)),
            ("height:50px;max-width:20px", (20., 50.)),
            ("height:50px;padding:5px", (90., 50.)),
            ("aspect-ratio:1", (200., 200.)),
            ("aspect-ratio:1;max-height:40px", (40., 40.)),
            ("box-sizing:content-box;width:50px;padding:5px", (60., 35.)),
            ("max-width:50%;width:100px", (60., 30.)),
            ("max-height:50%", (200., 100.)),
            ("padding:60px;width:50px", (120., 120.)),
            ("max-width:0", (0., 0.)),
            ("padding:0 50px;max-width:180px;max-height:50px", (180., 40.)),
            ("padding:0 50px;min-width:500px;min-height:150px", (500., 200.)),
            ("padding:0 50px;min-width:350px;min-height:150px", (400., 150.)),
            ("padding:20px 50px;max-width:180px;max-height:80px", (180., 80.)),
            ("padding:20px 50px;min-width:350px;min-height:250px", (520., 250.)),
            ("box-sizing:content-box;padding:0 50px;max-width:180px;max-height:50px", (200., 50.)),
        ] {
            assert_eq!(size(style, MeasureWidth::Definite(120.)), want, "{style}");
        }
    }

    /// A picture of 200 x 100 alone in a block of `width: 120px`, and the width of the block itself with `width:
    /// max-content` and `min-content`, in Chromium 159.0.8154.6 with `box-sizing: border-box`.
    #[test]
    fn a_percentage_width_counts_only_from_a_definite_width() {
        const DEFINITE: MeasureWidth = MeasureWidth::Definite(120.);
        for (style, definite, max, min) in [
            ("", (200., 100.), 200., 200.),
            ("max-width:100%", (120., 60.), 200., 0.),
            ("width:50%", (60., 30.), 200., 0.),
            ("width:50px;padding:0 5px", (50., 20.), 50., 50.),
            ("height:50%", (200., 100.), 200., 200.),
            ("min-width:50%;width:10px", (60., 30.), 10., 10.),
            ("width:50%;padding:0 5px", (60., 25.), 210., 10.),
            ("width:50%;min-width:24px", (60., 30.), 200., 24.),
            ("width:50%;min-width:24px;padding:0 5px", (60., 25.), 210., 24.),
            ("max-width:50%;min-width:24px", (60., 30.), 200., 24.),
            ("width:20px;max-width:50%;padding:0 5px", (20., 5.), 20., 10.),
            ("width:calc(50% + 10px)", (70., 35.), 200., 0.),
        ] {
            assert_eq!(size(style, DEFINITE), definite, "{style}");
            assert_eq!(size(style, MeasureWidth::MaxContent).0, max, "{style}: max-content");
            assert_eq!(size(style, MeasureWidth::MinContent).0, min, "{style}: min-content");
        }
    }
}
