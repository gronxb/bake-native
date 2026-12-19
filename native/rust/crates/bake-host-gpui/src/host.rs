//! Unified GPUI Desktop Host controller (`BakeDesktopHost`).
//! Owns `bake-core::Doc`, `bake-jsi::BakeRuntime` (Hermes), virtualized list controllers,
//! timers/rAF queues, image natural-size sync + `load`/`error` dispatch, and built-in desktop modules.
//! Works identically on macOS and Windows and can be driven both by a real GPUI window AND
//! headlessly by `bake-gpui-check` / unit tests.

#![allow(unsafe_op_in_unsafe_fn)]

mod a11y_actions;
mod a11y_click;
mod a11y_context_menu;
mod a11y_scroll;
mod callbacks;
mod caret;
mod commands;
mod console_sink;
mod control_activation;
mod focus_report;
mod handle;
mod ime;
mod keyboard;
mod pointer;
mod pointer_stream;
mod runtime;
mod image_sync;
mod measurement;
pub(crate) use measurement::DesktopFonts;
mod scene_sync;
mod services;
mod sheet_focus;
mod slider_seek;
mod test_bridge;
mod text;
mod text_commit;

use std::collections::HashMap;
use std::ffi::CString;
use std::path::PathBuf;

use bake_core::doc::Doc;
use bake_jsi::{BakeRuntime, JsiValue};

use crate::a11y::A11yLiveTracker;
use crate::dev_client::DevClient;
use crate::images::SharedMediaCache;
use crate::text_edit::TextEditState;
use crate::native_host::GpuiNativeHost;

pub type DesktopDoc = Doc<GpuiNativeHost>;

pub use console_sink::{ConsoleSink, system_console_sink};
pub(crate) use handle::BundleSource;
#[cfg(test)]
pub(crate) use handle::HostCommand;
#[cfg_attr(not(test), allow(unused_imports))]
pub(crate) use handle::WakeSignal;
pub use handle::{
    DesktopHostHandle, DesktopModuleHandler, DesktopModuleResult, KeyDownOutcome, PendingTimer,
};
pub(crate) use text::wrap_paragraph_pub;
pub use text::{
    estimate_text_width, ttf_cmap_glyph_id, wrap_text_lines, wrap_text_lines_ex,
    wrap_text_lines_styled,
};

use handle::SharedHostState;

pub struct BakeDesktopHost {
    /// Drop order matters: `runtime` MUST drop before `worker_wake_target`, `doc`, and `state`!
    runtime: Option<BakeRuntime>,
    /// Separate immutable heap allocation passed as `wake_ctx` to worker threads so background
    /// wakeups never alias `&mut SharedHostState`.
    worker_wake_target: Option<std::sync::Arc<DesktopHostHandle>>,
    pub(crate) doc: Box<DesktopDoc>,
    state: Box<SharedHostState>,
    _platform_cstr: CString,
    pub bundle_dir: Option<PathBuf>,
    active_screen: Option<String>,
    active_screen_group: Option<String>,
    active_screen_params_json: Option<String>,
    initial_props_json: Option<String>,
    pub(crate) views: HashMap<u32, crate::ViewDefinition>,
    synced_images: HashMap<u64, String>,
    bundle_image_sizes: Option<HashMap<String, (f32, f32)>>,
    decoded_image_notified: HashMap<u64, String>,
    media_cache: SharedMediaCache,
    async_images: bool,
    text_edits: HashMap<u64, TextEditState>,
    focused_value_on_entry: text_commit::CommittedValue,
    a11y_tracker: A11yLiveTracker,
    /// The presented sheet and what had focus when it opened (node addresses).
    sheet_focus: sheet_focus::SheetFocus<usize>,
    /// The node the page was last told has focus (an address the report holds a reference on).
    focus_report: focus_report::FocusReport<usize>,
    pointer_down: bool,
    /// Generational ID of the last pointerover recipient.
    pointer_over: Option<u64>,
    touch_action_lock: u8,
    visibility_sent: bool,
    pending_host_events: Vec<(String, JsiValue)>,
    visual_viewport_emitted: bool,
    separate_modal_layer: bool,
    /// Safe-area insets (top, right, bottom, left) of the full-window modal layer.
    modal_insets: [f32; 4],
    pub views_before_hermes: u32,
    pub views_created_on_adopt: u32,
    pub baked_loaded: bool,
    /// The screen and params the bundle was opened with; a dev reload opens the new build's
    /// bundle with them again.
    launch_screen: Option<String>,
    launch_screen_params: Option<String>,
    /// Counts the documents this host has shown (a dev reload makes a new one); what is cached
    /// per document elsewhere (the window's images) is dropped when it changes.
    document_epoch: u64,
    /// The dev server connection (`bake dev`), and the build it last showed.
    dev: Option<DevClient>,
    dev_build: u32,
    /// Set when a synchronous main-thread accessibility action mutated host state outside a GPUI
    /// frame so the window tick loop repaints on the next vsync.
    visual_dirty: bool,
}

impl BakeDesktopHost {
    pub fn document(&self) -> &DesktopDoc {
        &self.doc
    }

    /// Borrow the live document for low-level host integration.
    ///
    /// # Safety
    /// Never move or replace the document or its host. Nodes and Hermes retain
    /// pointers to this allocation. Do not reenter the runtime during the borrow.
    pub unsafe fn document_mut(&mut self) -> &mut DesktopDoc {
        &mut self.doc
    }

    /// JS can synchronously detach or reclaim any event target, including an
    /// ancestor. Resolve the full generation again before continuing dispatch.
    fn live_node(&self, id: u64) -> Option<*mut bake_core::node::Node> {
        let node = unsafe { self.doc.node_by_id(id) };
        (!node.is_null() && unsafe { Self::is_descendant_of(node, self.doc.root) }).then_some(node)
    }


    /// Set optional `initialProps` JSON for Frame-0 `${prop:...}` prefetches and `host.props`.
    pub fn set_initial_props_json(&mut self, json: Option<String>) {
        self.initial_props_json = json;
    }

    /// Set optional request interceptor invoked for BOTH Frame-0 prefetches and runtime
    /// `HttpStream.open` requests (e.g., injecting live `Authorization` headers).
    pub fn set_prepare_request(&mut self, hook: Option<crate::prefetch::PrepareRequestHook>) {
        self.state.prepare_request = hook;
    }
}

impl Drop for BakeDesktopHost {
    fn drop(&mut self) {
        self.forget_focus_report();
        self.state.prefetch.cancel_all();
    }
}
