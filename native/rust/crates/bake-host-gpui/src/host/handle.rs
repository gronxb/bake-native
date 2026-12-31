//! Thread-safe `DesktopHostHandle`, `WakeSignal`, `HostCommand`, `BundleSource`,
//! `SharedHostState`, and public host result/outcome types.

use std::borrow::Cow;
use std::cell::RefCell;
use std::collections::HashMap;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::Instant;

use bake_core::doc::CommitStats;
use bake_jsi::JsiValue;
use gpui::{SharedString, WindowTextSystem};

use super::module_calls::ModuleCalls;
use super::timers::JsTimers;
use crate::dev_client::{HostFrame, ServerFrame};
use crate::image_picker::ImagePicker;
use crate::modules::guard_module_call;

#[derive(Debug, Clone)]
pub struct PendingTimer {
    pub id: u32,
    pub fire_at_ms: f64,
    pub delay_ms: f64,
    pub repeat: bool,
}

pub(super) enum ImageEvent {
    Load { id: u64, src: String, w: f32, h: f32 },
    Error { id: u64, src: String, msg: String },
}

/// Outcome returned by a custom [`DesktopModuleHandler`] for a `native.<Module>.<method>(...)` call.
#[derive(Debug, Clone, PartialEq)]
pub enum DesktopModuleResult {
    /// Completed synchronously; `Ok(val)` returns a typed JS value directly (zero JSON), `Err(msg)` throws a `JSError`.
    Sync(Result<JsiValue, String>),
    /// Returns a pending JS `Promise` settled later via [`DesktopHostHandle::settle_promise`].
    AsyncPending,
    /// Not handled by this custom handler; fall through to built-in desktop modules.
    Unhandled,
}

/// Result of dispatching a keyboard key-down event through [`super::BakeDesktopHost::handle_key_down_outcome`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct KeyDownOutcome {
    /// True when visual/DOM state may have changed and the GPUI window should repaint.
    pub dirty: bool,
    /// True when the host consumed the keystroke and GPUI should stop propagation (preventing OS
    /// IME/char synthesis or system beep). Plain printable keys on a focused text input leave this
    /// `false` unless JS called `event.preventDefault()`, allowing OS IME composition to proceed.
    pub stop_propagation: bool,
}

pub(crate) enum HostCommand {
    /// `epoch`: the JS runtime that asked ([`DesktopHostHandle`]); an answer for a runtime a
    /// reload replaced is dropped even if the request ID has wrapped around.
    SettlePromise {
        epoch: u32,
        req_id: u32,
        result: Result<JsiValue, String>,
    },
    SettleFetch {
        epoch: u32,
        req_id: u32,
        status: i32,
        headers: Vec<(String, String)>,
        body: String,
        error: Option<String>,
    },
    ImageDecoded {
        epoch: u32,
        src: String,
        result: Result<(f32, f32), String>,
    },
    SocketEvent {
        epoch: u32,
        id: u32,
        kind: &'static str,
        data: JsiValue,
    },
    ViewEvent {
        epoch: u32,
        layout_id: u64,
        name: String,
        detail: JsiValue,
    },
    EmitHostEvent {
        epoch: Option<u32>,
        name: String,
        payload: JsiValue,
    },
    StreamChunk {
        epoch: u32,
        stream_id: u32,
        bytes: Vec<u8>,
    },
    DrainWorkerEvents,
    SetVisibility(bool),
    A11yAction {
        node_key: u64,
        action: String,
        value: Option<String>,
    },
    CommitSelectMenu {
        node_key: u64,
        layout_id: u64,
        document_epoch: u64,
        value: String,
        label: String,
    },
    Quit,
    /// A frame from the dev server (`bake dev`), applied on the UI thread.
    Dev(ServerFrame),
}

/// Wakes the window's tick loop from another thread, so a command it sent is drained now and
/// not at the loop's next tick.
#[derive(Default)]
pub(crate) struct WakeSignal {
    set: AtomicBool,
    waker: Mutex<Option<std::task::Waker>>,
}

impl WakeSignal {
    pub(crate) fn notify(&self) {
        self.set.store(true, Ordering::Release);
        let waker = self.waker.lock().ok().and_then(|mut w| w.take());
        if let Some(waker) = waker {
            waker.wake();
        }
    }

    /// Completes when notified, or when `sleep` does.
    pub(crate) async fn notified_or(&self, sleep: impl Future<Output = ()>) {
        let mut sleep = std::pin::pin!(sleep);
        std::future::poll_fn(|cx| {
            if self.set.swap(false, Ordering::AcqRel) {
                return std::task::Poll::Ready(());
            }
            if let Ok(mut waker) = self.waker.lock() {
                *waker = Some(cx.waker().clone());
            }
            // A notify between the check and the registration found no waker to wake.
            if self.set.swap(false, Ordering::AcqRel) {
                return std::task::Poll::Ready(());
            }
            sleep.as_mut().poll(cx)
        })
        .await
    }
}

/// Thread-safe handle (`Clone + Send + Sync`) for settling async module promises, emitting host
/// events from background threads / OS callbacks (e.g. tray icon menus), and requesting app quit.
#[derive(Clone)]
pub struct DesktopHostHandle {
    pub(super) tx: Arc<Mutex<mpsc::Sender<HostCommand>>>,
    pub(super) pending: Arc<AtomicBool>,
    pub(super) wake: Arc<WakeSignal>,
    /// The JS runtime this handle settles promises and fetches of: a handle taken before a dev
    /// reload replaced the runtime no longer settles anything.
    pub(super) epoch: u32,
    /// A module subscription belongs to one runtime. Window events survive reload.
    pub(super) subscription: bool,
    /// Shared by the runtimes of a dev reload: a call of the old one still runs.
    pub(super) calls: Arc<ModuleCalls>,
}

impl std::fmt::Debug for DesktopHostHandle {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DesktopHostHandle")
            .field("pending", &self.pending.load(Ordering::Relaxed))
            .finish()
    }
}

impl DesktopHostHandle {
    /// Run a blocking registry call off the JS thread and settle its promise back on this host.
    pub fn run_blocking(&self, req_id: u32, call: impl FnOnce() -> Result<JsiValue, String> + Send + 'static) {
        match crate::async_runtime() {
            Ok(runtime) => {
                let host = self.clone();
                runtime.spawn_blocking(move || host.settle_promise(req_id, guard_module_call(call)));
            }
            Err(error) => self.settle_promise(req_id, Err(error)),
        }
    }

    /// Settle a promise once `wait` has passed, with what `done` makes of the time actually waited,
    /// without holding up the JS thread.
    pub fn settle_after(
        &self,
        req_id: u32,
        wait: std::time::Duration,
        done: impl FnOnce(std::time::Duration) -> JsiValue + Send + 'static,
    ) {
        match crate::async_runtime() {
            Ok(runtime) => {
                let host = self.clone();
                let start = std::time::Instant::now();
                runtime.spawn(async move {
                    tokio::time::sleep(wait).await;
                    host.settle_promise(req_id, Ok(done(start.elapsed())));
                });
            }
            Err(error) => self.settle_promise(req_id, Err(error)),
        }
    }

    pub fn settle_promise(&self, req_id: u32, result: Result<JsiValue, String>) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::SettlePromise {
                epoch: self.epoch,
                req_id,
                result,
            });
            self.pending.store(true, Ordering::Release);
        }
        self.calls.answered((self.epoch, req_id));
        self.wake.notify();
    }

    pub fn settle_fetch(
        &self,
        req_id: u32,
        status: i32,
        headers: Vec<(String, String)>,
        body: impl Into<String>,
        error: Option<String>,
    ) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::SettleFetch {
                epoch: self.epoch,
                req_id,
                status,
                headers,
                body: body.into(),
                error,
            });
            self.pending.store(true, Ordering::Release);
        }
    }

    pub(crate) fn notify_image_decoded(&self, src: String, result: Result<(f32, f32), String>) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::ImageDecoded { epoch: self.epoch, src, result });
            self.pending.store(true, Ordering::Release);
        }
    }

    pub(crate) fn socket_event(&self, id: u32, kind: &'static str, data: JsiValue) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::SocketEvent { epoch: self.epoch, id, kind, data });
            self.pending.store(true, Ordering::Release);
        }
    }

    pub(crate) fn emit_view_event(&self, layout_id: u64, name: &str, detail: JsiValue) {
        if name.is_empty() || name.contains('\0') {
            return;
        }
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::ViewEvent {
                epoch: self.epoch,
                layout_id,
                name: name.to_owned(),
                detail,
            });
            self.pending.store(true, Ordering::Release);
        }
        self.wake.notify();
    }

    pub(crate) fn subscription_handle(&self) -> Self {
        Self { subscription: true, ..self.clone() }
    }

    pub fn emit_host_event(&self, name: impl Into<String>, payload: JsiValue) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::EmitHostEvent {
                epoch: self.subscription.then_some(self.epoch),
                name: name.into(),
                payload,
            });
            self.pending.store(true, Ordering::Release);
        }
        self.wake.notify();
    }

    pub(crate) fn emit_stream_chunk(&self, stream_id: u32, bytes: Vec<u8>) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::StreamChunk {
                epoch: self.epoch,
                stream_id,
                bytes,
            });
            self.pending.store(true, Ordering::Release);
        }
        self.wake.notify();
    }

    #[cfg(test)]
    pub(crate) fn new_for_test() -> (Self, mpsc::Receiver<HostCommand>) {
        let (tx, rx) = mpsc::channel();
        (
            Self {
                tx: Arc::new(Mutex::new(tx)),
                pending: Arc::new(AtomicBool::new(false)),
                wake: Arc::new(WakeSignal::default()),
                epoch: 0,
                subscription: false,
                calls: Default::default(),
            },
            rx,
        )
    }

    pub fn set_visibility(&self, visible: bool) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::SetVisibility(visible));
            self.pending.store(true, Ordering::Release);
        }
    }

    pub fn perform_a11y_action(
        &self,
        node_key: u64,
        action: impl Into<String>,
        value: Option<String>,
    ) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::A11yAction {
                node_key,
                action: action.into(),
                value,
            });
            self.pending.store(true, Ordering::Release);
        }
        self.wake.notify();
    }

    pub fn commit_select_menu(
        &self,
        node_key: u64,
        layout_id: u64,
        document_epoch: u64,
        value: String,
        label: String,
    ) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::CommitSelectMenu {
                node_key,
                layout_id,
                document_epoch,
                value,
                label,
            });
            self.pending.store(true, Ordering::Release);
        }
        self.wake.notify();
    }

    pub(crate) fn wake(&self) {
        self.wake.notify();
    }

    pub fn request_quit(&self) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::Quit);
            self.pending.store(true, Ordering::Release);
        }
    }

    /// Wake the UI thread to drain queued Dedicated Worker events for the active runtime.
    pub(crate) fn wake_worker_events(&self) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::DrainWorkerEvents);
            self.pending.store(true, Ordering::Release);
        }
        self.wake.notify();
    }

    /// Hand a dev server frame to the UI thread and wake its window now.
    pub(crate) fn dev_frame(&self, frame: ServerFrame) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(HostCommand::Dev(frame));
            self.pending.store(true, Ordering::Release);
        }
        self.wake.notify();
    }
}

/// A bundle to show: its code, where its files are, and the screen to open.
pub(crate) struct BundleSource {
    pub(crate) bundle_bytes: Vec<u8>,
    pub(crate) source_url: String,
    pub(crate) baked_bytes: Option<Vec<u8>>,
    pub(crate) bundle_dir: Option<PathBuf>,
    pub(crate) screen: Option<String>,
    pub(crate) screen_params: Option<String>,
}

impl BundleSource {
    /// The bundle of a build directory: its `app.hbc`, else its `app.js`. The frame to show
    /// first is resolved from the directory's manifest when the bundle loads.
    pub(crate) fn from_dir(dir: &Path, screen: Option<String>, screen_params: Option<String>) -> Result<Self, String> {
        let (path, bundle_bytes) = ["app.hbc", "app.js"]
            .iter()
            .find_map(|name| {
                let path = dir.join(name);
                std::fs::read(&path).ok().map(|bytes| (path, bytes))
            })
            .ok_or_else(|| format!("no app.hbc or app.js in {}", dir.display()))?;
        Ok(Self {
            bundle_bytes,
            source_url: path.to_string_lossy().into_owned(),
            baked_bytes: None,
            bundle_dir: Some(dir.to_path_buf()),
            screen,
            screen_params,
        })
    }
}

/// Custom native module dispatcher invoked before built-in desktop modules.
/// Arguments: `(req_id, module_name, method_name, args, host_handle)`.
pub type DesktopModuleHandler =
    Arc<dyn Fn(u32, &str, &str, &[JsiValue], &DesktopHostHandle) -> DesktopModuleResult + Send + Sync>;

pub(super) struct SharedHostState {
    pub(super) logs: Vec<(i32, String)>,
    pub(super) timers: JsTimers,
    pub(super) storage: HashMap<String, JsiValue>,
    pub(super) clipboard: crate::platform::Clipboard,
    pub(super) started_at: Option<Instant>,
    pub(super) last_commit: CommitStats,
    pub(super) text_system: Option<Arc<WindowTextSystem>>,
    pub(super) bundle_dir: Option<PathBuf>,
    pub(super) screen_group_store_path: Option<PathBuf>,
    /// Where `setLocale` saves the app's language; `None` when there is nothing to save.
    pub(super) locale_store_path: Option<PathBuf>,
    pub(super) default_font_family: Option<SharedString>,
    pub(super) app_fonts: Rc<RefCell<crate::fonts::AppFontRegistry>>,
    pub(super) ellipsis_cmap_glyph: Option<u32>,
    pub(super) modules: HashMap<Cow<'static, str>, crate::ModuleDefinition>,
    pub(super) module_handler: Option<DesktopModuleHandler>,
    /// Named custom views by type ID. The page may ask for one that was registered while it runs.
    pub(super) views: HashMap<u32, crate::ViewDefinition>,
    pub(super) surfaces: HashMap<u32, crate::surface::Provider>,
    pub(super) dialogs: crate::dialogs::Dialogs,
    pub(super) image_picker: ImagePicker,
    pub(super) host_handle: DesktopHostHandle,
    pub(super) native_window: Arc<AtomicUsize>,
    pub(super) cmd_rx: mpsc::Receiver<HostCommand>,
    pub(super) cmd_pending: Arc<AtomicBool>,
    pub(super) dev_console: Option<mpsc::Sender<HostFrame>>,
    /// Console lines while no dev server receives them (`BakeDesktopHost::set_console_sink`).
    pub(super) console_sink: Option<super::ConsoleSink>,
    pub(super) fetch_cancels: Arc<Mutex<HashMap<u32, Arc<AtomicBool>>>>,
    pub(super) stream_cancels: Arc<Mutex<HashMap<u32, Arc<AtomicBool>>>>,
    pub(super) sockets: HashMap<u32, crate::websocket::Socket>,
    pub(super) next_stream_id: Arc<AtomicU32>,
    pub(super) prefetch: Arc<crate::prefetch::GpuiPrefetchStore>,
    pub(super) root_window_origin: (f32, f32),
}

impl Default for SharedHostState {
    fn default() -> Self {
        let (tx, cmd_rx) = mpsc::channel();
        let cmd_pending = Arc::new(AtomicBool::new(false));
        let host_handle = DesktopHostHandle {
            tx: Arc::new(Mutex::new(tx)),
            pending: cmd_pending.clone(),
            wake: Arc::new(WakeSignal::default()),
            epoch: 0,
            subscription: false,
            calls: Default::default(),
        };
        Self {
            logs: Vec::new(),
            timers: JsTimers::default(),
            storage: HashMap::new(),
            clipboard: Default::default(),
            started_at: None,
            last_commit: CommitStats::default(),
            text_system: None,
            bundle_dir: None,
            screen_group_store_path: None,
            locale_store_path: None,
            default_font_family: None,
            app_fonts: Rc::new(RefCell::new(crate::fonts::AppFontRegistry::default())),
            ellipsis_cmap_glyph: None,
            modules: HashMap::new(),
            module_handler: None,
            views: HashMap::new(),
            surfaces: HashMap::new(),
            dialogs: Default::default(),
            image_picker: ImagePicker::default(),
            host_handle,
            native_window: Arc::new(AtomicUsize::new(0)),
            cmd_rx,
            cmd_pending,
            dev_console: None,
            console_sink: None,
            fetch_cancels: Arc::new(Mutex::new(HashMap::new())),
            stream_cancels: Arc::new(Mutex::new(HashMap::new())),
            sockets: HashMap::new(),
            next_stream_id: Arc::new(AtomicU32::new(1)),
            prefetch: Arc::new(crate::prefetch::GpuiPrefetchStore::new()),
            root_window_origin: (0.0, 0.0),
        }
    }
}

impl SharedHostState {
    pub(super) fn now_ms(&self) -> f64 {
        self.started_at
            .map(|t| t.elapsed().as_secs_f64() * 1000.0)
            .unwrap_or(0.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_handle_queues_commands_and_sets_pending_flag() {
        let st = SharedHostState::default();
        assert!(!st.cmd_pending.load(Ordering::Acquire));

        let handle = st.host_handle.clone();
        handle.emit_host_event("ping", JsiValue::Bool(true));
        handle.subscription_handle().emit_host_event("sub", JsiValue::Null);
        handle.emit_view_event(1, "", JsiValue::Null); // ignored: empty name
        handle.emit_view_event(1, "bad\0name", JsiValue::Null); // ignored: NUL
        handle.request_quit();

        assert!(st.cmd_pending.load(Ordering::Acquire));
        let mut cmds = Vec::new();
        while let Ok(c) = st.cmd_rx.try_recv() {
            cmds.push(c);
        }
        assert_eq!(cmds.len(), 3);
        assert!(matches!(cmds[0], HostCommand::EmitHostEvent { epoch: None, .. }));
        assert!(matches!(cmds[1], HostCommand::EmitHostEvent { epoch: Some(0), .. }));
        assert!(matches!(cmds[2], HostCommand::Quit));
    }

    #[test]
    fn bundle_source_from_dir_errors_when_missing_bundle() {
        let tmp = std::env::temp_dir().join(format!("bn-host-empty-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&tmp);
        let err = BundleSource::from_dir(&tmp, None, None).err().expect("should fail");
        assert!(err.contains("no app.hbc or app.js"));
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
