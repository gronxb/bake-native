use super::style_map::quantize_layout_unit;
use taffy::prelude::*;
use taffy::{Cache, LayoutInput, LayoutOutput, RunMode, SizingMode};

#[test]
fn padding_only_edit_reuses_child_layout() {
    for dpr in [1.0, 2.0, 2.625, 3.0] {
        // The outer height exceeds 32px. Subtracting the new padding can
        // recover 28.000002 instead of 28 for the very same content.
        for direction in [FlexDirection::Column, FlexDirection::Row] {
            let mut tree = TaffyTree::<()>::new();
            tree.disable_rounding();
            let child = tree.new_leaf(Style::default()).unwrap();
            let padded = |px| {
                let mut style = Style {
                    flex_direction: direction,
                    ..Style::default()
                };
                style.padding.top = LengthPercentage::length(quantize_layout_unit(px, dpr));
                style
            };
            let row = tree.new_with_children(padded(5.3), &[child]).unwrap();
            let root = tree
                .new_with_children(
                    Style {
                        flex_direction: FlexDirection::Column,
                        size: Size {
                            width: Dimension::length(240.0),
                            height: Dimension::length(400.0),
                        },
                        ..Style::default()
                    },
                    &[row],
                )
                .unwrap();
            let mut child_layouts = 0;
            for (pass, px) in [5.3, 6.7].into_iter().enumerate() {
                if pass != 0 {
                    tree.set_style(row, padded(px)).unwrap();
                }
                tree.compute_layout_with_measure(root, Size::MAX_CONTENT, |input, id, _, style| {
                    assert_eq!(id, child);
                    if input.run_mode == RunMode::PerformLayout {
                        child_layouts += 1;
                    }
                    taffy::compute_leaf_layout(
                        input,
                        style,
                        |_, _| 0.0,
                        |_, _| Size {
                            width: 60.0,
                            height: 28.0,
                        },
                    )
                })
                .unwrap();
                let layout = tree.layout(child).unwrap();
                assert_eq!(layout.location.y, quantize_layout_unit(px, dpr));
                assert_eq!(child_layouts, 1, "DPR {dpr}, {direction:?}, padding {px}");
                assert_eq!(layout.size.height, 28.0);
            }
        }
    }
}

fn cached_child(height: f32) -> (Cache, LayoutInput) {
    let mut cache = Cache::new();
    let size = Size {
        width: Some(60.0),
        height: Some(height),
    };
    let input = LayoutInput {
        run_mode: RunMode::PerformLayout,
        sizing_mode: SizingMode::ContentSize,
        known_dimensions: size,
        parent_size: size,
        ..LayoutInput::HIDDEN
    };
    cache.store(
        &input,
        LayoutOutput::from_outer_size(Size {
            width: 60.0,
            height,
        }),
    );
    (cache, input)
}

#[test]
fn a_layout_unit_always_invalidates_the_child_cache() {
    for dpr in [1.0, 1.25, 1.5, 2.0, 2.625, 3.0, 4.0] {
        let unit = 1.0 / (64.0 * dpr);
        for height in [28.0, 32768.0] {
            let (cache, input) = cached_child(height);
            assert!(cache.get(&input).is_some());
            let mut changed = input;
            changed.known_dimensions.height = Some(height + unit);
            assert!(cache.get(&changed).is_none(), "child at {height}px, {dpr}x");
            let mut changed = input;
            changed.parent_size.height = Some(height + unit);
            assert!(
                cache.get(&changed).is_none(),
                "parent at {height}px, {dpr}x"
            );
            changed.known_dimensions.height = Some(height + unit);
            assert!(
                cache.get(&changed).is_none(),
                "stretch at {height}px, {dpr}x"
            );
        }
    }
}

#[test]
fn padding_roundoff_does_not_hide_other_constraint_changes() {
    let (cache, input) = cached_child(28.0);
    let mut changed = input;
    changed.known_dimensions.height = Some(f32::from_bits(28.0_f32.to_bits() + 1));
    assert!(cache.get(&changed).is_none(), "only the child changed");
    changed.parent_size.height = changed.known_dimensions.height;
    assert!(cache.get(&changed).is_some(), "stretch follows the parent");
    changed.known_dimensions.width = Some(f32::from_bits(60.0_f32.to_bits() + 1));
    assert!(
        cache.get(&changed).is_none(),
        "even one bit can change wrapping"
    );
}
