//! Cached `JMethodID` table for `com.bakenative.BakeViewHost`.

use std::sync::OnceLock;

use jni::JNIEnv;
use jni::objects::JMethodID;

#[allow(dead_code)]
pub(crate) struct HostMethodIds {
    pub(crate) resolve_view: JMethodID,
    pub(super) present_canvas: JMethodID,
    pub(crate) apply_effects_bitmap: JMethodID,
    pub(crate) clear_effects_bitmap: JMethodID,
    pub(crate) apply_text_extras: JMethodID,
    pub(crate) apply_placeholder_color: JMethodID,
    pub(crate) measure_styled_text: JMethodID,
    pub(crate) styled_font_metrics: JMethodID,
    pub(crate) apply_list_prepend: JMethodID,
    pub(crate) apply_list_scroll_to_index: JMethodID,
    pub(super) set_background_image: JMethodID,
    pub(super) on_motion_end: JMethodID,
    pub(crate) measure_text: JMethodID,
    pub(crate) font_metrics: JMethodID,
    pub(super) schedule_timeout: JMethodID,
    pub(super) cancel_timeout: JMethodID,
    pub(super) request_raf: JMethodID,
    pub(super) cancel_raf: JMethodID,
    pub(super) invoke_module_jsi: JMethodID,
    pub(super) invoke_view_command_jsi: JMethodID,
    pub(super) fetch_start_jsi: JMethodID,
    pub(super) log_js: JMethodID,
    pub(super) set_screen_group: JMethodID,
    pub(super) load_chunk: JMethodID,
    pub(super) wake_main: JMethodID,
}

// SAFETY: JMethodIDs are immutable process-wide identifiers valid across JNIEnv calls on the same JVM.
unsafe impl Send for HostMethodIds {}
unsafe impl Sync for HostMethodIds {}

pub(crate) static METHODS: OnceLock<HostMethodIds> = OnceLock::new();

pub(super) fn ensure_methods(env: &mut JNIEnv) -> jni::errors::Result<()> {
    if env.exception_check()? {
        return Err(jni::errors::Error::JavaException);
    }
    if METHODS.get().is_some() {
        return Ok(());
    }
    let cls = env.find_class("com/bakenative/BakeViewHost")?;
    #[cfg(all(feature = "hermes", target_os = "android"))]
    crate::intl::install(env);
    let methods=HostMethodIds {
            resolve_view: env.get_method_id(&cls,"resolveView","(J)Landroid/view/View;")?,
            present_canvas: env
                .get_method_id(&cls, "presentCanvas", "(Landroid/view/View;IILjava/nio/ByteBuffer;)V")?,
            apply_effects_bitmap: env
                .get_method_id(
                    &cls,
                    "applyEffectsBitmap",
                    "(Landroid/view/View;FFFFIILjava/nio/ByteBuffer;)V",
                )?,
            clear_effects_bitmap: env
                .get_method_id(&cls, "clearEffectsBitmap", "(Landroid/view/View;)V")?,
            apply_text_extras: env
                .get_method_id(
                    &cls,
                    "applyTextExtras",
                    "(Landroid/view/View;Ljava/lang/String;ILjava/lang/String;IF)V",
                )?,
            apply_placeholder_color: env
                .get_method_id(&cls, "applyPlaceholderColor", "(Landroid/view/View;ZI)V")?,
            measure_styled_text: env
                .get_method_id(
                    &cls,
                    "measureStyledText",
                    "(Ljava/lang/String;Ljava/lang/String;FIZIFII)J",
                )?,
            styled_font_metrics: env
                .get_method_id(
                    &cls,
                    "styledFontMetrics",
                    "(Ljava/lang/String;FIZI)[F",
                )?,
            apply_list_prepend: env
                .get_method_id(&cls, "applyListPrepend", "(Landroid/view/View;II)V")?,
            apply_list_scroll_to_index: env
                .get_method_id(&cls, "applyListScrollToIndex", "(Landroid/view/View;IIZ)V")?,
            set_background_image: env
                .get_method_id(&cls, "setBackgroundImage", "(Landroid/view/View;Ljava/lang/String;IIZZFFFFFFFF)V")?,
            on_motion_end: env
                .get_method_id(&cls, "onMotionEnd", "(JZLjava/lang/String;D)V")?,
            measure_text: env
                .get_method_id(&cls, "measureText", "(Ljava/lang/String;FIIF)J")?,
            font_metrics: env
                .get_method_id(&cls, "fontMetrics", "(FI)[F")?,
            schedule_timeout: env
                .get_method_id(&cls, "scheduleTimeout", "(IDZ)V")?,
            cancel_timeout: env
                .get_method_id(&cls, "cancelTimeout", "(I)V")?,
            request_raf: env
                .get_method_id(&cls, "requestRaf", "(I)V")?,
            cancel_raf: env
                .get_method_id(&cls, "cancelRaf", "(I)V")?,
            invoke_module_jsi: env
                .get_method_id(
                    &cls,
                    "invokeModuleJsi",
                    "(ILjava/lang/String;Ljava/lang/String;Ljava/lang/Object;)[Ljava/lang/Object;",
                )?,
            invoke_view_command_jsi: env
                .get_method_id(
                    &cls,
                    "invokeViewCommandJsi",
                    "(Landroid/view/View;JLjava/lang/String;Ljava/lang/String;Ljava/lang/Object;)[Ljava/lang/Object;",
                )?,
            fetch_start_jsi: env
                .get_method_id(
                    &cls,
                    "fetchStartJsi",
                    "(ILjava/lang/String;Ljava/lang/String;Ljava/lang/Object;Ljava/lang/String;)V",
                )?,
            log_js: env
                .get_method_id(&cls, "logJs", "(ILjava/lang/String;)V")?,
            set_screen_group: env
                .get_method_id(&cls, "setScreenGroup", "(Ljava/lang/String;)V")?,
            load_chunk: env
                .get_method_id(&cls, "loadChunk", "(Ljava/lang/String;)[B")?,
            wake_main: env
                .get_method_id(&cls, "wakeMain", "()V")?,
        };
    let _ = METHODS.set(methods);
    Ok(())
}
