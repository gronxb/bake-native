//! Per-root-view Android host instance state, view handle wrappers, and translation batch flushing.

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::ffi::{CString, c_void};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use bake_core::doc::{CommitStats, Doc};
use bake_core::node::{InlineFragment, Node};
#[cfg(feature = "hermes")]
use bake_jsi::{BakeRuntime, JsiValue};
use jni::JNIEnv;
use jni::JavaVM;
use jni::objects::{GlobalRef, JFloatArray, JIntArray, JObject, JValue};
use jni::signature::{Primitive, ReturnType};
use jni::sys::{jint, jobject};

use super::callbacks::attach_doc_extras;
use super::encode::{TranslationBatch, next_scratch_capacity};
use super::methods::METHODS;

pub(super) struct AndroidViewHandle {
    pub(super) gref: GlobalRef,
    pub(super) id: i32,
}

/// Separate immutable heap allocation passed as `wake_ctx` to background Worker threads so
/// off-thread wakeups never alias `&mut AndroidDirectInstance`.
#[cfg(feature = "hermes")]
pub(super) struct AndroidWakeTarget {
    pub(super) vm: JavaVM,
    pub(super) host_ref: GlobalRef,
}

#[allow(dead_code)]
pub(crate) struct AndroidDirectInstance {
    /// Drop order: `runtime` drops first (joining all worker threads and running JS finalizers
    /// into `doc.release_queue`), then `worker_wake_target`, then `doc` while `root_view_ref`,
    /// `host_ref`, and `vm` are still alive.
    #[cfg(feature = "hermes")]
    pub(super) runtime: Option<BakeRuntime>,
    #[cfg(feature = "hermes")]
    pub(super) worker_wake_target: Option<Box<AndroidWakeTarget>>,
    pub(crate) doc: Box<Doc>,
    pub(super) root_view_ref: GlobalRef,
    pub(crate) host_ref: GlobalRef,
    pub(super) vm: JavaVM,
    pub(super) start_time: Instant,
    pub(super) _platform_cstr: CString,
    pub(super) last_commit: CommitStats,
    pub(super) pre_eval_scripts: Vec<(String, String)>,
    #[cfg(feature = "hermes")]
    pub(super) pre_eval_globals: Vec<(String, JsiValue)>,
    pub(super) screen: Option<String>,
    pub(super) screen_group: Option<String>,
    pub(super) screen_params_json: Option<String>,
    pub(super) has_sticky: AtomicBool,
    pub(super) has_non_translate: AtomicBool,
    pub(super) batching_translations: Cell<bool>,
    pub(super) pending_tx: RefCell<TranslationBatch>,
    pub(super) scratch_tx_ids: RefCell<Option<(GlobalRef, usize)>>,
    pub(super) scratch_tx_xy: RefCell<Option<(GlobalRef, usize)>>,
    pub(super) scratch_floats: RefCell<Option<(GlobalRef, usize)>>,
    pub(crate) effects_cache: RefCell<HashMap<usize, crate::css_extras::CachedEffectsKey>>,
    pub(crate) text_extras_cache: RefCell<HashMap<usize, crate::css_extras::CachedTextExtras>>,
    pub(crate) inline_fragments_cache: RefCell<HashMap<usize, Vec<InlineFragment>>>,
    pub(crate) backdrop_blur_cache: RefCell<HashMap<usize, u32>>,
    pub(crate) mask_cache: RefCell<HashMap<usize, crate::css_mask::CachedMaskKey>>,
    pub(crate) list_flags_cache: RefCell<HashMap<usize, u32>>,
    pub(crate) list_prepend_seq_cache: RefCell<HashMap<usize, u32>>,
    pub(crate) list_scroll_index_seq_cache: RefCell<HashMap<usize, u32>>,
}

impl AndroidDirectInstance {
    pub(crate) fn env(&self) -> Option<JNIEnv<'_>> {
        self.vm.attach_current_thread_as_daemon().ok()
    }

    pub(super) unsafe fn flush_pending_translations(&self, env: &mut JNIEnv) {
        let mut batch = self.pending_tx.borrow_mut();
        let count = batch.len();
        if count == 0 {
            return;
        }
        let m = METHODS.get().unwrap();

        let mut ids_slot = self.scratch_tx_ids.borrow_mut();
        let need_ids_alloc = match ids_slot.as_ref() {
            Some((_, cap)) => *cap < count,
            None => true,
        };
        if need_ids_alloc {
            let cap = next_scratch_capacity(count, 128);
            if let Ok(arr) = env.new_int_array(cap as i32) {
                if let Ok(gref) = env.new_global_ref(&arr) {
                    *ids_slot = Some((gref, cap));
                }
                let _ = env.delete_local_ref(arr);
            }
        }
        let mut xy_slot = self.scratch_tx_xy.borrow_mut();
        let xy_len = count * 2;
        let need_xy_alloc = match xy_slot.as_ref() {
            Some((_, cap)) => *cap < xy_len,
            None => true,
        };
        if need_xy_alloc {
            let cap = next_scratch_capacity(xy_len, 256);
            if let Ok(arr) = env.new_float_array(cap as i32) {
                if let Ok(gref) = env.new_global_ref(&arr) {
                    *xy_slot = Some((gref, cap));
                }
                let _ = env.delete_local_ref(arr);
            }
        }
        if let (Some((ids_ref, _)), Some((xy_ref, _))) = (ids_slot.as_ref(), xy_slot.as_ref()) {
            let j_ids = JIntArray::from_raw(ids_ref.as_obj().as_raw());
            let j_xy = JFloatArray::from_raw(xy_ref.as_obj().as_raw());
            let _ = env.set_int_array_region(&j_ids, 0, &batch.ids()[..count]);
            let _ = env.set_float_array_region(&j_xy, 0, &batch.xy()[..xy_len]);
            let _ = env.call_method_unchecked(
                self.host_ref.as_obj(),
                m.apply_translations,
                ReturnType::Primitive(Primitive::Void),
                &[
                    JValue::Object(&j_ids).as_jni(),
                    JValue::Object(&j_xy).as_jni(),
                    JValue::Int(count as jint).as_jni(),
                ],
            );
            std::mem::forget(j_ids);
            std::mem::forget(j_xy);
        }
        batch.clear();
    }

    pub(super) unsafe fn reset_document(&mut self) {
        #[cfg(feature = "hermes")]
        {
            self.runtime = None;
        }
        let root_box = Box::into_raw(Box::new(AndroidViewHandle {
            gref: self.root_view_ref.clone(),
            id: -1,
        })) as *mut c_void;
        let old_font_scale = self.doc.font_scale;
        let mut fresh = Doc::new(self.doc.host, root_box);
        attach_doc_extras(&mut fresh);
        fresh.set_font_scale(old_font_scale);
        drop(std::mem::replace(&mut self.doc, fresh));
        self.effects_cache.borrow_mut().clear();
        self.text_extras_cache.borrow_mut().clear();
        self.inline_fragments_cache.borrow_mut().clear();
        self.backdrop_blur_cache.borrow_mut().clear();
        self.mask_cache.borrow_mut().clear();
        self.list_flags_cache.borrow_mut().clear();
        self.list_prepend_seq_cache.borrow_mut().clear();
        self.list_scroll_index_seq_cache.borrow_mut().clear();
        self.start_time = Instant::now();
        self.last_commit = CommitStats::default();
        self.pre_eval_scripts.clear();
        #[cfg(feature = "hermes")]
        self.pre_eval_globals.clear();
        self.screen = None;
        self.screen_group = None;
        self.screen_params_json = None;
        self.has_sticky.store(false, Ordering::Relaxed);
        self.has_non_translate.store(false, Ordering::Relaxed);
        self.batching_translations.set(false);
        self.pending_tx.borrow_mut().clear();
    }
}

pub(crate) unsafe fn view_obj(view: *mut c_void) -> jobject {
    if view.is_null() {
        std::ptr::null_mut()
    } else {
        (*(view as *const AndroidViewHandle)).gref.as_obj().as_raw()
    }
}

pub(super) unsafe fn view_id(view: *mut c_void) -> i32 {
    if view.is_null() {
        -1
    } else {
        (*(view as *const AndroidViewHandle)).id
    }
}

pub(super) unsafe fn find_node_by_view_ptr(node: *mut Node, view: *mut c_void) -> *mut Node {
    if node.is_null() || view.is_null() {
        return std::ptr::null_mut();
    }
    if (*node).view == view {
        return node;
    }
    for &c in &(*node).children {
        let found = find_node_by_view_ptr(c, view);
        if !found.is_null() {
            return found;
        }
    }
    std::ptr::null_mut()
}

pub(super) unsafe fn find_node_by_view(env: &JNIEnv, node: *mut Node, target: &JObject) -> *mut Node {
    if node.is_null() {
        return std::ptr::null_mut();
    }
    let view = (*node).view;
    if !view.is_null() {
        let gref = &(*(view as *const AndroidViewHandle)).gref;
        if env.is_same_object(gref.as_obj(), target).unwrap_or(false) {
            return node;
        }
    }
    for &c in &(*node).children {
        let found = find_node_by_view(env, c, target);
        if !found.is_null() {
            return found;
        }
    }
    std::ptr::null_mut()
}
