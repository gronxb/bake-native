//! Deterministic in-memory mock host implementing [`NativeHostConfig`].

use std::collections::BTreeMap;

use crate::c_vtable::CHostVTable;
use crate::config::NativeHostConfig;
use crate::mock_trampolines;
use crate::paint::PaintSpan;
use crate::types::{
    ControlPatch, CustomPayload, FocusChange, Frame, HostNodeKind, HttpReq, ListConfig, ModuleCall, NodeId,
    ResolvedA11y, ResolvedImage, ResolvedTextRuns, ResolvedVisual, Size, StickyConstraint,
    TextMeasureReq, Transform2D,
};

pub use crate::mock_records::{
    HostCall, MockScrollRange, MockViewId, MockViewState, OwnedA11y, OwnedControlPatch, OwnedCustomPayload,
    OwnedHttpReq, OwnedImage, OwnedModuleCall, OwnedTextMeasureReq, OwnedTextRun, OwnedTextRuns,
};

/// In-memory test host that logs every call and retains the full view tree state.
#[derive(Debug, Clone, PartialEq)]
pub struct MockHostConfig {
    pub calls: Vec<HostCall>,
    pub views: BTreeMap<MockViewId, MockViewState>,
    pub views_created: u32,
    pub views_released: u32,
    pub commit_ends: u32,
    pub frame_requests: u32,
    pub direct_gpu_calls: u32,
    pub paint: BTreeMap<MockViewId, Vec<u32>>,
    /// Every page height, in order. Not one of `calls`, since most hosts read it themselves.
    pub page_heights: Vec<f32>,
    /// Every range of a scroll view, in order. Not one of `calls` either.
    pub scroll_ranges: Vec<MockScrollRange>,
    /// Every `scroll_offset_changed`, in order: the `scroll` events that a commit makes. Not one of `calls` either.
    pub scroll_events: Vec<MockViewId>,
    /// `set_on_refresh` and `set_refreshing`, in their order.
    pub refresh_calls: Vec<(MockViewId, &'static str, bool)>,
    pub refresh_colors: Vec<(MockViewId, u32)>,
    /// The size of the last full paint, and the last `flat`, which a span without items sends too.
    pub paint_spans: BTreeMap<MockViewId, PaintSpan>,
    next_id: usize,
}

impl Default for MockHostConfig {
    fn default() -> Self {
        Self::new()
    }
}

impl MockHostConfig {
    /// Root view ID pre-allocated by [`Self::new`].
    pub const ROOT_ID: MockViewId = MockViewId(1);

    pub fn new() -> Self {
        let mut views = BTreeMap::new();
        views.insert(Self::ROOT_ID, MockViewState::new(HostNodeKind::Root, 0));
        Self {
            calls: Vec::new(),
            views,
            views_created: 0,
            views_released: 0,
            commit_ends: 0,
            frame_requests: 0,
            direct_gpu_calls: 0,
            paint: BTreeMap::new(),
            page_heights: Vec::new(),
            scroll_ranges: Vec::new(),
            scroll_events: Vec::new(),
            refresh_calls: Vec::new(),
            refresh_colors: Vec::new(),
            paint_spans: BTreeMap::new(),
            next_id: 2,
        }
    }

    #[inline]
    pub fn root_view(&self) -> MockViewId {
        Self::ROOT_ID
    }

    /// Expose this mock host as a zero-hop [`CHostVTable`] whose C trampolines forward directly
    /// to `&mut self` with lossless `MockViewId(usize) <-> *mut c_void` conversion.
    ///
    /// A null context or required payload is ignored, returning a null view or
    /// zero size where applicable. A null sticky constraint clears the constraint.
    ///
    /// # Safety
    /// Until the last use of every copy and extracted callback, keep the host
    /// alive at its original address and access it only through this table.
    /// Preserve the context/callback pairing and serialize all calls without
    /// reentrancy. Non-null payloads and their buffers must remain readable
    /// and correctly aligned for the duration of the call.
    ///
    /// ```compile_fail,E0133
    /// let mut host = bake_host::MockHostConfig::new();
    /// let table = host.as_c_vtable();
    /// ```
    pub unsafe fn as_c_vtable(&mut self) -> CHostVTable {
        unsafe { mock_trampolines::raw_c_vtable(self) }
    }

    /// Dispatch synchronously on this thread for the duration of `f`.
    /// Copies of the table become inert on return or unwind.
    pub fn with_c_vtable<R>(&mut self, f: impl FnOnce(&mut CHostVTable) -> R) -> R {
        mock_trampolines::with_c_vtable(self, f)
    }
}

/// Deterministic, pure text measurement used by [`MockHostConfig`].
fn deterministic_measure_text(req: &OwnedTextMeasureReq) -> Size {
    let char_count = req.text.chars().count();
    let font_size = if req.font_size > 0.0 {
        req.font_size
    } else {
        16.0
    };
    let line_h = if req.line_height > 0.0 {
        req.line_height
    } else {
        (font_size * 1.2).ceil()
    };
    if char_count == 0 {
        return Size::new(0.0, line_h);
    }
    let bold_bonus = if req.weight >= 600 { 1.05 } else { 1.0 };
    let italic_bonus = if req.italic != 0 { 1.02 } else { 1.0 };
    // Rounded to `f32` once, as a width that a host gives. Rounded at each step, 4 characters of 11px are a bit wider than
    // 26.4px, and in a box of 26.4px they need a second line.
    // No letter has a smallest width, as in a browser: five letters of 1 px are 2.5 px wide there.
    let glyph_advance = f64::from(font_size) * 0.6 * bold_bonus * italic_bonus + f64::from(req.letter_spacing);
    let raw_w = (char_count as f64 * glyph_advance).max(0.0) as f32;
    // Only an infinite width means "no limit". A width of 0 leaves one character on each line.
    let width = if req.max_width.is_finite() {
        raw_w.min(req.max_width)
    } else {
        raw_w
    };
    let mut lines = if req.max_width.is_finite() {
        (raw_w / req.max_width).ceil().max(1.0).min(char_count as f32) as u32
    } else {
        1
    };
    if req.max_lines > 0 {
        lines = lines.min(u32::from(req.max_lines));
    }
    Size::new(width, lines as f32 * line_h)
}

impl NativeHostConfig for MockHostConfig {
    type View = MockViewId;
    const BREAKS_LINES: bool = true;

    #[inline(always)]
    fn view_to_raw(view: Self::View) -> *mut std::ffi::c_void {
        view.0 as *mut _
    }

    #[inline(always)]
    fn view_from_raw(raw: *mut std::ffi::c_void) -> Self::View {
        MockViewId(raw as usize)
    }

    #[inline]
    fn null_view() -> Self::View {
        MockViewId(0)
    }

    fn create_view(&mut self, kind: HostNodeKind, custom_type: u32) -> Self::View {
        let id = MockViewId(self.next_id);
        self.next_id += 1;
        self.views_created += 1;
        self.views.insert(id, MockViewState::new(kind, custom_type));
        self.calls.push(HostCall::CreateView {
            kind,
            custom_type,
            returned: id,
        });
        id
    }

    fn release_view(&mut self, view: Self::View) {
        self.views_released += 1;
        if let Some(state) = self.views.get_mut(&view) {
            state.released = true;
        }
        self.calls.push(HostCall::ReleaseView { view });
    }

    fn can_move_children(&self) -> bool {
        true
    }

    fn insert_child(&mut self, parent: Self::View, child: Self::View, index: u32) {
        // As on the platforms, a view has one parent: an insertion takes it out of the old one.
        let new_parent = self.views.contains_key(&parent).then_some(parent);
        if let Some(state) = self.views.get_mut(&child) {
            let old_parent = std::mem::replace(&mut state.parent, new_parent);
            if let Some(old) = old_parent
                && let Some(state) = self.views.get_mut(&old)
            {
                state.children.retain(|&c| c != child);
            }
        } else {
            // A view this host did not create has no record of its parent.
            for state in self.views.values_mut() {
                state.children.retain(|&c| c != child);
            }
        }
        if let Some(state) = self.views.get_mut(&parent) {
            let idx = (index as usize).min(state.children.len());
            state.children.insert(idx, child);
        }
        self.calls.push(HostCall::InsertChild {
            parent,
            child,
            index,
        });
    }

    fn remove_child(&mut self, parent: Self::View, child: Self::View) {
        if let Some(state) = self.views.get_mut(&parent)
            && let Some(pos) = state.children.iter().position(|&c| c == child)
        {
            state.children.remove(pos);
            if let Some(state) = self.views.get_mut(&child) {
                state.parent = None;
            }
        }
        self.calls.push(HostCall::RemoveChild { parent, child });
    }

    fn set_frame(&mut self, view: Self::View, x: f32, y: f32, w: f32, h: f32) {
        let frame = Frame::new(x, y, w, h);
        if let Some(state) = self.views.get_mut(&view) {
            state.frame = Some(frame);
        }
        self.calls.push(HostCall::SetFrame { view, frame });
    }

    fn set_visual(&mut self, view: Self::View, visual: &ResolvedVisual) {
        if let Some(state) = self.views.get_mut(&view) {
            state.visual = Some(*visual);
        }
        self.calls.push(HostCall::SetVisual {
            view,
            visual: *visual,
        });
    }

    fn reserve_paint(&mut self, view: Self::View, visual: &ResolvedVisual, span: PaintSpan) -> Option<&mut [u32]> {
        let last = self.paint_spans.entry(view).or_default();
        *last = if span.count == 0 { PaintSpan { flat: span.flat, ..*last } } else { span };
        if span.count == 0 {
            self.views.get_mut(&view).unwrap().visual = Some(*visual);
            return None;
        }
        self.set_visual(view, visual);
        let words = self.paint.entry(view).or_default();
        words.resize(span.words().unwrap(), 0);
        Some(words)
    }

    fn set_transform(&mut self, view: Self::View, t: &Transform2D, ox: f32, oy: f32) {
        if let Some(state) = self.views.get_mut(&view) {
            state.transform = Some((*t, ox, oy));
        }
        self.calls.push(HostCall::SetTransform {
            view,
            transform: *t,
            ox,
            oy,
        });
    }

    fn set_text(&mut self, view: Self::View, runs: &ResolvedTextRuns) {
        let owned = unsafe { OwnedTextRuns::from_raw(runs) };
        if let Some(state) = self.views.get_mut(&view) {
            state.text_runs = Some(owned.clone());
        }
        self.calls.push(HostCall::SetText { view, runs: owned });
    }

    fn set_text_insets(&mut self, view: Self::View, insets: [f32; 4], unbroken: bool) -> bool {
        if let Some(runs) = self.views.get_mut(&view).and_then(|state| state.text_runs.as_mut()) {
            runs.insets = insets;
            runs.unbroken = unbroken;
        }
        self.calls.push(HostCall::SetTextInsets { view, insets, unbroken });
        true
    }

    fn set_image(&mut self, view: Self::View, img: &ResolvedImage) {
        let owned = unsafe { OwnedImage::from_raw(img) };
        if let Some(state) = self.views.get_mut(&view) {
            state.image = Some(owned.clone());
        }
        self.calls.push(HostCall::SetImage { view, image: owned });
    }

    fn set_control(&mut self, view: Self::View, patch: &ControlPatch) {
        let owned = unsafe { OwnedControlPatch::from_raw(patch) };
        if let Some(state) = self.views.get_mut(&view) {
            state.control = Some(owned.clone());
        }
        self.calls.push(HostCall::SetControl { view, patch: owned });
    }

    fn set_custom(&mut self, view: Self::View, payload: &CustomPayload) {
        let owned = unsafe { OwnedCustomPayload::from_raw(payload) };
        if let Some(state) = self.views.get_mut(&view) {
            state.custom = Some(owned.clone());
        }
        self.calls.push(HostCall::SetCustom {
            view,
            payload: owned,
        });
    }

    fn set_sticky(&mut self, view: Self::View, sticky: Option<&StickyConstraint>) {
        let copied = sticky.copied();
        if let Some(state) = self.views.get_mut(&view) {
            state.sticky = copied;
        }
        self.calls.push(HostCall::SetSticky {
            view,
            sticky: copied,
        });
    }

    fn set_scroll_to(&mut self, view: Self::View, x: f32, y: f32, animated: bool) {
        if let Some(state) = self.views.get_mut(&view) {
            state.scroll_to = Some((x, y, animated));
        }
        self.calls.push(HostCall::SetScrollTo {
            view,
            x,
            y,
            animated,
        });
    }

    fn scroll_offset_changed(&mut self, view: Self::View) {
        self.scroll_events.push(view);
    }

    fn set_page_height(&mut self, _view: Self::View, height: f32) {
        self.page_heights.push(height);
    }

    fn set_scroll_range(&mut self, view: Self::View, x: f32, y: f32) {
        self.scroll_ranges.push(MockScrollRange { view, x, y, calls_before: self.calls.len() });
    }

    fn set_refresh_color(&mut self, view: Self::View, argb: u32) {
        self.refresh_colors.push((view, argb));
    }

    fn set_on_refresh(&mut self, view: Self::View, on: bool) {
        self.refresh_calls.push((view, "onRefresh", on));
    }

    fn set_refreshing(&mut self, view: Self::View, refreshing: bool) {
        self.refresh_calls.push((view, "refreshing", refreshing));
    }

    fn set_transform_direct(&mut self, view: Self::View, t: &Transform2D, ox: f32, oy: f32) {
        self.direct_gpu_calls += 1;
        if let Some(state) = self.views.get_mut(&view) {
            state.transform = Some((*t, ox, oy));
        }
        self.calls.push(HostCall::SetTransformDirect {
            view,
            transform: *t,
            ox,
            oy,
        });
    }

    fn set_opacity_direct(&mut self, view: Self::View, opacity: f32) {
        self.direct_gpu_calls += 1;
        if let Some(state) = self.views.get_mut(&view) {
            state.opacity_direct = Some(opacity);
        }
        self.calls
            .push(HostCall::SetOpacityDirect { view, opacity });
    }

    fn set_list_config(&mut self, view: Self::View, cfg: &ListConfig) {
        if let Some(state) = self.views.get_mut(&view) {
            state.list_config = Some(*cfg);
        }
        self.calls.push(HostCall::SetListConfig { view, cfg: *cfg });
    }

    fn list_scroll_to(&mut self, view: Self::View, offset: f32, animated: bool) {
        if let Some(state) = self.views.get_mut(&view) {
            state.list_scroll_to = Some((offset, animated));
        }
        self.calls.push(HostCall::ListScrollTo {
            view,
            offset,
            animated,
        });
    }

    fn set_handlers(&mut self, view: Self::View, node_id: NodeId, mask: u32) {
        if let Some(state) = self.views.get_mut(&view) {
            state.handlers = Some((node_id, mask));
        }
        self.calls.push(HostCall::SetHandlers {
            view,
            node_id,
            mask,
        });
    }

    fn set_a11y(&mut self, view: Self::View, a11y: &ResolvedA11y) {
        let owned = unsafe { OwnedA11y::from_raw(a11y) };
        if let Some(state) = self.views.get_mut(&view) {
            state.a11y = Some(owned.clone());
        }
        self.calls.push(HostCall::SetA11y { view, a11y: owned });
    }

    fn set_focus(&mut self, view: Self::View, focused: FocusChange) {
        if let Some(state) = self.views.get_mut(&view) {
            state.focused = focused.has_focus();
        }
        self.calls.push(HostCall::SetFocus { view, focused });
    }

    fn on_commit_end(&mut self) {
        self.commit_ends += 1;
        self.calls.push(HostCall::OnCommitEnd);
    }

    fn measure_text(&mut self, req: &TextMeasureReq) -> Size {
        let owned = unsafe { OwnedTextMeasureReq::from_raw(req) };
        let result = deterministic_measure_text(&owned);
        self.calls
            .push(HostCall::MeasureText { req: owned, result });
        result
    }

    fn request_frame(&mut self) {
        self.frame_requests += 1;
        self.calls.push(HostCall::RequestFrame);
    }

    fn start_http(&mut self, req: &HttpReq) {
        let owned = unsafe { OwnedHttpReq::from_raw(req) };
        self.calls.push(HostCall::StartHttp { req: owned });
    }

    fn invoke_module(&mut self, call: &ModuleCall) {
        let owned = unsafe { OwnedModuleCall::from_raw(call) };
        self.calls.push(HostCall::InvokeModule { call: owned });
    }
}
