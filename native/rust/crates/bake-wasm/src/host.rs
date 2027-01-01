//! Studio paints from the document tree. Only text shaping needs the browser.
use bake_core::doc::bake_host::*;
use std::ffi::c_void;

#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn env_measure_text(
        ptr: *const u8,
        len: usize,
        font_size: f32,
        weight: u32,
        max_lines: u32,
        max_w: f32,
        out_w: *mut f32,
        out_h: *mut f32,
    );
}

pub(crate) struct StudioHost;

impl NativeHostConfig for StudioHost {
    type View = ();

    // Studio paints from the exact frame of each node.
    const DRAWS_IN_SNAPPED_FRAMES: bool = false;
    // Studio draws the switch, as the desktop does.
    const SYSTEM_DRAWS_SWITCH: bool = false;

    fn view_to_raw(_: ()) -> *mut c_void {
        std::ptr::null_mut()
    }
    fn view_from_raw(_: *mut c_void) {}
    fn null_view() {}
    fn create_view(&mut self, _: HostNodeKind, _: u32) {}

    fn supports_measure_text(&self) -> bool {
        cfg!(target_arch = "wasm32")
    }

    #[cfg(target_arch = "wasm32")]
    fn measure_text(&mut self, req: &TextMeasureReq) -> Size {
        let mut size = Size::ZERO;
        // SAFETY: the document lends the UTF-8 bytes until the import returns.
        unsafe {
            env_measure_text(
                req.text_ptr,
                req.text_len,
                req.font_size,
                req.weight.into(),
                req.max_lines.into(),
                req.max_width,
                &mut size.width,
                &mut size.height,
            );
        }
        size
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn measure_text(&mut self, _: &TextMeasureReq) -> Size {
        // Without a browser the document uses its built-in text estimate.
        Size::ZERO
    }

    fn set_text(&mut self, _: (), _: &ResolvedTextRuns) {}
    fn set_image(&mut self, _: (), _: &ResolvedImage) {}
    fn release_view(&mut self, _: Self::View) {}
    fn insert_child(&mut self, _: Self::View, _: Self::View, _: u32) {}
    fn remove_child(&mut self, _: Self::View, _: Self::View) {}
    fn set_frame(&mut self, _: Self::View, _: f32, _: f32, _: f32, _: f32) {}
    fn set_visual(&mut self, _: Self::View, _: &ResolvedVisual) {}
    fn supports_transform(&self) -> bool {
        false
    }
    fn supports_direct_transform(&self) -> bool {
        false
    }
    fn supports_direct_opacity(&self) -> bool {
        false
    }
    fn set_transform(&mut self, _: Self::View, _: &Transform2D, _: f32, _: f32) {}
    fn set_transform_direct(&mut self, _: Self::View, _: &Transform2D, _: f32, _: f32) {}
    fn set_opacity_direct(&mut self, _: Self::View, _: f32) {}
    fn set_control(&mut self, _: Self::View, _: &ControlPatch) {}
    fn set_custom(&mut self, _: Self::View, _: &CustomPayload) {}
    fn set_sticky(&mut self, _: Self::View, _: Option<&StickyConstraint>) {}
    fn set_scroll_to(&mut self, _: Self::View, _: f32, _: f32, _: bool) {}
    fn set_list_config(&mut self, _: Self::View, _: &ListConfig) {}
    fn list_scroll_to(&mut self, _: Self::View, _: f32, _: bool) {}
    fn set_handlers(&mut self, _: Self::View, _: NodeId, _: u32) {}
    fn set_a11y(&mut self, _: Self::View, _: &ResolvedA11y) {}
    fn set_focus(&mut self, _: Self::View, _: FocusChange) {}
    fn on_commit_end(&mut self) {}
    fn request_frame(&mut self) {}
    fn start_http(&mut self, _: &HttpReq) {}
    fn invoke_module(&mut self, _: &ModuleCall) {}
}

// Outside `tests`: a path in an inline module starts in a folder of its name, and this crate has none.
#[cfg(all(test, not(target_arch = "wasm32")))]
#[path = "../../bake-core/tests/support/main_pointer.rs"]
#[allow(unsafe_op_in_unsafe_fn)]
mod main_pointer;

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    use bake_core::doc::Doc;

    /// Also where it shows an app at the size of a phone.
    #[test]
    fn studio_answers_for_a_mouse() {
        main_pointer::check(|| Doc::new_with_host(StudioHost, ()), true);
    }

    #[test]
    fn native_studio_uses_the_document_estimate() {
        let mut doc = Doc::new_with_host(StudioHost, ());
        let size = unsafe { doc.measure_text_raw("abc", 10., 400, 1, 100.) };
        assert_eq!(size, (18., 13.));
        assert_eq!(doc.text_cache.stats().hits, 0);
    }
}
