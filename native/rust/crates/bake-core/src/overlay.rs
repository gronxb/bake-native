//! Top-layer stacking, focus and anchor positioning.

use crate::node::Node;
use crate::style::Frame;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TopLayerEntry {
    pub node: *mut Node,
    pub is_modal: bool,
    /// The layer is a modal or lies above one, so it belongs to the OS window and not to the page.
    /// Only [`OverlayStack::place_layers`] writes it; hosts read it.
    pub in_window: bool,
    pub explicit: bool,
    pub trap: bool,
    pub sequence: u64,
    pub last_focus: *mut Node,
    pub prev_focus: *mut Node,
    /// The keyboard was open when the layer opened, so it comes back with the focus of [`Self::prev_focus`].
    pub keyboard_was_open: bool,
}

/// Modal geometry always comes from one window. Use either both overrides or neither.
#[derive(Debug, Clone, Copy)]
pub(crate) struct ModalViewport {
    pub size: (f32, f32),
    pub insets: [f32; 4],
}

#[derive(Debug, Clone, Default)]
pub struct OverlayStack {
    pub entries: Vec<TopLayerEntry>,
    modal_viewport: Option<ModalViewport>,
    sequence: u64,
    outside_down: Option<u64>,
    pub(crate) pending_focus: Option<*mut Node>,
    /// The pending focus comes from an overlay that closed. If its opener cannot take it, the page
    /// gets no focus: a message that closes must not focus a field and open the keyboard.
    pub(crate) pending_from_overlay: bool,
    /// The pending focus comes from a layer that opened while the keyboard was closed.
    pub(crate) pending_without_keyboard: bool,
}

impl OverlayStack {
    pub(crate) fn modal_viewport(&self) -> Option<ModalViewport> {
        self.modal_viewport
    }

    pub(crate) fn set_modal_viewport(&mut self, next: Option<ModalViewport>) -> bool {
        let changed = match (self.modal_viewport, next) {
            (Some(old), Some(new)) => {
                (old.size.0 - new.size.0).abs() > 0.5
                    || (old.size.1 - new.size.1).abs() > 0.5
                    || (0..4).any(|i| (old.insets[i] - new.insets[i]).abs() > 0.01)
            }
            (None, None) => false,
            _ => true,
        };
        if changed {
            self.modal_viewport = next;
        }
        changed
    }

    pub fn show_modal(&mut self, node: *mut Node, prev_focus: *mut Node, keyboard_was_open: bool) {
        if node.is_null() {
            return;
        }
        if !self.entries.iter().any(|e| e.node == node) {
            self.sequence += 1;
            self.entries.push(TopLayerEntry {
                node,
                is_modal: true,
                // `place_layers` moves it there, and tells.
                in_window: false,
                explicit: false,
                trap: true,
                sequence: self.sequence,
                last_focus: std::ptr::null_mut(),
                prev_focus,
                keyboard_was_open,
            });
        }
    }

    /// Removes `node` from the top layer and returns its saved previous focus target if any.
    pub fn hide(&mut self, node: *mut Node) -> Option<*mut Node> {
        if let Some(pos) = self.entries.iter().position(|e| e.node == node) {
            let entry = self.entries.remove(pos);
            Some(entry.prev_focus)
        } else {
            None
        }
    }

    pub fn has_modal(&self) -> bool {
        self.entries.iter().any(|e| e.is_modal)
    }

    pub fn focus_scope(&self) -> Option<*mut Node> {
        self.entries.iter().rev().find(|e| e.trap).map(|e| e.node)
    }

    /// The layer that `node` is in: the nearest open one.
    pub(crate) unsafe fn layer_of(&self, mut node: *mut Node) -> Option<*mut Node> {
        while !node.is_null() {
            if self.is_open(node) {
                return Some(node);
            }
            node = (*node).parent;
        }
        None
    }

    /// The layers that the focus and assistive technology reach while one traps the focus: the top
    /// one that does, then each layer above it. `None` without such a layer: nothing is covered.
    pub(crate) fn reachable(&self) -> Option<&[TopLayerEntry]> {
        let trap = self.entries.iter().rposition(|e| e.trap)?;
        Some(&self.entries[trap..])
    }

    /// Whether `node` is in one of the [`Self::reachable`] layers, or nothing is covered.
    pub unsafe fn is_reachable(&self, node: *const Node) -> bool {
        self.reachable().is_none_or(|layers| {
            let layer = self.layer_of(node.cast_mut());
            layers.iter().any(|e| Some(e.node) == layer)
        })
    }

    /// The controls that may have the focus while a layer traps it, in the order of the tab key:
    /// those of the trapping layer, then those of each layer above it. `None` without such a layer.
    pub(crate) unsafe fn focus_order(&self) -> Option<Vec<*mut Node>> {
        let mut order = Vec::new();
        for entry in self.reachable()? {
            // A layer can be a descendant of another one. Each control counts for its own layer.
            let controls = crate::events::collect_focus_order(entry.node);
            order.extend(controls.into_iter().filter(|&n| self.layer_of(n) == Some(entry.node)));
        }
        Some(order)
    }

    pub fn top_modal(&self) -> Option<*mut Node> {
        self.top_blocker().map(|e| e.node)
    }

    pub(crate) fn top_blocker(&self) -> Option<&TopLayerEntry> {
        self.entries.iter().rev().find(|e| e.is_modal)
    }

    /// Identify a press by the live show and its target. A hide and reshow of the
    /// same node is a new show, even when its level and view have not changed.
    pub fn press_target(&self, hit: Option<u64>) -> Option<(u64, Option<u64>)> {
        self.top_blocker().filter(|e| e.explicit).map(|e| (e.sequence, hit))
    }

    /// One primary contact per document. Hosts retain the OS pointer ID and
    /// deliver only its matching release, or cancel on drag and interruption.
    pub fn begin_outside(&mut self, hit: *mut Node) {
        self.outside_down = self.top_blocker()
            .filter(|e| e.explicit && e.node == hit)
            .map(|e| e.sequence);
    }

    pub fn cancel_outside(&mut self) {
        self.outside_down = None;
    }

    pub fn take_outside(&mut self) -> Option<*mut Node> {
        let show = self.outside_down.take()?;
        self.top_blocker().filter(|e| e.sequence == show).map(|e| e.node)
    }

    pub fn is_open(&self, node: *const Node) -> bool {
        self.entries.iter().any(|e| e.node as *const Node == node)
    }

    pub fn top_layer_rank(&self, node: *const Node) -> Option<usize> {
        self.entries.iter().position(|e| e.node as *const Node == node)
    }

    pub fn is_modal(&self, node: *const Node) -> bool {
        self.entries
            .iter()
            .any(|e| e.is_modal && e.node as *const Node == node)
    }

    /// Whether `node` is a layer of the OS window: a modal, or a layer above one.
    pub fn in_window(&self, node: *const Node) -> bool {
        self.entries
            .iter()
            .any(|e| e.in_window && e.node as *const Node == node)
    }

    /// Decide again which layers belong to the window, after the stack changed. Calls `moved` with
    /// each layer that went from the page to the window or back.
    pub(crate) fn place_layers(&mut self, mut moved: impl FnMut(*mut Node)) {
        let mut in_window = false;
        for entry in &mut self.entries {
            in_window |= entry.is_modal;
            if entry.in_window != in_window {
                entry.in_window = in_window;
                moved(entry.node);
            }
        }
    }

    pub fn remove_node(&mut self, node: *mut Node) {
        if self.pending_focus == Some(node) {
            self.pending_focus = Some(std::ptr::null_mut());
        }
        self.entries.retain(|e| e.node != node);
        for e in &mut self.entries {
            if e.last_focus == node { e.last_focus = std::ptr::null_mut(); }
            if e.prev_focus == node {
                e.prev_focus = std::ptr::null_mut();
            }
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloseAction {
    None,
    DismissNode {
        node: *mut Node,
        restore_focus: *mut Node,
    },
}

/// Post-layout CSS anchor positioning placement with viewport flip-block / flip-inline.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AnchorPlacement {
    pub x: f32,
    pub y: f32,
    pub flipped_block: bool,
    pub flipped_inline: bool,
}

pub fn position_anchored(
    anchor: Frame,
    popover_w: f32,
    popover_h: f32,
    viewport_w: f32,
    viewport_h: f32,
    gap: f32,
    prefer_above: bool,
) -> AnchorPlacement {
    let mut y = if prefer_above {
        anchor.y - popover_h - gap
    } else {
        anchor.y + anchor.h + gap
    };
    let mut flipped_block = false;
    if !prefer_above && y + popover_h > viewport_h && anchor.y - popover_h - gap >= 0.0 {
        y = anchor.y - popover_h - gap;
        flipped_block = true;
    } else if prefer_above && y < 0.0 && anchor.y + anchor.h + gap + popover_h <= viewport_h {
        y = anchor.y + anchor.h + gap;
        flipped_block = true;
    }
    y = y.clamp(0.0, (viewport_h - popover_h).max(0.0));

    let mut x = anchor.x;
    let mut flipped_inline = false;
    if x + popover_w > viewport_w {
        let aligned_end = anchor.x + anchor.w - popover_w;
        if aligned_end >= 0.0 {
            x = aligned_end;
            flipped_inline = true;
        }
    }
    x = x.clamp(0.0, (viewport_w - popover_w).max(0.0));

    AnchorPlacement {
        x,
        y,
        flipped_block,
        flipped_inline,
    }
}
