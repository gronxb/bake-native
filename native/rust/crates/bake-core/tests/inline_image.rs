//! An `Image` inside running text is an atomic inline box (CSS 2.2 §9.2.2, §10.8.1).
//! The boxes are Chromium's: `fixtures/inline-image-chromium.cjs` writes the cases and their numbers.
#![allow(unsafe_op_in_unsafe_fn)]

#[path = "support/mono.rs"]
mod mono;
mod support;

use bake_core::{node::Node, style::Transform2D, style_keys::HANDLER_PRESS, tags::Tag};
use bake_host::{HostCall, HostNodeKind, MockViewId, MockViewState};
use serde_json::Value;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const LINE: &str = "body { margin:0 } .line { display:block; font:16px/24px FixtureMono; width:300px }";
const ICON: &str = ".icon { width:16px; height:16px }";

fn page(css: &str) -> Box<MockDoc> {
    let mut doc = mock_doc();
    mono::install(&mut doc);
    unsafe { doc.load_stylesheet(&format!("{LINE} {ICON} {css}")) };
    doc
}

unsafe fn put(doc: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn text(doc: &mut MockDoc, parent: *mut Node, value: &str) -> *mut Node {
    let node = put(doc, parent, Tag::Text, "");
    doc.set_attr(node, "data-bake-text", Some("1"));
    doc.set_text(node, value);
    node
}

unsafe fn image(doc: &mut MockDoc, parent: *mut Node, class: &str, alt: &str) -> *mut Node {
    let node = put(doc, parent, Tag::Image, class);
    doc.set_attr(node, "alt", Some(alt));
    node
}

unsafe fn view(doc: &MockDoc, node: *mut Node) -> &MockViewState {
    &doc.host.views[&id(node)]
}

unsafe fn id(node: *mut Node) -> MockViewId {
    MockViewId((*node).view as usize)
}

/// Commits, and gives the host calls it made without the call that ends each commit.
fn commit(doc: &mut MockDoc) -> Vec<HostCall> {
    let before = doc.host.calls.len();
    unsafe { doc.commit(400., 800.) };
    doc.host.calls[before..].iter().filter(|c| !matches!(c, HostCall::OnCommitEnd)).cloned().collect()
}

/// The box of `node` in `line`.
unsafe fn in_line(node: *mut Node, line: *mut Node) -> [f32; 4] {
    let own = (*node).applied.frame.unwrap();
    let (mut x, mut y, mut at) = (own.x, own.y, (*node).parent);
    while at != line {
        let f = (*at).applied.frame.unwrap();
        x += f.x;
        y += f.y;
        at = (*at).parent;
    }
    [x, y, own.w, own.h]
}

unsafe fn words(doc: &MockDoc, node: *mut Node) -> String {
    let runs = view(doc, node).text_runs.as_ref().expect("the text has its own view");
    runs.runs.iter().map(|r| r.text.as_str()).collect()
}

/// "Paid ", an icon, " today" in one line.
struct Paid {
    doc: Box<MockDoc>,
    line: *mut Node,
    lead: *mut Node,
    icon: *mut Node,
}

unsafe fn paid(css: &str, class: &str, alt: &str) -> Paid {
    let mut doc = page(css);
    let root = doc.root;
    let line = put(&mut doc, root, Tag::Text, class);
    let lead = text(&mut doc, line, "Paid ");
    let icon = image(&mut doc, line, "icon", alt);
    text(&mut doc, line, " today");
    commit(&mut doc);
    Paid { doc, line, lead, icon }
}

unsafe fn build(doc: &mut MockDoc, parent: *mut Node, children: &Value, css: &mut String, nodes: &mut Vec<(*mut Node, Value)>) {
    for child in children.as_array().unwrap() {
        let node = if let Some(value) = child["text"].as_str() {
            text(doc, parent, value)
        } else {
            let class = format!("n{}", nodes.len());
            css.push_str(&format!(".{class} {{ {} }} ", child["css"].as_str().unwrap()));
            put(doc, parent, if child["img"].is_null() { Tag::Text } else { Tag::Image }, &class)
        };
        if let Some(size) = child["img"].as_array() {
            doc.set_intrinsic_size(node, size[0].as_f64().unwrap() as f32, size[1].as_f64().unwrap() as f32);
        }
        nodes.push((node, child.clone()));
        if !child["children"].is_null() {
            build(doc, node, &child["children"], css, nodes);
        }
    }
}

/// Advances here are 9.6px and Blink's 9.609375px, so x and the widths of texts may differ by the letters.
fn differs(got: [f32; 4], want: &Value) -> bool {
    got.iter().enumerate().any(|(i, v)| (f64::from(*v) - want[i].as_f64().unwrap()).abs() > if i % 2 == 0 { 0.15 } else { 0.01 })
}

/// These cases are in `a_percentage_in_a_box_without_a_width_is_as_auto_for_now`.
const NO_WIDTH: &str = "no width: ";

#[test]
fn every_box_is_where_chromium_has_it() {
    let fixture: Value = serde_json::from_str(include_str!("fixtures/inline-image-chromium.json")).unwrap();
    let mut wrong = Vec::new();
    let mut images = 0;
    for case in fixture["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        if name.starts_with(NO_WIDTH) {
            continue;
        }
        unsafe {
            let mut doc = mock_doc();
            mono::install(&mut doc);
            let root = doc.root;
            let line = put(&mut doc, root, Tag::Text, "line own");
            let mut css = format!("{LINE} .own {{ {} }} ", case["css"].as_str().unwrap());
            let mut nodes = Vec::new();
            build(&mut doc, line, &case["children"], &mut css, &mut nodes);
            doc.load_stylesheet(&css);
            commit(&mut doc);
            let size = (*line).applied.frame.unwrap();
            if differs([0., 0., size.w, size.h], &serde_json::json!([0, 0, case["size"][0], case["size"][1]])) {
                wrong.push(format!("{name}: the line is {} x {}, not {}", size.w, size.h, case["size"]));
            }
            for (node, spec) in nodes {
                let is_text = spec["text"].is_string();
                // A space at the end of a line hangs: Chromium's range leaves it out, the box here has it.
                let mut got = in_line(node, line);
                if is_text && spec["text"].as_str().unwrap().ends_with(' ') && got[2] > spec["box"][2].as_f64().unwrap() as f32 {
                    got[2] = spec["box"][2].as_f64().unwrap() as f32;
                }
                images += usize::from(!spec["img"].is_null());
                if differs(got, &spec["box"]) {
                    wrong.push(format!("{name}: {} is at {got:?}, not {}", spec["text"].as_str().unwrap_or(&spec["css"].to_string()), spec["box"]));
                }
            }
        }
    }
    assert!(images >= 38, "the fixture has {images} images");
    assert!(wrong.is_empty(), "{} wrong boxes\n{}", wrong.len(), wrong.join("\n"));
}

/// A limit: an image of 40 x 20 in an inline-block without a width keeps its size, also with `width: 50%`. The box is as
/// wide as in Chromium, which then counts the percentage from the 40 of the box and makes the image 20 wide.
#[test]
fn a_percentage_in_a_box_without_a_width_is_as_auto_for_now() {
    let fixture: Value = serde_json::from_str(include_str!("fixtures/inline-image-chromium.json")).unwrap();
    let mut cases = 0;
    for case in fixture["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        if !name.starts_with(NO_WIDTH) {
            continue;
        }
        unsafe {
            let mut doc = mock_doc();
            mono::install(&mut doc);
            let root = doc.root;
            let line = put(&mut doc, root, Tag::Text, "line");
            let (mut css, mut nodes) = (LINE.to_string(), Vec::new());
            build(&mut doc, line, &case["children"], &mut css, &mut nodes);
            doc.load_stylesheet(&css);
            commit(&mut doc);
            let at = nodes.iter().position(|(_, spec)| !spec["img"].is_null()).unwrap();
            let ((icon, spec), (around, box_spec)) = (&nodes[at], nodes[..at].iter().rev().find(|(_, spec)| !spec["children"].is_null()).unwrap());
            let frame = (**icon).applied.frame.unwrap();
            let start = if box_spec["css"].as_str().unwrap().contains("padding") { 6. } else { 0. };
            assert_eq!([frame.x, frame.w, frame.h], [start, 40., 20.], "{name}");
            let (got, want) = ((**around).applied.frame.unwrap().w, box_spec["box"][2].as_f64().unwrap());
            assert!((f64::from(got) - want).abs() <= 0.15, "{name}: the box is {got} wide, not {want}");
            assert!(differs(in_line(*icon, line), &spec["box"]), "{name}: no limit any more, so take the prefix off the name");
            cases += 1;
        }
    }
    assert_eq!(cases, 7);
}

#[test]
fn the_text_stays_one_view_and_holds_the_view_of_the_image() {
    for wrap in ["", "link", "chip", "chip moved"] {
        unsafe {
            let mut doc = page(
                ".card { position:absolute; left:33px; top:57px; width:200px } .link { color:#0a84ff }
                 .chip { display:inline-block; padding:2px 6px; opacity:0.5 }
                 .moved { position:relative; left:5px; top:3px }",
            );
            let root = doc.root;
            let card = put(&mut doc, root, Tag::View, "card");
            let line = put(&mut doc, card, Tag::Text, "line");
            text(&mut doc, line, "Paid ");
            let holder = if wrap.is_empty() { line } else { put(&mut doc, line, Tag::Text, wrap) };
            let icon = image(&mut doc, holder, "icon", "Visa");
            text(&mut doc, holder, " today");
            commit(&mut doc);
            assert_eq!(words(&doc, line), "Paid  today", "{wrap}");
            assert_eq!(view(&doc, icon).kind, HostNodeKind::Image, "{wrap}");
            assert_eq!(view(&doc, line).children, [id(icon)], "{wrap}: the image is in the view of the text");
            let frame = view(&doc, icon).frame.unwrap();
            // The host frame lies on whole pixels.
            let want = in_line(icon, line).map(f32::round);
            assert_eq!([frame.x, frame.y, frame.w, frame.h], want, "{wrap}");
            assert_eq!(doc.host.views_created, 3, "{wrap}: the card, the text and the image");
        }
    }
}

#[test]
fn a_commit_without_a_change_makes_no_call_and_a_text_only_moves_the_image() {
    unsafe {
        let mut p = paid("", "line", "Visa");
        assert_eq!(commit(&mut p.doc), []);
        p.doc.set_text(p.lead, "Received ");
        let calls = commit(&mut p.doc);
        let on_icon: Vec<_> = calls.iter().filter(|c| format!("{c:?}").contains(&format!("{:?}", id(p.icon)))).collect();
        assert!(matches!(on_icon[..], [HostCall::SetFrame { .. }]), "{on_icon:?}");
        assert!(!calls.iter().any(|c| matches!(c, HostCall::CreateView { .. } | HostCall::InsertChild { .. } | HostCall::RemoveChild { .. })), "{calls:?}");
        assert_eq!(view(&p.doc, p.icon).frame.unwrap().x, 86.);
    }
}

#[test]
fn an_image_that_comes_goes_or_turns_into_a_block_leaves_no_view_behind() {
    unsafe {
        let mut p = paid(".block { width:16px; height:16px; display:block }", "line", "Visa");
        let line = |p: &Paid| view(&p.doc, p.line).kind;
        let live = |p: &Paid| p.doc.host.views_created - p.doc.host.views_released;
        assert_eq!((line(&p), live(&p)), (HostNodeKind::Text, 2));

        // A block breaks the line in Chromium. Here it still makes a box of the text, with a view for each piece.
        p.doc.set_class_list(p.icon, "block");
        commit(&mut p.doc);
        assert_eq!((line(&p), live(&p)), (HostNodeKind::View, 4));
        assert!(view(&p.doc, p.line).children.contains(&id(p.icon)));

        p.doc.set_class_list(p.icon, "icon");
        commit(&mut p.doc);
        assert_eq!(line(&p), HostNodeKind::Text);
        assert_eq!(view(&p.doc, p.line).children, [id(p.icon)]);
        assert_eq!(words(&p.doc, p.line), "Paid  today");

        p.doc.remove_node(p.line, p.icon);
        commit(&mut p.doc);
        assert_eq!(line(&p), HostNodeKind::Text);
        assert!(view(&p.doc, p.line).children.is_empty());
        // Nothing is between the two spaces now, so they collapse to one (CSS Text 3 §4.1.1; Chromium 159 too).
        assert_eq!(words(&p.doc, p.line), "Paid today");
        let icon = image(&mut p.doc, p.line, "icon", "");
        commit(&mut p.doc);
        assert_eq!(view(&p.doc, p.line).children, [id(icon)]);
    }
}

#[test]
fn an_image_that_no_line_shows_is_not_on_the_screen() {
    unsafe {
        let css = ".cut { width:90px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
                   .clamp { width:90px; -webkit-line-clamp:1; overflow:hidden }";
        for class in ["line cut", "line clamp"] {
            let mut p = paid(css, class, "Visa");
            assert_eq!(view(&p.doc, p.line).children, [id(p.icon)], "{class}: \"Paid \" leaves room for it");
            p.doc.set_text(p.lead, "Received ");
            commit(&mut p.doc);
            assert_eq!(view(&p.doc, p.line).kind, HostNodeKind::Text, "{class}");
            assert!(view(&p.doc, p.line).children.is_empty(), "{class}: the text ends before the image");
            assert_eq!(commit(&mut p.doc), [], "{class}");
            p.doc.set_text(p.lead, "");
            commit(&mut p.doc);
            assert_eq!(view(&p.doc, p.line).children, [id(p.icon)], "{class}: it is back");
        }
    }
}

#[test]
fn the_line_grows_when_the_picture_tells_its_size() {
    unsafe {
        let mut p = paid("", "line", "Visa");
        p.doc.set_class_list(p.icon, "");
        commit(&mut p.doc);
        assert_eq!(in_line(p.icon, p.line)[2..], [0., 0.]);
        p.doc.set_intrinsic_size(p.icon, 40., 20.);
        commit(&mut p.doc);
        assert_eq!(in_line(p.icon, p.line)[2..], [40., 20.]);
        assert_eq!((*p.line).applied.frame.unwrap().h, 27.);
    }
}

/// What a touch finds, as `document.elementFromPoint` in Chromium 159.0.8154.6.
#[test]
fn a_touch_finds_an_image_where_it_is_painted() {
    unsafe {
        // A transform moves the image, and nothing is left at its old place.
        for direct in [false, true] {
            let mut doc = page(".moved { transform: translateX(40px) }");
            let root = doc.root;
            let line = put(&mut doc, root, Tag::Text, "line");
            let icon = image(&mut doc, line, if direct { "icon" } else { "icon moved" }, "");
            commit(&mut doc);
            if direct {
                assert!(doc.set_transform_direct(icon, Transform2D { tx: 40., ..Transform2D::IDENTITY }));
            }
            assert_eq!((doc.hit_test(8., 10.), doc.hit_test(48., 10.)), (line, icon), "direct: {direct}");
            doc.remove_node(line, icon);
            assert_eq!(doc.hit_test(48., 10.), line, "direct: {direct}, removed and not committed yet");
        }
        // The upper one of two images in one place, and the span below an image that takes no touch.
        for (first, second, upper) in [("z2", "over z1", 0), ("z1", "over z2", 1), ("raised", "over", 0), ("", "over", 1), ("none", "over none", 2)] {
            let mut doc = page(
                ".over { margin-left:-16px } .raised { position:relative } .none { pointer-events:none }
                 .z1 { position:relative; z-index:1 } .z2 { position:relative; z-index:2 }",
            );
            let root = doc.root;
            let line = put(&mut doc, root, Tag::Text, "line");
            let link = put(&mut doc, line, Tag::Text, "");
            let both = [first, second].map(|class| image(&mut doc, link, &format!("icon {class}"), ""));
            text(&mut doc, link, "A");
            commit(&mut doc);
            let want = both.get(upper).copied().unwrap_or(link);
            assert_eq!(doc.hit_test(8., 10.), want, "{first:?} and {second:?}");
        }
    }
}

/// Until the next commit the host has the views of the last one, and an image that moves loses its place in them.
#[test]
fn a_touch_before_the_commit_does_not_find_an_image_that_moved() {
    unsafe {
        let mut doc = page(".over { margin-left:-16px }");
        let root = doc.root;
        let line = put(&mut doc, root, Tag::Text, "line");
        let [lower, upper] = ["icon", "icon over"].map(|class| image(&mut doc, line, class, ""));
        let other = put(&mut doc, root, Tag::Text, "line");
        text(&mut doc, other, "AAAA");
        let far = image(&mut doc, other, "icon", "");
        commit(&mut doc);
        assert_eq!((doc.hit_test(8., 10.), doc.hit_test(46., 34.)), (upper, far), "SETUP");
        doc.insert_node(line, lower, null_mut());
        assert_eq!(view(&doc, line).children, [id(upper)], "SETUP: the host took the moved image away");
        assert_eq!(doc.hit_test(8., 10.), upper, "moved to the end of its text");
        doc.insert_node(line, far, null_mut());
        assert_eq!(doc.hit_test(46., 10.), line, "moved here from another text");
        // The same for an image that moves with the span around it.
        let link = put(&mut doc, line, Tag::Text, "");
        doc.insert_node(link, lower, null_mut());
        commit(&mut doc);
        let last = image(&mut doc, line, "icon over", "");
        commit(&mut doc);
        let [x, y, ..] = in_line(last, line);
        assert_eq!(doc.hit_test(x + 8., y + 8.), last, "SETUP");
        doc.insert_node(line, link, null_mut());
        assert_eq!(doc.hit_test(x + 8., y + 8.), last, "moved with its span");
    }
}

/// A text in a text that clips or transforms its content, or is no box of a line, keeps its own view with its images.
#[test]
fn an_image_stays_in_a_box_that_clips_or_moves_it() {
    const CLIP: &str = "width:10px; overflow:hidden";
    const MOVE: &str = "transform:translateX(50px)";
    let mut wrong = Vec::new();
    unsafe {
        for (place, rest) in [
            ("position:absolute; left:100px; top:0", CLIP),
            ("position:absolute; left:100px; top:0", MOVE),
            ("display:inline-block", CLIP),
            ("display:inline-block", MOVE),
            ("display:block", CLIP),
            ("display:block", ""),
        ] {
            // The box is a child of the line, or it is in a span of the line.
            for deep in [false, true] {
                let at = format!("{place}; {rest}, deep: {deep}");
                let mut doc = page(&format!(".wide {{ width:40px; height:20px }} .box {{ {place}; {rest} }}"));
                let root = doc.root;
                let line = put(&mut doc, root, Tag::Text, "line");
                let words = text(&mut doc, line, "A");
                let mut beside = vec![line, words];
                let holder = if deep { put(&mut doc, line, Tag::Text, "") } else { line };
                if deep {
                    beside.extend([holder, text(&mut doc, holder, "B ")]);
                }
                let around = put(&mut doc, holder, Tag::Text, "box");
                let span = put(&mut doc, around, Tag::Text, "");
                let icon = image(&mut doc, span, "wide", "");
                commit(&mut doc);
                let [x, y, ..] = in_line(icon, line);
                let moved = if rest == MOVE { 50. } else { 0. };
                if doc.hit_test(x + moved + 4., y + 4.) != icon {
                    wrong.push(format!("{at}: no touch on the part that is drawn, image at {x}, {y}"));
                }
                let outside = match rest {
                    CLIP => Some(30.),
                    MOVE => Some(4.),
                    _ => None,
                };
                // The words are a block of their own beside such a box, as wide as the line.
                if outside.is_some_and(|outside| !beside.contains(&doc.hit_test(x + outside, y + 4.))) {
                    wrong.push(format!("{at}: a touch on the part that is not drawn"));
                }
                let holder = doc.host.views.get(&id(around)).map(|v| v.children.clone());
                if view(&doc, line).kind != HostNodeKind::View || holder != Some(vec![id(icon)]) {
                    wrong.push(format!("{at}: the box has no view with the image"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// A direct write. A real view has one opacity for it and for the one of a commit.
unsafe fn write_opacity(doc: &mut MockDoc, node: *mut Node, opacity: f32) {
    doc.set_opacity_direct(node, opacity);
    let shown = doc.host.views.get_mut(&id(node)).unwrap();
    if let Some(direct) = shown.opacity_direct.take() {
        shown.visual.as_mut().unwrap().opacity = direct;
    }
}

/// How much of `node` is seen: the opacity of its view times that of each view around it.
unsafe fn seen(doc: &MockDoc, node: *mut Node) -> f32 {
    let (mut at, mut opacity) = (id(node), 1.);
    loop {
        opacity *= doc.host.views[&at].visual.as_ref().map_or(1., |v| v.opacity);
        let Some((&parent, _)) = doc.host.views.iter().find(|(_, v)| v.children.contains(&at)) else { return opacity };
        at = parent;
    }
}

/// What the host has of each node, with nodes by their index: the kind of its view, its frame, how much of it is seen,
/// its words and the views in it. Then what a touch finds on a grid of points. A text that goes into a line keeps its
/// view for later, outside of the host's tree: that is no view here.
unsafe fn screen(doc: &MockDoc, nodes: &[*mut Node]) -> Vec<String> {
    screen_with_order(doc, nodes, true)
}

/// `ordered`: whether it tells which of the views in a view is above another.
unsafe fn screen_with_order(doc: &MockDoc, nodes: &[*mut Node], ordered: bool) -> Vec<String> {
    let index = |view: MockViewId| nodes.iter().position(|&n| !(*n).view.is_null() && id(n) == view);
    let mut lines = Vec::new();
    for &node in nodes {
        let at = (*node).applied.frame;
        if !(*node).view_attached {
            lines.push(format!("no view, {at:?}"));
            continue;
        }
        let v = view(doc, node);
        let mut children: Vec<_> = v.children.iter().map(|&c| index(c)).collect();
        if !ordered {
            children.sort();
        }
        let words: Option<String> = v.text_runs.as_ref().map(|t| t.runs.iter().map(|r| r.text.as_str()).collect());
        lines.push(format!("{:?} {:?} opacity {} {words:?} {children:?}, {at:?}", v.kind, v.frame, seen(doc, node)));
    }
    for y in [4., 16., 28., 40., 60.] {
        let mut row = Vec::new();
        for x in (2..180u16).step_by(6) {
            let found = doc.hit_test(f32::from(x), y);
            row.push(nodes.iter().position(|&n| n == found));
        }
        lines.push(format!("y {y}: {row:?}"));
    }
    lines
}

/// A chip with an image goes between the line and a view of its own as its style changes. Each time the screen is the one
/// of a first render with that style, also when the chip is in a span of the line. The image has a new direct opacity each
/// time, written before the commit that changes the chip.
#[test]
fn a_box_that_changes_between_the_line_and_its_own_view_looks_as_new() {
    const OPACITIES: [f32; 3] = [0.5, 1., 0.7];
    const STYLES: [&str; 7] = ["", "clip", "", "moved", "placed", "row", "block"];
    unsafe fn render(style: &str, deep: bool, opacity: Option<f32>) -> (Box<MockDoc>, Vec<*mut Node>) {
        let mut doc = page(
            ".chip { display:inline-block; padding:2px 6px; opacity:0.5 } .wide { width:40px; height:20px }
             .clip { width:30px; overflow:hidden } .moved { transform:translateX(50px) }
             .placed { position:absolute; left:100px; top:30px } .block { display:block } .row { display:flex }",
        );
        let root = doc.root;
        let line = put(&mut doc, root, Tag::Text, "line");
        let before = text(&mut doc, line, "A ");
        let holder = if deep { put(&mut doc, line, Tag::Text, "") } else { line };
        let beside = if deep { text(&mut doc, holder, "C ") } else { before };
        let chip = put(&mut doc, holder, Tag::Text, &format!("chip {style}"));
        let icon = image(&mut doc, chip, "wide", "Visa");
        let label = text(&mut doc, chip, "x");
        // Before the first commit. A direct write after it would not reorder the children of a box that is no text.
        if let Some(opacity) = opacity {
            doc.set_opacity_direct(icon, opacity);
        }
        let after = text(&mut doc, line, " B");
        commit(&mut doc);
        (doc, vec![line, chip, icon, before, label, after, holder, beside])
    }
    unsafe {
        for deep in [false, true] {
            // A limit: Chromium has the clipped chip in the line. Here it is a box beside the words, as before.
            for (style, kind) in [("", HostNodeKind::Text), ("clip", HostNodeKind::View)] {
                let (fresh, own) = render(style, deep, None);
                assert_eq!(view(&fresh, own[0]).kind, kind, "{style:?}, deep: {deep}");
            }
            let (mut doc, nodes) = render(STYLES[0], deep, None);
            let texts_and_image = if deep { nodes.len() } else { nodes.len() - 2 };
            for (step, style) in STYLES.into_iter().chain(STYLES.into_iter().rev()).enumerate() {
                let what = format!("step {step}: {style:?}, deep: {deep}");
                let opacity = OPACITIES[step % OPACITIES.len()];
                write_opacity(&mut doc, nodes[2], opacity);
                doc.set_class_list(nodes[1], &format!("chip {style}"));
                commit(&mut doc);
                let (fresh, own) = render(style, deep, Some(opacity));
                assert_eq!(screen(&doc, &nodes), screen(&fresh, &own), "{what}");
                assert_eq!(seen(&doc, nodes[2]), 0.5 * opacity, "{what}: the chip fades its image once");
                assert_eq!(commit(&mut doc), [], "{what}");
                let live = doc.host.views_created - doc.host.views_released;
                assert!(live as usize <= texts_and_image, "{what}: {live} views for {texts_and_image} nodes");
            }
        }
    }
}

/// A faded chip fades its image once, whoever draws the chip: the line, the chip's own view, or a box that is no text at
/// all. Nothing else changes with the style, so the image itself has nothing new.
#[test]
fn a_faded_box_fades_its_image_once_in_each_form() {
    unsafe {
        for own in [1., 0.5] {
            let mut doc = page(
                ".chip { display:inline-block; width:80px; height:24px; opacity:0.5 } .clip { overflow:hidden } .row { display:flex }
                 .hide { visibility:hidden }",
            );
            let root = doc.root;
            let line = put(&mut doc, root, Tag::Text, "line");
            text(&mut doc, line, "A ");
            let chip = put(&mut doc, line, Tag::Text, "chip");
            let icon = image(&mut doc, chip, "icon", "");
            commit(&mut doc);
            if own < 1. {
                write_opacity(&mut doc, icon, own);
            }
            assert_eq!(seen(&doc, icon), 0.5 * own, "in the line");
            for style in ["clip", "", "row", "clip row", "row", ""] {
                doc.set_class_list(chip, &format!("chip {style}"));
                commit(&mut doc);
                assert_eq!(seen(&doc, icon), 0.5 * own, "{style:?}, the image has {own}");
                assert_eq!(commit(&mut doc), [], "{style:?}, the image has {own}");
            }
            // The form changes while the image is not drawn.
            for style in ["clip", "row", ""] {
                doc.set_class_list(icon, "icon hide");
                commit(&mut doc);
                doc.set_class_list(chip, &format!("chip {style}"));
                commit(&mut doc);
                assert_eq!(seen(&doc, icon), 0., "{style:?}, hidden");
                doc.set_class_list(icon, "icon");
                commit(&mut doc);
                assert_eq!(seen(&doc, icon), 0.5 * own, "{style:?}, drawn again, the image has {own}");
            }
        }
    }
}

/// A chip that a direct write can move keeps its view, also while it is not moved. Each write goes to the host at once,
/// and a touch finds the image where it is seen.
#[test]
fn a_box_that_direct_writes_move_keeps_its_own_view() {
    let by = |tx: f32| Transform2D { tx, ..Transform2D::IDENTITY };
    unsafe fn render(class: &str) -> (Box<MockDoc>, Vec<*mut Node>) {
        let mut doc = page(
            ".chip { display:inline-block; width:40px; height:24px } .clip { overflow:hidden }
             .moved { transform:translateX(50px) } .icon { width:16px; height:16px }",
        );
        let root = doc.root;
        let line = put(&mut doc, root, Tag::Text, "line");
        let before = text(&mut doc, line, "A ");
        let chip = put(&mut doc, line, Tag::Text, class);
        let icon = image(&mut doc, chip, "icon", "");
        commit(&mut doc);
        (doc, vec![line, chip, icon, before])
    }
    unsafe {
        let (fresh, own) = render("chip moved");
        // Whether the chip was in the line at the first write, or a clip had given it a view.
        for class in ["chip", "chip clip"] {
            let (mut doc, nodes) = render(class);
            let chip = nodes[1];
            doc.set_transform_direct(chip, Transform2D::IDENTITY);
            doc.set_class_list(chip, "chip");
            commit(&mut doc);
            assert!((*chip).view_attached, "{class}: no view to move");
            for tx in [10., 50.] {
                let before = doc.host.calls.len();
                assert!(doc.set_transform_direct(chip, by(tx)), "{class}: waits for a commit");
                let calls = &doc.host.calls[before..];
                assert!(
                    matches!(calls, [HostCall::SetTransformDirect { view, .. }] if *view == id(chip)),
                    "{class}: {calls:?}"
                );
            }
            let moved = |doc: &MockDoc, chip| view(doc, chip).transform.map(|(t, ..)| t.tx);
            assert_eq!(moved(&doc, chip), moved(&fresh, own[1]), "{class}: what the host shows");
            assert_eq!(screen(&doc, &nodes), screen(&fresh, &own), "{class}: before the next commit");
            assert_eq!(commit(&mut doc), [], "{class}");
        }
        // Back in the line without a direct write, its old view is on no screen: the first write waits for the commit.
        let (mut doc, nodes) = render("chip clip");
        doc.set_class_list(nodes[1], "chip");
        commit(&mut doc);
        assert!(!(*nodes[1]).view_attached, "SETUP: in the line");
        assert!(!doc.set_transform_direct(nodes[1], by(50.)), "nobody would see it");
        commit(&mut doc);
        assert_eq!(screen(&doc, &nodes), screen(&fresh, &own), "after the commit");
    }
}

/// A box with an empty `clip-path` shows nothing of its image, and no touch finds it (CSS Masking 1 §5.1), in a chip, in
/// a plain span and with a span between. Chromium 159 does so in each of the four. A direct write to the image changes
/// nothing of that.
#[test]
fn a_box_with_an_empty_clip_path_hides_its_image() {
    unsafe fn render(class: &str, deep: bool) -> (Box<MockDoc>, [*mut Node; 5]) {
        let mut doc = page(".chip { display:inline-block; width:40px; height:24px; opacity:0.5 } .none { clip-path:inset(50%) }");
        let root = doc.root;
        let line = put(&mut doc, root, Tag::Text, "line");
        let before = text(&mut doc, line, "A ");
        let around = put(&mut doc, line, Tag::Text, class);
        let inner = if deep { put(&mut doc, around, Tag::Text, "") } else { around };
        let icon = image(&mut doc, inner, "icon", "");
        commit(&mut doc);
        (doc, [line, before, around, inner, icon])
    }
    let mut wrong = Vec::new();
    unsafe {
        for (class, deep) in [("chip", false), ("", false), ("chip", true), ("", true)] {
            let what = format!("{class:?}, a span between: {deep}");
            let (mut doc, nodes) = render(class, deep);
            let [_, _, around, inner, icon] = nodes;
            let (fresh, own) = render(&format!("{class} none"), deep);
            let clipped = screen(&fresh, &own);
            let first = screen(&doc, &nodes);
            let finds = |doc: &MockDoc| {
                let mut points = (0..75u16).flat_map(|x| [4., 10., 16., 28., 34., 40.].map(|y| (f32::from(x) * 4., y)));
                points.any(|(x, y)| [around, inner, icon].contains(&doc.hit_test(x, y)))
            };
            assert!(seen(&doc, icon) > 0. && finds(&doc), "SETUP: {what}");
            if seen(&fresh, own[4]) != 0. {
                wrong.push(format!("{what}, from the first commit: seen {}", seen(&fresh, own[4])));
            }
            for round in ["clipped", "clipped again"] {
                doc.set_class_list(around, &format!("{class} none"));
                commit(&mut doc);
                let (seen_now, touched) = (seen(&doc, icon), finds(&doc));
                if seen_now != 0. || touched {
                    wrong.push(format!("{what}, {round}: seen {seen_now}, a touch finds it: {touched}"));
                }
                assert_eq!(screen(&doc, &nodes), clipped, "{what}, {round}: as one that is clipped from the first commit");
                doc.set_class_list(around, class);
                commit(&mut doc);
                assert_eq!(screen(&doc, &nodes), first, "{what}: drawn again");
            }
            doc.set_class_list(around, &format!("{class} none"));
            commit(&mut doc);
            write_opacity(&mut doc, icon, 0.5);
            if seen(&doc, icon) != 0. {
                wrong.push(format!("{what}: a direct write shows it with {}", seen(&doc, icon)));
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// A line with a chip and its image. `faded` and `moved` are the first frame of the animations as a style. `kept` gives the
/// chip a view, and a place above the words.
unsafe fn entering(class: &str, frames: &str) -> (Box<MockDoc>, Vec<*mut Node>) {
    let mut doc = page(&format!(
        "@keyframes enter {{ {frames} }} .chip {{ display:inline-block; width:40px; height:24px }} .clip {{ overflow:hidden }}
         .enter {{ animation:enter 1000ms linear }} .late {{ animation-delay:200ms }} .filled {{ animation-fill-mode:backwards }} .red {{ color:#ff0000 }} .kept {{ transform:translateX(0px) }}
         .faded {{ opacity:0.25 }} .moved {{ transform:translateX(50px) }}"
    ));
    let root = doc.root;
    let line = put(&mut doc, root, Tag::Text, "line");
    let before = text(&mut doc, line, "A ");
    let chip = put(&mut doc, line, Tag::Text, class);
    let icon = image(&mut doc, chip, "icon", "");
    let after = text(&mut doc, line, " B");
    commit(&mut doc);
    (doc, vec![line, chip, icon, before, after])
}

/// A chip with an animation has a view as long as its style names it. So the first frame is there with the commit, before
/// the first tick, and nothing jumps when the animation ends. During a delay it is the style without the animation, or the
/// first frame with `animation-fill-mode: backwards`. A limit: Chromium has the chip in the line.
///
/// The order of the chip and the words is not compared: on `main` too, the order of a box that starts or ends an animation
/// can be the old one until its next change (#1160). Nothing overlaps here, so a touch does not depend on it.
#[test]
fn a_box_with_an_animation_shows_its_image_as_in_the_first_frame() {
    const FRAMES: [(&str, &str); 2] = [
        ("from { opacity:0.25; transform:translateX(50px) } to { opacity:1; transform:translateX(0px) }", "chip faded moved"),
        ("from { opacity:0.25 } to { opacity:1 }", "chip faded kept"),
    ];
    let mut wrong = Vec::new();
    unsafe {
        for (frames, still) in FRAMES {
            let shown = |class| {
                let (doc, nodes) = entering(class, frames);
                screen_with_order(&doc, &nodes, false)
            };
            let (first, last) = (shown(still), shown("chip kept"));
            // Clipped before, in the line before, and new with the animation. Then the same with a delay.
            for (class, enter) in [
                ("chip clip", "chip enter"),
                ("chip", "chip enter"),
                ("chip enter", "chip enter"),
                ("chip", "chip enter late"),
                ("chip enter late", "chip enter late"),
                ("chip", "chip enter late filled"),
            ] {
                let waits = enter == "chip enter late";
                let first = if waits { &last } else { &first };
                let (mut doc, nodes) = entering(class, frames);
                doc.set_class_list(nodes[1], enter);
                commit(&mut doc);
                let mut check = |doc: &MockDoc, when: &str, expected: &[String]| {
                    let now = screen_with_order(doc, &nodes, false);
                    if now != expected {
                        wrong.push(format!("{still:?}, {class:?} to {enter:?}, {when}:\n  {now:?}\n  {expected:?}"));
                    }
                };
                check(&doc, "before the first tick", first);
                let before = doc.host.calls.len();
                doc.tick_motion_and_flush(1000.);
                check(&doc, "at the first tick", first);
                // Another style halfway takes no view away. What is painted until the next tick is not asked here.
                doc.tick_motion_and_flush(1500.);
                doc.set_class_list(nodes[1], &format!("{enter} red"));
                commit(&mut doc);
                doc.tick_motion_and_flush(2300.);
                check(&doc, "at its end, with no commit after it", &last);
                commit(&mut doc);
                check(&doc, "after its end", &last);
                let goes = |c: &&HostCall| matches!(c, HostCall::CreateView { .. } | HostCall::RemoveChild { .. });
                let gone = doc.host.calls[before..].iter().filter(goes).count();
                if gone != 0 {
                    wrong.push(format!("{still:?}, {class:?} to {enter:?}: {gone} views come or go after the first frame"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// A direct write moves no view between the others, and the next commit does: opacity below 1 and a transform paint above
/// the flow (CSS 2.2 Appendix E). A touch has the order of the host at each step.
#[test]
fn a_direct_write_moves_an_image_up_in_the_next_commit() {
    unsafe {
        for opacity in [true, false] {
            // Whether another image comes in the same commit.
            for one_more in [false, true] {
                let what = format!("opacity: {opacity}, one more: {one_more}");
                let mut doc = page(".over { margin-left:-16px }");
                let root = doc.root;
                let line = put(&mut doc, root, Tag::Text, "line");
                let lower = image(&mut doc, line, "icon", "");
                let mut above = vec![];
                if !one_more {
                    above.push(image(&mut doc, line, "icon over", ""));
                }
                commit(&mut doc);
                let write = |doc: &mut MockDoc, step: f32| {
                    let before = doc.host.calls.len();
                    if opacity {
                        doc.set_opacity_direct(lower, 0.5 + step);
                    } else {
                        doc.set_transform_direct(lower, Transform2D { tx: 1. + step, ..Transform2D::IDENTITY });
                    }
                    let direct = |c: &HostCall| matches!(c, HostCall::SetOpacityDirect { .. } | HostCall::SetTransformDirect { .. });
                    assert!(matches!(&doc.host.calls[before..], [call] if direct(call)), "{what}: one call, at once");
                };
                write(&mut doc, 0.);
                write(&mut doc, 0.25);
                let order: Vec<_> = std::iter::once(lower).chain(above.iter().copied()).collect();
                assert_eq!(view(&doc, line).children, order.iter().map(|&n| id(n)).collect::<Vec<_>>(), "{what}");
                assert_eq!(doc.hit_test(8., 10.), *order.last().unwrap(), "{what}");
                if one_more {
                    above.push(image(&mut doc, line, "icon over", ""));
                }
                commit(&mut doc);
                assert_eq!(view(&doc, line).children, [id(above[0]), id(lower)], "{what}, after a commit");
                assert_eq!(doc.hit_test(8., 10.), lower, "{what}, after a commit");
                assert_eq!(commit(&mut doc), [], "{what}");
                write(&mut doc, 0.125);
                assert_eq!(commit(&mut doc), [], "{what}: its level is the same");
            }
        }
    }
}

/// Beside it the hidden image is still found, as with `document.elementFromPoint` in Chromium 159.0.8154.6.
#[test]
fn the_ellipsis_of_each_line_takes_the_touch() {
    unsafe {
        let mut doc = page(".cut { width:90px; white-space:pre; overflow:hidden; text-overflow:ellipsis }");
        let root = doc.root;
        let line = put(&mut doc, root, Tag::Text, "line cut");
        let hidden = [" and more words\n", " and more words"].map(|rest| {
            text(&mut doc, line, "AAAAAAAA");
            let icon = image(&mut doc, line, "icon", "");
            text(&mut doc, line, rest);
            icon
        });
        commit(&mut doc);
        for (icon, y) in hidden.into_iter().zip([10., 34.]) {
            assert_eq!((doc.hit_test(82., y), doc.hit_test(88., y)), (line, icon), "y: {y}");
        }
    }
}

#[test]
fn a_press_on_the_image_is_a_press_on_its_link() {
    unsafe {
        let mut doc = page("");
        let root = doc.root;
        let line = put(&mut doc, root, Tag::Text, "line");
        text(&mut doc, line, "A ");
        let link = put(&mut doc, line, Tag::Text, "");
        doc.set_attr(link, "role", Some("link"));
        doc.set_handlers(link, HANDLER_PRESS);
        let icon = image(&mut doc, link, "icon", "Visa");
        text(&mut doc, link, " card");
        commit(&mut doc);
        let [x, y, w, h] = in_line(icon, line);
        let hit = doc.hit_test(x + w / 2., y + h / 2.);
        assert_eq!(hit, icon);
        assert_eq!((*hit).parent, link);
        assert_eq!(view(&doc, line).handlers.unwrap().1 & HANDLER_PRESS, HANDLER_PRESS);
    }
}

#[test]
fn an_image_fades_with_the_span_it_is_in() {
    unsafe {
        let mut doc = page(".half { opacity:0.5 } .dim { width:16px; height:16px; opacity:0.5 }");
        let root = doc.root;
        let line = put(&mut doc, root, Tag::Text, "line");
        let link = put(&mut doc, line, Tag::Text, "half");
        let icon = image(&mut doc, link, "dim", "Visa");
        text(&mut doc, link, "card");
        commit(&mut doc);
        assert_eq!(view(&doc, icon).visual.as_ref().unwrap().opacity, 0.25);
        doc.set_class_list(link, "");
        commit(&mut doc);
        assert_eq!(view(&doc, icon).visual.as_ref().unwrap().opacity, 0.5);
    }
}

/// The last name the host got for `node`.
unsafe fn name(doc: &MockDoc, node: *mut Node) -> &str {
    view(doc, node).a11y.as_ref().map_or("", |a| a.label.as_str())
}

/// accname 1.2 §4.3.2, name from content: `alt` stands at its place and an empty `alt` adds nothing.
/// Chromium 159 gives a link and a heading "Paid Visa today" and "Paid today".
#[test]
fn the_name_of_the_text_has_the_alt_at_its_place() {
    unsafe {
        for role in [None, Some("heading"), Some("link")] {
            let mut p = paid("", "line", "Visa");
            p.doc.set_attr(p.line, "role", role);
            commit(&mut p.doc);
            assert_eq!(name(&p.doc, p.line), "Paid Visa today", "{role:?}");
            p.doc.set_attr(p.icon, "alt", Some("Amex"));
            commit(&mut p.doc);
            assert_eq!(name(&p.doc, p.line), "Paid Amex today", "{role:?}: a new alt alone");
            p.doc.set_attr(p.icon, "aria-label", Some("Card"));
            commit(&mut p.doc);
            assert_eq!(name(&p.doc, p.line), "Paid Card today", "{role:?}");
            p.doc.set_attr(p.icon, "aria-hidden", Some("true"));
            commit(&mut p.doc);
            // Without a name from the core the host answers with the words it shows.
            let words = if role.is_some() { "Paid today" } else { "" };
            assert_eq!(name(&p.doc, p.line), words, "{role:?}: a hidden image");
        }
        let p = paid("", "line", "");
        assert_eq!(name(&p.doc, p.line), "", "an empty alt");
    }
}

/// A run that changes its look inside a word is still one word: in the name of the text for every role, and in the name
/// of a button that holds the text or takes its name from it. Each name is the one of Chromium 159.0.8154.6.
#[test]
fn the_name_of_the_text_keeps_its_words_whole() {
    unsafe fn unbelievable(doc: &mut MockDoc, parent: *mut Node) -> *mut Node {
        let line = put(doc, parent, Tag::Text, "line");
        text(doc, line, "un");
        let bold = put(doc, line, Tag::Text, "");
        text(doc, bold, "believ");
        text(doc, line, "able");
        image(doc, line, "icon", "star");
        line
    }
    unsafe {
        let mut doc = page("");
        let root = doc.root;
        let line = unbelievable(&mut doc, root);
        doc.set_attr(line, "id", Some("words"));
        let holder = put(&mut doc, root, Tag::View, "");
        doc.set_attr(holder, "role", Some("button"));
        unbelievable(&mut doc, holder);
        let other = put(&mut doc, root, Tag::View, "");
        doc.set_attr(other, "role", Some("button"));
        doc.set_attr(other, "aria-labelledby", Some("words"));
        for role in [None, Some("heading"), Some("link"), Some("button"), Some("cell")] {
            doc.set_attr(line, "role", role);
            commit(&mut doc);
            assert_eq!(name(&doc, line), "unbelievable star", "{role:?}");
        }
        assert_eq!(name(&doc, holder), "unbelievable star", "a button that holds the text");
        assert_eq!(name(&doc, other), "unbelievable star", "a button that the text names");
    }
}

/// An image inside a word: its name stands between spaces, and an image that says nothing does not part the word.
/// Each name is the one of Chromium 159.0.8154.6, the same for a link, a heading, a button and a cell.
#[test]
fn an_image_inside_a_word_parts_it_only_with_a_name() {
    unsafe {
        for role in [None, Some("link"), Some("heading"), Some("button"), Some("cell")] {
            let mut doc = page("");
            let root = doc.root;
            let line = put(&mut doc, root, Tag::Text, "line");
            doc.set_attr(line, "role", role);
            text(&mut doc, line, "un");
            let icon = put(&mut doc, line, Tag::Image, "icon");
            text(&mut doc, line, "able");
            for (key, value, want) in [
                ("class", Some("icon"), "un able"),
                ("alt", Some("star"), "un star able"),
                ("aria-label", Some("Card"), "un Card able"),
                ("aria-hidden", Some("true"), "unable"),
                ("aria-hidden", None, "un Card able"),
                ("aria-label", None, "un star able"),
                ("alt", Some(""), "unable"),
                ("alt", None, "un able"),
                ("alt", Some(""), "unable"),
            ] {
                doc.set_attr(icon, key, value);
                commit(&mut doc);
                // A text without a role and without a named image has no name of its own: the host answers.
                let told = role.is_some() || want.matches(' ').count() == 2;
                assert_eq!(name(&doc, line), if told { want } else { "" }, "{role:?}: {key} = {value:?}");
            }
        }
    }
}
