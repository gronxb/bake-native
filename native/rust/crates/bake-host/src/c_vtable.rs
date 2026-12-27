//! Zero-hop C ABI vtable implementation of [`NativeHostConfig`].

use std::ffi::c_void;

use crate::config::NativeHostConfig;
use crate::paint::{PaintItem, PaintSpan};
use crate::types::{
    ControlPatch, CustomPayload, FocusChange, HostNodeKind, HttpReq, ListConfig, ModuleCall, NodeId,
    ResolvedA11y, ResolvedImage, ResolvedTextRuns, ResolvedVisual, Size, StickyConstraint,
    TextMeasureReq, Transform2D,
};

#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct PaintProperties {
    pub opacity: f32,
    pub filter_blur: f32,
    pub backdrop_blur: f32,
    pub z_index: i32,
    pub border_curve: u8,
    pub background_clip: u8,
    pub overflow_clip: u8,
    pub flat: u8,
}

/// C ABI function-pointer table with a 1:1 mapping to [`NativeHostConfig`].
///
/// Every method dispatches directly through a C function pointer with zero op-stream
/// serialization and zero heap allocation.
#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct CHostVTable {
    pub ctx: *mut c_void,

    // -- Tree lifecycle --
    pub create_view:
        Option<unsafe extern "C" fn(ctx: *mut c_void, kind: HostNodeKind, custom_type: u32) -> *mut c_void>,
    pub release_view: Option<unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void)>,
    pub insert_child: Option<
        unsafe extern "C" fn(ctx: *mut c_void, parent: *mut c_void, child: *mut c_void, index: u32),
    >,
    pub remove_child:
        Option<unsafe extern "C" fn(ctx: *mut c_void, parent: *mut c_void, child: *mut c_void)>,

    // -- Layout & Visual --
    pub set_frame:
        Option<unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, x: f32, y: f32, w: f32, h: f32)>,
    pub set_visual: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, visual: *const ResolvedVisual),
    >,
    pub set_transform: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            t: *const Transform2D,
            ox: f32,
            oy: f32,
        ),
    >,
    pub set_text: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, runs: *const ResolvedTextRuns),
    >,
    pub set_image:
        Option<unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, img: *const ResolvedImage)>,
    pub set_control: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, patch: *const ControlPatch),
    >,
    pub set_custom: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, payload: *const CustomPayload),
    >,
    /// Null `sticky` clears any active sticky/fixed constraint on `view`.
    pub set_sticky: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, sticky: *const StickyConstraint),
    >,
    pub set_scroll_to: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, x: f32, y: f32, animated: u8),
    >,

    // -- GPU hotpath --
    pub set_transform_direct: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            t: *const Transform2D,
            ox: f32,
            oy: f32,
        ),
    >,
    pub set_opacity_direct:
        Option<unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, opacity: f32)>,

    // -- Native recycled list --
    pub set_list_config: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, cfg: *const ListConfig),
    >,
    pub list_scroll_to: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, offset: f32, animated: u8),
    >,

    // -- Input / A11y / Focus / Commit --
    pub set_handlers: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, node_id: NodeId, mask: u32),
    >,
    pub set_a11y: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, a11y: *const ResolvedA11y),
    >,
    pub set_focus:
        Option<unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, focused: u8)>,
    pub on_commit_end: Option<unsafe extern "C" fn(ctx: *mut c_void)>,

    // -- OS capabilities --
    pub measure_text:
        Option<unsafe extern "C" fn(ctx: *mut c_void, req: *const TextMeasureReq) -> Size>,
    pub request_frame: Option<unsafe extern "C" fn(ctx: *mut c_void)>,
    pub start_http: Option<unsafe extern "C" fn(ctx: *mut c_void, req: *const HttpReq)>,
    pub invoke_module: Option<unsafe extern "C" fn(ctx: *mut c_void, call: *const ModuleCall)>,
    pub apply_paint: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void, view: *mut c_void, properties: *const PaintProperties,
            items: *const PaintItem, count: u32, bytes: usize, index: u32,
        ),
    >,
    /// Null gets `set_text` instead.
    pub set_text_insets: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, top: f32, right: f32, bottom: f32, left: f32),
    >,
    pub set_scroll_range: Option<unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, x: f32, y: f32)>,
    pub set_refresh_color: Option<unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, argb: u32)>,
    pub set_on_refresh: Option<unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, on: u8)>,
    pub set_refreshing: Option<unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, refreshing: u8)>,
}

impl Default for CHostVTable {
    fn default() -> Self {
        Self {
            ctx: std::ptr::null_mut(),
            create_view: None,
            release_view: None,
            insert_child: None,
            remove_child: None,
            set_frame: None,
            set_visual: None,
            set_transform: None,
            set_text: None,
            set_image: None,
            set_control: None,
            set_custom: None,
            set_sticky: None,
            set_scroll_to: None,
            set_transform_direct: None,
            set_opacity_direct: None,
            set_list_config: None,
            list_scroll_to: None,
            set_handlers: None,
            set_a11y: None,
            set_focus: None,
            on_commit_end: None,
            measure_text: None,
            request_frame: None,
            start_http: None,
            invoke_module: None,
            apply_paint: None,
            set_text_insets: None,
            set_scroll_range: None,
            set_refresh_color: None,
            set_on_refresh: None,
            set_refreshing: None,
        }
    }
}

#[allow(clippy::not_unsafe_ptr_arg_deref)]
impl NativeHostConfig for CHostVTable {
    type View = *mut c_void;

    fn with_link(
        &mut self, parent: Self::View, child: Self::View, index: u32,
        record: impl FnOnce(&mut PaintItem),
    ) {
        let Some(apply) = self.apply_paint else {
            return self.insert_child(parent, child, index);
        };
        let mut item = PaintItem::default();
        record(&mut item);
        unsafe { apply(self.ctx, parent, std::ptr::null(), &item, 1, size_of::<PaintItem>(), index) }
    }

    fn with_paint(
        &mut self, view: Self::View, v: &ResolvedVisual, span: PaintSpan,
        record: impl FnOnce(&mut [u32]),
    ) {
        let Some(apply) = self.apply_paint else {
            return self.set_visual(view, v);
        };
        let props = PaintProperties {
            opacity: v.opacity,
            filter_blur: v.filter_blur,
            backdrop_blur: v.backdrop_blur,
            z_index: v.z_index,
            border_curve: v.border_curve,
            background_clip: v.background_clip,
            overflow_clip: v.overflow_clip.into(),
            flat: span.flat.into(),
        };
        // Normal boxes use a zero-allocation stack buffer; rich inline paragraphs reuse a
        // thread-local spill buffer so steady-state commits avoid per-call heap allocations.
        let Some(n) = span.words() else { return };
        // `record` has one call site for both, so it stays inlined.
        let mut stack = [0u32; 7 * 16 + 4 * 2];
        let mut heap = Vec::new();
        let words = if n <= stack.len() {
            &mut stack[..n]
        } else {
            heap = take_spill(n);
            &mut heap[..]
        };
        if span.count != 0 {
            record(words);
        }
        unsafe {
            apply(self.ctx, view, &props, words.as_ptr().cast(), span.count, size_of_val(words), 0)
        }
        if heap.capacity() != 0 {
            return_spill(heap);
        }
    }

    fn can_move_children(&self) -> bool {
        true
    }

    fn supports_transform(&self) -> bool {
        self.set_transform.is_some()
    }

    fn supports_direct_transform(&self) -> bool {
        self.set_transform_direct.is_some()
    }

    fn supports_direct_opacity(&self) -> bool {
        self.set_opacity_direct.is_some()
    }

    fn supports_measure_text(&self) -> bool {
        self.measure_text.is_some()
    }

    #[inline(always)]
    fn view_to_raw(view: Self::View) -> *mut std::ffi::c_void {
        view
    }

    #[inline(always)]
    fn view_from_raw(raw: *mut std::ffi::c_void) -> Self::View {
        raw
    }

    #[inline(always)]
    fn null_view() -> Self::View {
        std::ptr::null_mut()
    }

    #[inline(always)]
    fn create_view(&mut self, kind: HostNodeKind, custom_type: u32) -> Self::View {
        match self.create_view {
            Some(f) => unsafe { f(self.ctx, kind, custom_type) },
            None => std::ptr::null_mut(),
        }
    }

    #[inline(always)]
    fn release_view(&mut self, view: Self::View) {
        if let Some(f) = self.release_view {
            unsafe { f(self.ctx, view) };
        }
    }

    #[inline(always)]
    fn insert_child(&mut self, parent: Self::View, child: Self::View, index: u32) {
        if let Some(f) = self.insert_child {
            unsafe { f(self.ctx, parent, child, index) };
        }
    }

    #[inline(always)]
    fn remove_child(&mut self, parent: Self::View, child: Self::View) {
        if let Some(f) = self.remove_child {
            unsafe { f(self.ctx, parent, child) };
        }
    }

    #[inline(always)]
    fn set_frame(&mut self, view: Self::View, x: f32, y: f32, w: f32, h: f32) {
        if let Some(f) = self.set_frame {
            unsafe { f(self.ctx, view, x, y, w, h) };
        }
    }

    #[inline(always)]
    fn set_visual(&mut self, view: Self::View, visual: &ResolvedVisual) {
        if let Some(f) = self.set_visual {
            unsafe { f(self.ctx, view, visual as *const ResolvedVisual) };
        }
    }

    #[inline(always)]
    fn set_transform(&mut self, view: Self::View, t: &Transform2D, ox: f32, oy: f32) {
        if let Some(f) = self.set_transform {
            unsafe { f(self.ctx, view, t as *const Transform2D, ox, oy) };
        }
    }

    #[inline(always)]
    fn set_text(&mut self, view: Self::View, runs: &ResolvedTextRuns) {
        if let Some(f) = self.set_text {
            unsafe { f(self.ctx, view, runs as *const ResolvedTextRuns) };
        }
    }

    #[inline(always)]
    fn set_text_insets(
        &mut self,
        view: Self::View,
        [top, right, bottom, left]: [f32; 4],
        // No C host breaks lines, so there is nothing to pass.
        _: bool,
    ) -> bool {
        let Some(f) = self.set_text_insets else { return false };
        unsafe { f(self.ctx, view, top, right, bottom, left) };
        true
    }

    #[inline(always)]
    fn set_image(&mut self, view: Self::View, img: &ResolvedImage) {
        if let Some(f) = self.set_image {
            unsafe { f(self.ctx, view, img as *const ResolvedImage) };
        }
    }

    #[inline(always)]
    fn set_control(&mut self, view: Self::View, patch: &ControlPatch) {
        if let Some(f) = self.set_control {
            unsafe { f(self.ctx, view, patch as *const ControlPatch) };
        }
    }

    #[inline(always)]
    fn set_custom(&mut self, view: Self::View, payload: &CustomPayload) {
        if let Some(f) = self.set_custom {
            unsafe { f(self.ctx, view, payload as *const CustomPayload) };
        }
    }

    #[inline(always)]
    fn set_sticky(&mut self, view: Self::View, sticky: Option<&StickyConstraint>) {
        if let Some(f) = self.set_sticky {
            let ptr = match sticky {
                Some(s) => s as *const StickyConstraint,
                None => std::ptr::null(),
            };
            unsafe { f(self.ctx, view, ptr) };
        }
    }

    #[inline(always)]
    fn set_scroll_to(&mut self, view: Self::View, x: f32, y: f32, animated: bool) {
        if let Some(f) = self.set_scroll_to {
            unsafe { f(self.ctx, view, x, y, u8::from(animated)) };
        }
    }

    #[inline(always)]
    fn set_scroll_range(&mut self, view: Self::View, x: f32, y: f32) {
        if let Some(f) = self.set_scroll_range {
            unsafe { f(self.ctx, view, x, y) };
        }
    }

    #[inline(always)]
    fn set_transform_direct(&mut self, view: Self::View, t: &Transform2D, ox: f32, oy: f32) {
        if let Some(f) = self.set_transform_direct {
            unsafe { f(self.ctx, view, t as *const Transform2D, ox, oy) };
        }
    }

    #[inline(always)]
    fn set_opacity_direct(&mut self, view: Self::View, opacity: f32) {
        if let Some(f) = self.set_opacity_direct {
            unsafe { f(self.ctx, view, opacity) };
        }
    }

    #[inline(always)]
    fn set_list_config(&mut self, view: Self::View, cfg: &ListConfig) {
        if let Some(f) = self.set_list_config {
            unsafe { f(self.ctx, view, cfg as *const ListConfig) };
        }
    }

    #[inline(always)]
    fn list_scroll_to(&mut self, view: Self::View, offset: f32, animated: bool) {
        if let Some(f) = self.list_scroll_to {
            unsafe { f(self.ctx, view, offset, u8::from(animated)) };
        }
    }

    #[inline(always)]
    fn set_handlers(&mut self, view: Self::View, node_id: NodeId, mask: u32) {
        if let Some(f) = self.set_handlers {
            unsafe { f(self.ctx, view, node_id, mask) };
        }
    }

    #[inline(always)]
    fn set_a11y(&mut self, view: Self::View, a11y: &ResolvedA11y) {
        if let Some(f) = self.set_a11y {
            unsafe { f(self.ctx, view, a11y as *const ResolvedA11y) };
        }
    }

    #[inline(always)]
    fn set_focus(&mut self, view: Self::View, change: FocusChange) {
        if let Some(f) = self.set_focus {
            unsafe { f(self.ctx, view, change as u8) };
        }
    }

    #[inline(always)]
    fn set_refresh_color(&mut self, view: Self::View, argb: u32) {
        if let Some(f) = self.set_refresh_color {
            unsafe { f(self.ctx, view, argb) };
        }
    }

    #[inline(always)]
    fn set_on_refresh(&mut self, view: Self::View, on: bool) {
        if let Some(f) = self.set_on_refresh {
            unsafe { f(self.ctx, view, on.into()) };
        }
    }

    #[inline(always)]
    fn set_refreshing(&mut self, view: Self::View, refreshing: bool) {
        if let Some(f) = self.set_refreshing {
            unsafe { f(self.ctx, view, refreshing.into()) };
        }
    }

    #[inline(always)]
    fn on_commit_end(&mut self) {
        if let Some(f) = self.on_commit_end {
            unsafe { f(self.ctx) };
        }
    }

    #[inline(always)]
    fn measure_text(&mut self, req: &TextMeasureReq) -> Size {
        match self.measure_text {
            Some(f) => unsafe { f(self.ctx, req as *const TextMeasureReq) },
            None => Size::ZERO,
        }
    }

    #[inline(always)]
    fn request_frame(&mut self) {
        if let Some(f) = self.request_frame {
            unsafe { f(self.ctx) };
        }
    }

    #[inline(always)]
    fn start_http(&mut self, req: &HttpReq) {
        if let Some(f) = self.start_http {
            unsafe { f(self.ctx, req as *const HttpReq) };
        }
    }

    #[inline(always)]
    fn invoke_module(&mut self, call: &ModuleCall) {
        if let Some(f) = self.invoke_module {
            unsafe { f(self.ctx, call as *const ModuleCall) };
        }
    }
}

thread_local! {
    static SPILL: std::cell::Cell<Vec<u32>> = const { std::cell::Cell::new(Vec::new()) };
}

/// `n` zeroed words for a paint call that does not fit on the stack. The buffer leaves its slot,
/// so a paint call from inside the host callback gets one of its own.
#[cold]
fn take_spill(n: usize) -> Vec<u32> {
    let mut words = SPILL.take();
    words.clear();
    words.resize(n, 0);
    words
}

/// Keeps the larger buffer for the next call.
#[cold]
fn return_spill(words: Vec<u32>) {
    let kept = SPILL.take();
    SPILL.set(if kept.capacity() > words.capacity() { kept } else { words });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paint::PaintSpan;
    use crate::types::ResolvedVisual;

    #[test]
    fn reentrant_with_paint_spill_never_panics() {
        struct Ctx {
            vtable: CHostVTable,
            calls: usize,
        }
        unsafe extern "C" fn apply(
            ctx: *mut c_void,
            view: *mut c_void,
            _props: *const PaintProperties,
            _items: *const PaintItem,
            count: u32,
            _bytes: usize,
            _index: u32,
        ) {
            let state = unsafe { &mut *(ctx as *mut Ctx) };
            state.calls += 1;
            if state.calls == 1 {
                // Trigger a nested spill (> 7 items) while the outer spill call is active.
                let span = PaintSpan { count: 10, content_bytes: 0, flat: false };
                let mut nested = state.vtable;
                nested.with_paint(view, &ResolvedVisual::default(), span, |words| {
                    words.fill(0x1234_5678);
                });
            }
            assert!(count >= 10);
        }
        let mut ctx = Box::new(Ctx {
            vtable: CHostVTable::default(),
            calls: 0,
        });
        let raw_ctx: *mut c_void = (&mut *ctx as *mut Ctx).cast();
        ctx.vtable.ctx = raw_ctx;
        ctx.vtable.apply_paint = Some(apply);
        let mut outer = ctx.vtable;
        let span = PaintSpan { count: 12, content_bytes: 0, flat: false };
        outer.with_paint(std::ptr::null_mut(), &ResolvedVisual::default(), span, |words| {
            words.fill(0xabcd_ef01);
        });
        assert_eq!(ctx.calls, 2);
    }
}
