//! Count native view allocations and retain only content delivered before Hermes starts.
use bake_host::*;
use std::ffi::c_void;

pub(super) struct HeadlessHost {
    pub(super) views_created: u32,
    pub(super) frame0_images: Vec<String>,
    pub(super) frame0_texts: Vec<String>,
    recording: bool,
}

impl HeadlessHost {
    pub(super) const ROOT: usize = 1;

    pub(super) fn new() -> Self {
        Self {
            views_created: 0,
            frame0_images: Vec::new(),
            frame0_texts: Vec::new(),
            recording: true,
        }
    }

    pub(super) fn finish_frame0(&mut self) -> u32 {
        self.recording = false;
        self.views_created
    }
}

impl NativeHostConfig for HeadlessHost {
    type View = usize;

    // It runs an app as macOS does (`platform_os`), where the desktop host draws the switch.
    const SYSTEM_DRAWS_SWITCH: bool = false;
    // As the hosts of all five targets.
    const INLINE_IMAGES: bool = true;

    fn view_to_raw(view: usize) -> *mut c_void {
        std::ptr::without_provenance_mut(view)
    }
    fn view_from_raw(raw: *mut c_void) -> usize {
        raw.addr()
    }
    fn null_view() -> usize {
        0
    }

    // As the hosts of all five targets.
    fn can_move_children(&self) -> bool {
        true
    }

    fn create_view(&mut self, _: HostNodeKind, _: u32) -> usize {
        self.views_created += 1;
        Self::ROOT + self.views_created as usize
    }

    fn set_text(&mut self, _: usize, runs: &ResolvedTextRuns) {
        if !self.recording {
            return;
        }
        // SAFETY: the document lends each run and its UTF-8 string for this call.
        let text: String = unsafe { runs.runs().iter().map(|run| run.text_str()).collect() };
        if !text.is_empty() {
            self.frame0_texts.push(text);
        }
    }

    fn set_image(&mut self, _: usize, image: &ResolvedImage) {
        if self.recording && image.src_len != 0 {
            // SAFETY: the document lends the UTF-8 source for this call.
            self.frame0_images
                .push(unsafe { image.src_str() }.to_owned());
        }
    }

    fn supports_measure_text(&self) -> bool {
        false
    }
    fn measure_text(&mut self, _: &TextMeasureReq) -> Size {
        Size::ZERO
    }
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

#[cfg(test)]
mod tests {
    use super::*;
    use bake_core::doc::Doc;
    use bake_core::tags::Tag;

    #[test]
    fn only_first_frame_content_is_recorded_but_view_counts_continue() {
        let mut host = HeadlessHost::new();
        let view = host.create_view(HostNodeKind::View, 0);
        let custom = host.create_view(HostNodeKind::Custom, 7);
        assert_ne!(view, custom);
        assert_ne!(view, HeadlessHost::ROOT);
        assert_eq!(
            HeadlessHost::view_from_raw(HeadlessHost::view_to_raw(custom)),
            custom
        );
        let runs = [ResolvedTextRun::from_str(
            "hello", "", 0, 16., 400, 0, 0, 0., 0.,
        )];
        let text = ResolvedTextRuns::from_slice(&runs, 1, 0, 0, 0, 0, [0.; 4]);
        let image = ResolvedImage::from_str("first.png", 0, 0., 0., 0., 0., [0.; 4]);
        host.set_text(view, &ResolvedTextRuns::default());
        host.set_image(view, &ResolvedImage::default());
        host.set_text(view, &text);
        host.set_image(custom, &image);
        assert_eq!(host.finish_frame0(), 2);
        let later = host.create_view(HostNodeKind::Text, 0);
        host.set_text(later, &text);
        host.set_image(custom, &image);
        assert_eq!(host.views_created, 3);
        assert_eq!(host.frame0_texts, ["hello"]);
        assert_eq!(host.frame0_images, ["first.png"]);
    }

    /// As the hosts of the five targets: one view for the text, and the image in it.
    #[test]
    fn a_text_with_an_image_is_one_text() {
        let mut doc = Doc::new_with_host(HeadlessHost::new(), HeadlessHost::ROOT);
        unsafe {
            doc.load_stylesheet(".icon { width: 16px; height: 16px }");
            let line = doc.create_node(Tag::Text);
            doc.insert_node(doc.root, line, std::ptr::null_mut());
            for words in ["Paid ", "", " today"] {
                let child = doc.create_node(if words.is_empty() { Tag::Image } else { Tag::Text });
                if words.is_empty() {
                    doc.set_class_list(child, "icon");
                    doc.set_image_source(child, "visa.png");
                } else {
                    doc.set_text(child, words);
                }
                doc.insert_node(line, child, std::ptr::null_mut());
            }
            doc.commit(390., 844.);
        }
        assert_eq!(doc.host.frame0_texts, ["Paid  today"]);
        assert_eq!(doc.host.frame0_images, ["visa.png"]);
        assert_eq!(doc.host.finish_frame0(), 2);
    }
}
