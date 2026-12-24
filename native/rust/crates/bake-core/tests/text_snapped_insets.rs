//! Chromium adds the exact edges of a box, its insets and its lines, and rounds the baseline once. A host
//! that draws in the snapped frame has to get the distance from the snapped edge to the exact one, or the
//! edge is rounded first and the baseline a second time.
//!
//! The rows are texts of the parity cells "sticky" and "app-starter", with their measured baselines.
//! `device_lengths.rs` has the text of "app-starter" whose place depends on the lengths above it.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{doc::Doc, node::Node, tags::Tag};
use bake_host::*;
use std::{ffi::c_void, ptr::null_mut};
use support::{MockDoc, mock_doc};

const VIEWPORT: (f32, f32) = (400., 900.);
/// Android's parity device.
const ANDROID: f32 = 2.625;

unsafe fn add<H: NativeHostConfig>(doc: &mut Doc<H>, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn commit<H: NativeHostConfig>(doc: &mut Doc<H>) {
    doc.commit(VIEWPORT.0, VIEWPORT.1);
}

fn mock(dpr: f32) -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.dpr = dpr;
    unsafe { doc.load_stylesheet("body { margin: 0 }") };
    doc
}

unsafe fn text(doc: &mut MockDoc, parent: *mut Node, style: &str) -> *mut Node {
    let node = add(doc, parent, Tag::Text, &format!("display: block; box-sizing: border-box; {style}"));
    doc.set_text(node, "Text");
    node
}

unsafe fn insets(doc: &MockDoc, node: *mut Node) -> [f32; 4] {
    let view = MockViewId((*node).view as usize);
    doc.host.views[&view].text_runs.as_ref().expect("the text was sent").insets
}

/// What the host got for `node` in the calls since the last `clear`: (`set_text`, `set_text_insets`).
unsafe fn sent(doc: &MockDoc, node: *mut Node) -> (usize, usize) {
    let id = MockViewId((*node).view as usize);
    let count = |f: &dyn Fn(&HostCall) -> bool| doc.host.calls.iter().filter(|c| f(c)).count();
    (
        count(&|c| matches!(c, HostCall::SetText { view, .. } if *view == id)),
        count(&|c| matches!(c, HostCall::SetTextInsets { view, .. } if *view == id)),
    )
}

fn near(got: [f32; 4], expected: [f64; 4], what: &str) {
    for (g, e) in got.iter().zip(expected) {
        assert!((f64::from(*g) - e).abs() < 1e-5, "{what}: got {got:?}, expected {expected:?}");
    }
}

/// A font in whole device pixels and a line height in device pixels.
struct Font {
    ascent: f64,
    descent: f64,
    line: f64,
}

/// The exact baseline, in device pixels, that a host draws from its snapped frame and its insets:
/// the half leading is rounded down, the sum is not rounded.
unsafe fn drawn_baseline(doc: &MockDoc, node: *mut Node, font: &Font, line: usize) -> f64 {
    let view = MockViewId((*node).view as usize);
    let scale = f64::from(doc.dpr);
    let frame = doc.host.views[&view].frame.unwrap();
    let [top, _, bottom, _] = insets(doc, node).map(|v| f64::from(v) * scale);
    let content = f64::from(frame.h) * scale - top - bottom;
    // One line in a box taller than its line is centred in the box.
    let single = content < font.line * 1.5;
    let line_box = if single && content > font.line + 1e-3 { content } else { font.line };
    let half_leading = ((line_box - font.ascent - font.descent) / 2.).floor();
    f64::from(frame.y) * scale + top + line as f64 * font.line + half_leading + font.ascent
}

/// The row of glyph pixels: half a pixel goes down.
fn pixel(baseline: f64) -> f64 {
    (baseline + 0.5 + 1e-3).floor()
}

struct Row {
    name: &'static str,
    scale: f32,
    style: &'static str,
    font: Font,
    line: usize,
    /// Chromium's baseline, and the insets the snapped edges add at the top and the bottom, in device pixels.
    baseline: f64,
    added: [f64; 2],
}

fn rows() -> [Row; 4] {
    let sticky = || Font { ascent: 46., descent: 11., line: 52.5 };
    [
        // 52.5 px, from 294 to 346.5: the frame is 53 px high.
        Row {
            name: "Row A1",
            scale: ANDROID,
            style: "top: 112px; height: 20px; line-height: 20px",
            font: sticky(),
            line: 0,
            baseline: 337.,
            added: [0., 0.5],
        },
        // The control: 409.5 to 462. The frame starts at 410 and is 52 px high. Right before and after.
        Row {
            name: "Row A2",
            scale: ANDROID,
            style: "top: 156px; height: 20px; line-height: 20px",
            font: sticky(),
            line: 0,
            baseline: 453.,
            added: [-0.5, 0.],
        },
        // 94.5 px with 21 px of padding, from 168 to 262.5.
        Row {
            name: "Group A",
            scale: ANDROID,
            style: "top: 64px; height: 36px; padding: 8px; line-height: 20px",
            font: sticky(),
            line: 0,
            baseline: 232.,
            added: [0., 0.5],
        },
        // The second line of a paragraph from 1204.703125 to 1278.171875 px in Chromium 159 at 2x, started with
        // `--force-device-scale-factor=2`.
        Row {
            name: "essentials.",
            scale: 2.,
            style: "top: 602.3531494140625px; height: 36.734375px; line-height: 18.3671875px",
            font: Font { ascent: 30., descent: 8., line: 36.734375 },
            line: 1,
            baseline: 1270.,
            added: [-0.296875, -0.171875],
        },
    ]
}

#[test]
fn a_text_is_drawn_from_the_exact_edge_of_its_box() {
    for row in rows() {
        unsafe {
            let mut doc = mock(row.scale);
            let root = doc.root;
            let style = format!("position: absolute; left: 0; width: 80px; {}", row.style);
            let node = text(&mut doc, root, &style);
            commit(&mut doc);
            let drawn = drawn_baseline(&doc, node, &row.font, row.line);
            assert_eq!(pixel(drawn), row.baseline, "{}: drawn at {drawn}", row.name);
            let own = (*node).applied.text_meta.unwrap();
            let got = insets(&doc, node);
            let scale = f64::from(row.scale);
            let added = [got[0] - own.inset_top, got[2] - own.inset_bottom].map(|v| f64::from(v) * scale);
            for (added, chromium) in added.iter().zip(row.added) {
                assert!(
                    (added - chromium).abs() < 1e-4,
                    "{}: added {added}, Chromium {chromium}",
                    row.name
                );
            }
        }
    }
}

/// One line without padding at six tops. The row under the letter H, measured in Chromium 159.0.8154.6 for #456 with the
/// ascent and descent beside it. This is the half of the core: the insets it sends. The drawing is Android's.
#[test]
fn a_line_is_drawn_in_the_row_of_chromium_at_every_top() {
    const TOPS: [f32; 6] = [16., 16.125, 16.25, 16.5, 16.75, 64.];
    for (scale, line, ascent, descent, rows) in [
        (2., 18., 30., 7., [61., 61., 62., 62., 63., 157.]),
        (2., 20., 35., 9., [65., 65., 66., 66., 67., 161.]),
        (2., 28., 51., 13., [79., 79., 80., 80., 81., 175.]),
        (ANDROID, 18., 40., 10., [80., 80., 81., 81., 82., 206.]),
        (ANDROID, 20., 46., 11., [85., 85., 86., 86., 87., 211.]),
        (ANDROID, 28., 67., 17., [103., 103., 104., 104., 105., 229.]),
    ] {
        for (top, expected) in TOPS.into_iter().zip(rows) {
            unsafe {
                let mut doc = mock(scale);
                let root = doc.root;
                let style = format!("position: absolute; left: 0; width: 80px; top: {top}px; height: {line}px; line-height: {line}px");
                let node = text(&mut doc, root, &style);
                commit(&mut doc);
                let font = Font { ascent, descent, line: f64::from(line) * f64::from(scale) };
                let drawn = drawn_baseline(&doc, node, &font, 0);
                assert_eq!(pixel(drawn), expected, "{line}px at {top}px, scale {scale}: drawn at {drawn}");
            }
        }
    }
}

/// iOS keeps the line box, so it has only the fault of the snapped edge. A computed row at 3x, not one
/// from a picture: 300.5625 px, a second line 60.9 px below.
#[test]
fn at_three_pixels_per_point_a_second_line_keeps_the_fraction_of_the_top() {
    unsafe {
        let mut doc = mock(3.);
        let root = doc.root;
        let node = text(
            &mut doc,
            root,
            "position: absolute; left: 0; width: 80px; top: 100.1875px; height: 40.6px; line-height: 20.3px",
        );
        commit(&mut doc);
        let font = Font { ascent: 48., descent: 12., line: 60.9 };
        let view = MockViewId((*node).view as usize);
        assert!((doc.host.views[&view].frame.unwrap().y * 3. - 301.).abs() < 1e-3);
        for line in 0..2 {
            let exact = 300.5625 + line as f64 * 60.9 + 48.;
            let drawn = drawn_baseline(&doc, node, &font, line);
            assert!((drawn - exact).abs() < 1e-3, "line {line}: drawn at {drawn}, exact {exact}");
        }
        // 409.4625, and 409.9 from the snapped edge.
        assert_eq!(pixel(drawn_baseline(&doc, node, &font, 1)), 409.);
    }
}

/// Left and right follow the same rule: the rows of the sticky cell start at 78.75 px.
#[test]
fn the_sides_follow_the_same_rule_and_the_content_keeps_its_exact_width() {
    unsafe {
        let mut doc = mock(ANDROID);
        let root = doc.root;
        let node = text(&mut doc, root, "position: absolute; top: 0; height: 20px; left: 30px; width: 36px; padding: 0 4px");
        commit(&mut doc);
        let [_, right, _, left] = insets(&doc, node).map(|v| f64::from(v) * 2.625);
        // 78.75 is drawn from 79, and 173.25 ends at 173.
        assert!((left - (10.5 - 0.25)).abs() < 1e-4, "left {left}");
        assert!((right - (10.5 - 0.25)).abs() < 1e-4, "right {right}");
        let width = f64::from(doc.host.views[&MockViewId((*node).view as usize)].frame.unwrap().w) * 2.625;
        assert!((width - left - right - (94.5 - 21.)).abs() < 1e-3);
    }
}

#[test]
fn a_box_on_whole_device_pixels_keeps_its_insets() {
    unsafe {
        // The last box is not representable as a float: 95 device pixels at 2.625.
        for (scale, style) in [
            (1., "top: 7px; height: 20px; left: 3px; width: 80px; padding: 2px 6px"),
            (2., "top: 7.5px; height: 20.5px; left: 3px; width: 80px; padding: 2px 6px"),
            (ANDROID, "top: 64px; height: 36.190476px; left: 8px; width: 80px; padding: 2px 6px"),
        ] {
            let mut doc = mock(scale);
            let root = doc.root;
            let node = text(&mut doc, root, &format!("position: absolute; {style}"));
            commit(&mut doc);
            assert_eq!(insets(&doc, node), [2., 6., 2., 6.], "scale {scale}");
        }
    }
}

/// The snapped edge changes only because something above it grew. The text's own layout does not.
#[test]
fn a_text_that_only_moves_gets_its_new_insets_and_no_new_text() {
    unsafe {
        let mut doc = mock(ANDROID);
        let root = doc.root;
        let column = add(&mut doc, root, Tag::View, "width: 400px");
        let above = add(&mut doc, column, Tag::View, "height: 112px");
        let moved = text(&mut doc, column, "height: 20px; line-height: 20px");
        let still = text(&mut doc, root, "position: absolute; left: 0; top: 156px; width: 80px; height: 20px");
        commit(&mut doc);
        near(insets(&doc, moved).map(|v| v * ANDROID), [0., 0., 0.5, 0.], "at 294");
        let frame = (*moved).applied.frame.unwrap();

        doc.host.calls.clear();
        doc.set_attr(above, "style", Some("height: 156px"));
        commit(&mut doc);
        near(insets(&doc, moved).map(|v| v * ANDROID), [-0.5, 0., 0., 0.], "at 409.5");
        assert_eq!((*moved).applied.frame.unwrap().h, frame.h);
        assert_eq!(sent(&doc, moved), (0, 1), "the insets, once, and not the text");
        assert_eq!(sent(&doc, still), (0, 0), "a text that did not move");
        assert_eq!(doc.host.calls.iter().filter(|c| matches!(c, HostCall::SetTextInsets { .. })).count(), 1);
    }
}

#[test]
fn one_commit_sends_the_text_or_its_insets_but_never_both() {
    unsafe {
        let mut doc = mock(ANDROID);
        let root = doc.root;
        let column = add(&mut doc, root, Tag::View, "width: 400px");
        let above = add(&mut doc, column, Tag::View, "height: 112px");
        let node = text(&mut doc, column, "height: 20px");
        commit(&mut doc);
        assert_eq!(sent(&doc, node), (1, 0), "the first commit");
        near(insets(&doc, node).map(|v| v * ANDROID), [0., 0., 0.5, 0.], "the first commit");

        doc.host.calls.clear();
        doc.set_attr(above, "style", Some("height: 156px"));
        doc.set_text(node, "New");
        commit(&mut doc);
        assert_eq!(sent(&doc, node), (1, 0), "moved and changed");
        near(insets(&doc, node).map(|v| v * ANDROID), [-0.5, 0., 0., 0.], "moved and changed");

        // A text with a fixed box is sent without a commit, at the place it has.
        let fixed = text(&mut doc, root, "position: absolute; left: 0; top: 112px; width: 80px; height: 20px");
        commit(&mut doc);
        let before = insets(&doc, fixed);
        near(before.map(|v| v * ANDROID), [0., 0., 0.5, 0.], "a fixed box");
        doc.host.calls.clear();
        doc.set_text(fixed, "Tick");
        commit(&mut doc);
        assert_eq!(sent(&doc, fixed), (1, 0));
        assert_eq!(insets(&doc, fixed), before);
    }
}

/// A move alone sends only the insets, and `font-synthesis` changes neither the text nor its size. Sent as a move,
/// the old bold or slant would stay on the screen.
#[test]
fn a_text_that_moves_and_changes_its_font_synthesis_is_sent_with_both() {
    const BLOCK: &str = "display: block; box-sizing: border-box; height: 20px";
    for (runs, changed) in [(1, "the text"), (1, "its parent"), (2, "the text"), (2, "its parent"), (2, "a run")] {
        let what = format!("{runs} runs, {changed}");
        unsafe {
            let mut doc = mock(ANDROID);
            let root = doc.root;
            let column = add(&mut doc, root, Tag::View, "width: 400px");
            let above = add(&mut doc, column, Tag::View, "height: 112px");
            let node = add(&mut doc, column, Tag::Text, BLOCK);
            let mut run = node;
            if runs == 1 {
                doc.set_text(node, "Text");
            } else {
                for part in ["Text ", "run"] {
                    run = add(&mut doc, node, Tag::Text, "display: inline");
                    doc.set_text(run, part);
                }
            }
            let synthesis = |doc: &MockDoc| -> Vec<u8> {
                let view = MockViewId((*node).view as usize);
                doc.host.views[&view].text_runs.as_ref().unwrap().runs.iter().map(|r| r.synthesis).collect()
            };
            commit(&mut doc);
            assert_eq!(synthesis(&doc), vec![FONT_SYNTHESIS_ALL; runs], "{what}: the first commit");
            near(insets(&doc, node).map(|v| v * ANDROID), [0., 0., 0.5, 0.], "the first commit");

            doc.host.calls.clear();
            let (target, style) = match changed {
                "the text" => (node, BLOCK),
                "its parent" => (column, "width: 400px"),
                _ => (run, "display: inline"),
            };
            doc.set_attr(target, "style", Some(&format!("{style}; font-synthesis: none")));
            doc.set_attr(above, "style", Some("height: 156px"));
            commit(&mut doc);
            assert_eq!(sent(&doc, node), (1, 0), "{what}: the text, once, with its insets");
            let expected = if changed == "a run" { vec![FONT_SYNTHESIS_ALL, 0] } else { vec![0; runs] };
            assert_eq!(synthesis(&doc), expected, "{what}");
            near(insets(&doc, node).map(|v| v * ANDROID), [-0.5, 0., 0., 0.], &what);
        }
    }
}

#[test]
fn nothing_is_sent_when_no_edge_changes_its_fraction() {
    unsafe {
        let mut doc = mock(ANDROID);
        let root = doc.root;
        let column = add(&mut doc, root, Tag::View, "width: 400px");
        let above = add(&mut doc, column, Tag::View, "height: 112px");
        let scroll = add(&mut doc, column, Tag::ScrollView, "height: 100px; overflow: auto");
        let row = text(&mut doc, scroll, "height: 20.3px; flex-shrink: 0");
        add(&mut doc, scroll, Tag::View, "height: 900px; flex-shrink: 0");
        let node = text(&mut doc, column, "height: 20px");
        // Its height changes in each step, so that every step lays out and walks all nodes.
        let below = add(&mut doc, column, Tag::View, "height: 1px");
        commit(&mut doc);
        // Without a shift this test would prove nothing.
        assert_ne!(insets(&doc, row), [0.; 4]);

        let quiet = |doc: &MockDoc, what: &str| {
            assert_eq!((sent(doc, row), sent(doc, node)), ((0, 0), (0, 0)), "{what}");
        };
        doc.host.calls.clear();
        commit(&mut doc);
        quiet(&doc, "a commit in which nothing moves");

        (*scroll).scroll_y = 33.3;
        doc.set_attr(below, "style", Some("height: 2px"));
        commit(&mut doc);
        quiet(&doc, "scrolling");

        doc.set_transform_direct(row, bake_core::style::Transform2D {
            ty: 7.3,
            ..bake_core::style::Transform2D::IDENTITY
        });
        doc.set_attr(column, "style", Some("width: 400px; transform: translateY(7.3px)"));
        doc.set_attr(below, "style", Some("height: 3px"));
        commit(&mut doc);
        quiet(&doc, "a transform");

        // 8 CSS px are 21 device pixels.
        doc.set_attr(above, "style", Some("height: 120px"));
        commit(&mut doc);
        assert!(doc.host.calls.iter().any(|c| matches!(c, HostCall::SetFrame { .. })), "the views moved");
        quiet(&doc, "a move by whole device pixels");
    }
}

/// An image is fitted into its content box and gets the insets of its box alone.
#[test]
fn an_image_keeps_the_insets_of_its_box() {
    unsafe {
        let mut doc = mock(ANDROID);
        let root = doc.root;
        let node = add(&mut doc, root, Tag::Image, "position: absolute; left: 30px; top: 156px; width: 80px; height: 20px; padding: 3px");
        doc.set_image_source(node, "a.png");
        commit(&mut doc);
        let view = MockViewId((*node).view as usize);
        assert_eq!(doc.host.views[&view].image.as_ref().unwrap().insets, [3.; 4]);
    }
}

/// Paints from the exact frame, as the desktop does.
#[derive(Default)]
struct ExactHost {
    views: usize,
    texts: Vec<[f32; 4]>,
}

impl NativeHostConfig for ExactHost {
    type View = usize;
    const DRAWS_IN_SNAPPED_FRAMES: bool = false;
    fn view_to_raw(v: usize) -> *mut c_void { std::ptr::without_provenance_mut(v) }
    fn view_from_raw(v: *mut c_void) -> usize { v.addr() }
    fn null_view() -> usize { 0 }
    fn create_view(&mut self, _: HostNodeKind, _: u32) -> usize {
        self.views += 1;
        self.views + 1
    }
    fn set_text(&mut self, _: usize, runs: &ResolvedTextRuns) { self.texts.push(runs.insets); }
    fn set_text_insets(&mut self, _: usize, _: [f32; 4]) -> bool { panic!("this host has no snapped edges") }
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

#[test]
fn a_host_that_paints_from_the_exact_frame_keeps_the_insets_of_the_box() {
    unsafe {
        let mut doc = Doc::new_with_host(ExactHost::default(), 1);
        doc.dpr = ANDROID;
        let root = doc.root;
        doc.load_stylesheet("body { margin: 0 }");
        let column = add(&mut doc, root, Tag::View, "width: 400px");
        let above = add(&mut doc, column, Tag::View, "height: 112px");
        let node = add(&mut doc, column, Tag::Text, "display: block; height: 26px; padding: 3px");
        doc.set_text(node, "Text");
        commit(&mut doc);
        doc.set_attr(above, "style", Some("height: 156px"));
        commit(&mut doc);
        assert_eq!(doc.host.texts, [[3.; 4]]);
    }
}
