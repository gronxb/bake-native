//! Host callbacks write primitive lanes directly. A direct GPU override
//! bypasses the lanes, but its target must be created on the platform first.
use super::wire::{PackedCommitBatch, tag};
use bake_host::{
    ControlPatch, CustomPayload, FocusChange, HostNodeKind, HttpReq, ListConfig, ModuleCall, NativeHostConfig,
    NodeId, ResolvedA11y, ResolvedImage, ResolvedTextRuns, ResolvedVisual, Size, StickyConstraint,
    TextMeasureReq, Transform2D,
};
use bake_services::{Clock, MonotonicClock, PrefetchStore, TimerScheduler};
use std::ffi::c_void;

#[repr(transparent)]
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct AndroidViewId(pub usize);

impl AndroidViewId {
    pub const ROOT: Self = Self(1);
}

/// Synchronous platform boundary. Implementations must consume or copy
/// borrowed buffers before returning, including HTTP and module arguments.
pub trait AndroidFlushSink {
    fn can_move_children(&self) -> bool { false }

    /// JNI supplies final aligned storage. Offline trace sinks keep logical lanes.
    fn reserve_direct(&mut self, _words: usize) -> Option<&mut [u32]> { None }

    /// Make one flushCommitBatch(ops, ints, floats, strings) call.
    fn flush_batch(&mut self, batch: &PackedCommitBatch);
    /// Invalidate host-local resources without a JNI round trip.
    fn forget_view(&mut self, _view: AndroidViewId) {}
    fn set_transform_direct(&mut self, view: AndroidViewId, t: &Transform2D, ox: f32, oy: f32);
    fn set_opacity_direct(&mut self, view: AndroidViewId, opacity: f32);
    fn measure_text(&mut self, req: &TextMeasureReq) -> Size;
    fn request_frame(&mut self);
    fn start_http(&mut self, req: &HttpReq);
    fn invoke_module(&mut self, call: &ModuleCall);
}

pub struct AndroidHostBridge<F: AndroidFlushSink, C: Clock = MonotonicClock> {
    pub sink: F,
    pub prefetch: PrefetchStore<C>,
    pub timers: TimerScheduler<u64>,
    batch: PackedCommitBatch,
    in_commit: bool,
    direct_pending: bool,
    pending_visuals: Vec<AndroidViewId>,
    pending_geometry: Vec<AndroidViewId>,
    first_unflushed_id: usize,
    next_id: usize,
}

impl<F: AndroidFlushSink> AndroidHostBridge<F> {
    pub fn new(sink: F) -> Self {
        Self::with_clock(sink, MonotonicClock::new())
    }
}

impl<F: AndroidFlushSink, C: Clock> AndroidHostBridge<F, C> {
    pub fn with_clock(sink: F, clock: C) -> Self {
        let next_id = AndroidViewId::ROOT.0 + 1;
        Self {
            sink,
            prefetch: PrefetchStore::new(clock),
            timers: TimerScheduler::new(),
            batch: PackedCommitBatch::default(),
            in_commit: false,
            direct_pending: false,
            pending_visuals: Vec::new(),
            pending_geometry: Vec::new(),
            first_unflushed_id: next_id,
            next_id,
        }
    }

    /// Include imperative commands in an explicit transaction until on_commit_end.
    /// JSI can also call Doc directly. Its only in-walk command, the RTL root
    /// adjustment, is already the final mutation immediately before commit end.
    pub fn begin_commit(&mut self) {
        self.in_commit = true;
    }

    fn finish_command(&mut self) {
        if !self.in_commit {
            self.flush_pending();
        }
    }

    fn flush_pending(&mut self) {
        if std::mem::take(&mut self.direct_pending) || !self.batch.is_empty() {
            // A panicking sink must not replay a partial flush during Drop.
            let mut batch = std::mem::take(&mut self.batch);
            self.sink.flush_batch(&batch);
            batch.clear();
            self.pending_geometry.clear();
            self.pending_visuals.clear();
            self.batch = batch;
            self.first_unflushed_id = self.next_id;
        }
    }

    fn creation_pending(&self, view: AndroidViewId) -> bool {
        (self.first_unflushed_id..self.next_id).contains(&view.0)
    }
}

impl<F: AndroidFlushSink, C: Clock> Drop for AndroidHostBridge<F, C> {
    fn drop(&mut self) {
        self.on_commit_end();
    }
}

impl<F: AndroidFlushSink, C: Clock> NativeHostConfig for AndroidHostBridge<F, C> {
    type View = AndroidViewId;
    /// `StaticLayout` breaks the lines that no inline paint draws.
    const BREAKS_LINES: bool = true;
    const HAS_FINE_POINTER: bool = false;

    fn view_to_raw(view: AndroidViewId) -> *mut c_void {
        std::ptr::without_provenance_mut(view.0)
    }

    fn view_from_raw(raw: *mut c_void) -> AndroidViewId {
        AndroidViewId(raw.addr())
    }

    fn null_view() -> AndroidViewId {
        AndroidViewId(0)
    }

    fn create_view(&mut self, kind: HostNodeKind, custom_type: u32) -> AndroidViewId {
        let view = AndroidViewId(self.next_id);
        self.next_id = self
            .next_id
            .checked_add(1)
            .expect("Android view IDs exhausted");
        self.batch.create_view(view, kind, custom_type);
        view
    }

    fn release_view(&mut self, view: AndroidViewId) {
        self.sink.forget_view(view);
        self.batch.release_view(view);
    }

    fn can_move_children(&self) -> bool { self.sink.can_move_children() }

    fn insert_child(&mut self, parent: AndroidViewId, child: AndroidViewId, index: u32) {
        self.batch.insert_child(parent, child, index);
    }

    fn link_slot(&mut self, parent: AndroidViewId, child: AndroidViewId, index: u32) -> Option<&mut bake_host::paint::PaintItem> {
        let Some(record) = self.sink.reserve_direct(24) else {
            self.batch.insert_child(parent, child, index);
            return None;
        };
        self.direct_pending = true;
        super::direct::header(record, self.batch.ops.len(), tag::INSERT_CHILD, parent);
        record[4..8].copy_from_slice(&[index,0,0,0]);
        let span = bake_host::paint::PaintSpan { count: 1, ..Default::default() };
        span.split(&mut record[8..]).unwrap().0.first_mut()
    }

    fn remove_child(&mut self, parent: AndroidViewId, child: AndroidViewId) {
        self.batch.remove_child(parent, child);
    }

    fn set_frame(&mut self, view: AndroidViewId, x: f32, y: f32, w: f32, h: f32) {
        if !self.creation_pending(view) {
            self.pending_geometry.push(view);
        }
        if let Some(record) = self.sink.reserve_direct(8) {
            self.direct_pending = true;
            super::direct::header(record, self.batch.ops.len(), tag::SET_FRAME, view);
            record[4..].copy_from_slice(&[x,y,w,h].map(f32::to_bits));
            return;
        }
        self.batch.set_frame(view, x, y, w, h);
    }

    fn reserve_paint(&mut self, view: AndroidViewId, v: &ResolvedVisual, span: bake_host::paint::PaintSpan) -> Option<&mut [u32]> {
        if !self.creation_pending(view) { self.pending_visuals.push(view); }
        let Some(record) = self.sink.reserve_direct(8 + span.words().unwrap()) else {
            self.batch.ops.push(tag::APPLY_PAINT);
            self.batch.trace.push((view, *v));
            return None;
        };
        self.direct_pending = true;
        super::direct::header(record, self.batch.ops.len(), tag::APPLY_PAINT, view);
        let flags = v.border_curve as u32 | ((v.background_clip as u32) << 8)
            | ((v.overflow_clip as u32) << 16) | ((span.flat as u32) << 17);
        record[4..8].copy_from_slice(&[span.count, span.content_bytes, v.opacity.to_bits(), flags]);
        Some(&mut record[8..])
    }

    fn set_visual(&mut self, view: AndroidViewId, visual: &ResolvedVisual) {
        // Legacy trait calls have no box span. Preserve only the subtree properties
        // on JNI. Recording sinks still observe the complete logical host call.
        self.reserve_paint(view, visual, Default::default());
    }

    fn set_transform(&mut self, view: AndroidViewId, t: &Transform2D, ox: f32, oy: f32) {
        if !self.creation_pending(view) {
            self.pending_geometry.push(view);
        }
        self.batch.set_transform(view, t, ox, oy);
    }

    // SAFETY: NativeHostConfig's borrowed payload contract covers each
    // synchronous copy, including nested runs and slices.
    fn set_text(&mut self, view: AndroidViewId, runs: &ResolvedTextRuns) {
        unsafe { self.batch.set_text(view, runs) }
    }

    fn set_text_insets(&mut self, view: AndroidViewId, insets: [f32; 4], unbroken: bool) -> bool {
        self.batch.set_text_insets(view, insets, unbroken);
        true
    }

    fn set_image(&mut self, view: AndroidViewId, img: &ResolvedImage) {
        unsafe { self.batch.set_image(view, img) }
    }

    fn set_control(&mut self, view: AndroidViewId, patch: &ControlPatch) {
        unsafe { self.batch.set_control(view, patch) }
    }

    fn set_custom(&mut self, view: AndroidViewId, payload: &CustomPayload) {
        unsafe { self.batch.set_custom(view, payload) }
    }

    fn set_sticky(&mut self, view: AndroidViewId, sticky: Option<&StickyConstraint>) {
        self.batch.set_sticky(view, sticky);
    }

    fn set_scroll_to(&mut self, view: AndroidViewId, x: f32, y: f32, animated: bool) {
        self.batch.set_scroll_to(view, x, y, animated);
        self.finish_command();
    }

    fn set_page_height(&mut self, view: AndroidViewId, height: f32) {
        self.batch.set_page_height(view, height);
    }

    fn set_transform_direct(&mut self, view: AndroidViewId, t: &Transform2D, ox: f32, oy: f32) {
        if self.creation_pending(view) || self.pending_geometry.contains(&view) {
            self.flush_pending();
        }
        self.sink.set_transform_direct(view, t, ox, oy);
    }

    fn set_opacity_direct(&mut self, view: AndroidViewId, opacity: f32) {
        if self.creation_pending(view) || self.pending_visuals.contains(&view) {
            self.flush_pending();
        }
        self.sink.set_opacity_direct(view, opacity);
    }

    fn set_list_config(&mut self, view: AndroidViewId, cfg: &ListConfig) {
        self.batch.set_list_config(view, cfg);
    }

    fn list_scroll_to(&mut self, view: AndroidViewId, offset: f32, animated: bool) {
        self.batch.list_scroll_to(view, offset, animated);
        self.finish_command();
    }

    fn set_handlers(&mut self, view: AndroidViewId, node_id: NodeId, mask: u32) {
        self.batch.set_handlers(view, node_id, mask);
    }

    fn set_scroll_handlers(
        &mut self, view: AndroidViewId, node_id: NodeId, mask: u32, interval: f32, paging: bool, events: bool,
    ) {
        self.batch.set_scroll_handlers(view, node_id, mask, interval, paging, events);
    }

    fn set_a11y(&mut self, view: AndroidViewId, a11y: &ResolvedA11y) {
        unsafe { self.batch.set_a11y(view, a11y) }
    }

    fn set_focus(&mut self, view: AndroidViewId, change: FocusChange) {
        self.batch.set_focus(view, change);
        self.finish_command();
    }

    fn has_pending_commit(&self) -> bool {
        self.in_commit || self.direct_pending || !self.batch.is_empty()
    }

    fn on_commit_end(&mut self) {
        self.in_commit = false;
        self.flush_pending();
    }

    fn measure_text(&mut self, req: &TextMeasureReq) -> Size {
        self.sink.measure_text(req)
    }

    fn request_frame(&mut self) {
        self.sink.request_frame();
    }

    fn start_http(&mut self, req: &HttpReq) {
        self.sink.start_http(req);
    }

    fn invoke_module(&mut self, call: &ModuleCall) {
        self.sink.invoke_module(call);
    }
}
