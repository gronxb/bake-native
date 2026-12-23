//! The Kotlin half of a root, held weakly. Its views hold the root view as their parent, so a strong
//! reference here would keep a root alive that no host holds any more.
use jni::{
    JNIEnv, JavaVM,
    errors::{Error, Result},
    objects::{JObject, WeakRef},
    sys::jobject,
};
use std::{cell::Cell, ptr::null_mut, rc::Rc};

/// UI thread only. The root view runs every native entry itself, so its host lives until the entry
/// returns. One local reference serves all host calls of the outermost entry.
pub(crate) struct HostReceiver {
    weak: WeakRef,
    vm: JavaVM,
    scoped: Cell<jobject>,
}

impl HostReceiver {
    pub(crate) fn new(env: &JNIEnv, host: &JObject) -> Result<Rc<Self>> {
        let weak = env
            .new_weak_ref(host)?
            .ok_or(Error::NullPtr("BakeViewHost weak reference"))?;
        Ok(Rc::new(Self { weak, vm: env.get_java_vm()?, scoped: Cell::new(null_mut()) }))
    }

    /// For another thread, which takes a local reference of its own.
    #[cfg(feature = "hermes")]
    pub(crate) fn weak(&self) -> WeakRef {
        self.weak.clone()
    }

    /// Holds the host until the scope ends. An entry inside another one uses the reference of the outer one.
    pub(crate) fn enter(self: &Rc<Self>) -> ReceiverScope {
        if !self.scoped.get().is_null() {
            return ReceiverScope(None);
        }
        let local = self.vm.get_env().and_then(|env| self.weak.upgrade_local(&env));
        let Ok(Some(local)) = local else {
            return ReceiverScope(None);
        };
        self.scoped.set(local.into_raw());
        ReceiverScope(Some(self.clone()))
    }

    /// The host, never null. Outside a scope this is a new local reference, which the JNI frame frees.
    pub(crate) fn object<'e>(&self, env: &JNIEnv<'e>) -> Result<JObject<'e>> {
        let scoped = self.scoped.get();
        if !scoped.is_null() {
            // SAFETY: the scope that owns this reference is still open further up on this thread.
            return Ok(unsafe { JObject::from_raw(scoped) });
        }
        self.weak
            .upgrade_local(env)?
            .ok_or(Error::NullPtr("BakeViewHost was freed"))
    }
}

pub(crate) struct ReceiverScope(Option<Rc<HostReceiver>>);

impl Drop for ReceiverScope {
    fn drop(&mut self) {
        let Some(receiver) = self.0.take() else { return };
        let raw = receiver.scoped.replace(null_mut());
        if let Ok(env) = receiver.vm.get_env() {
            // SAFETY: `enter` made this reference in the same native frame. Allowed with a pending exception.
            let _ = env.delete_local_ref(unsafe { JObject::from_raw(raw) });
        }
    }
}
