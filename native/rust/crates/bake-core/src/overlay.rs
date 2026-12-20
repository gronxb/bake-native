//! Popovers, modal dialogs, top-layer stack, anchor positioning, and close-watcher stack.

use crate::node::Node;
use crate::style::Frame;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PopoverMode {
    None,
    Auto,
    Manual,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TopLayerEntry {
    pub node: *mut Node,
    pub is_modal: bool,
    pub explicit: bool,
    pub trap: bool,
    pub sequence: u64,
    pub last_focus: *mut Node,
    pub light_dismiss: bool,
    pub prev_focus: *mut Node,
    /// The element that showed the popover (`showPopover({ source })`, a `popovertarget`
    /// button), or null. A press inside it does not light-dismiss the popover: its own handler
    /// toggles it, as on the web.
    pub source: *mut Node,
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
    pub close_watchers: Vec<u32>,
    modal_viewport: Option<ModalViewport>,
    sequence: u64,
    pub(crate) pending_focus: Option<*mut Node>,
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

    pub fn show_popover(&mut self, node: *mut Node, light_dismiss: bool, prev_focus: *mut Node, source: *mut Node) {
        if node.is_null() {
            return;
        }
        if light_dismiss {
            // HTML popover="auto": close any non-ancestor auto popovers
            self.entries.retain(|e| e.is_modal || !e.light_dismiss || e.node == node);
        }
        if !self.entries.iter().any(|e| e.node == node) {
            self.sequence += 1;
            self.entries.push(TopLayerEntry {
                node,
                is_modal: false,
                explicit: false,
                trap: false,
                sequence: self.sequence,
                last_focus: std::ptr::null_mut(),
                light_dismiss,
                prev_focus,
                source,
            });
        }
    }

    /// The popover a press on `hit` (null: on nothing) light-dismisses, if any: the top entry
    /// when it is an auto popover, no modal is open, and `hit` is neither inside the popover nor
    /// inside the element that showed it (HTML's light dismiss, where the invoker counts as part
    /// of its popover). `within(node, ancestor)` says whether `node` is `ancestor` or inside it.
    pub fn light_dismiss_target(
        &self,
        hit: *const Node,
        within: impl Fn(*const Node, *const Node) -> bool,
    ) -> Option<*mut Node> {
        if self.has_modal() {
            return None;
        }
        let top = self.entries.last().filter(|t| t.light_dismiss && !t.node.is_null())?;
        let inside = !hit.is_null()
            && (within(hit, top.node) || (!top.source.is_null() && within(hit, top.source)));
        (!inside).then_some(top.node)
    }

    pub fn show_modal(&mut self, node: *mut Node, prev_focus: *mut Node) {
        if node.is_null() {
            return;
        }
        if !self.entries.iter().any(|e| e.node == node) {
            self.sequence += 1;
            self.entries.push(TopLayerEntry {
                node,
                is_modal: true,
                explicit: false,
                trap: true,
                sequence: self.sequence,
                last_focus: std::ptr::null_mut(),
                light_dismiss: false,
                prev_focus,
                source: std::ptr::null_mut(),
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

    /// Handle Escape / Android Back press: pops top close-watcher or top dismissible overlay.
    pub fn request_close(&mut self) -> CloseAction {
        if let Some(watcher_id) = self.close_watchers.pop() {
            return CloseAction::CloseWatcher(watcher_id);
        }
        if let Some(top) = self.entries.last().copied() {
            if !top.explicit && (top.light_dismiss || top.is_modal) {
                self.entries.pop();
                return CloseAction::DismissNode {
                    node: top.node,
                    restore_focus: top.prev_focus,
                };
            }
        }
        CloseAction::None
    }

    pub fn register_close_watcher(&mut self, id: u32) {
        if !self.close_watchers.contains(&id) {
            self.close_watchers.push(id);
        }
    }

    pub fn unregister_close_watcher(&mut self, id: u32) {
        self.close_watchers.retain(|&x| x != id);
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
            if e.source == node {
                e.source = std::ptr::null_mut();
            }
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloseAction {
    None,
    CloseWatcher(u32),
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

#[cfg(test)]
mod light_dismiss_tests {
    use super::*;

    // Nodes are only compared here, never read: small addresses stand for them, and `PARENT`
    // gives the tree (child, parent): the trigger 3 sits in its anchor 2 in the page 1; the
    // popover 4 holds the item 5; 6 is another button in the page.
    const PARENT: [(usize, usize); 4] = [(2, 1), (3, 2), (5, 4), (6, 1)];

    fn n(id: usize) -> *mut Node {
        id as *mut Node
    }

    fn within(node: *const Node, ancestor: *const Node) -> bool {
        let mut cur = node as usize;
        loop {
            if cur == ancestor as usize {
                return true;
            }
            match PARENT.iter().find(|(c, _)| *c == cur) {
                Some(&(_, p)) => cur = p,
                None => return false,
            }
        }
    }

    fn shown(light_dismiss: bool, source: *mut Node) -> OverlayStack {
        let mut stack = OverlayStack::default();
        stack.show_popover(n(4), light_dismiss, std::ptr::null_mut(), source);
        stack
    }

    #[test]
    fn a_press_inside_the_popover_or_its_source_keeps_it_open() {
        let stack = shown(true, n(2));
        assert_eq!(stack.light_dismiss_target(n(5), within), None, "inside the popover");
        assert_eq!(stack.light_dismiss_target(n(2), within), None, "on the source");
        assert_eq!(stack.light_dismiss_target(n(3), within), None, "inside the source");
    }

    #[test]
    fn a_press_anywhere_else_dismisses_the_top_auto_popover() {
        let stack = shown(true, n(2));
        assert_eq!(stack.light_dismiss_target(n(6), within), Some(n(4)));
        assert_eq!(stack.light_dismiss_target(n(1), within), Some(n(4)), "the source's ancestor");
        assert_eq!(stack.light_dismiss_target(std::ptr::null(), within), Some(n(4)), "nothing");
        // Without a source the trigger is outside like any other node.
        assert_eq!(shown(true, std::ptr::null_mut()).light_dismiss_target(n(3), within), Some(n(4)));
    }

    #[test]
    fn manual_popovers_and_open_modals_are_never_light_dismissed() {
        assert_eq!(shown(false, n(2)).light_dismiss_target(n(6), within), None);
        let mut stack = shown(true, n(2));
        stack.show_modal(n(7), std::ptr::null_mut());
        assert_eq!(stack.light_dismiss_target(n(6), within), None);
    }

    #[test]
    fn a_removed_source_no_longer_shields_its_old_address() {
        let mut stack = shown(true, n(2));
        stack.remove_node(n(2));
        assert_eq!(stack.entries[0].source, std::ptr::null_mut());
        assert_eq!(stack.light_dismiss_target(n(3), within), Some(n(4)));
    }
}
