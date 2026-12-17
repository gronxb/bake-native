// StoreReview on Windows: no rating prompt the module can show. The Microsoft Store's
// (StoreContext.RequestRateAndReviewAppAsync) needs a packaged Store app and WinRT; it is not
// implemented here. isAvailable() is false and requestReview() rejects with E_UNAVAILABLE, so an
// app can branch at run time. Spec: StoreReview.native.ts next to this file. Copied into the app by
// `bake add store-review` (registry/modules/store-review); the app owns it.

use crate::store_review_spec::*;
use bake_runtime::modules::ModuleError;

#[derive(Default)]
pub struct StoreReviewModule;

impl StoreReviewSpec for StoreReviewModule {
    fn is_available(&self) -> Result<bool, ModuleError> {
        Ok(false)
    }

    fn request_review(&self) -> Result<(), ModuleError> {
        Err(ModuleError::new("E_UNAVAILABLE", "Windows: no store rating prompt (StoreReview.isAvailable() is false)"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::Any;

    #[test]
    fn unavailable_on_windows() {
        let m = StoreReviewModule;
        assert_eq!(m.is_available().unwrap(), false);
        assert_eq!(m.request_review().unwrap_err().code, "E_UNAVAILABLE");
    }

    #[test]
    fn spec_invoke_and_argument_checks_fail_closed() {
        let m = store_review_module(StoreReviewModule);
        assert_eq!(m.invoke_async("isAvailable", &[]).unwrap().as_bool(), Some(false));
        assert_eq!(m.invoke_async("requestReview", &[]).unwrap_err().code, "E_UNAVAILABLE");
        // Unexpected arguments, sync invocations, and unknown members fail closed.
        assert_eq!(m.invoke_async("isAvailable", &[Any::from("extra")]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("requestReview", &[Any::from(1)]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke("isAvailable", &[]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke("requestReview", &[]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("noSuchMember", &[]).unwrap_err().code, "E_ARGUMENT");
    }
}
