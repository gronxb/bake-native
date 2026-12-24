//! The pieces of a text that the core places itself: a text with a painted inline box, one that ends in "…",
//! and one that is narrower than a word. Chromium adds the exact top of the box and the lines above, and rounds
//! the top of each line once, half a pixel down. A host draws a piece from its snapped frame, so the piece has to
//! carry the distance to the exact edge (`text_snapped_insets.rs` has the texts that the hosts lay out).
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{
    node::Node,
    paint_effects::display::{BoxPaint, PaintList},
    style_keys::{HANDLER_CHANGE, StyleKey, UNIT_POINT},
    tags::Tag,
};
use bake_host::*;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// Android's parity device.
const SCALE: f32 = 2.625;

#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind {
    PaintedBox,
    Ellipsis,
    NarrowerThanAWord,
}

const KINDS: [Kind; 3] = [Kind::PaintedBox, Kind::Ellipsis, Kind::NarrowerThanAWord];

fn document() -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.dpr = SCALE;
    unsafe { doc.load_stylesheet("body { margin: 0 }") };
    doc
}

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

/// A text of two lines. A width of 0 is narrower than any word, also in a box with a fixed height.
unsafe fn two_lines(doc: &mut MockDoc, parent: *mut Node, kind: Kind, style: &str) -> *mut Node {
    let block = format!("display: block; white-space: pre-line; {style};");
    match kind {
        Kind::NarrowerThanAWord => {
            let node = add(doc, parent, Tag::Text, &format!("{block} width: 0"));
            doc.set_text(node, "One Two");
            node
        }
        Kind::PaintedBox => {
            let node = add(doc, parent, Tag::Text, &format!("{block} width: 200px"));
            let part = add(doc, node, Tag::Text, "background-color: #ff0000");
            doc.set_text(part, "One\nTwo");
            node
        }
        Kind::Ellipsis => {
            let clamp = "-webkit-line-clamp: 2; overflow: hidden; text-overflow: ellipsis";
            let node = add(doc, parent, Tag::Text, &format!("{block} width: 200px; {clamp}"));
            let part = add(doc, node, Tag::Text, "");
            doc.set_text(part, "One\nTwo\nThree");
            node
        }
    }
}

fn commit(doc: &mut MockDoc) {
    unsafe { doc.commit(400., 900.) };
}

unsafe fn view(node: *mut Node) -> MockViewId {
    MockViewId((*node).view as usize)
}

unsafe fn pieces(doc: &MockDoc, node: *mut Node) -> BoxPaint {
    PaintList::borrow((*node).paint_span, &doc.host.paint[&view(node)]).unwrap().box_paint().unwrap()
}

/// The baselines of the two lines in the window, in device pixels and not rounded: the snapped frame of the
/// view and what the piece says.
unsafe fn baselines(doc: &MockDoc, node: *mut Node) -> [f64; 2] {
    let top = f64::from(doc.host.views[&view(node)].frame.unwrap().y);
    let texts = pieces(doc, node).inline_texts;
    [0, 1].map(|line| {
        let mut on_line = texts.iter().filter(|t| t.line == line).map(|t| t.baseline);
        let first = on_line.next().unwrap_or_else(|| panic!("no piece on line {line}: {texts:?}"));
        assert!(on_line.all(|b| b == first), "line {line} has one baseline: {texts:?}");
        (top + f64::from(first)) * f64::from(SCALE)
    })
}

/// The row of glyph pixels: half a pixel goes down.
fn pixel(baseline: f64) -> f64 {
    (baseline + 0.5 + 1e-3).floor()
}

/// What the host was asked to do with `node` since the last `clear`: (paint, text, insets).
unsafe fn sent(doc: &MockDoc, node: *mut Node) -> (usize, usize, usize) {
    let id = view(node);
    let count = |f: &dyn Fn(&HostCall) -> bool| doc.host.calls.iter().filter(|c| f(c)).count();
    (
        count(&|c| matches!(c, HostCall::SetVisual { view, .. } if *view == id)),
        count(&|c| matches!(c, HostCall::SetText { view, .. } if *view == id)),
        count(&|c| matches!(c, HostCall::SetTextInsets { view, .. } if *view == id)),
    )
}

#[test]
fn each_line_of_a_placed_text_is_rounded_once_from_the_exact_top_of_its_box() {
    // The top and the line height in CSS px, and the pixel in which Chromium starts each line.
    let cases = [
        // 645.258 px in a frame at 645. Line 2 starts at 692.508 px, and at 692.25 from the frame.
        ("a frame above its box", 245.8125, 18., [645., 693.]),
        // 644.766 px in a frame at 645. Line 2 starts at 697.266 px, and at 697.5 from the frame.
        ("a frame below its box", 245.625, 20., [645., 697.]),
    ];
    let mut wrong = Vec::new();
    for kind in KINDS {
        for (name, top, line_height, line_tops) in cases {
            unsafe {
                let mut doc = document();
                let root = doc.root;
                let style = |top: f64| format!("position: absolute; left: 0; top: {top}px; line-height: {line_height}px");
                // At 0 the frame is the box: the font and the leading alone, in whole pixels.
                let control = two_lines(&mut doc, root, kind, &style(0.));
                let node = two_lines(&mut doc, root, kind, &style(top));
                commit(&mut doc);
                assert_eq!(pieces(&doc, node).inline_texts.iter().any(|t| t.is_ellipsis), kind == Kind::Ellipsis);
                let in_line = baselines(&doc, control)[0];
                assert!((in_line - in_line.round()).abs() < 1e-3, "{kind:?}: {in_line}");

                let drawn = baselines(&doc, node);
                let expected = line_tops.map(|y: f64| y + in_line.round());
                if drawn.map(pixel) != expected {
                    wrong.push(format!("{kind:?}, {name}: drawn at {drawn:?}, not in the rows {expected:?}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// The hosts fill the edges of a painted box where they are told, without rounding. So it stays on the frame.
#[test]
fn a_painted_box_stays_on_the_snapped_frame() {
    unsafe {
        let mut doc = document();
        let root = doc.root;
        let at = |top: f32| format!("position: absolute; left: 0; top: {top}px; line-height: 18px");
        let control = two_lines(&mut doc, root, Kind::PaintedBox, &at(0.));
        let node = two_lines(&mut doc, root, Kind::PaintedBox, &at(245.8125));
        commit(&mut doc);
        let boxes = |node| pieces(&doc, node).inline_boxes.iter().map(|b| b.xywh).collect::<Vec<_>>();
        assert_eq!(boxes(node).len(), 2);
        assert_eq!(boxes(node), boxes(control));
    }
}

/// The pieces go to the host again only when a baseline in them is another one. A new frame size sends them too,
/// also one that is new in its last bit alone (40 px at 121 are 39.99999), so the heights here keep every bit.
#[test]
fn pieces_are_sent_again_only_when_their_place_between_two_pixels_changes() {
    for kind in KINDS {
        unsafe {
            let mut doc = document();
            let root = doc.root;
            let column = add(&mut doc, root, Tag::View, "width: 400px");
            let above = add(&mut doc, column, Tag::View, "height: 112px");
            // 105 device pixels high.
            let moved = two_lines(&mut doc, column, kind, "line-height: 18px; height: 40px");
            let still = two_lines(&mut doc, root, kind, "position: absolute; left: 0; top: 245.8125px; line-height: 18px");
            // Its height changes in each step, so that every step lays out and visits all nodes.
            let below = add(&mut doc, column, Tag::View, "height: 1px");
            commit(&mut doc);
            let first = baselines(&doc, moved);
            let size = |doc: &MockDoc| doc.host.views[&view(moved)].frame.map(|f| (f.w, f.h));
            let first_size = size(&doc);

            // (height above, moved by device pixels, calls for the text that moves)
            for (step, (height, by, calls)) in [
                (112., 0., (0, 0, 0)),
                // 8 CSS px are 21 device pixels.
                (120., 21., (0, 0, 0)),
                (115., 7.875, (1, 0, 1)),
                (115., 7.875, (0, 0, 0)),
                (123., 28.875, (0, 0, 0)),
                (112., 0., (1, 0, 1)),
            ]
            .into_iter()
            .enumerate()
            {
                let what = format!("{kind:?}, step {step}");
                doc.host.calls.clear();
                doc.set_attr(above, "style", Some(&format!("height: {height}px")));
                doc.set_attr(below, "style", Some(&format!("height: {}px", step + 2)));
                commit(&mut doc);
                assert_eq!(size(&doc), first_size, "{what}: only the place may change");
                assert_eq!(sent(&doc, moved), calls, "{what}");
                assert_eq!(sent(&doc, still), (0, 0, 0), "{what}: a text that did not move");
                for (now, first) in baselines(&doc, moved).iter().zip(first) {
                    assert!((now - first - by).abs() < 1e-2, "{what}: {now} from {first}");
                }
            }
        }
    }
}

/// A commit without a layout places nothing, but writes the pieces again. They keep their place.
#[test]
fn a_new_color_keeps_the_baselines_and_sends_no_paint() {
    unsafe {
        let mut doc = document();
        let root = doc.root;
        let style = "position: absolute; left: 0; top: 245.8125px; line-height: 18px";
        let node = two_lines(&mut doc, root, Kind::PaintedBox, style);
        commit(&mut doc);
        let before = baselines(&doc, node);
        doc.host.calls.clear();
        let part = (&(*node).children)[0];
        doc.set_style(part, StyleKey::Color, f64::from(0xff11_2233u32), UNIT_POINT);
        commit(&mut doc);
        assert_eq!(sent(&doc, node), (0, 1, 0));
        assert_eq!(baselines(&doc, node), before);
    }
}

/// The host moves an ancestor with a running `transform`. The box of the text stays where the layout put it, so
/// its pieces and its insets stay too: in a frame with the animation alone, and in one that lays out as well.
#[test]
fn a_transform_animation_of_an_ancestor_sends_nothing_to_a_placed_text() {
    for kind in KINDS {
        for with_layout in [false, true] {
            unsafe {
                let mut doc = document();
                doc.load_stylesheet(
                    "body { margin: 0 }
                    @keyframes slide { from { transform: translateY(0px) } to { transform: translateY(10.5px) } }
                    .slide { animation: slide 1000ms linear }",
                );
                let root = doc.root;
                let mover = add(&mut doc, root, Tag::View, "position: absolute; left: 0; top: 245.8125px");
                doc.set_class_list(mover, "slide");
                let node = two_lines(&mut doc, mover, kind, "line-height: 18px");
                let other = add(&mut doc, root, Tag::View, "height: 1px");
                commit(&mut doc);
                doc.tick_motion_and_flush(0.);
                let before = baselines(&doc, node);

                // 0.65625 CSS px in each frame, 1.72 device pixels.
                for frame in 1..=15 {
                    let what = format!("{kind:?}, with a layout: {with_layout}, frame {frame}");
                    doc.host.calls.clear();
                    if with_layout {
                        doc.set_attr(other, "style", Some(&format!("height: {}px", frame + 1)));
                    }
                    let without_commit = doc.tick_motion_and_flush(f64::from(frame) * 62.5);
                    assert_eq!(without_commit, !with_layout, "{what}");

                    let id = view(mover);
                    let moves = doc.host.calls.iter().filter_map(|call| match call {
                        HostCall::SetTransform { view, transform, .. } if *view == id => Some(transform.ty),
                        _ => None,
                    });
                    let moves = moves.collect::<Vec<_>>();
                    assert_eq!(moves.len(), 1, "{what}: {moves:?}");
                    assert!((moves[0] - frame as f32 * 0.65625).abs() < 1e-3, "{what}: {moves:?}");
                    assert_eq!(sent(&doc, node), (0, 0, 0), "{what}");
                    assert_eq!(baselines(&doc, node), before, "{what}");
                }
            }
        }
    }
}

/// A commit without a layout reuses the frame of every node, so no text has another origin in it. That is why the
/// pieces are placed again after a layout only. Each commit here visits the text too, through a new handler alone.
#[test]
fn a_text_has_a_new_origin_only_after_a_layout_and_its_pieces_follow() {
    unsafe fn scene(kind: Kind) -> (Box<MockDoc>, [*mut Node; 3]) {
        let mut doc = document();
        let root = doc.root;
        let above = add(&mut doc, root, Tag::View, "height: 112px");
        let parent = add(&mut doc, root, Tag::View, "position: relative; top: 0; width: 400px");
        let node = two_lines(&mut doc, parent, kind, "line-height: 18px");
        (doc, [above, parent, node])
    }
    // (0: the view above, 1: the parent, what it gets, whether that moves the text)
    let cases = [
        (0, StyleKey::Height, 112.4, true),
        (1, StyleKey::Top, 3.3, true),
        (1, StyleKey::MarginTop, 3.3, true),
        (1, StyleKey::PaddingTop, 3.3, true),
        (1, StyleKey::TranslateY, 3.3, false),
        (1, StyleKey::Opacity, 0.5, false),
        (1, StyleKey::ZIndex, 2., false),
        (1, StyleKey::BackgroundColor, f64::from(0xff00_ff00u32), false),
    ];
    for kind in KINDS {
        let mut without_layout = 0;
        for (target, key, value, moves) in cases {
            unsafe {
                let what = format!("{kind:?}, {key:?} {value} on {target}");
                let (mut doc, nodes) = scene(kind);
                commit(&mut doc);
                let node = nodes[2];
                let (before, runs) = (baselines(&doc, node), doc.layout_runs);
                doc.host.calls.clear();
                doc.set_style(nodes[target], key, value, UNIT_POINT);
                doc.set_handlers(node, HANDLER_CHANGE);
                commit(&mut doc);

                let id = view(node);
                let visited = |c: &HostCall| matches!(c, HostCall::SetHandlers { view, .. } if *view == id);
                assert!(doc.host.calls.iter().any(visited), "{what}: the text was not visited");
                let after = baselines(&doc, node);
                assert_eq!(after != before, moves, "{what}: {after:?} from {before:?}");
                if doc.layout_runs == runs {
                    without_layout += 1;
                    assert!(!moves, "{what}: moved without a layout");
                    assert_eq!(sent(&doc, node), (0, 0, 0), "{what}");
                }

                let (mut fresh, same) = scene(kind);
                fresh.set_style(same[target], key, value, UNIT_POINT);
                commit(&mut fresh);
                for (now, want) in after.iter().zip(baselines(&fresh, same[2])) {
                    assert!((now - want).abs() < 1e-2, "{what}: {after:?}, a new document has {want}");
                }
            }
        }
        assert!(without_layout >= 3, "{kind:?}: only {without_layout} commits had no layout");
    }
}
