//! Outbound half of the registered Android bridge. Construct on the UI thread
//! from the BakeViewHost receiver supplied to the native entry point. These
//! are Kotlin instance calls, so no additional native registration is needed.
use super::direct::{Dictionary, byte_len, pack};
use super::{AndroidFlushSink, AndroidViewId, PackedCommitBatch};
use bake_host::{HttpReq, ModuleCall, Size, TextMeasureReq, Transform2D};
use jni::errors::{Error, JniError, Result};
use jni::objects::{GlobalRef, JMethodID, JObject, JValue};
use jni::signature::{Primitive, ReturnType};
use jni::sys::{jsize, jvalue};
use jni::{JNIEnv, JavaVM};
use std::cell::OnceCell;
use std::marker::PhantomData;
use std::rc::Rc;

/// Non-view services stay synchronous and independent of commit delivery.
pub trait AndroidHostServices {
    /// Font callbacks invoked directly by layout share the sink's first failure.
    fn failure_latch(&self) -> Rc<OnceCell<Error>> {
        Rc::default()
    }
    fn forget_view(&mut self, _view: AndroidViewId) {}
    fn measure_text(&mut self, req: &TextMeasureReq) -> Size;
    fn request_frame(&mut self);
    fn start_http(&mut self, req: &HttpReq);
    fn invoke_module(&mut self, call: &ModuleCall);
}

struct ViewMethods {
    buffer: DirectBuffer,
    dictionary: Dictionary,
    host: GlobalRef,
    flush: JMethodID,
    transform: JMethodID,
    opacity: JMethodID,
}

/// A global receiver keeps its class and method IDs alive across JNI frames.
/// Android views must only be touched on the thread that owns this sink.
pub struct JniAndroidSink<S> {
    vm: JavaVM,
    views: ViewMethods,
    services: S,
    failure: Rc<OnceCell<Error>>,
    _ui_thread: PhantomData<Rc<()>>,
}

fn array_len(len: usize) -> Result<jsize> {
    jsize::try_from(len).map_err(|_| Error::JniCall(JniError::InvalidArguments))
}

// A latched failure must prevent even the next environment lookup. Services can
// leave an exception pending without returning a JNI error, so check on exit too.
pub(super) fn guarded<E, T: Default>(
    failure: &OnceCell<Error>,
    get_env: impl FnOnce() -> Result<E>,
    pending: impl Fn(&E) -> Result<bool>,
    call: impl FnOnce(&mut E) -> Result<T>,
) -> T {
    if failure.get().is_some() {
        return T::default();
    }
    let result = get_env().and_then(|mut env| {
        if pending(&env)? {
            return Err(Error::JavaException);
        }
        let value = call(&mut env)?;
        if pending(&env)? {
            return Err(Error::JavaException);
        }
        Ok(value)
    });
    result.unwrap_or_else(|err| {
        let _ = failure.set(err);
        T::default()
    })
}

impl<S: AndroidHostServices> JniAndroidSink<S> {
    pub fn new(env: &mut JNIEnv<'_>, host: &JObject<'_>, services: S) -> Result<Self> {
        if env.exception_check()? {
            return Err(Error::JavaException);
        }
        let class = env.auto_local(env.get_object_class(host)?);
        let views = ViewMethods {
            buffer: DirectBuffer::default(),
            dictionary: Dictionary::default(),
            flush: env.get_method_id(
                &*class,
                "applyCommitBatch",
                "(Ljava/nio/ByteBuffer;IIIII[Ljava/lang/String;)V",
            )?,
            transform: env.get_method_id(&*class, "setTransformDirect", "(JFFFFFFFF)V")?,
            opacity: env.get_method_id(&*class, "setOpacityDirect", "(JF)V")?,
            host: env.new_global_ref(host)?,
        };
        if views.host.as_obj().is_null() {
            return Err(Error::NullPtr("BakeViewHost global reference"));
        }
        Ok(Self {
            vm: env.get_java_vm()?,
            views,
            failure: services.failure_latch(),
            services,
            _ui_thread: PhantomData,
        })
    }

    /// A failed batch could have partially mutated the view registry. Keep
    /// the first error and reject later writes until the host is recreated.
    pub fn failure(&self) -> Option<&Error> {
        self.failure.get()
    }

    fn dispatch(&mut self, call: impl FnOnce(&mut JNIEnv, &mut ViewMethods) -> Result<()>) {
        guarded(
            &self.failure,
            || self.vm.get_env(),
            JNIEnv::exception_check,
            |env| {
                let result = call(env, &mut self.views);
                if let Err(err) = &result {
                    // Preserve Kotlin's original exception for the JNI caller.
                    if !env.exception_check()? {
                        let _ = env.throw_new("java/lang/IllegalStateException", err.to_string());
                    }
                }
                result
            },
        );
    }

    fn service<T: Default>(&mut self, call: impl FnOnce(&mut S) -> T) -> T {
        guarded(
            &self.failure,
            || self.vm.get_env(),
            JNIEnv::exception_check,
            |_| Ok(call(&mut self.services)),
        )
    }
}

impl ViewMethods {
    // SAFETY: the caller supplies exactly the arguments of the cached void method.
    unsafe fn call(&self, env: &mut JNIEnv, method: JMethodID, args: &[jvalue]) -> Result<()> {
        unsafe {
            env.call_method_unchecked(
                self.host.as_obj(),
                method,
                ReturnType::Primitive(Primitive::Void),
                args,
            )?;
        }
        Ok(())
    }

    fn send_batch(&mut self, env: &mut JNIEnv, batch: &PackedCommitBatch) -> Result<()> {
        let len = byte_len(batch).ok_or(Error::JniCall(JniError::InvalidArguments))?;
        let prefix = self.buffer.used * 4;
        let total = prefix.checked_add(len).ok_or(Error::JniCall(JniError::InvalidArguments))?;
        array_len(total)?;
        self.buffer.ensure(total / 4);
        let base = if len == 0 {
            self.dictionary.additions.clear();
            self.dictionary.base()
        } else {
            // SAFETY: only the lane suffix is borrowed. It ends before the Java read.
            let ptr = self.buffer.words.as_mut_ptr().cast::<u8>();
            let dst = unsafe { std::slice::from_raw_parts_mut(ptr.add(prefix), len) };
            pack(batch, dst, &mut self.dictionary)
        };
        self.buffer.bind(env)?;
        let buffer = self.buffer.global.as_ref().unwrap().as_obj();
        let additions = &self.dictionary.additions;
        let send = |env: &mut JNIEnv, strings: &JObject| {
            // SAFETY: synchronous UI-thread call. The receiver only borrows the
            // buffer for this call. All counts fit jint by byte_len above.
            unsafe {
                self.call(
                    env,
                    self.flush,
                    &[
                        JValue::Object(buffer).as_jni(),
                        JValue::Int((prefix + batch.ops.len()) as i32).as_jni(),
                        JValue::Int(batch.ints.len() as i32).as_jni(),
                        JValue::Int(batch.floats.len() as i32).as_jni(),
                        JValue::Int(batch.strings.len() as i32).as_jni(),
                        JValue::Int(base).as_jni(),
                        JValue::Object(strings).as_jni(),
                    ],
                )
            }
        };
        if additions.is_empty() {
            return send(env, &JObject::null());
        }
        env.with_local_frame(8, |env| {
            let strings = env.new_object_array(
                array_len(additions.len())?,
                "java/lang/String",
                JObject::null(),
            )?;
            for (i, &index) in additions.iter().enumerate() {
                let string = env.auto_local(env.new_string(&batch.strings[index])?);
                env.set_object_array_element(&strings, i as jsize, &*string)?;
            }
            send(env, &strings)
        })
    }
}

// Drop the global before growing or freeing its backing allocation.
#[derive(Default)]
struct DirectBuffer {
    global: Option<GlobalRef>,
    words: Vec<u32>,
    used: usize,
}

impl DirectBuffer {
    fn ensure(&mut self, words: usize) {
        if words > self.words.len() {
            self.global = None;
            self.words.resize(words.max(64).next_power_of_two().min(i32::MAX as usize / 4), 0);
        }
    }

    fn reserve(&mut self, count: usize) -> &mut [u32] {
        let start = self.used.max(2);
        self.used = start.checked_add(count).expect("direct record overflow");
        assert!(self.used <= i32::MAX as usize / 4);
        self.ensure(self.used);
        self.words[0] = u32::from_ne_bytes([254,0,0,0]);
        self.words[1] = (self.used * 4) as u32;
        &mut self.words[start..self.used]
    }

    fn bind(&mut self, env: &mut JNIEnv) -> Result<()> {
        if self.global.is_some() { return Ok(()); }
        // SAFETY: one synchronous UI-thread borrower. The cached reference
        // cannot survive a resize, and Kotlin releases the borrow on return.
        let local = unsafe {
            env.new_direct_byte_buffer(self.words.as_mut_ptr().cast(), self.words.len() * 4)?
        };
        let local = env.auto_local(local);
        let global = env.new_global_ref(&*local)?;
        if global.as_obj().is_null() { return Err(Error::NullPtr("commit buffer global reference")); }
        self.global = Some(global);
        Ok(())
    }
}

impl<S: AndroidHostServices> AndroidFlushSink for JniAndroidSink<S> {
    fn forget_view(&mut self, view: AndroidViewId) {
        if self.failure().is_none() {
            self.services.forget_view(view);
        }
    }

    fn can_move_children(&self) -> bool { true }

    fn reserve_direct(&mut self, words: usize) -> Option<&mut [u32]> {
        Some(self.views.buffer.reserve(words))
    }

    fn flush_batch(&mut self, batch: &PackedCommitBatch) {
        self.dispatch(|env, views| views.send_batch(env, batch));
        self.views.buffer.used = 0;
    }

    fn set_transform_direct(&mut self, view: AndroidViewId, t: &Transform2D, ox: f32, oy: f32) {
        // SAFETY: long ID, six matrix floats, then two origin floats.
        self.dispatch(|env, views| unsafe {
            views.call(
                env,
                views.transform,
                &[
                    JValue::Long(view.0 as i64).as_jni(),
                    JValue::Float(t.a).as_jni(),
                    JValue::Float(t.b).as_jni(),
                    JValue::Float(t.c).as_jni(),
                    JValue::Float(t.d).as_jni(),
                    JValue::Float(t.tx).as_jni(),
                    JValue::Float(t.ty).as_jni(),
                    JValue::Float(ox).as_jni(),
                    JValue::Float(oy).as_jni(),
                ],
            )
        });
    }

    fn set_opacity_direct(&mut self, view: AndroidViewId, opacity: f32) {
        // SAFETY: long ID and one float.
        self.dispatch(|env, views| unsafe {
            views.call(
                env,
                views.opacity,
                &[
                    JValue::Long(view.0 as i64).as_jni(),
                    JValue::Float(opacity).as_jni(),
                ],
            )
        });
    }

    fn measure_text(&mut self, req: &TextMeasureReq) -> Size {
        self.service(|services| services.measure_text(req))
    }

    fn request_frame(&mut self) {
        self.service(|services| services.request_frame())
    }

    fn start_http(&mut self, req: &HttpReq) {
        self.service(|services| services.start_http(req))
    }

    fn invoke_module(&mut self, call: &ModuleCall) {
        self.service(|services| services.invoke_module(call))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // E5. For every warmed direct frame and full pose the final words reuse
    // the initial allocation, including after a legacy lane suffix.
    #[test]
    fn e5_direct_storage() {
        let mut buffer = DirectBuffer::default();
        buffer.ensure(256);
        let ptr = buffer.words.as_ptr();
        for i in 0..11_000 {
            let frame = buffer.reserve(8);
            super::super::direct::header(frame, 0, 5, AndroidViewId(2));
            frame[4] = (i as f32).to_bits();
            let paint = buffer.reserve(8 + 8*16 + 4);
            super::super::direct::header(paint, 0, 6, AndroidViewId(2));
            paint[4..6].copy_from_slice(&[8,16]);
            for tag in 1..=8 { paint[8 + (tag-1)*16] = tag as u32; }
            assert_eq!(buffer.words.as_ptr(), ptr);
            assert_eq!(buffer.words[1], 600);
            assert_eq!(buffer.words[6], (i as f32).to_bits());
            assert_eq!(buffer.words[18+7*16], 8);
            assert_eq!(buffer.words[0].to_ne_bytes()[0],254);
            buffer.used = 0;
        }
    }

    #[test]
    fn poisoned_sink_never_reenters_jni_or_services() {
        let failure = OnceCell::new();
        guarded(
            &failure,
            || Ok(()),
            |_| Ok(false),
            |_| Err::<(), _>(Error::NullPtr("host")),
        );
        let size: Size = guarded::<(), _>(
            &failure,
            || panic!("looked up environment after failure"),
            |_| panic!("checked exception after failure"),
            |_| panic!("measured after failure"),
        );
        assert_eq!(size, Size::default());
        assert!(matches!(failure.get(), Some(Error::NullPtr("host"))));
    }

    #[test]
    fn pending_exceptions_gate_service_entry_and_results() {
        for already_pending in [true, false] {
            let failure = OnceCell::new();
            let mut calls = 0;
            let size = guarded(
                &failure,
                || Ok(already_pending),
                |pending| Ok(*pending),
                |pending| {
                    calls += 1;
                    *pending = true;
                    Ok(Size {
                        width: 10.0,
                        height: 12.0,
                    })
                },
            );
            assert_eq!(size, Size::default());
            assert_eq!(calls, if already_pending { 0 } else { 1 });
            assert!(matches!(failure.get(), Some(Error::JavaException)));
            guarded::<_, ()>(
                &failure,
                || Ok(false),
                |pending| Ok(*pending),
                |_| panic!("service called after exception"),
            );
        }
    }

    #[test]
    fn lane_sizes_do_not_wrap_across_the_jni_boundary() {
        assert_eq!(array_len(0).unwrap(), 0);
        assert_eq!(array_len(i32::MAX as usize).unwrap(), i32::MAX);
        assert!(array_len(i32::MAX as usize + 1).is_err());
    }
}
