//! Core zero-hop host trait implemented by every BakeNative platform backend and test mock.

use crate::types::{
    ControlPatch, CustomPayload, FocusChange, HostNodeKind, HttpReq, ListConfig, ModuleCall, NodeId,
    ResolvedA11y, ResolvedImage, ResolvedTextRuns, ResolvedVisual, Size, StickyConstraint,
    TextMeasureReq, Transform2D,
};

/// Direct, zero-serialization host mutation and OS capability contract.
///
/// # Borrowed payloads
/// As in the C vtable, each call is synchronous. Callers must keep every
/// pointer/length pair in a `Resolved*` or other payload (including nested text
/// runs) aligned, initialized, readable and immutable for the whole call.
/// Implementations may borrow those slices only until the call returns.
/// Copy any data needed by deferred work before returning. Copying a raw
/// descriptor alone does not extend the lifetime of its buffers.
pub trait NativeHostConfig {
    type View: Copy + Eq + std::fmt::Debug;

    /// Text is drawn from the frame of `set_frame`, not from the exact one. The core then adds the
    /// distance between the two to the insets of a text. The pieces of a paragraph (`paint::INLINE_TEXT`)
    /// are then counted from its content box: the host adds the insets it has when it draws.
    const DRAWS_IN_SNAPPED_FRAMES: bool = true;

    /// The host breaks the lines of a text itself. The core then tells it when it made the
    /// box for unbroken lines ([`ResolvedTextRuns::unbroken`]). Every other host gets `false`
    /// and no call for it.
    const BREAKS_LINES: bool = false;

    /// The operating system draws the switch, and dims a disabled one by itself. The core dims it for a host
    /// that draws the switch itself.
    const SYSTEM_DRAWS_SWITCH: bool = true;

    /// The main pointer is a mouse: `@media` and `matchMedia` answer `hover: hover` and `pointer: fine`.
    /// A host for touch answers `none` and `coarse`, as Chromium on a phone.
    const HAS_FINE_POINTER: bool = true;

    /// Handles round-trip through a node's opaque slot. The null handle maps to null.
    fn view_to_raw(view: Self::View) -> *mut std::ffi::c_void;
    fn view_from_raw(raw: *mut std::ffi::c_void) -> Self::View;

    /// Transitional access to optional callbacks outside the native ABI.
    fn legacy_callbacks(&self) -> Option<&dyn std::any::Any> {
        None
    }

    fn null_view() -> Self::View;

    // -- Tree lifecycle --
    fn create_view(&mut self, kind: HostNodeKind, custom_type: u32) -> Self::View;
    fn release_view(&mut self, view: Self::View);
    fn insert_child(&mut self, parent: Self::View, child: Self::View, index: u32);
    /// Link an existing slot at a paint index. This never records its contents again.
    fn link_slot(&mut self, parent: Self::View, child: Self::View, index: u32) -> Option<&mut crate::paint::PaintItem> {
        self.insert_child(parent, child, index);
        None
    }
    fn remove_child(&mut self, parent: Self::View, child: Self::View);

    // -- Layout & Visual --
    fn set_frame(&mut self, view: Self::View, x: f32, y: f32, w: f32, h: f32);
    fn set_visual(&mut self, view: Self::View, visual: &ResolvedVisual);
    /// Hosts that can move attached children without losing focus accept an insertion of a child
    /// that has a parent, without a removal before it. The view must stay in the window all along.
    /// `index` counts the children of `parent` without it. An `index` past the end means last.
    fn can_move_children(&self) -> bool { false }

    /// Reserve final, aligned host storage. Legacy hosts consume the visual instead.
    fn reserve_paint(&mut self, view: Self::View, visual: &ResolvedVisual, _span: crate::paint::PaintSpan) -> Option<&mut [u32]> {
        self.set_visual(view, visual);
        None
    }
    /// Arena hosts record in place. Synchronous hosts consume the completed
    /// span before returning, without a second host call to finish the write.
    fn with_paint(
        &mut self, view: Self::View, visual: &ResolvedVisual, span: crate::paint::PaintSpan,
        record: impl FnOnce(&mut [u32]),
    ) {
        if let Some(words) = self.reserve_paint(view, visual, span) {
            record(words);
        }
    }

    fn with_link(
        &mut self, parent: Self::View, child: Self::View, index: u32,
        record: impl FnOnce(&mut crate::paint::PaintItem),
    ) {
        if let Some(item) = self.link_slot(parent, child, index) {
            record(item);
        }
    }

    fn supports_transform(&self) -> bool {
        true
    }
    fn set_transform(&mut self, view: Self::View, t: &Transform2D, ox: f32, oy: f32);
    fn set_text(&mut self, view: Self::View, runs: &ResolvedTextRuns);
    /// New `[top, right, bottom, left]` insets for the text of the last `set_text`, and whether its lines
    /// are [unbroken](ResolvedTextRuns::unbroken) there. In one commit a text gets this or `set_text`,
    /// never both. A host that returns `false` gets `set_text` instead.
    fn set_text_insets(&mut self, _view: Self::View, _insets: [f32; 4], _unbroken: bool) -> bool {
        false
    }
    fn set_image(&mut self, view: Self::View, img: &ResolvedImage);
    fn set_control(&mut self, view: Self::View, patch: &ControlPatch);
    fn set_custom(&mut self, view: Self::View, payload: &CustomPayload);
    fn set_sticky(&mut self, view: Self::View, sticky: Option<&StickyConstraint>);
    fn set_scroll_to(&mut self, view: Self::View, x: f32, y: f32, animated: bool);
    /// A new view of a box that had another one stands where the box is, or the start of the content moved and took the
    /// offset with it. Nobody scrolled, so a host that sends the `scroll` events itself sends none for it.
    fn restore_scroll(&mut self, view: Self::View, x: f32, y: f32) {
        self.set_scroll_to(view, x, y, false);
    }
    /// A commit changed the `scrollLeft` or `scrollTop` of a scroll view, maybe while its offset in the host stays. After
    /// its `set_scroll_to`, if it has one. For a host that sends the `scroll` events itself: others ignore it.
    fn scroll_offset_changed(&mut self, _view: Self::View) {}
    /// The height of the page in the scroll view of the root, with the bottom padding of the root. Only when it changed,
    /// after the frames of the commit. A host that reads `content_height` itself ignores it.
    fn set_page_height(&mut self, _view: Self::View, _height: f32) {}
    /// How far the content of a scroll view can scroll on each axis, in CSS px: once for a new view, then only when it is
    /// another number of device pixels. After the frames of the commit, and before a `set_scroll_to` for that range. A host
    /// that asks the core for the range when it needs it ignores this.
    fn set_scroll_range(&mut self, _view: Self::View, _x: f32, _y: f32) {}
    /// Whether the scroller has an `onRefresh`, only when it changed. Before `set_refreshing` in one commit.
    fn set_on_refresh(&mut self, _view: Self::View, _on: bool) {}
    /// Every write of `refreshing`, also with the same value: that is the answer to a `refresh` event. Never in a
    /// commit without a write, so an event can wait through other commits.
    fn set_refreshing(&mut self, _view: Self::View, _refreshing: bool) {}

    // -- GPU hotpath --
    fn supports_direct_transform(&self) -> bool {
        true
    }
    fn supports_direct_opacity(&self) -> bool {
        true
    }
    fn set_transform_direct(&mut self, view: Self::View, t: &Transform2D, ox: f32, oy: f32);
    fn set_opacity_direct(&mut self, view: Self::View, opacity: f32);

    // -- Native recycled list --
    fn set_list_config(&mut self, view: Self::View, cfg: &ListConfig);
    fn list_scroll_to(&mut self, view: Self::View, offset: f32, animated: bool);

    // -- Input / A11y / Focus / Commit --
    fn set_handlers(&mut self, view: Self::View, node_id: NodeId, mask: u32);
    /// Android binds gesture settings in the same record as the scroll listener.
    /// Other hosts can resolve them from the tree when consuming the binding.
    fn set_scroll_handlers(
        &mut self, view: Self::View, node_id: NodeId, mask: u32, _interval: f32, _paging: bool, _events: bool,
    ) {
        self.set_handlers(view, node_id, mask);
    }
    fn set_a11y(&mut self, view: Self::View, a11y: &ResolvedA11y);
    fn set_focus(&mut self, view: Self::View, change: FocusChange);
    /// Returns `true` when the host buffers out-of-band updates (e.g. fixed-box `set_text`,
    /// `set_focus`, `set_scroll_to`, `list_scroll_to`) that need `on_commit_end()` even when
    /// the document tree has no pending layout/style dirty bits.
    fn has_pending_commit(&self) -> bool {
        false
    }
    fn on_commit_end(&mut self);

    // -- OS capabilities --
    fn supports_measure_text(&self) -> bool {
        true
    }
    fn measure_text(&mut self, req: &TextMeasureReq) -> Size;
    fn request_frame(&mut self);
    fn start_http(&mut self, req: &HttpReq);
    fn invoke_module(&mut self, call: &ModuleCall);
}
