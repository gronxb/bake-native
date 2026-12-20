//! Cached `JMethodID` table for `com.bakenative.BakeViewHost`.

use std::sync::OnceLock;

use jni::JNIEnv;
use jni::objects::JMethodID;

// Declare each method and descriptor once so feature gates cover both the
// cached field and its lookup. Only the JSI bridge calls the Hermes methods.
macro_rules! host_methods {
    (
        common { $($id:ident: $name:literal, $sig:literal,)* }
        hermes { $($js_id:ident: $js_name:literal, $js_sig:literal,)* }
    ) => {
        pub(crate) struct HostMethodIds {
            $(pub(crate) $id: JMethodID,)*
            $(#[cfg(feature = "hermes")] pub(super) $js_id: JMethodID,)*
        }

        impl HostMethodIds {
            fn lookup(env: &mut JNIEnv, cls: &jni::objects::JClass) -> jni::errors::Result<Self> {
                Ok(Self {
                    $($id: env.get_method_id(cls, $name, $sig)?,)*
                    $(#[cfg(feature = "hermes")] $js_id: env.get_method_id(cls, $js_name, $js_sig)?,)*
                })
            }
        }
    };
}

host_methods! {
    common {
        resolve_view: "resolveView", "(J)Landroid/view/View;",
        set_custom_payload: "setCustomPayload", "(Landroid/view/View;ILjava/lang/String;)V",
        present_canvas: "presentCanvas", "(Landroid/view/View;IILjava/nio/ByteBuffer;)V",
        set_backdrop_blur: "setBackdropBlur", "(Landroid/view/View;F)V",
        apply_effects_bitmap: "applyEffectsBitmap", "(Landroid/view/View;FFFFIILjava/nio/ByteBuffer;)V",
        clear_effects_bitmap: "clearEffectsBitmap", "(Landroid/view/View;)V",
        apply_text_extras: "applyTextExtras", "(Landroid/view/View;Ljava/lang/String;ILjava/lang/String;IF)V",
        apply_placeholder_color: "applyPlaceholderColor", "(Landroid/view/View;ZI)V",
        run_advances: "runAdvances", "(Ljava/lang/String;Ljava/lang/String;FIZZI)[F",
        measure_styled_text: "measureStyledText", "(Ljava/lang/String;Ljava/lang/String;FIZIFII)J",
        styled_font_metrics: "styledFontMetrics", "(Ljava/lang/String;FIZI)[F",
        apply_list_prepend: "applyListPrepend", "(Landroid/view/View;II)V",
        apply_list_scroll_to_index: "applyListScrollToIndex", "(Landroid/view/View;IIZ)V",
        set_background_image: "setBackgroundImage", "(Landroid/view/View;Ljava/lang/String;IIZZFFFFFFFF)V",
        on_motion_end: "onMotionEnd", "(JZLjava/lang/String;D)V",
        measure_text: "measureText", "(Ljava/lang/String;FIIF)J",
        font_metrics: "fontMetrics", "(FI)[F",
    }
    hermes {
        schedule_timeout: "scheduleTimeout", "(IDZ)V",
        cancel_timeout: "cancelTimeout", "(I)V",
        request_raf: "requestRaf", "(I)V",
        cancel_raf: "cancelRaf", "(I)V",
        invoke_module_jsi: "invokeModuleJsi", "(ILjava/lang/String;Ljava/lang/String;Ljava/lang/Object;)[Ljava/lang/Object;",
        invoke_view_command_jsi: "invokeViewCommandJsi", "(Landroid/view/View;JLjava/lang/String;Ljava/lang/String;Ljava/lang/Object;)[Ljava/lang/Object;",
        fetch_start_jsi: "fetchStartJsi", "(ILjava/lang/String;Ljava/lang/String;Ljava/lang/Object;Ljava/lang/String;)V",
        log_js: "logJs", "(ILjava/lang/String;)V",
        set_screen_group: "setScreenGroup", "(Ljava/lang/String;)V",
        load_chunk: "loadChunk", "(Ljava/lang/String;)[B",
        wake_main: "wakeMain", "()V",
    }
}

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
    let methods = HostMethodIds::lookup(env, &cls)?;
    let _ = METHODS.set(methods);
    Ok(())
}
