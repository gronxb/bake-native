//! Retained desktop target for `Doc<GpuiNativeHost>`. Paint borrows the live table,
//! including GPU-only writes made between commits.
mod paint;
mod scrolled;
pub use paint::{BoxPaint, LayerProperties, PaintList};
use bake_host::paint::{PaintItem, PaintSpan};
use crate::host::DesktopFonts;
use std::cell::RefCell;
use std::collections::HashSet;
use std::ffi::c_void;
use std::rc::Rc;
use std::sync::Arc;

use self::scrolled::Scrolled;
use crate::text_field::{FieldLine, kept_lines};
use crate::virtual_list::{GpuiListConfig, GpuiVirtualListState};
use bake_core::list_goal::Request;

use bake_host::{
    ControlPatch, CustomPayload, FocusChange, Frame, HostNodeKind, HttpReq, ListConfig, ModuleCall, NativeHostConfig,
    NodeId, OwnedA11y, OwnedControlPatch, OwnedCustomPayload, OwnedHttpReq, OwnedImage, OwnedModuleCall,
    OwnedTextRuns, ResolvedA11y, ResolvedImage, ResolvedTextRuns, ResolvedVisual, Size, StickyConstraint,
    TextMeasureReq, Transform2D,
};
use bake_services::TimerScheduler;

#[repr(transparent)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct GpuiViewId(pub usize);

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct GpuiTransform {
    pub matrix: Transform2D,
    pub origin_x: f32,
    pub origin_y: f32,
}

/// The table owns every variable-length payload. No pointers into the document
/// survive a setter, so a paint pass only needs the root ID and this table.
#[derive(Debug)]
pub struct GpuiRetainedView {
    pub kind: HostNodeKind,
    pub custom_type: u32,
    pub parent: Option<GpuiViewId>,
    pub children: Vec<GpuiViewId>,
    pub frame: Frame,
    pub layer: LayerProperties,
    paint: paint::SlotPaint,
    pub transform: GpuiTransform,
    pub transform_direct: Option<GpuiTransform>,
    pub opacity_direct: Option<f32>,
    pub text_runs: Option<OwnedTextRuns>,
    pub image: Option<OwnedImage>,
    pub control: Option<OwnedControlPatch>,
    /// The lines of `control.value`, see [`kept_lines`].
    field_lines: Option<Arc<[FieldLine]>>,
    pub custom: Option<OwnedCustomPayload>,
    pub sticky: Option<StickyConstraint>,
    /// Current viewport position, independent of the last programmatic request.
    pub scroll_offset: (f32, f32),
    pub scroll_to: Option<(f32, f32, bool)>,
    pub list_config: Option<ListConfig>,
    pub(crate) list: Option<Box<GpuiVirtualListState>>,
    /// Both APIs write this single main-axis request for lists.
    pub list_scroll_to: Option<(f32, bool)>,
    /// It came with other parts of a commit, and only the end of the commit knows where that is.
    list_scroll_waits: bool,
    pub handlers: Option<(NodeId, u32)>,
    pub a11y: Option<OwnedA11y>,
    pub focused: bool,
}

impl GpuiRetainedView {
    fn new(kind: HostNodeKind, custom_type: u32) -> Self {
        Self {
            kind,
            custom_type,
            parent: None,
            children: Vec::new(),
            frame: Frame::ZERO,
            layer: LayerProperties::from(&ResolvedVisual::default()),
            paint: Default::default(),
            transform: GpuiTransform::default(),
            transform_direct: None,
            opacity_direct: None,
            text_runs: None,
            image: None,
            control: None,
            field_lines: None,
            custom: None,
            sticky: None,
            scroll_offset: (0., 0.),
            scroll_to: None,
            list_config: None,
            list: None,
            list_scroll_to: None,
            list_scroll_waits: false,
            handlers: None,
            a11y: None,
            focused: false,
        }
    }

    pub fn paint_transform(&self) -> GpuiTransform {
        self.transform_direct.unwrap_or(self.transform)
    }

    pub fn paint_opacity(&self) -> f32 {
        self.opacity_direct.unwrap_or(self.layer.opacity)
    }
}

#[derive(Debug)]
pub enum DesktopRequest {
    Http(OwnedHttpReq),
    Module(OwnedModuleCall),
}

pub struct GpuiNativeHost {
    views: Vec<Option<GpuiRetainedView>>,
    pub(crate) scene: crate::scene::retained::SceneCache,
    free: Vec<GpuiViewId>,
    dirty_lists: HashSet<GpuiViewId>,
    commits: u64,
    created: u32,
    measurement: Option<Rc<RefCell<DesktopFonts>>>,
    desktop: Option<crate::host::DesktopHostHandle>,
    requests: Vec<DesktopRequest>,
    pub(crate) scrolled: Scrolled,
    /// The document needs a frame. A flag, so that a page that scrolls allocates nothing for it.
    frame_requested: bool,
    pub timers: TimerScheduler<u64>,
}

impl Default for GpuiNativeHost {
    fn default() -> Self {
        Self::new()
    }
}

impl GpuiNativeHost {
    pub const ROOT_ID: GpuiViewId = GpuiViewId(1);

    pub fn new() -> Self {
        Self {
            views: vec![None, Some(GpuiRetainedView::new(HostNodeKind::Root, 0))],
            scene: Default::default(),
            free: Vec::new(),
            dirty_lists: HashSet::new(),
            commits: 0,
            created: 0,
            measurement: None,
            desktop: None,
            requests: Vec::new(),
            scrolled: Scrolled::default(),
            frame_requested: false,
            timers: TimerScheduler::new(),
        }
    }

    pub(crate) fn attach_desktop(&mut self, handle: crate::host::DesktopHostHandle) {
        self.desktop = Some(handle);
    }

    // The document holds a pointer to the contents. Refresh between commits
    // without moving the allocation when fonts or the text system change.
    pub(crate) fn set_measurement(&mut self, fonts: DesktopFonts) -> &RefCell<DesktopFonts> {
        match &mut self.measurement {
            Some(current) => {
                current.replace(fonts);
                current
            }
            slot @ None => slot.insert(Rc::new(RefCell::new(fonts))),
        }
    }

    pub fn views_created(&self) -> u32 {
        self.created
    }

    pub(crate) fn retained(&self, node: &bake_core::node::Node) -> Option<&GpuiRetainedView> {
        self.view(Self::view_from_raw(node.view))
    }

    /// The kept lines of the text field `node`. `None` while its value waits for the next commit.
    pub(crate) fn field_lines(&self, node: &bake_core::node::Node) -> Option<&Arc<[FieldLine]>> {
        if node.dirty & bake_core::node::DIRTY_CONTROL != 0 {
            return None;
        }
        self.retained(node)?.field_lines.as_ref()
    }

    /// The host moved `node`. A scroll of the app is noted by [`Self::app_scrolled`], and is no news here.
    pub(crate) fn record_scroll(&mut self, node: &bake_core::node::Node) {
        let id = Self::view_from_raw(node.view);
        if let Some(Some(view)) = self.views.get_mut(id.0) {
            let offset = (node.scroll_x, node.scroll_y);
            if view.scroll_offset != offset {
                self.scene.invalidate();
                view.scroll_offset = offset;
                self.scrolled.note(u64::from(node.layout_id));
                self.ask_to_tell_scrolls();
            }
        }
    }

    /// A scroll of the app moved `view`. The document binds the node of each scroll view and list, also without a handler.
    fn app_scrolled(&mut self, view: GpuiViewId) {
        if let Some((node, _)) = self.view(view).and_then(|view| view.handlers) {
            self.scrolled.note(node.bits());
            self.ask_to_tell_scrolls();
        }
    }

    /// Call when the runtime is there. What moved before it is told in the next frame.
    pub(crate) fn tell_waiting_scrolls(&mut self) {
        if self.scrolled.has_any() {
            self.ask_to_tell_scrolls();
        }
    }

    /// A page that is still otherwise draws no frame by itself.
    fn ask_to_tell_scrolls(&mut self) {
        if self.desktop.is_some() {
            self.request_frame();
        }
    }

    pub(crate) fn frame_requested(&self) -> bool {
        self.frame_requested
    }

    /// Call when the frame starts. A request from now on is for the next one.
    pub(crate) fn take_frame_request(&mut self) -> bool {
        std::mem::take(&mut self.frame_requested)
    }

    pub(crate) fn list_slot(&mut self, raw: *mut c_void) -> Option<&mut GpuiRetainedView> {
        let view = self.views.get_mut(Self::view_from_raw(raw).0)?.as_mut()?;
        if view.kind != HostNodeKind::List {
            return None;
        }
        self.scene.invalidate();
        Some(view)
    }

    fn wake(&self) {
        if let Some(handle) = &self.desktop {
            handle.wake();
        }
    }

    /// A zero-copy snapshot. Traverse children from ROOT_ID in paint order.
    /// Released slots may be reused by a later mutation.
    pub fn render_state(&self) -> &[Option<GpuiRetainedView>] {
        &self.views
    }

    pub fn view(&self, id: GpuiViewId) -> Option<&GpuiRetainedView> {
        self.views.get(id.0)?.as_ref()
    }

    fn view_mut(&mut self, id: GpuiViewId) -> &mut GpuiRetainedView {
        self.scene.invalidate();
        self.views[id.0].as_mut().expect("live GPUI view")
    }

    fn gpu_mut(&mut self, id: GpuiViewId) -> &mut GpuiRetainedView {
        self.scene.mark_direct(id);
        self.views[id.0].as_mut().expect("live GPUI view")
    }

    fn list_changed(&mut self, id: GpuiViewId) {
        // The live desktop measures slots and dispatches bind events after layout.
        if self.desktop.is_none() && self.view(id).is_some_and(|v| v.kind == HostNodeKind::List) {
            self.dirty_lists.insert(id);
        }
    }

    /// Wait for attachment to finish before sizing the slot pool.
    fn sync_lists(&mut self) {
        for id in self.dirty_lists.drain() {
            self.scene.invalidate();
            let Some(view) = &mut self.views[id.0] else {
                continue;
            };
            let Some(cfg) = view.list_config else {
                continue;
            };
            let config = GpuiListConfig::from(cfg);
            let len = config.viewport_len(view.frame.w, view.frame.h);
            let pool = view.children.len();
            let list = view
                .list
                .get_or_insert_with(|| Box::new(GpuiVirtualListState::new_with_config(config, pool)));
            list.begin_commit(config.edges, len);
            if std::mem::take(&mut view.list_scroll_waits) {
                list.wish(Request::Offset, view.list_scroll_to.map_or(0., |(offset, _)| offset));
            }
            list.sync_config_with_viewport(config, pool, len);
            view.scroll_offset = list.scroll_xy();
        }
    }

    /// Counts tree commits only. Direct writes are visible without a commit.
    pub fn commit_count(&self) -> u64 {
        self.commits
    }

    pub(crate) fn has_requests(&self) -> bool {
        !self.requests.is_empty()
    }

    /// Platform work in submission order, owned until the desktop loop takes it.
    pub fn drain_requests(&mut self) -> impl Iterator<Item = DesktopRequest> + '_ {
        self.requests.drain(..)
    }
}

impl NativeHostConfig for GpuiNativeHost {
    type View = GpuiViewId;

    // The scene paints from the exact frame of each node.
    const DRAWS_IN_SNAPPED_FRAMES: bool = false;
    const SYSTEM_DRAWS_SWITCH: bool = false;

    fn view_to_raw(view: Self::View) -> *mut c_void {
        std::ptr::without_provenance_mut(view.0)
    }

    fn view_from_raw(raw: *mut c_void) -> Self::View {
        GpuiViewId(raw.addr())
    }

    fn null_view() -> Self::View {
        GpuiViewId(0)
    }

    fn create_view(&mut self, kind: HostNodeKind, custom_type: u32) -> Self::View {
        self.scene.invalidate();
        self.created = self.created.saturating_add(1);
        let state = Some(GpuiRetainedView::new(kind, custom_type));
        if let Some(id) = self.free.pop() {
            self.views[id.0] = state;
            id
        } else {
            let id = GpuiViewId(self.views.len());
            self.views.push(state);
            id
        }
    }

    fn release_view(&mut self, view: Self::View) {
        if view == Self::ROOT_ID {
            return;
        }
        let Some(old) = self.views.get_mut(view.0).and_then(Option::take) else {
            return;
        };
        self.scene.invalidate();
        if let Some(parent) = old.parent {
            self.view_mut(parent).children.retain(|&c| c != view);
            self.list_changed(parent);
        }
        for child in old.children {
            self.view_mut(child).parent = None;
        }
        self.free.push(view);
    }

    fn insert_child(&mut self, parent: Self::View, child: Self::View, index: u32) {
        if let Some(previous) = self.view_mut(child).parent.replace(parent) {
            self.view_mut(previous).children.retain(|&c| c != child);
            self.list_changed(previous);
        }
        let children = &mut self.view_mut(parent).children;
        children.insert((index as usize).min(children.len()), child);
        self.list_changed(parent);
    }

    fn can_move_children(&self) -> bool {
        true
    }

    fn link_slot(&mut self, parent: Self::View, child: Self::View, index: u32) -> Option<&mut PaintItem> {
        self.insert_child(parent, child, index);
        Some(&mut self.view_mut(child).paint.link)
    }

    fn remove_child(&mut self, parent: Self::View, child: Self::View) {
        if self.view(child).is_some_and(|c| c.parent == Some(parent)) {
            self.view_mut(parent).children.retain(|&c| c != child);
            self.list_changed(parent);
            self.view_mut(child).parent = None;
        }
    }

    fn set_frame(&mut self, view: Self::View, x: f32, y: f32, w: f32, h: f32) {
        let slot = self.view_mut(view);
        slot.frame = Frame::new(x, y, w, h);
        // A frame change alone doesn't reattach the slot.
        slot.paint.link.xywh = [x, y, w, h];
        self.list_changed(view);
    }

    fn set_visual(&mut self, view: Self::View, visual: &ResolvedVisual) {
        let state = self.view_mut(view);
        state.layer = visual.into();
        state.opacity_direct = None;
    }

    fn reserve_paint(
        &mut self, view: Self::View, visual: &ResolvedVisual, span: PaintSpan,
    ) -> Option<&mut [u32]> {
        let len = span.words()?;
        if span.count == 0 && len != 0 {
            return None;
        }
        let slot = if len == 0 {
            self.gpu_mut(view)
        } else {
            self.view_mut(view)
        };
        slot.layer = visual.into();
        slot.opacity_direct = None;
        if len == 0 {
            slot.paint.span.flat = span.flat;
            return None;
        }
        slot.paint.span = span;
        slot.paint.words.resize(len, 0);
        Some(&mut slot.paint.words)
    }

    fn set_transform(&mut self, view: Self::View, t: &Transform2D, ox: f32, oy: f32) {
        let state = self.view_mut(view);
        state.transform = GpuiTransform {
            matrix: *t,
            origin_x: ox,
            origin_y: oy,
        };
        state.transform_direct = None;
    }

    #[inline]
    fn set_transform_direct(&mut self, view: Self::View, t: &Transform2D, ox: f32, oy: f32) {
        let slot = self.gpu_mut(view);
        slot.paint.span.flat = false;
        slot.transform_direct = Some(GpuiTransform {
            matrix: *t,
            origin_x: ox,
            origin_y: oy,
        });
    }

    #[inline]
    fn set_opacity_direct(&mut self, view: Self::View, opacity: f32) {
        let slot = self.gpu_mut(view);
        slot.paint.span.flat = false;
        slot.opacity_direct = Some(opacity);
    }

    fn set_text(&mut self, view: Self::View, runs: &ResolvedTextRuns) {
        // SAFETY: Doc lends the run array and its strings for this call.
        let slot = &mut self.view_mut(view).text_runs;
        let incoming = unsafe { runs.runs() };
        let Some(current) = slot.as_mut().filter(|old| old.runs.len() == incoming.len()) else {
            *slot = Some(unsafe { OwnedTextRuns::from_raw(runs) });
            return;
        };
        // Fixed-box labels reuse both the run array and its string capacities.
        for (dst, src) in current.runs.iter_mut().zip(incoming) {
            unsafe {
                src.text_str().clone_into(&mut dst.text);
                src.font_family_str().clone_into(&mut dst.font_family);
            }
            dst.argb = src.argb;
            dst.font_size = src.font_size;
            dst.weight = src.weight;
            dst.italic = src.italic;
            dst.text_decoration = src.text_decoration;
            dst.letter_spacing = src.letter_spacing;
            dst.line_height = src.line_height;
            dst.synthesis = src.synthesis;
        }
        current.max_lines = runs.max_lines;
        current.text_align = runs.text_align;
        current.text_overflow = runs.text_overflow;
        current.direction = runs.direction;
        current.text_transform = runs.text_transform;
        current.insets = runs.insets;
    }

    fn set_image(&mut self, view: Self::View, img: &ResolvedImage) {
        // SAFETY: Doc keeps the source string live through this copy.
        self.view_mut(view).image = Some(unsafe { OwnedImage::from_raw(img) });
    }

    fn set_control(&mut self, view: Self::View, patch: &ControlPatch) {
        // SAFETY: Doc lends both control strings until this method returns.
        let control = unsafe { OwnedControlPatch::from_raw(patch) };
        let view = self.view_mut(view);
        let same = view.control.as_ref().is_some_and(|old| {
            (old.multiline, old.secure) == (control.multiline, control.secure) && old.value == control.value
        });
        if !same {
            view.field_lines = kept_lines(&control.value, control.multiline != 0, control.secure != 0);
        }
        view.control = Some(control);
    }

    fn set_custom(&mut self, view: Self::View, payload: &CustomPayload) {
        // SAFETY: Doc lends the text and float slice for this call.
        self.view_mut(view).custom = Some(unsafe { OwnedCustomPayload::from_raw(payload) });
    }

    fn set_sticky(&mut self, view: Self::View, sticky: Option<&StickyConstraint>) {
        self.view_mut(view).sticky = sticky.copied();
    }

    fn set_scroll_to(&mut self, view: Self::View, x: f32, y: f32, animated: bool) {
        let state = self.view_mut(view);
        if state.kind == HostNodeKind::List {
            let horizontal = state.list_config.is_some_and(|cfg| cfg.horizontal != 0);
            self.list_scroll_to(view, if horizontal { x } else { y }, animated);
        } else {
            state.scroll_to = Some((x, y, animated));
            let moved = std::mem::replace(&mut state.scroll_offset, (x, y)) != (x, y);
            // The document also asks boxes that are no scrollers.
            if moved && matches!(state.kind, HostNodeKind::ScrollView | HostNodeKind::Root) {
                self.app_scrolled(view);
            }
        }
    }

    fn restore_scroll(&mut self, view: Self::View, x: f32, y: f32) {
        let state = self.view_mut(view);
        state.scroll_to = Some((x, y, false));
        state.scroll_offset = (x, y);
    }

    fn scroll_offset_changed(&mut self, view: Self::View) {
        // The new view of a box that is no scroller any more has no offset.
        if self.view(view).is_some_and(|state| matches!(state.kind, HostNodeKind::ScrollView | HostNodeKind::Root)) {
            self.app_scrolled(view);
        }
    }

    fn set_list_config(&mut self, view: Self::View, cfg: &ListConfig) {
        self.view_mut(view).list_config = Some(*cfg);
        self.list_changed(view);
    }

    fn list_scroll_to(&mut self, view: Self::View, offset: f32, animated: bool) {
        let desktop = self.desktop.is_some();
        // The rest of a commit is applied at its end, and only then the end of the content is known.
        let waits = self.dirty_lists.contains(&view);
        let state = self.view_mut(view);
        state.list_scroll_to = Some((offset, animated));
        state.list_scroll_waits = waits && !desktop;
        let Some(list) = &mut state.list else { return };
        let len = list.viewport_len(state.frame.w, state.frame.h);
        if !desktop {
            if waits {
                return;
            }
            list.scroll_to(offset, len);
            state.scroll_offset = list.scroll_xy();
            return;
        }
        // Live slots rebind after measurement so JS receives each bind/unbind. So the list goes there in the next commit,
        // maybe after another request. This one counts when it moves the list.
        let to = offset.clamp(0., list.max_scroll(len));
        let to = if list.horizontal { (to, 0.) } else { (0., to) };
        if std::mem::replace(&mut state.scroll_offset, to) != to {
            self.app_scrolled(view);
        }
    }

    fn set_handlers(&mut self, view: Self::View, node_id: NodeId, mask: u32) {
        self.view_mut(view).handlers = Some((node_id, mask));
    }

    fn set_a11y(&mut self, view: Self::View, a11y: &ResolvedA11y) {
        // SAFETY: Doc lends the accessibility strings for this call.
        self.view_mut(view).a11y = Some(unsafe { OwnedA11y::from_raw(a11y) });
    }

    fn set_focus(&mut self, view: Self::View, change: FocusChange) {
        self.view_mut(view).focused = change.has_focus();
    }

    fn on_commit_end(&mut self) {
        self.sync_lists();
        self.commits += 1;
    }

    fn measure_text(&mut self, req: &TextMeasureReq) -> Size {
        if let Some(fonts) = &self.measurement {
            // SAFETY: Doc lends the text for this call.
            return DesktopFonts::measure(
                Some(&fonts.borrow()),
                unsafe { req.text_str() },
                req.font_size,
                req.weight,
                req.max_lines,
                req.max_width,
            );
        }
        // SAFETY: Both strings are borrowed from Doc's current measurement.
        let (text, family) = unsafe { (req.text_str(), req.font_family_str()) };
        if let Some((w, h)) = crate::text_measure::measure(
            text,
            (!family.is_empty()).then_some(family),
            req.font_size,
            req.weight,
            req.max_lines,
            req.max_width,
        ) {
            return Size::new(w, h);
        }
        // Same headless fallback as the desktop host before a shaper is installed.
        let (w, h) =
            crate::host::estimate_text_size(text, req.font_size, req.weight, req.max_lines, req.max_width);
        Size::new(w, h)
    }

    fn request_frame(&mut self) {
        if !std::mem::replace(&mut self.frame_requested, true) {
            self.wake();
        }
    }

    fn start_http(&mut self, req: &HttpReq) {
        self.wake();
        // SAFETY: Copy the request's borrowed buffers before queueing it.
        self.requests
            .push(DesktopRequest::Http(unsafe { OwnedHttpReq::from_raw(req) }));
    }

    fn invoke_module(&mut self, call: &ModuleCall) {
        self.wake();
        // SAFETY: Copy the call's borrowed strings before queueing it.
        self.requests
            .push(DesktopRequest::Module(unsafe { OwnedModuleCall::from_raw(call) }));
    }
}

#[cfg(test)]
mod tests;
