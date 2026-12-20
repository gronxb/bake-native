//! The snapshot borrows an immutable buffer until the next host mutation.
//! Only indices and geometry survive a frame. No payloads or document pointers.
use std::cell::{Cell, OnceCell};

use super::{
    Bounds, GpuiNativeHost, GpuiRetainedView, GpuiViewId, Matrix, PaintContext, SceneNode,
    SceneTree,
};
use bake_host::HostNodeKind;

#[derive(Default)]
pub(crate) struct SceneCache {
    ready: OnceCell<Box<Buffer>>,
    editing: Cell<Option<Box<Buffer>>>,
}

impl SceneCache {
    // Move the buffer out of the published snapshot only on the first write.
    fn begin(&mut self) -> Option<&mut Buffer> {
        if let Some(buffer) = self.ready.take() {
            *self.editing.get_mut() = Some(buffer);
        }
        self.editing.get_mut().as_deref_mut()
    }

    pub(crate) fn invalidate(&mut self) {
        if let Some(buffer) = self.begin() {
            buffer.rebuild = true;
        }
    }

    pub(crate) fn mark_direct(&mut self, id: GpuiViewId) {
        let Some(buffer) = self.begin() else { return };
        if buffer.rebuild {
            return;
        }
        // Detached views and unbound list slots have no scene index.
        let Some(i) = buffer.by_id[id.0] else { return };
        if buffer.links[i].dirty == Dirty::Clean {
            buffer.links[i].dirty = Dirty::Root;
            buffer.dirty.push(i);
        }
    }

    pub(super) fn snapshot<'a>(&'a self, host: &'a GpuiNativeHost) -> SceneTree<'a> {
        let mut visited = 0;
        let buffer = self.ready.get_or_init(|| {
            let mut buffer = self.editing.take().unwrap_or_default();
            if buffer.rebuild || buffer.nodes.is_empty() {
                buffer.build(host);
                visited = buffer.nodes.len();
            } else {
                visited = buffer.update(host);
            }
            buffer
        });
        SceneTree {
            nodes: &buffer.nodes,
            host,
            visited,
        }
    }
}

#[derive(PartialEq)]
enum Dirty {
    Clean,
    Root,
    Covered,
}

struct Link {
    parent: Option<usize>,
    end: usize,
    frame: Bounds,
    children: PaintContext,
    dirty: Dirty,
}

struct Pending {
    id: GpuiViewId,
    parent: Option<usize>,
    slot: usize,
}

#[derive(Default)]
struct Buffer {
    nodes: Vec<SceneNode>,
    links: Vec<Link>,
    by_id: Vec<Option<usize>>,
    pending: Vec<Pending>,
    dirty: Vec<usize>,
    rebuild: bool,
}

impl Buffer {
    fn build(&mut self, host: &GpuiNativeHost) {
        self.nodes.clear();
        self.links.clear();
        self.dirty.clear();
        self.by_id.clear();
        self.by_id.resize(host.render_state().len(), None);
        self.pending.push(Pending {
            id: GpuiNativeHost::ROOT_ID,
            parent: None,
            slot: 0,
        });
        while let Some(Pending { id, parent, slot }) = self.pending.pop() {
            let view = host.view(id).expect("attached GPUI slot");
            let mut frame = view.frame;
            let link = view.paint_link();
            if link.tag != 0 {
                if GpuiViewId::from_link(link) != Some(id) {
                    continue;
                }
                let [x, y, w, h] = link.xywh;
                frame = bake_host::Frame::new(x, y, w, h);
            }
            let mut row = None;
            if let Some(parent) = parent {
                let container = host.view(self.nodes[parent].id).unwrap();
                if let (Some(_), Some(list)) = (container.list_config, container.list.as_deref()) {
                    let len = list.viewport_len(container.frame.w, container.frame.h);
                    let Some((bound, pos)) = list.slot_placement(slot, len) else {
                        continue;
                    };
                    (frame.x, frame.y) = pos;
                    row = Some(bound);
                }
            }
            let i = self.nodes.len();
            self.by_id[id.0] = Some(i);
            let frame = Bounds {
                x: frame.x,
                y: frame.y,
                w: frame.w,
                h: frame.h,
            };
            let (node, children) = self.place(parent, id, view, frame, row);
            self.nodes.push(node);
            self.links.push(Link {
                parent,
                end: i + 1,
                frame,
                children,
                dirty: Dirty::Clean,
            });

            // Doc already linked the slots in CSS paint order. Reverse for LIFO.
            self.pending
                .extend(
                    view.children
                        .iter()
                        .enumerate()
                        .rev()
                        .map(|(slot, &id)| Pending {
                            id,
                            parent: Some(i),
                            slot,
                        }),
                );
        }
        // In reverse preorder each child already knows its exclusive end.
        for i in (1..self.links.len()).rev() {
            let parent = self.links[i].parent.unwrap();
            self.links[parent].end = self.links[parent].end.max(self.links[i].end);
        }
        self.dirty.reserve(self.nodes.len());
        self.rebuild = false;
    }

    fn update(&mut self, host: &GpuiNativeHost) -> usize {
        let mut visited = 0;
        // Each marked node scans only up to the next marked descendants,
        // which scan their own ranges. This remains linear in the union of
        // dirty subtrees even if every node was written in reverse order.
        if self.dirty.len() > 1 {
            for &start in &self.dirty {
                let mut i = start + 1;
                while i < self.links[start].end {
                    let link = &mut self.links[i];
                    if link.dirty == Dirty::Clean {
                        i += 1;
                    } else {
                        link.dirty = Dirty::Covered;
                        i = link.end;
                    }
                }
            }
        }
        for &start in &self.dirty {
            if self.links[start].dirty != Dirty::Root {
                continue;
            }
            for i in start..self.links[start].end {
                let old = &self.nodes[i];
                let link = &self.links[i];
                let view = host.view(old.id).unwrap();
                let (node, children) = self.place(link.parent, old.id, view, link.frame, old.row);
                self.nodes[i] = node;
                self.links[i].children = children;
                self.links[i].dirty = Dirty::Clean;
                visited += 1;
            }
        }
        self.dirty.clear();
        visited
    }

    fn place(
        &self,
        parent: Option<usize>,
        id: GpuiViewId,
        view: &GpuiRetainedView,
        frame: Bounds,
        row: Option<usize>,
    ) -> (SceneNode, PaintContext) {
        let context = match parent {
            Some(i) => self.links[i].children,
            None => PaintContext::root(Matrix::IDENTITY, None, (0., 0.)),
        };
        let p = context.place(view, frame, None);
        let scrollport = matches!(view.kind, HostNodeKind::ScrollView | HostNodeKind::List);
        let content_clip = if scrollport || view.layer.overflow_clip {
            Some(p.clipped_to(p.bounds))
        } else {
            p.clip
        };
        let scroll = view.scroll_offset;
        let children = context.children(
            &p,
            scroll,
            scrollport.then_some((frame.w, frame.h)),
            content_clip,
        );
        let node = SceneNode {
            id,
            transform: p.transform,
            opacity: p.opacity,
            world: p.world.into(),
            bounds: p.bounds,
            world_opacity: p.world_opacity,
            clip: p.clip,
            content_clip,
            scroll,
            row,
        };
        (node, children)
    }
}
