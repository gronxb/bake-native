//! Which scrolls of the document's own reach the app as a `scroll` event. A host with a native scroll view reports each
//! offset that it is told. For any other host the core notes the scrollers that it moved.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{doc::Doc, node::Node, tags::Tag};
use bake_host::*;
use std::{ffi::c_void, ptr::null_mut};
use support::mock_doc;

/// Draws the scrolling itself, as the desktop does.
#[derive(Default)]
struct DrawnHost {
    views: usize,
    told: Vec<(f32, f32)>,
}

impl NativeHostConfig for DrawnHost {
    type View = usize;
    const REPORTS_SET_SCROLL: bool = false;
    fn view_to_raw(v: usize) -> *mut c_void { std::ptr::without_provenance_mut(v) }
    fn view_from_raw(v: *mut c_void) -> usize { v.addr() }
    fn null_view() -> usize { 0 }
    fn create_view(&mut self, _: HostNodeKind, _: u32) -> usize {
        self.views += 1;
        self.views + 1
    }
    fn set_text(&mut self, _: usize, _: &ResolvedTextRuns) {}
    fn measure_text(&mut self, _: &TextMeasureReq) -> Size { Size::new(30., 20.) }
    fn insert_child(&mut self, _: usize, _: usize, _: u32) {}
    fn remove_child(&mut self, _: usize, _: usize) {}
    fn release_view(&mut self, _: usize) {}
    fn set_frame(&mut self, _: usize, _: f32, _: f32, _: f32, _: f32) {}
    fn set_visual(&mut self, _: usize, _: &ResolvedVisual) {}
    fn set_transform(&mut self, _: usize, _: &Transform2D, _: f32, _: f32) {}
    fn set_image(&mut self, _: usize, _: &ResolvedImage) {}
    fn set_control(&mut self, _: usize, _: &ControlPatch) {}
    fn set_custom(&mut self, _: usize, _: &CustomPayload) {}
    fn set_sticky(&mut self, _: usize, _: Option<&StickyConstraint>) {}
    fn set_scroll_to(&mut self, _: usize, x: f32, y: f32, _: bool) { self.told.push((x, y)); }
    fn set_transform_direct(&mut self, _: usize, _: &Transform2D, _: f32, _: f32) {}
    fn set_opacity_direct(&mut self, _: usize, _: f32) {}
    fn set_list_config(&mut self, _: usize, _: &ListConfig) {}
    fn list_scroll_to(&mut self, _: usize, _: f32, _: bool) {}
    fn set_handlers(&mut self, _: usize, _: NodeId, _: u32) {}
    fn set_a11y(&mut self, _: usize, _: &ResolvedA11y) {}
    fn set_focus(&mut self, _: usize, _: bool) {}
    fn on_commit_end(&mut self) {}
    fn request_frame(&mut self) {}
    fn start_http(&mut self, _: &HttpReq) {}
    fn invoke_module(&mut self, _: &ModuleCall) {}
}

unsafe fn row_in_a_page<H: NativeHostConfig>(doc: &mut Doc<H>) -> *mut Node {
    doc.load_stylesheet("html { direction: rtl } body { margin: 0 } .app { width: 100% }");
    let app = doc.create_node(Tag::View);
    doc.set_class_list(app, "app");
    let root = doc.root;
    doc.insert_node(root, app, null_mut());
    let row = doc.create_node(Tag::View);
    doc.insert_node(app, row, null_mut());
    row
}

/// The places of a right-to-left page of 400 px as its content gets another width: at the first commit, then wider,
/// then narrower, then the same again. Nobody scrolled it, so Chromium 159.0.8154.6 sends no event.
const STEPS: [(f32, &[(f32, f32)]); 4] = [(1000., &[(600., 0.)]), (1200., &[(800., 0.)]), (700., &[(300., 0.)]), (700., &[])];

#[test]
fn a_right_to_left_page_that_nobody_scrolled_sends_no_scroll() {
    unsafe {
        let mut drawn = Doc::new_with_host(DrawnHost::default(), 1);
        let row = row_in_a_page(&mut drawn);
        let mut native = mock_doc();
        let native_row = row_in_a_page(&mut native);
        for (step, (width, places)) in STEPS.into_iter().enumerate() {
            let style = format!("width:{width}px;height:40px;flex-shrink:0");
            drawn.set_attr(row, "style", Some(&style));
            drawn.commit(400., 800.);
            assert_eq!(std::mem::take(&mut drawn.host.told), places, "step {step}: a host that draws the scrolling");
            assert_eq!(drawn.take_unreported_scrolls(), [0; 0], "step {step}: no event");

            native.set_attr(native_row, "style", Some(&style));
            native.commit(400., 800.);
            let told: Vec<_> = std::mem::take(&mut native.host.calls).into_iter().filter_map(|call| match call {
                HostCall::SetScrollTo { x, y, animated, .. } => Some((x, y, animated)),
                _ => None,
            }).collect();
            let expected: Vec<_> = places.iter().map(|&(x, y)| (x, y, false)).collect();
            assert_eq!(told, expected, "step {step}: a host with a native scroll view");
            assert_eq!(native.take_unreported_scrolls(), [0; 0], "step {step}: the native scroll view tells the app");
        }
    }
}
