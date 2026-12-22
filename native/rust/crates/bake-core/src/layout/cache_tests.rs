#[path = "padding_bench_tests.rs"]
mod padding_bench_tests;

use super::{LayoutEnv, TaffyLayout};
use crate::doc::{Doc, snap_edge};
use crate::line_height::resolve_css_line_height;
use crate::style_keys::{StyleKey, UNIT_POINT};
use crate::tags::Tag;
use bake_css::CssLineHeight;
use bake_host::MockHostConfig;
use taffy::prelude::*;
use taffy::{Cache, LayoutInput, LayoutOutput, RunMode, SizingMode};

const SCALES: [f32; 6] = [1.0, 1.5, 2.0, 2.625, 3.0, 4.0];

// Get the revision's actual style conversion. This probe can also be run
// on the merge base, where padding went into Taffy as raw logical pixels.
fn mapped_padding(px: f32, dpr: f32) -> f32 {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.set_environment(false, dpr, false, "en");
        let row = doc.create_baked_node(Tag::View);
        let root = doc.root;
        doc.insert_node(root, row, std::ptr::null_mut());
        doc.set_style(row, StyleKey::PaddingTop, f64::from(px), UNIT_POINT);
        doc.commit(240.0, 400.0);
        doc.layout
            .tree
            .style((*row).layout_id)
            .unwrap()
            .padding
            .top
            .into_raw()
            .value()
    }
}

struct Fixture {
    layout: TaffyLayout,
    root: NodeId,
    row: NodeId,
    child: NodeId,
}

impl Fixture {
    fn new(dpr: f32, direction: FlexDirection) -> Self {
        let mut layout = TaffyLayout::new();
        layout.set_env(LayoutEnv {
            dpr,
            ..LayoutEnv::default()
        });
        let tree = &mut layout.tree;
        let child = tree.new_leaf(Style::default()).unwrap();
        let row = tree
            .new_with_children(
                Style {
                    flex_direction: direction,
                    ..Style::default()
                },
                &[child],
            )
            .unwrap();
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
        Self {
            layout,
            root,
            row,
            child,
        }
    }

    // Only a final-layout cache miss enters this callback in PerformLayout mode.
    fn run(&mut self, padding: f32, measured: f32, outer: Option<f32>) -> usize {
        let tree = &mut self.layout.tree;
        let mut style = tree.style(self.row).unwrap().clone();
        style.padding.top = LengthPercentage::length(padding);
        style.size.height = outer.map_or_else(Dimension::auto, Dimension::length);
        tree.set_style(self.row, style).unwrap();
        let mut misses = 0;
        tree.compute_layout_with_measure(self.root, Size::MAX_CONTENT, |input, id, _, style| {
            assert_eq!(id, self.child);
            if input.run_mode == RunMode::PerformLayout {
                misses += 1;
            }
            taffy::compute_leaf_layout(
                input,
                style,
                |_, _| 0.0,
                |_, _| Size {
                    width: 60.0,
                    height: measured,
                },
            )
        })
        .unwrap();
        misses
    }

    fn frame_bits(&self) -> [[u32; 4]; 3] {
        [self.root, self.row, self.child].map(|id| {
            let l = self.layout.tree.layout(id).unwrap();
            [l.location.x, l.location.y, l.size.width, l.size.height].map(f32::to_bits)
        })
    }

    fn child_height(&self) -> f32 {
        self.layout.tree.layout(self.child).unwrap().size.height
    }
}

#[test]
fn padding_only_edit_reuses_child_layout() {
    for dpr in [3.0, 1.0, 2.0, 2.625] {
        let (first, second) = (mapped_padding(5.3, dpr), mapped_padding(6.7, dpr));
        for direction in [FlexDirection::Column, FlexDirection::Row] {
            let mut f = Fixture::new(dpr, direction);
            assert_eq!(f.run(first, 28.0, None), 1);
            let misses = f.run(second, 28.0, None);
            eprintln!("{dpr}x {direction:?} padding 5.3 -> 6.7 child misses = {misses}");
            assert_eq!(misses, 0);
            assert_eq!(f.layout.tree.layout(f.child).unwrap().location.y, second);
            assert_eq!(f.child_height(), 28.0);
        }
    }
}

#[test]
fn one_unit_of_extra_space_relayouts_the_stretched_child() {
    for dpr in SCALES {
        let mut f = Fixture::new(dpr, FlexDirection::Row);
        let unit = 1.0 / (64.0 * dpr);
        assert_eq!(f.run(5.0, 28.0, Some(33.0)), 1);
        assert_eq!(f.run(5.0, 28.0, Some(33.0 + unit)), 1, "DPR {dpr}");
        assert_eq!(f.child_height(), 28.0 + unit);
    }
}

#[test]
fn off_grid_measurements_preserve_the_original_float_operations() {
    // Chromium gives 28px in both cases for explicit CSS heights. Native
    // measurements bypass CSS truncation and may legitimately be off-grid.
    for (dpr, measured, old_bits) in [(3.0, 28.004, 28.003998_f32), (1.0, 28.01, 28.010002_f32)] {
        let mut f = Fixture::new(dpr, FlexDirection::Row);
        f.run(5.0, measured, None);
        assert_eq!(f.child_height().to_bits(), old_bits.to_bits());
    }
}

#[test]
fn seeded_padding_edits_match_fresh_frames_and_report_child_misses() {
    for dpr in SCALES {
        let text = resolve_css_line_height(CssLineHeight::Factor(1.4), 13.12, dpr);
        let padding: Vec<_> = (1..=120)
            .map(|i| mapped_padding(i as f32 / 10.0, dpr))
            .collect();
        for direction in [FlexDirection::Column, FlexDirection::Row] {
            for (kind, height) in [
                ("fixed", 28.0),
                ("text", text),
                ("off-grid A", 28.004),
                ("off-grid B", 28.01),
            ] {
                let mut seed = 381_u32;
                let mut next = || {
                    seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                    padding[(seed >> 8) as usize % padding.len()]
                };
                let mut warm = Fixture::new(dpr, direction);
                let mut misses = 0;
                for _ in 0..150 {
                    warm.run(next(), height, None);
                    let p = next();
                    misses += warm.run(p, height, None);
                    let mut fresh = Fixture::new(dpr, direction);
                    fresh.run(p, height, None);
                    assert_eq!(
                        warm.frame_bits(),
                        fresh.frame_bits(),
                        "{direction:?} {kind} {p} at {dpr}x"
                    );
                    let row = warm.layout.tree.layout(warm.row).unwrap();
                    let child = warm.layout.tree.layout(warm.child).unwrap();
                    let old_outer = height + p;
                    let old_inner = old_outer - p;
                    assert_eq!(snap_edge(row.size.height, dpr), snap_edge(old_outer, dpr));
                    assert_eq!(snap_edge(child.location.y, dpr), snap_edge(p, dpr));
                    assert_eq!(
                        snap_edge(child.location.y + child.size.height, dpr),
                        snap_edge(p + old_inner, dpr)
                    );
                }
                eprintln!("{dpr}x {direction:?} {kind} child misses = {misses}/150");
                if kind == "fixed" || kind == "text" {
                    assert_eq!(misses, 0, "{direction:?} {kind} at {dpr}x");
                }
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
    assert!(cache.get(&changed).is_none(), "cache equality stays exact");
    changed = input;
    changed.known_dimensions.width = Some(f32::from_bits(60.0_f32.to_bits() + 1));
    assert!(
        cache.get(&changed).is_none(),
        "even one bit can change wrapping"
    );
}
