//! Per-root document, worker wake target, and UI thread JNI receiver.
use super::methods::METHODS;
use crate::batch::{
    AndroidHostBridge, AndroidViewId, JniAndroidSink,
    services::{self, AndroidServices},
};
use bake_core::doc::{CommitStats, Doc};
use bake_host::NativeHostConfig;
#[cfg(feature = "hermes")]
use bake_jsi::{BakeRuntime, JsiValue};
#[cfg(feature = "hermes")]
use jni::JavaVM;
use jni::{
    JNIEnv,
    objects::{GlobalRef, JObject, JValue},
    signature::ReturnType,
    sys::jlong,
};
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    ffi::c_void,
    rc::Rc,
    time::Instant,
};

pub(crate) type AndroidHost = AndroidHostBridge<JniAndroidSink<AndroidServices>>;
pub(crate) type AndroidDoc = Doc<AndroidHost>;

pub(super) fn document(sink: JniAndroidSink<AndroidServices>) -> Box<AndroidDoc> {
    let mut doc = Doc::new_with_host(AndroidHostBridge::new(sink), AndroidViewId::ROOT);
    doc.run_advances = Some(services::run_advances);
    doc.styled_measure = Some(services::styled_measure);
    doc.ellipsis_width = Some(services::sign_width);
    doc.styled_font_metrics = Some(services::font_metrics);
    doc.char_advances = Some(services::char_advances);
    doc
}

/// Separate immutable heap allocation passed as `wake_ctx` to background Worker threads so
/// off-thread wakeups never alias `&mut AndroidDirectInstance`.
#[cfg(feature = "hermes")]
pub(super) struct AndroidWakeTarget {
    pub(super) vm: JavaVM,
    pub(super) host_ref: GlobalRef,
}

/// The language of the open screen, kept for the runtime that starts after the first frame.
#[cfg_attr(not(feature = "hermes"), allow(dead_code))]
pub(super) struct OpenLocale {
    pub(super) locale: bake_core::locale::AppLocale,
    pub(super) host_property: Option<std::ffi::CString>,
    pub(super) can_save: bool,
}

pub(crate) struct AndroidDirectInstance {
    /// How many functions use the instance right now ([`Held`]).
    holds: Cell<u32>,
    /// Kotlin has closed the root: whoever lets go last frees it.
    ended: Cell<bool>,
    /// A commit inside another call changed the layout: whoever lets go last tells JS ([`report_layout`]).
    #[cfg(feature = "hermes")]
    layout_waits: Cell<bool>,
    /// The runtime while its bundle runs for the first time. `runtime` takes it over after that.
    #[cfg(feature = "hermes")]
    pub(super) starting: Option<BakeRuntime>,
    /// Drop order: `runtime` drops first (joining all worker threads and running JS finalizers
    /// into `doc.release_queue`), then `worker_wake_target`, then `doc` while the receiver is still alive.
    #[cfg(feature = "hermes")]
    pub(super) runtime: Option<BakeRuntime>,
    #[cfg(feature = "hermes")]
    pub(super) worker_wake_target: Option<Box<AndroidWakeTarget>>,
    pub(crate) doc: Box<AndroidDoc>,
    pub(super) text_press: std::cell::Cell<Option<u64>>,
    /// Where the press events of the last touch go.
    pub(super) touch_node: std::cell::Cell<u64>,
    pub(crate) services: AndroidServices,
    pub(crate) host_ref: GlobalRef,
    pub(super) start_time: Instant,
    pub(super) last_commit: CommitStats,
    pub(super) pre_eval_scripts: Vec<(String, String)>,
    #[cfg(feature = "hermes")]
    pub(super) pre_eval_globals: Vec<(String, JsiValue)>,
    pub(super) screen: Option<String>,
    pub(super) screen_group: Option<String>,
    pub(super) screen_params_json: Option<String>,
    pub(super) locale: Option<OpenLocale>,

    pub(crate) effects_cache: RefCell<HashMap<usize, crate::css_extras::CachedEffectsKey>>,
    pub(crate) backdrop_blur_cache: RefCell<HashMap<usize, u32>>,
    pub(crate) text_extras_cache: RefCell<HashMap<usize, crate::css_extras::TextExtras>>,
    /// The newest change of the rows when the view was new, and the last one sent to it.
    pub(crate) list_rows_seq_cache: RefCell<HashMap<usize, (u32, u32)>>,
    pub(crate) list_full_width_cache: RefCell<HashMap<usize, Box<[i32]>>>,
    pub(crate) list_items_seq_cache: RefCell<HashMap<usize, u32>>,
    pub(crate) list_scroll_index_seq_cache: RefCell<HashMap<usize, u32>>,
    pub(crate) media: RefCell<super::media::MediaCache>,
}

pub(super) fn create_instance(env: &mut JNIEnv, view_host: &JObject) -> jni::sys::jlong {
    let Ok(vm) = env.get_java_vm() else { return 0 };
    let Ok(host_ref) = env.new_global_ref(view_host) else {
        return 0;
    };
    let services = AndroidServices {
        failure: Default::default(),
        released: Default::default(),
        vm: Rc::new(vm),
        host: host_ref.clone(),
        cuts: Default::default(),
    };
    let Ok(sink) = JniAndroidSink::new(env, view_host, services.clone()) else {
        return 0;
    };
    let inst = Box::new(AndroidDirectInstance {
        holds: Cell::new(0),
        ended: Cell::new(false),
        #[cfg(feature = "hermes")]
        layout_waits: Cell::new(false),
        services,
        host_ref,
        #[cfg(feature = "hermes")]
        starting: None,
        #[cfg(feature = "hermes")]
        runtime: None,
        #[cfg(feature = "hermes")]
        worker_wake_target: None,
        doc: document(sink),
        text_press: Default::default(),
        touch_node: Default::default(),
        start_time: Instant::now(),
        last_commit: CommitStats::default(),
        pre_eval_scripts: Vec::new(),
        #[cfg(feature = "hermes")]
        pre_eval_globals: Vec::new(),
        screen: None,
        screen_group: None,
        screen_params_json: None,
        locale: None,
        media: Default::default(),
        effects_cache: RefCell::new(HashMap::new()),
        backdrop_blur_cache: RefCell::new(HashMap::new()),
        text_extras_cache: RefCell::new(HashMap::new()),
        list_rows_seq_cache: RefCell::new(HashMap::new()),
        list_full_width_cache: RefCell::new(HashMap::new()),
        list_items_seq_cache: RefCell::new(HashMap::new()),
        list_scroll_index_seq_cache: RefCell::new(HashMap::new()),
    });
    super::encode::handle_from_ptr(Box::into_raw(inst))
}

/// A function's hold on an instance. JNI functions get to the instance only through [`hold`], because the app can close
/// the root from any code that the core or JavaScript calls: a module method, a view's `onSizeChanged`, a custom view's
/// factory. Then the caller further out still works on the document. Dropping the last hold frees it.
pub(super) struct Held(*mut AndroidDirectInstance);

unsafe fn held(handle: jlong) -> Held {
    let instance = handle as usize as *mut AndroidDirectInstance;
    let holds = unsafe { &(*instance).holds };
    holds.set(holds.get() + 1);
    Held(instance)
}

/// `handle` is not 0 and comes from a root that is open: Kotlin sets it to 0 when it closes.
pub(super) unsafe fn hold<'a>(handle: jlong) -> (Held, &'a AndroidDirectInstance) {
    let held = unsafe { held(handle) };
    let instance = unsafe { &*held.0 };
    (held, instance)
}

pub(super) unsafe fn hold_mut<'a>(handle: jlong) -> (Held, &'a mut AndroidDirectInstance) {
    let held = unsafe { held(handle) };
    let instance = unsafe { &mut *held.0 };
    (held, instance)
}

pub(super) unsafe fn try_hold<'a>(handle: jlong) -> Option<(Held, &'a mut AndroidDirectInstance)> {
    (handle != 0).then(|| unsafe { hold_mut(handle) })
}

impl Held {
    /// Another function further out uses the instance too.
    pub(super) fn is_shared(&self) -> bool {
        unsafe { (*self.0).holds.get() > 1 }
    }

    /// Ends the instance. True when nothing else uses it, so that this drop frees it.
    pub(super) fn end(self) -> bool {
        unsafe {
            (*self.0).close();
            (*self.0).ended.set(true);
        }
        if self.is_shared() {
            return false;
        }
        unsafe { free(self.0) };
        std::mem::forget(self);
        true
    }
}

impl Drop for Held {
    fn drop(&mut self) {
        unsafe {
            #[cfg(feature = "hermes")]
            while !self.is_shared() && !(*self.0).ended.get() && (*self.0).layout_waits.take() {
                report_layout(self);
            }
            let holds = &(*self.0).holds;
            holds.set(holds.get() - 1);
            if holds.get() == 0 && (*self.0).ended.get() {
                free_late(self.0);
            }
        }
    }
}

/// The one place that frees. The runtime goes before the document: joining its workers and its last garbage collection
/// give the nodes that JavaScript still held back to the document, so that has to be there.
unsafe fn free(instance: *mut AndroidDirectInstance) {
    unsafe {
        #[cfg(feature = "hermes")]
        {
            *std::ptr::addr_of_mut!((*instance).starting) = None;
            *std::ptr::addr_of_mut!((*instance).runtime) = None;
            *std::ptr::addr_of_mut!((*instance).worker_wake_target) = None;
        }
        let mut instance = Box::from_raw(instance);
        instance.doc.drain_release_queue();
    }
}

/// Frees after the code that closed the root has returned, and tells Kotlin. An exception of that code goes on to
/// its caller, but the views leave first, and JNI makes no call while one is pending.
unsafe fn free_late(instance: *mut AndroidDirectInstance) {
    let (vm, host) = unsafe {
        (
            (*instance).services.vm.clone(),
            (*instance).host_ref.clone(),
        )
    };
    let Ok(mut env) = vm.get_env() else {
        return unsafe { free(instance) };
    };
    let thrown = match env.exception_check() {
        Ok(true) => env.exception_occurred().ok(),
        _ => None,
    };
    let _ = env.exception_clear();
    unsafe { free(instance) };
    if !env.exception_check().unwrap_or(true) {
        let _ = env.call_method(host.as_obj(), "onDocumentFreed", "()V", &[]);
    }
    if let Some(thrown) = thrown {
        let _ = env.exception_clear();
        let _ = env.throw(thrown);
    }
}

impl AndroidDirectInstance {
    /// Nothing enters JavaScript any more.
    pub(super) fn close(&self) {
        #[cfg(feature = "hermes")]
        {
            if let Some(runtime) = self.live() {
                runtime.close();
            }
        }
    }

    /// The page that runs, also while its bundle still starts. There is one at most.
    #[cfg(feature = "hermes")]
    pub(super) fn live(&self) -> Option<&BakeRuntime> {
        self.starting.as_ref().or(self.runtime.as_ref())
    }

    pub(super) unsafe fn commit(&mut self, w: f32, h: f32) -> CommitStats {
        self.doc.host.begin_commit();
        self.doc.commit(w, h)
    }

    pub(crate) fn env(&self) -> Option<JNIEnv<'_>> {
        self.doc.host.sink.failure().is_none().then_some(())?;
        let env = self.services.vm.get_env().ok()?;
        (!env.exception_check().ok()?).then_some(env)
    }

    /// The Kotlin registry owns views. A lookup returns one JNI local reference.
    pub(crate) fn view<'a>(&self, env: &mut JNIEnv<'a>, raw: *mut c_void) -> JObject<'a> {
        self.try_view(env, raw).unwrap_or_default()
    }

    pub(super) fn try_view<'a>(
        &self,
        env: &mut JNIEnv<'a>,
        raw: *mut c_void,
    ) -> jni::errors::Result<JObject<'a>> {
        if self.doc.host.sink.failure().is_some() || env.exception_check()? {
            return Err(jni::errors::Error::JavaException);
        }
        if raw.is_null() {
            return Ok(JObject::null());
        }
        let id = AndroidHost::view_from_raw(raw);
        unsafe {
            env.call_method_unchecked(
                self.host_ref.as_obj(),
                METHODS.get().unwrap().resolve_view,
                ReturnType::Object,
                &[JValue::Long(id.0 as i64).as_jni()],
            )
        }
        .and_then(|v| v.l())
    }

    pub(super) unsafe fn reset_document(&mut self, env: &mut JNIEnv) -> jni::errors::Result<()> {
        #[cfg(feature = "hermes")]
        {
            self.runtime = None;
            self.worker_wake_target = None;
        }
        self.doc.drain_release_queue();
        let services = AndroidServices {
            failure: Default::default(),
            released: Default::default(),
            ..self.services.clone()
        };
        let sink = JniAndroidSink::new(env, self.host_ref.as_obj(), services.clone())?;
        let mut fresh = document(sink);
        fresh.set_font_scale(self.doc.font_scale);
        // Doc::drop detaches and flushes before the first new ID can be allocated.
        drop(std::mem::replace(&mut self.doc, fresh));
        self.services = services;
        self.effects_cache.borrow_mut().clear();
        self.backdrop_blur_cache.borrow_mut().clear();
        self.text_extras_cache.borrow_mut().clear();
        self.list_rows_seq_cache.borrow_mut().clear();
        self.list_full_width_cache.borrow_mut().clear();
        self.list_items_seq_cache.borrow_mut().clear();
        self.list_scroll_index_seq_cache.borrow_mut().clear();
        self.media.borrow_mut().clear();
        self.start_time = Instant::now();
        self.last_commit = CommitStats::default();
        self.pre_eval_scripts.clear();
        #[cfg(feature = "hermes")]
        self.pre_eval_globals.clear();
        self.screen = None;
        self.screen_group = None;
        self.screen_params_json = None;
        self.locale = None;
        Ok(())
    }
}

/// Tells JS that a commit of the host changed a box it observes. A listener may commit, and may close the root.
///
/// While `held` is not the only hold, a call further out still works, maybe JavaScript in the middle of an update. Then
/// the last hold tells it when that call ends.
#[cfg(feature = "hermes")]
pub(super) unsafe fn report_layout(held: &Held) {
    if held.is_shared() {
        (*held.0).layout_waits.set(true);
        return;
    }
    // While a Java exception is pending, JS must not call Java. The note stays, and the next commit tells it. If a view
    // call of the commit threw, the host stops until `reset_document`, so no commit comes before that.
    if (*held.0).runtime.is_none()
        || (*held.0).env().is_none()
        || !(*held.0).doc.take_layout_report()
    {
        return;
    }
    let inst = &*held.0;
    let _fonts = inst.services.enter();
    if let Some(rt) = &inst.runtime {
        rt.dispatch_layout();
    }
}
