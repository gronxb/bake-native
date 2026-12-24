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
};
use std::{cell::RefCell, collections::HashMap, ffi::c_void, rc::Rc, time::Instant};

pub(crate) type AndroidHost = AndroidHostBridge<JniAndroidSink<AndroidServices>>;
pub(crate) type AndroidDoc = Doc<AndroidHost>;

pub(super) fn document(sink: JniAndroidSink<AndroidServices>) -> Box<AndroidDoc> {
    let mut doc = Doc::new_with_host(AndroidHostBridge::new(sink), AndroidViewId::ROOT);
    doc.run_advances = Some(services::run_advances);
    doc.styled_measure = Some(services::styled_measure);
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

pub(crate) struct AndroidDirectInstance {
    /// Drop order: `runtime` drops first (joining all worker threads and running JS finalizers
    /// into `doc.release_queue`), then `worker_wake_target`, then `doc` while the receiver is still alive.
    #[cfg(feature = "hermes")]
    pub(super) runtime: Option<BakeRuntime>,
    #[cfg(feature = "hermes")]
    pub(super) worker_wake_target: Option<Box<AndroidWakeTarget>>,
    pub(crate) doc: Box<AndroidDoc>,
    pub(super) text_press: std::cell::Cell<Option<u64>>,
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

    pub(crate) effects_cache: RefCell<HashMap<usize, crate::css_extras::CachedEffectsKey>>,
    pub(crate) backdrop_blur_cache: RefCell<HashMap<usize, u32>>,
    pub(crate) text_extras_cache: RefCell<HashMap<usize, crate::css_extras::CachedTextExtras>>,
    pub(crate) list_prepend_seq_cache: RefCell<HashMap<usize, u32>>,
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
    };
    let Ok(sink) = JniAndroidSink::new(env, view_host, services.clone()) else {
        return 0;
    };
    let inst = Box::new(AndroidDirectInstance {
        services,
        host_ref,
        #[cfg(feature = "hermes")]
        runtime: None,
        #[cfg(feature = "hermes")]
        worker_wake_target: None,
        doc: document(sink),
        text_press: Default::default(),
        start_time: Instant::now(),
        last_commit: CommitStats::default(),
        pre_eval_scripts: Vec::new(),
        #[cfg(feature = "hermes")]
        pre_eval_globals: Vec::new(),
        screen: None,
        screen_group: None,
        screen_params_json: None,
        media: Default::default(),
        effects_cache: RefCell::new(HashMap::new()),
        backdrop_blur_cache: RefCell::new(HashMap::new()),
        text_extras_cache: RefCell::new(HashMap::new()),
        list_prepend_seq_cache: RefCell::new(HashMap::new()),
        list_scroll_index_seq_cache: RefCell::new(HashMap::new()),
    });
    super::encode::handle_from_ptr(Box::into_raw(inst))
}

impl AndroidDirectInstance {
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
        self.list_prepend_seq_cache.borrow_mut().clear();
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
        Ok(())
    }
}

/// Tells JS that a commit of the host changed a box it observes. The caller has ended its `&mut`
/// borrow: a listener may commit.
///
/// # Safety
/// `inst` is a live instance on its thread, and no reference to it is held.
#[cfg(feature = "hermes")]
pub(super) unsafe fn report_layout(inst: *mut AndroidDirectInstance) {
    if (*inst).runtime.is_none() || !(*inst).doc.take_layout_report() {
        return;
    }
    let inst = &*inst;
    // A Java exception from the commit is still pending: JS must not call Java now.
    if inst.env().is_none() {
        return;
    }
    let _fonts = inst.services.enter();
    if let Some(rt) = &inst.runtime {
        rt.dispatch_layout();
    }
}
