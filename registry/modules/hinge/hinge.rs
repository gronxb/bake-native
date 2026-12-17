use crate::hinge_spec::*;
use bake_runtime::modules::{ModuleError, Subscription};

#[derive(Default)]
pub struct HingeModule;

impl HingeSpec for HingeModule {
    fn is_available(&self) -> Result<bool, ModuleError> {
        Ok(false)
    }
    fn get_state(&self) -> Result<Option<HingeState>, ModuleError> {
        Ok(None)
    }
    fn on_change(
        &self,
        _: Box<dyn Fn(Option<HingeState>) + Send + Sync>,
    ) -> Result<Subscription, ModuleError> {
        Ok(Box::new(|| {}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_runtime::modules::Any;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    #[test]
    fn reports_unavailable_and_null_state_through_module_bridge() {
        let module = hinge_module(HingeModule::default());
        assert_eq!(module.invoke("isAvailable", &[]).unwrap(), Any::Bool(false));
        assert_eq!(module.invoke("getState", &[]).unwrap(), Any::Null);
    }

    #[test]
    fn subscription_lifecycle_is_silent_and_idempotent() {
        let hinge = HingeModule::default();
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_clone = Arc::clone(&calls);
        let unsubscribe = hinge
            .on_change(Box::new(move |_| {
                calls_clone.fetch_add(1, Ordering::SeqCst);
            }))
            .unwrap();
        unsubscribe();
        assert_eq!(calls.load(Ordering::SeqCst), 0);
        assert_eq!(hinge.is_available().unwrap(), false);
        assert!(hinge.get_state().unwrap().is_none());
    }

    #[test]
    fn rejects_unexpected_arguments_and_unknown_members_fail_closed() {
        let module = hinge_module(HingeModule::default());

        let extra_arg = module.invoke("isAvailable", &[Any::Bool(true)]).unwrap_err();
        assert_eq!(extra_arg.code, "E_ARGUMENT");

        let extra_state_arg = module.invoke("getState", &[Any::from(1)]).unwrap_err();
        assert_eq!(extra_state_arg.code, "E_ARGUMENT");

        let unknown = module.invoke("doesNotExist", &[]).unwrap_err();
        assert_eq!(unknown.code, "E_ARGUMENT");

        let wrong_worker = module.invoke_async("isAvailable", &[]).unwrap_err();
        assert_eq!(wrong_worker.code, "E_ARGUMENT");
    }
}
