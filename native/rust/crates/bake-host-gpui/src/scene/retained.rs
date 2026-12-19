//! Paint-order snapshot for the retained desktop host. A snapshot borrows the
//! payloads until paint finishes, so no string or run array needs to be copied.
use bake_core::style::{Frame as Bounds, Transform2D as Matrix};
use bake_host::{Frame, HostNodeKind, ListConfig, Transform2D};

use super::geometry::{intersect, transform_aabb, world_transform};
use crate::native_host::{GpuiNativeHost, GpuiRetainedView, GpuiTransform, GpuiViewId};
use crate::virtual_list::GpuiVirtualListState;

#[derive(Debug)]
pub struct SceneTree<'a> {
    /// Root first, then each attached subtree in stable sibling z-order.
    pub nodes: Vec<SceneNode<'a>>,
}

#[derive(Debug)]
pub struct SceneNode<'a> {
    pub id: GpuiViewId,
    /// Local frame, visual, text runs, image, control, sticky constraint,
    /// handlers and accessibility metadata all live in this slot.
    pub view: &'a GpuiRetainedView,
    /// Effective local transform (origin in percent) and opacity.
    pub transform: GpuiTransform,
    pub opacity: f32,
    /// Local pixels to viewport pixels, including scroll and sticky offsets.
    pub world: Transform2D,
    pub bounds: Bounds,
    pub world_opacity: f32,
    pub clip: Option<Bounds>,
    pub content_clip: Option<Bounds>,
    pub scroll: (f32, f32),
    pub list: Option<ListGeometry<'a>>,
    /// Current binding for a recycled child of a List.
    pub row: Option<usize>,
}

#[derive(Debug, Clone, Copy)]
pub struct ListGeometry<'a> {
    pub config: ListConfig,
    pub state: &'a GpuiVirtualListState,
    pub viewport_len: f32,
    pub content_size: (f32, f32),
}

impl ListGeometry<'_> {
    /// Row in list-local viewport coordinates, including for unmounted rows.
    pub fn row_frame(&self, row: usize) -> Option<Frame> {
        if row >= self.state.item_count {
            return None;
        }
        let pos = self.state.row_content_offset(row, self.viewport_len) - self.state.scroll_offset;
        let len = self.state.row_height(row);
        Some(if self.state.horizontal {
            Frame::new(pos, 0., len, self.content_size.1)
        } else {
            Frame::new(0., pos, self.content_size.0, len)
        })
    }
}

/// Geometry shared by document paint and host-only snapshots. The caller supplies
/// the unsnapped layout frame when available and the layer clip for fixed boxes.
#[derive(Clone, Copy)]
pub(super) struct PaintContext {
    pub world: Matrix,
    opacity: f32,
    clip: Option<Bounds>,
    accumulated: (f32, f32),
    nearest: (f32, f32),
    viewport: (f32, f32),
}

pub(super) struct Placement {
    pub world: Matrix,
    pub bounds: Bounds,
    pub clip: Option<Bounds>,
    pub opacity: f32,
    pub world_opacity: f32,
    pub transform: GpuiTransform,
    shift: (f32, f32),
}

impl PaintContext {
    pub fn root(world: Matrix, clip: Option<Bounds>, scroll: (f32, f32)) -> Self {
        Self {
            world,
            opacity: 1.,
            clip,
            accumulated: scroll,
            nearest: scroll,
            viewport: clip.map_or((0., 0.), |vp| (vp.w, vp.h)),
        }
    }

    pub fn place(self, view: &GpuiRetainedView, frame: Bounds, fixed_clip: Option<Bounds>) -> Placement {
        let mut clip = self.clip;
        let shift = view.sticky.map_or((0., 0.), |s| {
            if s.edge_mask & 16 != 0 {
                clip = fixed_clip;
                self.accumulated
            } else {
                s.offset_for_scroll(self.nearest.0, self.nearest.1, self.viewport.0, self.viewport.1)
            }
        });
        let transform = view.paint_transform();
        let world = world_transform(
            self.world, frame, shift, transform.matrix.into(),
            (transform.origin_x, transform.origin_y),
        );
        let opacity = view.paint_opacity();
        Placement {
            world,
            bounds: transform_aabb(frame.w, frame.h, world),
            opacity,
            world_opacity: self.opacity * opacity,
            transform,
            clip,
            shift,
        }
    }

    pub fn children(
        self, placed: &Placement, scroll: (f32, f32), scrollport: Option<(f32, f32)>,
        clip: Option<Bounds>,
    ) -> Self {
        let (dx, dy) = placed.shift;
        Self {
            world: translated(placed.world, -scroll.0, -scroll.1),
            opacity: placed.world_opacity,
            clip,
            accumulated: (self.accumulated.0 - dx + scroll.0, self.accumulated.1 - dy + scroll.1),
            nearest: if scrollport.is_some() { scroll } else { (self.nearest.0 - dx, self.nearest.1 - dy) },
            viewport: scrollport.unwrap_or(self.viewport),
        }
    }
}

pub(super) fn translated(world: Matrix, tx: f32, ty: f32) -> Matrix {
    Matrix::multiply(world, Matrix { tx, ty, ..Matrix::IDENTITY })
}

/// Snapshot only reachable slots. No commit, layout, callback or document access.
pub fn build_scene(host: &GpuiNativeHost) -> SceneTree<'_> {
    let root = GpuiNativeHost::ROOT_ID;
    let initial = PaintContext::root(Matrix::IDENTITY, None, (0., 0.));
    let mut pending = vec![(root, initial, None)];
    let mut nodes: Vec<SceneNode<'_>> = Vec::new();
    while let Some((id, parent, slot)) = pending.pop() {
        let view = host.view(id).expect("attached GPUI slot");
        let mut frame = view.frame;
        let mut row = None;
        if let Some((list, index)) = slot {
            let list: ListGeometry<'_> = list;
            let Some(pos) = list.state.slot_content_offset(index, list.viewport_len) else {
                continue;
            };
            (frame.x, frame.y) = pos;
            row = list.state.slot_to_row[index];
        }
        let Frame { x, y, w, h } = frame;
        let placed = parent.place(view, Bounds { x, y, w, h }, None);
        let Placement { world, bounds, clip, opacity, world_opacity, transform, .. } = placed;
        let scrollport = matches!(view.kind, HostNodeKind::ScrollView | HostNodeKind::List);
        let content_clip = if scrollport || view.visual.overflow_clip {
            Some(clip.map_or(bounds, |c| intersect(c, bounds)))
        } else {
            clip
        };
        let list = view
            .list_config
            .zip(view.list.as_deref())
            .map(|(config, state)| ListGeometry {
                config,
                state,
                viewport_len: if state.horizontal { frame.w } else { frame.h },
                content_size: state.content_extent(frame.w, frame.h),
            });
        let scroll = view.scroll_offset;
        nodes.push(SceneNode {
            id,
            view,
            transform,
            opacity,
            world: world.into(),
            bounds,
            world_opacity,
            clip,
            content_clip,
            scroll,
            list,
            row,
        });
        if view.children.is_empty() {
            continue;
        }
        let child = parent.children(&placed, scroll, scrollport.then_some((w, h)), content_clip);
        // Preserve slot indices before sorting. Reverse both insertion and
        // sort direction because this is a LIFO stack.
        let start = pending.len();
        pending.extend(
            view.children
                .iter()
                .enumerate()
                .rev()
                .map(|(i, &id)| (id, child, list.map(|l| (l, i)))),
        );
        pending[start..]
            .sort_by_key(|(id, _, _)| std::cmp::Reverse(host.view(*id).unwrap().visual.z_index));
    }
    SceneTree { nodes }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_host::{NativeHostConfig, ResolvedVisual, StickyConstraint};

    #[test]
    fn sibling_z_order_is_stable_and_detached_slots_are_ignored() {
        let mut host = GpuiNativeHost::new();
        let root = GpuiNativeHost::ROOT_ID;
        let [a, b, c, d] = [3, -1, 3, 0].map(|z_index| {
            let id = host.create_view(HostNodeKind::View, 0);
            host.insert_child(root, id, u32::MAX);
            host.set_visual(
                id,
                &ResolvedVisual {
                    z_index,
                    ..Default::default()
                },
            );
            id
        });
        host.remove_child(root, d);
        let ids: Vec<_> = build_scene(&host).nodes.iter().map(|n| n.id).collect();
        assert_eq!(ids, [root, b, a, c]);
    }

    #[test]
    fn horizontal_list_clamps_scroll_and_rebinds_slots_in_content_order() {
        let mut host = GpuiNativeHost::new();
        let list = host.create_view(HostNodeKind::List, 0);
        host.insert_child(GpuiNativeHost::ROOT_ID, list, 0);
        host.set_frame(list, 10., 5., 50., 32.);
        host.set_list_config(
            list,
            &ListConfig {
                item_count: 1_000_000,
                item_height: 20.,
                horizontal: 1,
                flags: 0,
            },
        );
        for i in 0..8 {
            let slot = host.create_view(HostNodeKind::View, 0);
            host.insert_child(list, slot, i);
            host.set_frame(slot, 0., 0., 20., 32.);
        }
        host.on_commit_end();
        host.list_scroll_to(list, 21_000_000., false);
        let scene = build_scene(&host);
        assert_eq!(scene.nodes[1].scroll, (19_999_950., 0.));
        let geometry = scene.nodes[1].list.unwrap();
        assert_eq!(
            geometry.row_frame(999_999),
            Some(Frame::new(30., 0., 20., 32.))
        );
        let last = scene
            .nodes
            .iter()
            .find(|node| node.row == Some(999_999))
            .unwrap();
        assert_eq!((last.bounds.x, last.bounds.y), (40., 5.));
        assert_eq!(host.commit_count(), 1);
    }

    #[test]
    fn fixed_box_escapes_scrollport_and_keeps_the_unsnapped_layer_frame() {
        let mut host = GpuiNativeHost::new();
        let id = host.create_view(HostNodeKind::View, 0);
        host.set_sticky(id, Some(&StickyConstraint { edge_mask: 16, ..Default::default() }));
        let viewport = Bounds { x: 0., y: 0., w: 320., h: 480. };
        let clip = Bounds { w: 40., h: 20., ..viewport };
        let parent = PaintContext::root(translated(Matrix::IDENTITY, -5., -30.), Some(clip), (5., 30.));
        let frame = Bounds { x: 2.25, y: 4.5, w: 20.5, h: 12. };
        let placed = parent.place(host.view(id).unwrap(), frame, Some(viewport));
        assert_eq!(placed.bounds, frame);
        assert_eq!(placed.clip, Some(viewport));
        let child = parent.children(&placed, (0., 0.), None, placed.clip);
        assert_eq!(child.accumulated, (0., 0.));
    }

    #[test]
    fn sticky_child_uses_scrollport_before_parent_transform() {
        let mut host = GpuiNativeHost::new();
        let scroll = host.create_view(HostNodeKind::ScrollView, 0);
        let label = host.create_view(HostNodeKind::Text, 0);
        host.insert_child(GpuiNativeHost::ROOT_ID, scroll, 0);
        host.insert_child(scroll, label, 0);
        host.set_frame(scroll, 10., 20., 100., 80.);
        host.set_frame(label, 0., 0., 20., 12.);
        host.set_scroll_to(scroll, 0., 40., false);
        host.set_transform_direct(
            scroll,
            &Transform2D {
                a: 2.,
                d: 2.,
                ..Default::default()
            },
            50.,
            50.,
        );
        host.set_opacity_direct(scroll, 0.5);
        host.set_opacity_direct(label, 0.75);
        host.set_sticky(
            label,
            Some(&StickyConstraint {
                edge_mask: 1,
                inset_top: 4.,
                flow_h: 12.,
                limit_h: 200.,
                ..Default::default()
            }),
        );
        let scene = build_scene(&host);
        let text = &scene.nodes[2];
        assert_eq!(
            (text.bounds.x, text.bounds.y, text.bounds.h),
            (-40., -12., 24.)
        );
        assert_eq!(text.world_opacity, 0.375);
        assert_eq!(text.clip, Some(scene.nodes[1].bounds));
    }
}
