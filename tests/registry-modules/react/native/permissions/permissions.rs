// Permissions on Windows: reads Windows Privacy ConsentStore capability settings from the user
// registry (HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore)
// for desktop apps. Spec: Permissions.native.ts next to this file. Copied into the app by
// `bake add permissions` (registry/modules/permissions); the app owns it.

use crate::permissions_spec::*;
use bake_runtime::modules::ModuleError;

type RegReader = Box<dyn Fn(&str, &str) -> Option<String> + Send + Sync>;

pub struct PermissionsModule {
    reader: RegReader,
}

impl Default for PermissionsModule {
    fn default() -> Self {
        Self {
            reader: Box::new(win32::read_reg_sz),
        }
    }
}

impl PermissionsModule {
    #[cfg(test)]
    fn with_reader(reader: impl Fn(&str, &str) -> Option<String> + Send + Sync + 'static) -> Self {
        Self {
            reader: Box::new(reader),
        }
    }

    fn capability_status(&self, name: &PermissionName) -> PermissionState {
        resolve_capability_status(name, |subkey, value_name| (self.reader)(subkey, value_name))
    }
}

impl PermissionsSpec for PermissionsModule {
    fn status(&self, name: PermissionName) -> Result<PermissionState, ModuleError> {
        Ok(self.capability_status(&name))
    }

    fn request(&self, name: PermissionName) -> Result<PermissionState, ModuleError> {
        // Desktop Windows apps cannot trigger modal runtime prompts for privacy capabilities;
        // return the current ConsentStore state (apps can direct users to Settings via Linking).
        Ok(self.capability_status(&name))
    }

    fn can_ask_again(&self, _name: PermissionName) -> Result<bool, ModuleError> {
        // Desktop Win32 apps cannot display modal OS runtime permission prompts.
        Ok(false)
    }
}

fn consent_store_key(name: &PermissionName) -> Option<&'static str> {
    match name {
        PermissionName::Camera => Some("webcam"),
        PermissionName::Microphone => Some("microphone"),
        PermissionName::Location | PermissionName::LocationAlways => Some("location"),
        PermissionName::Photos => Some("picturesLibrary"),
        PermissionName::Contacts => Some("contacts"),
        PermissionName::Calendars => Some("appointments"),
        PermissionName::Bluetooth => Some("bluetoothSync"),
        PermissionName::Notifications | PermissionName::Biometrics => None,
    }
}

fn map_consent_value(value: Option<&str>) -> PermissionState {
    match value.map(|v| v.trim().to_ascii_lowercase()).as_deref() {
        Some("allow") => PermissionState::Granted,
        Some("deny") => PermissionState::Denied,
        Some("prompt") => PermissionState::Undetermined,
        // Desktop Win32 apps without an explicit ConsentStore entry default to granted.
        None => PermissionState::Granted,
        // Unrecognized non-empty or policy-restricted ConsentStore values fail closed.
        Some(_) => PermissionState::Restricted,
    }
}

fn resolve_capability_status(
    name: &PermissionName,
    read: impl Fn(&str, &str) -> Option<String>,
) -> PermissionState {
    if matches!(name, PermissionName::Biometrics) {
        return PermissionState::Restricted;
    }
    if matches!(name, PermissionName::Notifications) {
        return PermissionState::Granted;
    }
    let Some(cap) = consent_store_key(name) else {
        return PermissionState::Restricted;
    };
    let non_packaged = format!(
        "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\{cap}\\NonPackaged"
    );
    if let Some(v) = read(&non_packaged, "Value") {
        return map_consent_value(Some(&v));
    }
    let base = format!(
        "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\{cap}"
    );
    map_consent_value(read(&base, "Value").as_deref())
}

mod win32 {
    use std::ffi::c_void;

    const HKEY_CURRENT_USER: isize = 0x8000_0001u32 as i32 as isize;
    const RRF_RT_REG_SZ: u32 = 0x2;
    const ERROR_SUCCESS: i32 = 0;

    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn RegGetValueW(
            key: isize,
            sub: *const u16,
            value: *const u16,
            flags: u32,
            kind: *mut u32,
            data: *mut c_void,
            len: *mut u32,
        ) -> i32;
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn read_reg_sz(subkey: &str, value_name: &str) -> Option<String> {
        let sub = wide(subkey);
        let val = wide(value_name);
        let mut len = 0u32;
        unsafe {
            if RegGetValueW(
                HKEY_CURRENT_USER,
                sub.as_ptr(),
                val.as_ptr(),
                RRF_RT_REG_SZ,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                &mut len,
            ) != ERROR_SUCCESS
                || len == 0
            {
                return None;
            }
            let mut buf = vec![0u16; (len as usize).div_ceil(2) + 1];
            if RegGetValueW(
                HKEY_CURRENT_USER,
                sub.as_ptr(),
                val.as_ptr(),
                RRF_RT_REG_SZ,
                std::ptr::null_mut(),
                buf.as_mut_ptr().cast(),
                &mut len,
            ) != ERROR_SUCCESS
            {
                return None;
            }
            let nul = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
            Some(String::from_utf16_lossy(&buf[..nul]))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::Any;
    use std::collections::HashMap;

    #[test]
    fn consent_store_mapping_is_fail_closed_for_unknown_values() {
        assert_eq!(map_consent_value(Some("Allow")), PermissionState::Granted);
        assert_eq!(map_consent_value(Some("  allow ")), PermissionState::Granted);
        assert_eq!(map_consent_value(Some("Deny")), PermissionState::Denied);
        assert_eq!(map_consent_value(Some("Prompt")), PermissionState::Undetermined);
        assert_eq!(map_consent_value(None), PermissionState::Granted);
        assert_eq!(map_consent_value(Some("ForceDeny")), PermissionState::Restricted);
        assert_eq!(map_consent_value(Some("")), PermissionState::Restricted);
    }

    #[test]
    fn capability_keys_cover_all_permissions() {
        assert_eq!(consent_store_key(&PermissionName::Camera), Some("webcam"));
        assert_eq!(consent_store_key(&PermissionName::Microphone), Some("microphone"));
        assert_eq!(consent_store_key(&PermissionName::Location), Some("location"));
        assert_eq!(consent_store_key(&PermissionName::LocationAlways), Some("location"));
        assert_eq!(consent_store_key(&PermissionName::Photos), Some("picturesLibrary"));
        assert_eq!(consent_store_key(&PermissionName::Contacts), Some("contacts"));
        assert_eq!(consent_store_key(&PermissionName::Calendars), Some("appointments"));
        assert_eq!(consent_store_key(&PermissionName::Bluetooth), Some("bluetoothSync"));
        assert_eq!(consent_store_key(&PermissionName::Notifications), None);
        assert_eq!(consent_store_key(&PermissionName::Biometrics), None);
    }

    #[test]
    fn non_packaged_overrides_base_and_module_dispatch_works() {
        let mut reg = HashMap::new();
        reg.insert(
            "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\webcam".to_string(),
            "Allow".to_string(),
        );
        reg.insert(
            "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\webcam\\NonPackaged".to_string(),
            "Deny".to_string(),
        );
        reg.insert(
            "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone".to_string(),
            "Prompt".to_string(),
        );
        reg.insert(
            "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\location".to_string(),
            "Deny".to_string(),
        );

        let m = permissions_module(PermissionsModule::with_reader(move |sub, val| {
            if val == "Value" {
                reg.get(sub).cloned()
            } else {
                None
            }
        }));

        assert_eq!(
            m.invoke_async("status", &[Any::String("camera".into())]).unwrap(),
            Any::String("denied".into())
        );
        assert_eq!(
            m.invoke_async("request", &[Any::String("microphone".into())]).unwrap(),
            Any::String("undetermined".into())
        );
        assert_eq!(
            m.invoke_async("status", &[Any::String("location".into())]).unwrap(),
            Any::String("denied".into())
        );
        assert_eq!(
            m.invoke_async("status", &[Any::String("locationAlways".into())]).unwrap(),
            Any::String("denied".into())
        );
        assert_eq!(
            m.invoke_async("status", &[Any::String("biometrics".into())]).unwrap(),
            Any::String("restricted".into())
        );
        assert_eq!(
            m.invoke_async("status", &[Any::String("notifications".into())]).unwrap(),
            Any::String("granted".into())
        );
        assert_eq!(
            m.invoke_async("status", &[Any::String("contacts".into())]).unwrap(),
            Any::String("granted".into())
        );
        assert_eq!(
            m.invoke_async("canAskAgain", &[Any::String("camera".into())]).unwrap(),
            Any::Bool(false)
        );
    }

    #[test]
    fn invalid_arguments_fail_closed() {
        let m = permissions_module(PermissionsModule::with_reader(|_, _| None));
        assert_eq!(
            m.invoke_async("status", &[serde_json::json!("unknown")]).unwrap_err().code,
            "E_ARGUMENT"
        );
        assert_eq!(m.invoke_async("status", &[]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(
            m.invoke_async("request", &[serde_json::json!(1)]).unwrap_err().code,
            "E_ARGUMENT"
        );
        assert_eq!(
            m.invoke_async("canAskAgain", &[serde_json::json!("camera"), serde_json::json!(true)])
                .unwrap_err()
                .code,
            "E_ARGUMENT"
        );
    }
}
