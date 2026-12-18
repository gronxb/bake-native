//! Cached `JMethodID` table for `com.bakenative.BakeViewHost`.

use std::sync::OnceLock;

use jni::JNIEnv;
use jni::objects::JMethodID;

#[allow(dead_code)]
pub(crate) struct HostMethodIds {
    pub(super) create_view: JMethodID,
    pub(super) create_custom_view: JMethodID,
    pub(super) insert_child: JMethodID,
    pub(super) remove_child: JMethodID,
    pub(super) set_frame: JMethodID,
    pub(super) set_visual: JMethodID,
    pub(super) apply_border_widths: JMethodID,
    pub(super) apply_gradient: JMethodID,
    pub(super) apply_shadow: JMethodID,
    pub(super) apply_sticky: JMethodID,
    pub(super) set_transform_matrix: JMethodID,
    pub(super) register_view: JMethodID,
    pub(super) unregister_view: JMethodID,
    pub(super) apply_translations: JMethodID,
    pub(super) set_text: JMethodID,
    pub(super) set_image: JMethodID,
    pub(super) present_canvas: JMethodID,
    pub(crate) apply_effects_bitmap: JMethodID,
    pub(crate) clear_effects_bitmap: JMethodID,
    pub(crate) apply_text_extras: JMethodID,
    pub(crate) apply_placeholder_color: JMethodID,
    pub(crate) set_inline_fragments: JMethodID,
    pub(crate) set_backdrop_blur: JMethodID,
    pub(crate) apply_mask: JMethodID,
    pub(crate) clear_mask: JMethodID,
    pub(crate) measure_styled_text: JMethodID,
    pub(crate) styled_font_metrics: JMethodID,
    pub(super) set_custom_floats: JMethodID,
    pub(super) set_custom_payload: JMethodID,
    pub(super) set_control: JMethodID,
    pub(crate) set_list_flags: JMethodID,
    pub(crate) apply_list_prepend: JMethodID,
    pub(crate) apply_list_scroll_to_index: JMethodID,
    pub(super) set_list_config: JMethodID,
    pub(super) set_scroll_to: JMethodID,
    pub(super) set_handlers: JMethodID,
    pub(super) set_a11y: JMethodID,
    pub(super) set_focus: JMethodID,
    pub(super) set_background_image: JMethodID,
    pub(super) on_motion_end: JMethodID,
    pub(super) measure_text: JMethodID,
    pub(super) font_metrics: JMethodID,
    pub(super) on_commit: JMethodID,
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

pub(super) fn ensure_methods(env: &mut JNIEnv) -> &'static HostMethodIds {
    METHODS.get_or_init(|| {
        let cls = env
            .find_class("com/bakenative/BakeViewHost")
            .expect("BakeViewHost class missing");
        #[cfg(all(feature = "hermes", target_os = "android"))]
        crate::intl::install(env);
        HostMethodIds {
            create_view: env
                .get_method_id(&cls, "createView", "(I)Landroid/view/View;")
                .expect("createView"),
            create_custom_view: env
                .get_method_id(&cls, "createCustomView", "(II)Landroid/view/View;")
                .expect("createCustomView"),
            insert_child: env
                .get_method_id(&cls, "insertChild", "(Landroid/view/View;Landroid/view/View;I)V")
                .expect("insertChild"),
            remove_child: env
                .get_method_id(&cls, "removeChild", "(Landroid/view/View;Landroid/view/View;)V")
                .expect("removeChild"),
            set_frame: env
                .get_method_id(&cls, "setFrame", "(Landroid/view/View;FFFF)V")
                .expect("setFrame"),
            set_visual: env
                .get_method_id(&cls, "setVisual", "(Landroid/view/View;IFFFFFIFIFII)V")
                .expect("setVisual"),
            apply_gradient: env
                .get_method_id(&cls, "applyGradient", "(Landroid/view/View;FIIIIIFFFF)V")
                .expect("applyGradient"),
            apply_shadow: env
                .get_method_id(&cls, "applyShadow", "(Landroid/view/View;IFFFF)V")
                .expect("applyShadow"),
            apply_border_widths: env
                .get_method_id(&cls, "applyBorderWidths", "(Landroid/view/View;FFFF)V")
                .expect("applyBorderWidths"),
            apply_sticky: env
                .get_method_id(&cls, "applySticky", "(Landroid/view/View;IFFFFFFFFFFFF)V")
                .expect("applySticky"),
            set_transform_matrix: env
                .get_method_id(&cls, "setTransformMatrix", "(Landroid/view/View;FFFFFFFF)V")
                .expect("setTransformMatrix"),
            register_view: env
                .get_method_id(&cls, "registerView", "(Landroid/view/View;)I")
                .expect("registerView"),
            unregister_view: env
                .get_method_id(&cls, "unregisterView", "(I)V")
                .expect("unregisterView"),
            apply_translations: env
                .get_method_id(&cls, "applyTranslations", "([I[FI)V")
                .expect("applyTranslations"),
            set_text: env
                .get_method_id(&cls, "setText", "(Landroid/view/View;Ljava/lang/String;IFIIIZIIIFFFFFF)V")
                .expect("setText"),
            set_image: env
                .get_method_id(&cls, "setImage", "(Landroid/view/View;Ljava/lang/String;IFFFFFFFF)V")
                .expect("setImage"),
            present_canvas: env
                .get_method_id(&cls, "presentCanvas", "(Landroid/view/View;IILjava/nio/ByteBuffer;)V")
                .expect("presentCanvas"),
            apply_effects_bitmap: env
                .get_method_id(
                    &cls,
                    "applyEffectsBitmap",
                    "(Landroid/view/View;FFFFIILjava/nio/ByteBuffer;Z)V",
                )
                .expect("applyEffectsBitmap"),
            clear_effects_bitmap: env
                .get_method_id(&cls, "clearEffectsBitmap", "(Landroid/view/View;)V")
                .expect("clearEffectsBitmap"),
            apply_text_extras: env
                .get_method_id(
                    &cls,
                    "applyTextExtras",
                    "(Landroid/view/View;Ljava/lang/String;ILjava/lang/String;IF)V",
                )
                .expect("applyTextExtras"),
            apply_placeholder_color: env
                .get_method_id(&cls, "applyPlaceholderColor", "(Landroid/view/View;ZI)V")
                .expect("applyPlaceholderColor"),
            set_inline_fragments: env
                .get_method_id(
                    &cls,
                    "setInlineFragments",
                    "(Landroid/view/View;[F[Ljava/lang/String;)V",
                )
                .expect("setInlineFragments"),
            set_backdrop_blur: env
                .get_method_id(&cls, "setBackdropBlur", "(Landroid/view/View;F)V")
                .expect("setBackdropBlur"),
            apply_mask: env
                .get_method_id(
                    &cls,
                    "applyMask",
                    "(Landroid/view/View;Ljava/lang/String;IIZZFFFFFFFFIIILjava/nio/ByteBuffer;)V",
                )
                .expect("applyMask"),
            clear_mask: env
                .get_method_id(&cls, "clearMask", "(Landroid/view/View;)V")
                .expect("clearMask"),
            measure_styled_text: env
                .get_method_id(
                    &cls,
                    "measureStyledText",
                    "(Ljava/lang/String;Ljava/lang/String;FIZIFII)J",
                )
                .expect("measureStyledText"),
            styled_font_metrics: env
                .get_method_id(
                    &cls,
                    "styledFontMetrics",
                    "(Ljava/lang/String;FIZI)[F",
                )
                .expect("styledFontMetrics"),
            set_custom_floats: env
                .get_method_id(&cls, "setCustomFloats", "(Landroid/view/View;I[FI)V")
                .expect("setCustomFloats"),
            set_custom_payload: env
                .get_method_id(&cls, "setCustomPayload", "(Landroid/view/View;ILjava/lang/String;)V")
                .expect("setCustomPayload"),
            set_control: env
                .get_method_id(&cls, "setControl", "(Landroid/view/View;ILjava/lang/String;ZZD)V")
                .expect("setControl"),
            set_list_flags: env
                .get_method_id(&cls, "setListFlags", "(Landroid/view/View;I)V")
                .expect("setListFlags"),
            apply_list_prepend: env
                .get_method_id(&cls, "applyListPrepend", "(Landroid/view/View;II)V")
                .expect("applyListPrepend"),
            apply_list_scroll_to_index: env
                .get_method_id(&cls, "applyListScrollToIndex", "(Landroid/view/View;IIZ)V")
                .expect("applyListScrollToIndex"),
            set_list_config: env
                .get_method_id(&cls, "setListConfig", "(Landroid/view/View;IFZ)V")
                .expect("setListConfig"),
            set_scroll_to: env
                .get_method_id(&cls, "setScrollTo", "(Landroid/view/View;FFZ)V")
                .expect("setScrollTo"),
            set_handlers: env
                .get_method_id(&cls, "setHandlers", "(Landroid/view/View;JI)V")
                .expect("setHandlers"),
            set_a11y: env
                .get_method_id(
                    &cls,
                    "setA11y",
                    "(Landroid/view/View;IIILjava/lang/String;Ljava/lang/String;Ljava/lang/String;)V",
                )
                .expect("setA11y"),
            set_focus: env
                .get_method_id(&cls, "setFocus", "(Landroid/view/View;Z)V")
                .expect("setFocus"),
            set_background_image: env
                .get_method_id(&cls, "setBackgroundImage", "(Landroid/view/View;Ljava/lang/String;IIZZFFFFFFFF)V")
                .expect("setBackgroundImage"),
            on_motion_end: env
                .get_method_id(&cls, "onMotionEnd", "(JZLjava/lang/String;D)V")
                .expect("onMotionEnd"),
            measure_text: env
                .get_method_id(&cls, "measureText", "(Ljava/lang/String;FIIF)J")
                .expect("measureText"),
            font_metrics: env
                .get_method_id(&cls, "fontMetrics", "(FI)[F")
                .expect("fontMetrics"),
            on_commit: env
                .get_method_id(&cls, "onCommit", "()V")
                .expect("onCommit"),
            schedule_timeout: env
                .get_method_id(&cls, "scheduleTimeout", "(IDZ)V")
                .expect("scheduleTimeout"),
            cancel_timeout: env
                .get_method_id(&cls, "cancelTimeout", "(I)V")
                .expect("cancelTimeout"),
            request_raf: env
                .get_method_id(&cls, "requestRaf", "(I)V")
                .expect("requestRaf"),
            cancel_raf: env
                .get_method_id(&cls, "cancelRaf", "(I)V")
                .expect("cancelRaf"),
            invoke_module_jsi: env
                .get_method_id(
                    &cls,
                    "invokeModuleJsi",
                    "(ILjava/lang/String;Ljava/lang/String;Ljava/lang/Object;)[Ljava/lang/Object;",
                )
                .expect("invokeModuleJsi"),
            invoke_view_command_jsi: env
                .get_method_id(
                    &cls,
                    "invokeViewCommandJsi",
                    "(Landroid/view/View;JLjava/lang/String;Ljava/lang/String;Ljava/lang/Object;)[Ljava/lang/Object;",
                )
                .expect("invokeViewCommandJsi"),
            fetch_start_jsi: env
                .get_method_id(
                    &cls,
                    "fetchStartJsi",
                    "(ILjava/lang/String;Ljava/lang/String;Ljava/lang/Object;Ljava/lang/String;)V",
                )
                .expect("fetchStartJsi"),
            log_js: env
                .get_method_id(&cls, "logJs", "(ILjava/lang/String;)V")
                .expect("logJs"),
            set_screen_group: env
                .get_method_id(&cls, "setScreenGroup", "(Ljava/lang/String;)V")
                .expect("setScreenGroup"),
            load_chunk: env
                .get_method_id(&cls, "loadChunk", "(Ljava/lang/String;)[B")
                .expect("loadChunk"),
            wake_main: env
                .get_method_id(&cls, "wakeMain", "()V")
                .expect("wakeMain"),
        }
    })
}
