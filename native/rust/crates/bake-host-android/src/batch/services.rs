//! Android's synchronous measurement and service boundary. Each root owns its
//! receiver. JNI entries scope the optional font callbacks to that receiver
//! because Doc's standalone font hooks have no context on a generic host.
use super::AndroidHostServices;
use crate::host_jni::{
    METHODS,
    encode::{normalize_max_width, unpack_measured_size},
};
use bake_core::doc::{HostFontMetrics, RunDirection};
use bake_host::{HttpReq, ModuleCall, Size, TextMeasureReq};
use jni::{
    JNIEnv, JavaVM,
    errors::Result,
    objects::{GlobalRef, JFloatArray, JIntArray, JObject, JValue},
    signature::{Primitive, ReturnType},
};
use std::cell::{OnceCell, RefCell};
use std::ffi::c_void;
use std::rc::Rc;

#[derive(Clone)]
pub(crate) struct AndroidServices {
    pub(crate) failure: Rc<OnceCell<jni::errors::Error>>,
    pub(crate) released: Rc<RefCell<Vec<usize>>>,
    pub(crate) vm: Rc<JavaVM>,
    pub(crate) host: GlobalRef,
    pub(crate) cuts: Rc<RefCell<CutPoints>>,
}

/// Where a text changes its direction, in a Java array that is kept and only grows. Each entry is
/// the UTF-16 end of a part, times two, plus one when the part is drawn from right to left. The last
/// part ends with the text, so entries after it are never read.
#[derive(Default)]
pub(crate) struct CutPoints {
    entries: Vec<i32>,
    array: Option<GlobalRef>,
    capacity: usize,
}

impl CutPoints {
    fn write(&mut self, env: &JNIEnv, parts: impl Iterator<Item = (usize, bool)>) -> Result<&JObject<'static>> {
        self.entries.clear();
        self.entries.extend(parts.map(|(end, rtl)| ((end as i32) << 1) | i32::from(rtl)));
        if self.array.is_none() || self.capacity < self.entries.len() {
            self.capacity = self.entries.len().next_power_of_two().max(16);
            let array = env.new_int_array(self.capacity as i32)?;
            self.array = Some(env.new_global_ref(&array)?);
        }
        let array = self.array.as_ref().unwrap().as_obj();
        env.set_int_array_region(<&JIntArray>::from(array), 0, &self.entries)?;
        Ok(array)
    }
}

thread_local! {
    static CURRENT: RefCell<Option<AndroidServices>> = const { RefCell::new(None) };
}

pub(crate) struct FontScope(Option<AndroidServices>);
impl Drop for FontScope {
    fn drop(&mut self) {
        CURRENT.replace(self.0.take());
    }
}

impl AndroidServices {
    pub(crate) fn enter(&self) -> FontScope {
        FontScope(CURRENT.replace(Some(self.clone())))
    }

    fn call<T: Default>(&self, f: impl FnOnce(&mut JNIEnv, &JObject) -> Result<T>) -> T {
        super::jni_sink::guarded(
            &self.failure,
            || self.vm.get_env(),
            JNIEnv::exception_check,
            |env| {
                let result = env.with_local_frame(10, |e| f(e, self.host.as_obj()));
                if let Err(err) = &result {
                    if !env.exception_check()? {
                        let _ = env.throw_new("java/lang/IllegalStateException", err.to_string());
                    }
                }
                result
            },
        )
    }

    fn measure(&self, req: &TextMeasureReq, numeric: u8, styled: bool) -> Option<(f32, f32)> {
        self.call(|env, host| unsafe {
            let m = METHODS.get().unwrap();
            let text = env.new_string(req.text_str())?;
            let width = normalize_max_width(req.max_width);
            let packed = if styled {
                let family = env.new_string(req.font_family_str())?;
                env.call_method_unchecked(
                    host,
                    m.measure_styled_text,
                    ReturnType::Primitive(Primitive::Long),
                    &[
                        JValue::Object(&family).as_jni(),
                        JValue::Object(&text).as_jni(),
                        JValue::Float(req.font_size).as_jni(),
                        JValue::Int(req.weight.into()).as_jni(),
                        JValue::Bool(req.italic).as_jni(),
                        JValue::Int(req.max_lines.into()).as_jni(),
                        JValue::Float(width).as_jni(),
                        JValue::Int(0).as_jni(),
                        JValue::Int(numeric.into()).as_jni(),
                    ],
                )?
            } else {
                env.call_method_unchecked(
                    host,
                    m.measure_text,
                    ReturnType::Primitive(Primitive::Long),
                    &[
                        JValue::Object(&text).as_jni(),
                        JValue::Float(req.font_size).as_jni(),
                        JValue::Int(req.weight.into()).as_jni(),
                        JValue::Int(req.max_lines.into()).as_jni(),
                        JValue::Float(width).as_jni(),
                    ],
                )?
            }
            .j()? as u64;
            Ok((!styled || packed != 0).then(|| unpack_measured_size(packed)))
        })
    }
}

impl AndroidHostServices for AndroidServices {
    fn failure_latch(&self) -> Rc<OnceCell<jni::errors::Error>> {
        self.failure.clone()
    }

    fn forget_view(&mut self, view: super::AndroidViewId) {
        self.released.borrow_mut().push(view.0)
    }
    fn measure_text(&mut self, req: &TextMeasureReq) -> Size {
        let styled = req.font_family_len != 0 || req.italic != 0;
        let (w, h) = self
            .measure(req, 0, styled)
            .or_else(|| self.measure(req, 0, false))
            .unwrap_or_default();
        Size::new(w, h)
    }
    fn request_frame(&mut self) {
        self.call(|env, host| {
            env.call_method(host, "requestFrame", "()V", &[])?;
            Ok(())
        })
    }
    fn start_http(&mut self, req: &HttpReq) {
        self.call(|env, host| unsafe {
            let url = env.new_string(req.url_str())?;
            let method = env.new_string(req.method_str())?;
            let headers = env.new_string(req.headers_json_str())?;
            let body = env.byte_array_from_slice(req.body_bytes())?;
            env.call_method(
                host,
                "startHttp",
                "(ILjava/lang/String;Ljava/lang/String;Ljava/lang/String;[BIZ)V",
                &[
                    JValue::Int(req.request_id as i32),
                    JValue::Object(&url),
                    JValue::Object(&method),
                    JValue::Object(&headers),
                    JValue::Object(&body),
                    JValue::Int(req.timeout_ms.min(i32::MAX as u32) as i32),
                    JValue::Bool((req.allow_http != 0).into()),
                ],
            )?;
            Ok(())
        })
    }
    fn invoke_module(&mut self, call: &ModuleCall) {
        self.call(|env, host| unsafe {
            let module = env.new_string(call.module_str())?;
            let method = env.new_string(call.method_str())?;
            let args = env.new_string(call.args_json_str())?;
            env.call_method(
                host,
                "invokeModuleJson",
                "(ILjava/lang/String;Ljava/lang/String;Ljava/lang/String;)V",
                &[
                    JValue::Int(call.call_id as i32),
                    JValue::Object(&module),
                    JValue::Object(&method),
                    JValue::Object(&args),
                ],
            )?;
            Ok(())
        })
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) unsafe fn styled_measure(
    _: *mut c_void,
    families: &[String],
    text: &str,
    font_size: f32,
    weight: u16,
    italic: bool,
    max_lines: u8,
    max_width: f32,
    _word_break: u8,
    numeric: u8,
) -> Option<(f32, f32)> {
    if families.is_empty() && numeric == 0 {
        return None;
    }
    let family = families.join(",");
    let service = CURRENT.with_borrow(Clone::clone)?;
    service.measure(
        &TextMeasureReq {
            text_ptr: text.as_ptr(),
            text_len: text.len(),
            font_family_ptr: family.as_ptr(),
            font_family_len: family.len(),
            font_size,
            weight,
            italic: italic.into(),
            max_lines,
            max_width,
            ..Default::default()
        },
        numeric,
        true,
    )
}

/// The width of the sign that a cut text ends in. `None` when the first available font has no glyph for "…".
pub(crate) unsafe fn sign_width(
    _: *mut c_void, families: &[String], sign: &str, size: f32, weight: u16, italic: bool, numeric: u8,
) -> Option<f32> {
    let service = CURRENT.with_borrow(Clone::clone)?;
    service.call(|env, host| unsafe {
        let family = env.new_string(families.join(","))?;
        let sign = env.new_string(sign)?;
        let width = env.call_method_unchecked(
            host, METHODS.get().unwrap().sign_width, ReturnType::Primitive(Primitive::Float),
            &[
                JValue::Object(&family).as_jni(),
                JValue::Object(&sign).as_jni(),
                JValue::Float(size).as_jni(),
                JValue::Int(weight.into()).as_jni(),
                JValue::Bool(italic.into()).as_jni(),
                JValue::Int(numeric.into()).as_jni(),
            ],
        )?.f()?;
        Ok((!width.is_nan()).then_some(width))
    })
}

// Shape a cold inline run in one call, also when it has parts in both directions. Reflow reuses the
// paragraph's advances.
pub(crate) fn run_advances(
    families: &[String], text: &str, size: f32, weight: u16, italic: bool, direction: RunDirection<'_>, numeric: u8,
) -> Option<Vec<f32>> {
    let service = CURRENT.with_borrow(Clone::clone)?;
    service.call(|env, host| unsafe {
        let family = env.new_string(families.join(","))?;
        let string = env.new_string(text)?;
        let units = text.encode_utf16().count();
        let none = JObject::null();
        let mut cuts = service.cuts.borrow_mut();
        let (rtl, parts) = match direction {
            RunDirection::One { rtl } => (rtl, &none),
            RunDirection::Mixed(_) => (false, cuts.write(env, direction.parts(units))?),
        };
        let result = env.call_method_unchecked(
            host, METHODS.get().unwrap().run_advances, ReturnType::Array,
            &[
                JValue::Object(&family).as_jni(),
                JValue::Object(&string).as_jni(),
                JValue::Float(size).as_jni(),
                JValue::Int(weight.into()).as_jni(),
                JValue::Bool(italic.into()).as_jni(),
                JValue::Bool(rtl.into()).as_jni(),
                JValue::Int(numeric.into()).as_jni(),
                JValue::Object(parts).as_jni(),
            ],
        )?.l()?;
        // Kotlin keeps this array for the next call. It can be longer than the text.
        let mut widths = vec![0.; units];
        env.get_float_array_region(JFloatArray::from(result), 0, &mut widths)?;
        Ok(Some(widths))
    })
}

/// The size `char_advances` measures at. Android cuts a text size to 1/64 px (Skia) and a shaped advance
/// to 1/256 px (minikin) whatever the paint's flags; a text field's width multiplies that error, and near
/// a half pixel it moves the rounded average by a whole pixel per character. At this size neither shows.
const CHAR_ADVANCE_SIZE: f32 = 2048.0;

/// The font's own advances of 'x' and '0' at `size`, not rounded as a measured text's.
pub(crate) unsafe fn char_advances(
    _: *mut c_void, families: &[String], size: f32, weight: u16, italic: bool,
) -> Option<(f32, f32)> {
    let advance = |ch| {
        let widths = run_advances(families, ch, CHAR_ADVANCE_SIZE, weight, italic, RunDirection::One { rtl: false }, 0)?;
        Some(widths.first()? / CHAR_ADVANCE_SIZE * size)
    };
    Some((advance("x")?, advance("0")?))
}

pub(crate) unsafe fn font_metrics(
    _: *mut c_void,
    families: &[String],
    size: f32,
    weight: u16,
    italic: bool,
) -> Option<HostFontMetrics> {
    let service = CURRENT.with_borrow(Clone::clone)?;
    service.call(|env, host| unsafe {
        let m = METHODS.get().unwrap();
        let size = JValue::Float(size).as_jni();
        let weight = JValue::Int(weight.into()).as_jni();
        let mut metrics = JObject::null();
        if !families.is_empty() {
            let family = env.new_string(families.join(","))?;
            metrics = env
                .call_method_unchecked(
                    host,
                    m.styled_font_metrics,
                    ReturnType::Array,
                    &[
                        JValue::Object(&family).as_jni(),
                        size,
                        weight,
                        JValue::Bool(italic.into()).as_jni(),
                        JValue::Int(0).as_jni(),
                    ],
                )?
                .l()?;
        }
        if metrics.is_null() {
            metrics = env
                .call_method_unchecked(host, m.font_metrics, ReturnType::Array, &[size, weight])?
                .l()?;
        }
        let mut out = [0.; 3];
        env.get_float_array_region(JFloatArray::from(metrics), 0, &mut out)?;
        Ok(Some(HostFontMetrics {
            ascent: out[0],
            descent: out[1],
            normal_line_height: out[2],
            ..Default::default()
        }))
    })
}
