// Biometrics on Windows: reports biometrics as unavailable until WinRT UserConsentVerifier
// interactive verification is integrated. Spec: Biometrics.native.ts next to this file.
// Copied into the app by `bake add biometrics` (registry/modules/biometrics); the app owns it.

use crate::biometrics_spec::*;
use bake_runtime::modules::ModuleError;

#[derive(Default)]
pub struct BiometricsModule;

impl BiometricsSpec for BiometricsModule {
    fn is_available(&self) -> Result<bool, ModuleError> {
        Ok(false)
    }

    fn is_enrolled(&self) -> Result<bool, ModuleError> {
        Ok(false)
    }

    fn supported_types(&self) -> Result<Vec<BiometryType>, ModuleError> {
        Ok(Vec::new())
    }

    fn authenticate(&self, options: BiometricPromptOptions) -> Result<BiometricAuthResult, ModuleError> {
        if options.promptMessage.trim().is_empty() {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                "Biometrics.authenticate: promptMessage must not be empty",
            ));
        }
        Ok(BiometricAuthResult {
            success: false,
            code: Some(BiometricErrorCode::Unavailable),
            error: Some(
                "Windows Hello interactive verification requires WinRT UserConsentVerifier integration".into(),
            ),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::Any;
    use serde_json::json;

    #[test]
    fn availability_checks_fail_closed_honestly() {
        let m = BiometricsModule::default();
        assert!(!m.is_available().unwrap());
        assert!(!m.is_enrolled().unwrap());
        assert!(m.supported_types().unwrap().is_empty());
    }

    #[test]
    fn authenticate_validates_prompt_message_and_returns_unavailable() {
        let m = BiometricsModule::default();
        for blank in ["", "   ", "\t\n"] {
            let err = m
                .authenticate(BiometricPromptOptions {
                    promptMessage: blank.into(),
                    cancelLabel: None,
                    fallbackLabel: None,
                    disableDeviceFallback: None,
                })
                .unwrap_err();
            assert_eq!(err.code, "E_ARGUMENT");
        }

        let res = m
            .authenticate(BiometricPromptOptions {
                promptMessage: "Unlock vault".into(),
                cancelLabel: Some("Cancel".into()),
                fallbackLabel: None,
                disableDeviceFallback: Some(true),
            })
            .unwrap();
        assert!(!res.success);
        assert_eq!(res.code, Some(BiometricErrorCode::Unavailable));
        assert!(res.error.is_some());
    }

    #[test]
    fn module_dispatch_and_bad_arguments_fail_closed() {
        let m = biometrics_module(BiometricsModule::default());
        assert_eq!(m.invoke_async("isAvailable", &[]).unwrap(), json!(false));
        assert_eq!(m.invoke_async("isEnrolled", &[]).unwrap(), json!(false));
        assert_eq!(m.invoke_async("supportedTypes", &[]).unwrap(), json!([]));

        assert_eq!(m.invoke_async("authenticate", &[]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(
            m.invoke_async("authenticate", &[json!("bad")]).unwrap_err().code,
            "E_ARGUMENT"
        );
        assert_eq!(
            m.invoke_async("authenticate", &[json!({ "promptMessage": "   " })])
                .unwrap_err()
                .code,
            "E_ARGUMENT"
        );

        let out = m
            .invoke_async("authenticate", &[json!({ "promptMessage": "Confirm" })])
            .unwrap();
        assert!(matches!(out, Any::Object(_)));
        assert_eq!(out["success"], json!(false));
        assert_eq!(out["code"], json!("unavailable"));
    }
}
