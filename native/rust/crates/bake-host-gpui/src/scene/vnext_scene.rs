//! Paint-order snapshot for the retained desktop host. A snapshot borrows the
//! payloads until paint finishes, so no string or run array needs to be copied.
use bake_core::style::Frame as Bounds;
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

#[derive(Clone, Copy, Default)]
struct PaintContext {
    world: Transform2D,
    opacity: f32,
    clip: Option<Bounds>,
    accumulated: (f32, f32),
    nearest: (f32, f32),
    viewport: (f32, f32),
}

impl PaintContext {
    fn place(&self, view: &GpuiRetainedView, frame: Frame) -> (Transform2D, (f32, f32)) {
        let shift = view.sticky.map_or((0., 0.), |s| {
            if s.edge_mask & 16 != 0 {
                self.accumulated
            } else {
                s.offset_for_scroll(
                    self.nearest.0,
                    self.nearest.1,
                    self.viewport.0,
                    self.viewport.1,
                )
            }
        });
        let transform = view.paint_transform();
        let Frame { x, y, w, h } = frame;
        let world = world_transform(
            self.world.into(),
            Bounds { x, y, w, h },
            shift,
            transform.matrix.into(),
            (transform.origin_x, transform.origin_y),
        );
        (world.into(), shift)
    }
}

/// Snapshot only reachable slots. No commit, layout, callback or document access.
pub fn build_scene(host: &GpuiNativeHost) -> SceneTree<'_> {
    let root = GpuiNativeHost::ROOT_ID;
    let initial = PaintContext {
        opacity: 1.,
        ..Default::default()
    };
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
        let (world, shift) = parent.place(view, frame);
        let bounds = transform_aabb(frame.w, frame.h, world.into());
        let clip = if view.sticky.is_some_and(|s| s.edge_mask & 16 != 0) {
            None
        } else {
            parent.clip
        };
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
        let scroll = match list {
            Some(l) if l.state.horizontal => (l.state.scroll_offset, 0.),
            Some(l) => (0., l.state.scroll_offset),
            None => view.scroll_to.map_or((0., 0.), |(x, y, _)| (x, y)),
        };
        let opacity = view.paint_opacity();
        let world_opacity = parent.opacity * opacity;
        nodes.push(SceneNode {
            id,
            view,
            transform: view.paint_transform(),
            opacity,
            world,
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
        let child = PaintContext {
            world: Transform2D::multiply(
                world,
                Transform2D {
                    tx: -scroll.0,
                    ty: -scroll.1,
                    ..Transform2D::IDENTITY
                },
            ),
            opacity: world_opacity,
            clip: content_clip,
            accumulated: (
                parent.accumulated.0 - shift.0 + scroll.0,
                parent.accumulated.1 - shift.1 + scroll.1,
            ),
            nearest: if scrollport {
                scroll
            } else {
                (parent.nearest.0 - shift.0, parent.nearest.1 - shift.1)
            },
            viewport: if scrollport {
                (frame.w, frame.h)
            } else {
                parent.viewport
            },
        };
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
