//! A picture outside Taffy's tree: a line of text holds it, and gets its size with the rules of a box in the tree.
use super::{MeasureWidth, device_grid::DeviceGrid, measure::{LayoutEnv, measure_leaf_node}, set_math_grid, to_taffy_style};
use crate::node::Node;
use crate::style::{AspectRatio, StyleComputed};
use crate::tags::Tag;
use taffy::prelude::{AvailableSpace, Line, Size};
use taffy::{LayoutInput, RequestedAxis, RunMode, SizingMode};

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
/// Without a definite one it is as `auto`, and the box can become as narrow as nothing (CSS Sizing 3 §5.2.2).
///
/// # Safety
/// `node` must be live.
pub(crate) unsafe fn replaced_size(node: *mut Node, available: MeasureWidth, dpr: f32) -> (f32, f32) {
    let grid = DeviceGrid::new(dpr);
    set_math_grid(grid);
    let mut computed = (*node).computed;
    use_natural_ratio(&*node, &mut computed);
    let style = to_taffy_style(&computed, (*node).css_computed.as_deref(), false, false, 0.0, 0.0, grid);
    let width = match available {
        MeasureWidth::Definite(w) => Some(grid.measured(w)),
        MeasureWidth::MinContent | MeasureWidth::MaxContent => None,
    };
    let inputs = LayoutInput {
        run_mode: RunMode::ComputeSize,
        sizing_mode: SizingMode::InherentSize,
        axis: RequestedAxis::Both,
        known_dimensions: Size::NONE,
        known_dimensions_are_definite: Size { width: true, height: true },
        parent_size: Size { width, height: None },
        available_space: Size {
            width: width.map_or(AvailableSpace::MaxContent, AvailableSpace::Definite),
            height: AvailableSpace::MaxContent,
        },
        vertical_margins_are_collapsible: Line::FALSE,
    };
    let mut ptr = node;
    let out = taffy::compute_leaf_layout(inputs, &style, taffy::resolve_length_percentage_calc, |known, space| {
        // A picture has no text to measure.
        measure_leaf_node(Some(&mut ptr), &style, known, space, LayoutEnv::default(), grid, &mut |_, _| (0.0, 0.0))
    });
    let shrinks = available == MeasureWidth::MinContent
        && (computed.width.is_relative() || computed.max_width.is_relative());
    (if shrinks { 0.0 } else { grid.css(out.size.width) }, grid.css(out.size.height))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::doc::Doc;
    use bake_host::MockHostConfig;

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
        ] {
            unsafe {
                let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                let image = doc.create_node(Tag::Image);
                doc.set_attr(image, "style", Some(style));
                doc.set_intrinsic_size(image, 200., 100.);
                doc.insert_node(doc.root, image, std::ptr::null_mut());
                doc.commit(400., 300.);
                let size = |available| replaced_size(image, available, 1.);
                assert_eq!(size(DEFINITE), definite, "{style}");
                assert_eq!(size(MeasureWidth::MaxContent).0, max, "{style}: max-content");
                assert_eq!(size(MeasureWidth::MinContent).0, min, "{style}: min-content");
            }
        }
    }
}
