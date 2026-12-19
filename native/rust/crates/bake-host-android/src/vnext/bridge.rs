//! Host callbacks write primitive lanes directly. A direct GPU override
//! bypasses the lanes, but its target must be created on the platform first.
use super::batch::{PackedCommitBatch, tag};
use bake_host::{
    ControlPatch, CustomPayload, HostNodeKind, HttpReq, ListConfig, ModuleCall, NativeHostConfig,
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
        if !self.batch.is_empty() {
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
        self.batch.begin(tag::CREATE_VIEW, view);
        self.batch.ints.extend([kind as i32, custom_type as i32]);
        view
    }

    fn release_view(&mut self, view: AndroidViewId) {
        self.sink.forget_view(view);
        self.batch.begin(tag::RELEASE_VIEW, view);
    }

    fn insert_child(&mut self, parent: AndroidViewId, child: AndroidViewId, index: u32) {
        self.batch.begin(tag::INSERT_CHILD, parent);
        self.batch.wide(child.0 as u64);
        self.batch.ints.push(index as i32);
    }

    fn remove_child(&mut self, parent: AndroidViewId, child: AndroidViewId) {
        self.batch.begin(tag::REMOVE_CHILD, parent);
        self.batch.wide(child.0 as u64);
    }

    fn set_frame(&mut self, view: AndroidViewId, x: f32, y: f32, w: f32, h: f32) {
        if !self.creation_pending(view) {
            self.pending_geometry.push(view);
        }
        self.batch.begin(tag::SET_FRAME, view);
        self.batch.floats.extend([x, y, w, h]);
    }

    fn set_visual(&mut self, view: AndroidViewId, visual: &ResolvedVisual) {
        if !self.creation_pending(view) {
            self.pending_visuals.push(view);
        }
        self.batch.visual(view, visual);
    }

    fn set_transform(&mut self, view: AndroidViewId, t: &Transform2D, ox: f32, oy: f32) {
        if !self.creation_pending(view) {
            self.pending_geometry.push(view);
        }
        self.batch.begin(tag::SET_TRANSFORM, view);
        self.batch
            .floats
            .extend([t.a, t.b, t.c, t.d, t.tx, t.ty, ox, oy]);
    }

    // SAFETY: NativeHostConfig's borrowed payload contract covers each
    // synchronous copy, including nested runs and slices.
    fn set_text(&mut self, view: AndroidViewId, runs: &ResolvedTextRuns) {
        unsafe { self.batch.text(view, runs) }
    }

    fn set_image(&mut self, view: AndroidViewId, img: &ResolvedImage) {
        unsafe { self.batch.image(view, img) }
    }

    fn set_control(&mut self, view: AndroidViewId, patch: &ControlPatch) {
        unsafe { self.batch.control(view, patch) }
    }

    fn set_custom(&mut self, view: AndroidViewId, payload: &CustomPayload) {
        unsafe { self.batch.custom(view, payload) }
    }

    fn set_sticky(&mut self, view: AndroidViewId, sticky: Option<&StickyConstraint>) {
        self.batch.sticky(view, sticky);
    }

    fn set_scroll_to(&mut self, view: AndroidViewId, x: f32, y: f32, animated: bool) {
        self.batch.begin(tag::SET_SCROLL_TO, view);
        self.batch.ints.push(animated.into());
        self.batch.floats.extend([x, y]);
        self.finish_command();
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
        self.batch.begin(tag::SET_LIST_CONFIG, view);
        self.batch.ints.extend([
            cfg.item_count as i32,
            cfg.horizontal.into(),
            cfg.flags as i32,
        ]);
        self.batch.floats.push(cfg.item_height);
    }

    fn list_scroll_to(&mut self, view: AndroidViewId, offset: f32, animated: bool) {
        self.batch.begin(tag::LIST_SCROLL_TO, view);
        self.batch.ints.push(animated.into());
        self.batch.floats.push(offset);
        self.finish_command();
    }

    fn set_handlers(&mut self, view: AndroidViewId, node_id: NodeId, mask: u32) {
        self.batch.begin(tag::SET_HANDLERS, view);
        self.batch.wide(node_id.0 as u64);
        self.batch.ints.push(mask as i32);
    }

    fn set_a11y(&mut self, view: AndroidViewId, a11y: &ResolvedA11y) {
        unsafe { self.batch.a11y(view, a11y) }
    }

    fn set_focus(&mut self, view: AndroidViewId, focused: bool) {
        self.batch.begin(tag::SET_FOCUS, view);
        self.batch.ints.push(focused.into());
        self.finish_command();
    }

    fn has_pending_commit(&self) -> bool {
        self.in_commit || !self.batch.is_empty()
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
