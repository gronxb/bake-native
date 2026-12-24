//! Time of the first mount and of one style change in a large tree, for #1060. The host does nothing, so the
//! time is the core's: styles, layout and the walk that hands boxes to the host. Not for `main`.
#![allow(unsafe_op_in_unsafe_fn)]
use bake_core::{doc::Doc, node::Node, tags::Tag};
use bake_host::*;
use std::{ffi::c_void, hint::black_box, ptr::null_mut, time::Instant};

const SCALE: f32 = 2.625;
const CARDS: usize = 600;
const MOUNTS: usize = 15;
const CHANGES: usize = 60;

#[derive(Default)]
struct NoHost {
    views: usize,
    frames: usize,
}

impl NativeHostConfig for NoHost {
    type View = usize;
    fn view_to_raw(v: usize) -> *mut c_void { std::ptr::without_provenance_mut(v) }
    fn view_from_raw(v: *mut c_void) -> usize { v.addr() }
    fn null_view() -> usize { 0 }
    fn create_view(&mut self, _: HostNodeKind, _: u32) -> usize {
        self.views += 1;
        self.views + 1
    }
    fn set_text(&mut self, _: usize, _: &ResolvedTextRuns) {}
    fn set_text_insets(&mut self, _: usize, _: [f32; 4]) -> bool { true }
    /// One line of 20 units per 8 px of letter, broken at the width, on whole units like a real measurer.
    fn measure_text(&mut self, req: &TextMeasureReq) -> Size {
        let letters = req.text_len;
        let width = letters as f32 * 8.0;
        let line = if req.line_height > 0.0 { req.line_height } else { 20.0 };
        if req.max_width.is_finite() && req.max_width > 0.0 && width > req.max_width {
            Size::new(req.max_width, (width / req.max_width).ceil() * line)
        } else {
            Size::new(width, line)
        }
    }
    fn insert_child(&mut self, _: usize, _: usize, _: u32) {}
    fn remove_child(&mut self, _: usize, _: usize) {}
    fn release_view(&mut self, _: usize) {}
    fn set_frame(&mut self, _: usize, _: f32, _: f32, _: f32, _: f32) { self.frames += 1 }
    fn set_visual(&mut self, _: usize, _: &ResolvedVisual) {}
    fn set_transform(&mut self, _: usize, _: &Transform2D, _: f32, _: f32) {}
    fn set_image(&mut self, _: usize, _: &ResolvedImage) {}
    fn set_control(&mut self, _: usize, _: &ControlPatch) {}
    fn set_custom(&mut self, _: usize, _: &CustomPayload) {}
    fn set_sticky(&mut self, _: usize, _: Option<&StickyConstraint>) {}
    fn set_scroll_to(&mut self, _: usize, _: f32, _: f32, _: bool) {}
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

type D = Box<Doc<NoHost>>;

unsafe fn add(doc: &mut D, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

/// 8 nodes per card, with the lengths of an ordinary page: rem, px, a percentage, a share, a line-height factor.
unsafe fn mount() -> (D, *mut Node) {
    let mut doc = Doc::new_with_host(NoHost::default(), 1);
    doc.dpr = SCALE;
    let root = doc.root;
    let page = add(&mut doc, root, Tag::View, "padding: 1rem; gap: 0.75rem");
    let mut target = null_mut();
    for i in 0..CARDS {
        let card = add(&mut doc, page, Tag::View, "padding: 0.9rem; border: 1px solid #000; gap: 0.35rem");
        let head = add(&mut doc, card, Tag::View, "flex-direction: row; align-items: center; gap: 0.6rem");
        let picture = add(&mut doc, head, Tag::View, "width: 2.4rem; height: 2.4rem; flex-shrink: 0");
        let title = add(&mut doc, head, Tag::Text, "flex: 1; font-size: 0.95rem; line-height: 1.6");
        doc.set_text(title, "A title of a card");
        let bar = add(&mut doc, card, Tag::View, "height: 0.3rem; width: 66.6%");
        add(&mut doc, bar, Tag::View, "height: 100%; width: calc(50% - 2.4px)");
        let body = add(&mut doc, card, Tag::Text, "font-size: 0.82rem; line-height: 1.4");
        doc.set_text(body, "Two or three lines of text that say what the card is for and why one would open it.");
        if i == CARDS / 2 {
            target = picture;
        }
    }
    doc.commit(411.4, 900.0);
    (doc, target)
}

fn median(mut v: Vec<f64>) -> f64 {
    v.sort_by(f64::total_cmp);
    v[v.len() / 2]
}

fn main() {
    unsafe {
        black_box(mount());
        let mounts = (0..MOUNTS)
            .map(|_| {
                let start = Instant::now();
                let doc = black_box(mount());
                let ms = start.elapsed().as_secs_f64() * 1e3;
                drop(doc);
                ms
            })
            .collect();
        let (mut doc, target) = mount();
        let before = (doc.layout_runs, doc.host.frames);
        let changes = (0..CHANGES)
            .map(|i| {
                let size = if i % 2 == 0 { "3.1rem" } else { "2.4rem" };
                let style = format!("width: {size}; height: {size}; flex-shrink: 0");
                let start = Instant::now();
                doc.set_attr(target, "style", Some(&style));
                doc.commit(411.4, 900.0);
                start.elapsed().as_secs_f64() * 1e3
            })
            .collect();
        // Every change must lay out and move boxes, or it measures nothing.
        assert_eq!(doc.layout_runs - before.0, CHANGES as u64);
        assert!(doc.host.frames - before.1 > CHANGES * CARDS / 4);
        println!("{} {}", median(mounts), median(changes));
    }
}

#[test]
fn it_runs() {
    main();
}
