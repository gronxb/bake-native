/** GPUI adapter template for generated Windows traits and unmodified registry Rust sources. */
export const WINDOWS_MODULES_RS = `// GPUI adapter for the generated Windows traits and the app's unmodified registry sources.
#![allow(dead_code)]
use bake_host_gpui::{DesktopModuleResult, JsiValue, ModuleDefinition};
use std::ops::RangeInclusive;
use std::sync::{Arc, Mutex};

pub type Any = serde_json::Value;
pub type OptionalAny = Option<Any>;
pub type Subscription = Box<dyn FnOnce() + Send>;

#[derive(Debug)]
pub struct ModuleError {
    pub code: String,
    pub message: String,
}

impl ModuleError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }
}

impl std::fmt::Display for ModuleError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

// Registry modules use serde_json::Value for TypeScript unknown. Convert in memory without
// stringifying; preserve integral numbers so serde can validate Int arguments and record fields.
fn value(v: &JsiValue) -> Any {
    match v {
        JsiValue::Undefined | JsiValue::Null => Any::Null,
        JsiValue::Bool(b) => Any::from(*b),
        JsiValue::String(s) => Any::from(s.clone()),
        JsiValue::Number(n)
            if n.fract() == 0.0 && (i64::MIN as f64..i64::MAX as f64).contains(n) =>
        {
            Any::from(*n as i64)
        }
        JsiValue::Number(n) => Any::from(*n),
        JsiValue::Object(pairs) => {
            Any::Object(pairs.iter().map(|(k, v)| (k.clone(), value(v))).collect())
        }
        JsiValue::Array(items) => Any::Array(items.iter().map(value).collect()),
        JsiValue::Bytes(bytes) => Any::from(bytes.clone()),
    }
}

pub fn argument<T: serde::de::DeserializeOwned>(
    args: &[JsiValue],
    index: usize,
) -> Result<T, ModuleError> {
    serde_json::from_value(args.get(index).map(value).unwrap_or(Any::Null))
        .map_err(|e| ModuleError::new("E_ARGUMENT", format!("argument {index}: {e}")))
}

pub fn encode(value: impl serde::Serialize) -> JsiValue {
    fn js(v: Any) -> JsiValue {
        match v {
            Any::Null => JsiValue::Null,
            Any::Bool(b) => JsiValue::Bool(b),
            Any::Number(n) => JsiValue::Number(n.as_f64().unwrap()),
            Any::String(s) => JsiValue::String(s),
            Any::Array(items) => JsiValue::Array(items.into_iter().map(js).collect()),
            Any::Object(pairs) => {
                JsiValue::Object(pairs.into_iter().map(|(k, v)| (k, js(v))).collect())
            }
        }
    }
    js(serde_json::to_value(value).expect("serializable native spec value"))
}

pub fn function(
    def: ModuleDefinition,
    name: &'static str,
    worker: bool,
    count: RangeInclusive<usize>,
    call: impl Fn(&[JsiValue]) -> Result<JsiValue, ModuleError> + Send + Sync + 'static,
) -> ModuleDefinition {
    let invoke = Arc::new(move |args: &[JsiValue]| {
        if !count.contains(&args.len()) {
            return Err(format!("E_ARGUMENT: {name} expects {count:?} arguments"));
        }
        call(args).map_err(|e| e.to_string())
    });
    def.raw_function(name, move |id, args, host| {
        if !worker {
            return DesktopModuleResult::Sync(invoke(args));
        }
        let invoke = invoke.clone();
        let args = args.to_vec();
        host.run_blocking(id, move || invoke(&args));
        DesktopModuleResult::AsyncPending
    })
}

struct Active(Option<Subscription>);
impl Drop for Active {
    fn drop(&mut self) {
        if let Some(stop) = self.0.take() {
            stop();
        }
    }
}

pub fn event(
    def: ModuleDefinition,
    name: &'static str,
    path: &'static str,
    subscribe: impl Fn(Box<dyn Fn(JsiValue) + Send + Sync>) -> Result<Subscription, ModuleError>
    + Send
    + Sync
    + 'static,
) -> ModuleDefinition {
    let active = Mutex::new(Active(None));
    def.raw_function(name, move |_, args, host| {
        let [JsiValue::Bool(start)] = args else {
            return DesktopModuleResult::Sync(
                Err("E_ARGUMENT: expected subscription state".into()),
            );
        };
        let mut current = active.lock().unwrap();
        *current = Active(None);
        if *start {
            let host = host.clone();
            match subscribe(Box::new(move |payload| host.emit_host_event(path, payload))) {
                Ok(stop) => current.0 = Some(stop),
                Err(e) => return DesktopModuleResult::Sync(Err(e.to_string())),
            }
        }
        DesktopModuleResult::Sync(Ok(JsiValue::Null))
    })
}

// The registry's own tests exercise the generated argument and result conversions without Hermes.
#[cfg(test)]
pub(crate) struct TestModule(
    pub Box<dyn Fn(bool, &str, &[JsiValue]) -> Result<JsiValue, ModuleError>>,
);

#[cfg(test)]
impl TestModule {
    pub fn invoke(&self, name: &str, args: &[Any]) -> Result<Any, ModuleError> {
        self.call(false, name, args)
    }

    pub fn invoke_async(&self, name: &str, args: &[Any]) -> Result<Any, ModuleError> {
        self.call(true, name, args)
    }

    fn call(&self, worker: bool, name: &str, args: &[Any]) -> Result<Any, ModuleError> {
        let values: Vec<_> = args.iter().map(encode).collect();
        (self.0)(worker, name, &values).map(|v| value(&v))
    }
}
`;
