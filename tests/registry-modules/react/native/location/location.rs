// Location on Windows: stores watch options and reports E_UNAVAILABLE for GPS fixes unless
// wired to a WinRT Windows.Devices.Geolocation.Geolocator provider. Spec: Location.native.ts
// next to this file. Copied into the app by `bake add location` (registry/modules/location);
// the app owns it.

use std::sync::Mutex;

use crate::location_spec::*;
use bake_runtime::modules::{ModuleError, Subscription};

#[derive(Default)]
pub struct LocationModule {
    watch_options: Mutex<Option<LocationOptions>>,
}

impl LocationSpec for LocationModule {
    fn get_current_position(&self, options: Option<LocationOptions>) -> Result<LocationCoords, ModuleError> {
        if let Some(ref opts) = options {
            validate_options(opts, "getCurrentPosition")?;
        }
        Err(ModuleError::new(
            "E_UNAVAILABLE",
            "Windows: Location.getCurrentPosition requires WinRT Windows.Devices.Geolocation integration",
        ))
    }

    fn configure_watch(&self, options: LocationOptions) -> Result<(), ModuleError> {
        validate_options(&options, "configureWatch")?;
        *self.watch_options.lock().unwrap() = Some(options);
        Ok(())
    }

    fn on_location(
        &self,
        _emit: Box<dyn Fn(LocationCoords) + Send + Sync>,
    ) -> Result<Subscription, ModuleError> {
        Err(ModuleError::new(
            "E_UNAVAILABLE",
            "Windows: Location.onLocation requires WinRT Windows.Devices.Geolocation integration",
        ))
    }
}

fn validate_options(options: &LocationOptions, method: &str) -> Result<(), ModuleError> {
    if let Some(dist) = options.distanceInterval {
        if !dist.is_finite() || dist < 0.0 {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                format!("Location.{method}: distanceInterval must be finite and >= 0"),
            ));
        }
    }
    if let Some(time_ms) = options.timeIntervalMs {
        if time_ms < 0 {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                format!("Location.{method}: timeIntervalMs must be >= 0"),
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn configure_watch_validates_and_persists_options() {
        let m = LocationModule::default();
        m.configure_watch(LocationOptions {
            accuracy: Some(LocationAccuracy::High),
            distanceInterval: Some(15.0),
            timeIntervalMs: Some(1000),
        })
        .unwrap();
        let stored = m.watch_options.lock().unwrap().clone().unwrap();
        assert_eq!(stored.accuracy, Some(LocationAccuracy::High));
        assert_eq!(stored.distanceInterval, Some(15.0));
        assert_eq!(stored.timeIntervalMs, Some(1000));

        // Zero intervals are valid.
        m.configure_watch(LocationOptions {
            accuracy: None,
            distanceInterval: Some(0.0),
            timeIntervalMs: Some(0),
        })
        .unwrap();
    }

    #[test]
    fn bad_options_fail_closed_with_e_argument_before_unavailable() {
        let m = LocationModule::default();
        for bad in [
            LocationOptions {
                accuracy: None,
                distanceInterval: Some(-1.0),
                timeIntervalMs: None,
            },
            LocationOptions {
                accuracy: None,
                distanceInterval: Some(f64::NAN),
                timeIntervalMs: None,
            },
            LocationOptions {
                accuracy: None,
                distanceInterval: Some(f64::INFINITY),
                timeIntervalMs: None,
            },
            LocationOptions {
                accuracy: None,
                distanceInterval: None,
                timeIntervalMs: Some(-5),
            },
        ] {
            assert_eq!(m.configure_watch(bad.clone()).unwrap_err().code, "E_ARGUMENT");
            assert_eq!(m.get_current_position(Some(bad)).unwrap_err().code, "E_ARGUMENT");
        }
    }

    #[test]
    fn fixes_and_watch_fail_closed_with_e_unavailable() {
        let m = LocationModule::default();
        assert_eq!(m.get_current_position(None).unwrap_err().code, "E_UNAVAILABLE");
        assert_eq!(
            m.get_current_position(Some(LocationOptions {
                accuracy: Some(LocationAccuracy::Balanced),
                distanceInterval: Some(10.0),
                timeIntervalMs: Some(500),
            }))
            .unwrap_err()
            .code,
            "E_UNAVAILABLE"
        );
        let err = m.on_location(Box::new(|_| {})).err().expect("expected E_UNAVAILABLE");
        assert_eq!(err.code, "E_UNAVAILABLE");
    }

    #[test]
    fn module_dispatch_validates_types_and_enums() {
        let m = location_module(LocationModule::default());
        assert_eq!(m.invoke_async("getCurrentPosition", &[]).unwrap_err().code, "E_UNAVAILABLE");

        assert_eq!(
            m.invoke_async("configureWatch", &[json!({ "accuracy": "pinpoint" })]).unwrap_err().code,
            "E_ARGUMENT"
        );

        m.invoke_async(
            "configureWatch",
            &[json!({ "accuracy": "best", "distanceInterval": 5.0, "timeIntervalMs": 250 })],
        )
        .unwrap();

        assert_eq!(m.invoke_async("configureWatch", &[]).unwrap_err().code, "E_ARGUMENT");
    }
}
