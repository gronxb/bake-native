//! `html` and a `body` or `#root` with an `overflow` of its own scroll one by one in a browser, and each moves only what it
//! places. A host has one scroll view for all, so what the one that scrolls does not place is held in the window. All places are of
//! Chromium 159.0.8154.6 in a window of 280 x 160, with each scrolled by the same way.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::events::bounding_client_rect;
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const WINDOW: (f32, f32) = (280., 160.);
/// `body` scrolls, unless what is in it ends in it.
const BODY: &str = "html { overflow: auto } body { overflow: auto; height: 100px }";
const ROOT: &str = "html, body, #root { height: 100% } #root { overflow: auto }";

enum Step {
    Css(&'static str),
    Style(usize, &'static str),
    Add(&'static str),
    /// Scrolls the page to here. Then the boxes are at these places.
    Scroll((f32, f32), &'static [(f32, f32)]),
    /// Where the boxes are without a scroll.
    At(&'static [(f32, f32)]),
}
use Step::*;

struct Page {
    doc: Box<MockDoc>,
    nodes: Vec<*mut Node>,
}

impl Page {
    unsafe fn new(css: &str, kids: &[&str]) -> Self {
        let mut doc = mock_doc();
        doc.load_stylesheet(&format!("body {{ margin: 0 }} {css}"));
        let mut page = Self { doc, nodes: vec![] };
        kids.iter().for_each(|kid| page.add(kid));
        page.doc.commit(WINDOW.0, WINDOW.1);
        page
    }

    unsafe fn add(&mut self, kid: &str) {
        let mut parent = self.doc.root;
        for style in kid.split(" > ") {
            let node = self.doc.create_node(Tag::View);
            self.doc.set_attr(node, "style", Some(style));
            self.doc.insert_node(parent, node, null_mut());
            self.nodes.push(node);
            parent = node;
        }
    }

    unsafe fn places(&self) -> Vec<(f32, f32)> {
        self.nodes.iter().map(|&node| bounding_client_rect(node)).map(|at| (at.x, at.y)).collect()
    }

    /// Where the host draws the child of the page `node`: its frame in the content, with what its constraint adds at the
    /// offset of the scroll view.
    unsafe fn drawn(&self, node: *mut Node) -> (f32, f32) {
        let view = &self.doc.host.views[&MockViewId((*node).view as usize)];
        let (x, y) = ((*self.doc.root).scroll_x, (*self.doc.root).scroll_y);
        let frame = view.frame.unwrap_or_default();
        let held = view.sticky.map_or((0., 0.), |sticky| sticky.offset_for_scroll(x, y, WINDOW.0, WINDOW.1));
        let moved = view.transform.map_or((0., 0.), |(at, ..)| (at.tx, at.ty));
        (frame.x + held.0 + moved.0 - x, frame.y + held.1 + moved.1 - y)
    }

    unsafe fn sticky_calls(&self) -> usize {
        self.doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetSticky { .. })).count()
    }

    /// The boxes are at `want`: for a rect, for a finger, and for the host, whose views a screen reader asks.
    unsafe fn check(&self, name: &str, want: &[(f32, f32)]) {
        assert_eq!(self.places(), want, "{name}");
        for (i, (&node, &(x, y))) in self.nodes.iter().zip(want).enumerate() {
            if (*node).parent == self.doc.root {
                assert_eq!(self.drawn(node), (x, y), "{name}: where the host draws box {i}");
            }
        }
        // The last box lies over the others.
        let (&last, &(x, y)) = (self.nodes.last().unwrap(), want.last().unwrap());
        if (0. ..WINDOW.0 - 1.).contains(&x) && (0. ..WINDOW.1 - 1.).contains(&y) {
            assert_eq!(self.doc.hit_test(x + 1., y + 1.), last, "{name}: what a finger finds at the last box");
        }
    }
}

#[test]
fn a_box_stays_in_the_window_while_another_scrolls_than_places_it() {
    const TALL: &str = "width: 50px; height: 400px; flex-shrink: 0";
    const LOW: &str = "width: 50px; height: 20px; flex-shrink: 0";
    const SMALL: &str = "width: 50px; height: 30px; flex-shrink: 0";
    const DOWN: &str = "width: 50px; height: 30px; flex-shrink: 0; transform: translateY(300px)";
    const PLACED: &str = "position: absolute; top: 20px; left: 0; width: 50px; height: 30px";
    const PLACED_DOWN: &str = "position: absolute; top: 20px; left: 0; width: 50px; height: 30px; transform: translateY(300px)";
    const SECOND: &str = "position: absolute; top: 60px; left: 0; width: 50px; height: 30px";
    const FAR_DOWN: &str = "position: absolute; top: 500px; left: 0; width: 50px; height: 30px";
    const ON_WINDOW: &str = "position: fixed; top: 20px; left: 0; width: 50px; height: 30px";
    const WINDOW_BODY: &str = "html { overflow: auto; position: fixed; width: 100% } body { overflow: auto; height: 100px; position: relative }";
    const RTL: &str = "html { overflow: auto; direction: rtl } body { overflow: auto; height: 100px }";
    const TO: (f32, f32) = (40., 40.);
    const DOWN_TO: (f32, f32) = (0., 40.);
    let cases: Vec<Case> = vec![
        // One axis each: `body` scrolls down and `html` sideways, or the other way round.
        ("body down", BODY, &[TALL, "position: absolute; top: 20px; left: 600px; width: 50px; height: 30px", "position: fixed; top: 5px; left: 6px; width: 10px; height: 10px"],
            vec![Scroll(TO, &[(-40., -40.), (560., 20.), (6., 5.)])]),
        ("body sideways", BODY, &["width: 600px; height: 30px; flex-shrink: 0", "position: absolute; top: 500px; left: 20px; width: 50px; height: 30px"],
            vec![Scroll(TO, &[(-40., -40.), (20., 460.)])]),
        ("body down, from the right", RTL, &[TALL, "position: absolute; top: 20px; right: 600px; width: 50px; height: 30px"],
            vec![Scroll((-40., 40.), &[(270., -40.), (-330., 20.)])]),
        ("body sideways, from the right", RTL, &["width: 600px; height: 30px; flex-shrink: 0", "position: absolute; top: 20px; right: 20px; width: 50px; height: 30px"],
            vec![Scroll((-40., 40.), &[(-280., 0.), (210., 20.)])]),
        ("a fixed html around body", "html { overflow: auto; position: fixed; width: 100% } body { overflow: auto; height: 100px }", &[TALL, "position: absolute; top: 20px; left: 10px; width: 50px; height: 30px"],
            vec![Scroll(TO, &[(0., -40.), (10., 20.)])]),
        // The one that scrolls changes, with a layout and by a transform or a filter alone.
        ("body, html, body", BODY, &[TALL, PLACED, SECOND], vec![
            Scroll(DOWN_TO, &[(0., -40.), (0., 20.), (0., 60.)]),
            Style(0, LOW), Style(2, FAR_DOWN),
            Scroll(DOWN_TO, &[(0., -40.), (0., -20.), (0., 460.)]),
            Style(0, TALL), Style(2, SECOND),
            Scroll(DOWN_TO, &[(0., -40.), (0., 20.), (0., 60.)]),
        ]),
        ("nobody, body, nobody", WINDOW_BODY, &[SMALL, SMALL, ON_WINDOW], vec![
            Scroll(DOWN_TO, &[(0., 0.), (0., 30.), (0., 20.)]),
            Style(1, DOWN),
            Scroll(DOWN_TO, &[(0., -40.), (0., 290.), (0., 20.)]),
            Style(1, SMALL),
            Scroll(DOWN_TO, &[(0., 0.), (0., 30.), (0., 20.)]),
        ]),
        ("body, html, body by a transform", BODY, &[SMALL, PLACED, DOWN], vec![
            Scroll(DOWN_TO, &[(0., -40.), (0., 20.), (0., 290.)]),
            Style(2, SMALL), Style(1, PLACED_DOWN),
            Scroll(DOWN_TO, &[(0., -40.), (0., 280.), (0., -10.)]),
            Style(1, PLACED), Style(2, DOWN),
            Scroll(DOWN_TO, &[(0., -40.), (0., 20.), (0., 290.)]),
        ]),
        ("a filter on body", BODY, &[TALL, ON_WINDOW, PLACED], vec![
            Scroll(DOWN_TO, &[(0., -40.), (0., 20.), (0., 20.)]),
            Css("body { margin: 0 } html { overflow: auto } body { overflow: auto; height: 100px; filter: blur(1px) }"),
            Scroll(DOWN_TO, &[(0., -40.), (0., -20.), (0., -20.)]),
            Css("body { margin: 0 } html { overflow: auto } body { overflow: auto; height: 100px }"),
            Scroll(DOWN_TO, &[(0., -40.), (0., 20.), (0., 20.)]),
        ]),
        // A sticky box has its own rule in a box that moves, and nothing to do in one that is held.
        ("sticky in a held box", BODY, &[TALL, "position: absolute; top: 0; left: 0; width: 50px; height: 100px > height: 20px; flex-shrink: 0 > position: sticky; top: 30px; width: 20px; height: 10px; flex-shrink: 0"],
            vec![Scroll(DOWN_TO, &[(0., -40.), (0., 0.), (0., 0.), (0., 10.)])]),
        ("sticky in body", BODY, &[LOW, "width: 50px; height: 400px; flex-shrink: 0 > position: sticky; top: 10px; width: 20px; height: 10px; flex-shrink: 0", "position: absolute; top: 0; left: 0; width: 50px; height: 30px"],
            vec![Scroll(DOWN_TO, &[(0., -40.), (0., -20.), (0., 10.), (0., 0.)])]),
        // `#root` scrolls, cuts and scrolls again while the page is open.
        ("#root, nobody, #root", ROOT, &[TALL, PLACED, ON_WINDOW], vec![
            Scroll(DOWN_TO, &[(0., -40.), (0., 20.), (0., 20.)]),
            Css("html, body, #root { height: 100% } body { margin: 0 } #root { overflow: hidden }"),
            Scroll(DOWN_TO, &[(0., 0.), (0., 20.), (0., 20.)]),
            Css("html, body, #root { height: 100% } body { margin: 0 } #root { overflow: auto }"),
            Scroll(DOWN_TO, &[(0., -40.), (0., 20.), (0., 20.)]),
            Style(1, FAR_DOWN),
            Scroll(DOWN_TO, &[(0., -40.), (0., 460.), (0., 20.)]),
        ]),
        ("made while the page is scrolled", BODY, &[TALL], vec![
            Scroll(DOWN_TO, &[(0., -40.)]),
            Add("position: absolute; top: 20px; left: 10px; width: 50px; height: 30px"),
            At(&[(0., -40.), (10., 20.)]),
            Scroll((0., 70.), &[(0., -70.), (10., 20.)]),
        ]),
    ];
    walk(cases);
}

type Case<'a> = (&'a str, &'a str, &'a [&'a str], Vec<Step>);

fn walk(cases: Vec<Case>) {
    for (name, css, kids, steps) in cases {
        unsafe {
            let mut page = Page::new(css, kids);
            for (i, step) in steps.into_iter().enumerate() {
                let root = page.doc.root;
                match step {
                    Css(css) => page.doc.replace_stylesheet(css),
                    Style(i, style) => page.doc.set_attr(page.nodes[i], "style", Some(style)),
                    Add(kid) => page.add(kid),
                    Scroll((x, y), want) => {
                        page.doc.commit(WINDOW.0, WINDOW.1);
                        let before = page.sticky_calls();
                        page.doc.scroll_to(root, 0., 0., false);
                        page.doc.scroll_to(root, x, y, false);
                        page.check(&format!("{name}, step {i}"), want);
                        assert_eq!(page.sticky_calls(), before, "{name}: a scroll tells the host nothing of the boxes");
                    }
                    At(want) => {
                        page.doc.commit(WINDOW.0, WINDOW.1);
                        page.check(&format!("{name}, step {i}"), want);
                    }
                }
            }
        }
    }
}

/// A sticky child of a `#root` that scrolls stays in all that scrolls, not only in the box of `#root`.
#[test]
fn a_sticky_child_of_a_root_that_scrolls_stays_to_the_end() {
    walk(vec![
        ("a header in #root", ROOT, &["position: sticky; top: 0; width: 50px; height: 30px; flex-shrink: 0", "width: 50px; height: 500px; flex-shrink: 0"],
            vec![Scroll((0., 300.), &[(0., 0.), (0., -270.)])]),
        ("a footer in #root", ROOT, &["width: 50px; height: 500px; flex-shrink: 0", "position: sticky; bottom: 0; width: 50px; height: 30px; flex-shrink: 0"],
            vec![Scroll((0., 300.), &[(0., -300.), (0., 130.)])]),
        ("a column in #root", ROOT, &["position: sticky; left: 0; width: 50px; height: 30px; flex-shrink: 0", "width: 600px; height: 50px; flex-shrink: 0"],
            vec![Scroll((300., 0.), &[(0., 0.), (-300., 30.)])]),
        ("a column in #root, from the right", "html, body, #root { height: 100% } html { direction: rtl } #root { overflow: auto }",
            &["position: sticky; right: 0; width: 50px; height: 30px; flex-shrink: 0", "width: 600px; height: 50px; flex-shrink: 0"],
            vec![Scroll((-300., 0.), &[(230., 0.), (-20., 30.)])]),
        ("a header in a #root that does not scroll", "html, body, #root { height: 100% }", &["position: sticky; top: 0; width: 50px; height: 30px; flex-shrink: 0", "width: 50px; height: 500px; flex-shrink: 0"],
            vec![Scroll((0., 300.), &[(0., -170.), (0., -270.)])]),
    ]);
}

/// The host hears of a hold when it begins and when it ends, and never on a page where only the window scrolls.
#[test]
fn a_host_hears_of_a_hold_only_when_it_changes() {
    const PLACED: &str = "position: absolute; top: 20px; left: 0; width: 50px; height: 30px";
    for (css, height, calls) in [(BODY, 400, [1, 0, 1]), (BODY, 50, [0, 0, 0]), ("html { overflow: auto }", 400, [0, 0, 0])] {
        unsafe {
            let tall = format!("width: 50px; height: {height}px; flex-shrink: 0");
            let mut page = Page::new(css, &[&tall, PLACED]);
            let mut before = 0;
            let got = [&tall, "width: 60px; height: 420px; flex-shrink: 0", "width: 50px; height: 20px; flex-shrink: 0"].map(|style| {
                if height == 400 || style == tall {
                    page.doc.set_attr(page.nodes[0], "style", Some(style));
                }
                page.doc.commit(WINDOW.0, WINDOW.1);
                let now = page.sticky_calls();
                now - std::mem::replace(&mut before, now)
            });
            assert_eq!(got, calls, "{css} {height}");
        }
    }
}

/// How far `body` scrolls below margins of the last boxes in it, which are one with its own and can be negative. `html` does
/// not scroll in any of these.
#[test]
fn a_body_scrolls_to_the_margin_below_its_last_box() {
    const LINE: &str = "height: 50px; flex-shrink: 0; margin-bottom: 40px";
    let cases: [(&str, &[&str], f32); 14] = [
        ("#root { margin: 10px 0 }", &["position: absolute; width: 10px; height: 5px"], 0.),
        ("#root { margin: 10px 0 }", &["display: contents > position: absolute; width: 10px; height: 5px"], 0.),
        ("#root { margin: 10px 0 30px }", &[LINE, "height: 0; margin-bottom: 10px"], 110.),
        ("", &[LINE, "height: 0; margin-top: 60px; margin-bottom: 10px"], 100.),
        ("", &[LINE, "height: 0; margin-top: -15px; margin-bottom: 10px"], 65.),
        ("#root { margin: 20px 0 }", &["height: 0; margin-top: 60px; margin-bottom: 70px"], 110.),
        ("#root { display: contents }", &[LINE, "height: 0; margin-bottom: 10px"], 80.),
        ("#root { display: contents }", &[LINE, "height: 0; margin-top: 60px; margin-bottom: 70px"], 160.),
        ("#root { display: contents }", &[LINE, "height: 0; margin-bottom: 70px", "height: 0; margin-bottom: -30px"], 140.),
        ("#root { margin-bottom: 30px; min-height: 10px }", &[LINE], 70.),
        ("#root { margin-bottom: 30px; min-height: 90px }", &[LINE], 100.),
        ("#root { margin-bottom: 50px }", &["height: 30px; margin-bottom: -20px"], 40.),
        ("#root { margin-bottom: 50px }", &["height: 30px; margin-bottom: 70px"], 80.),
        ("body { display: flex; flex-direction: column } #root { margin-bottom: 50px; flex-shrink: 0 }", &["height: 30px; margin-bottom: 70px"], 130.),
    ];
    let wrong: Vec<String> = cases.into_iter().filter_map(|(css, kids, down)| unsafe {
        let page = Page::new(&format!("html {{ overflow: auto }} body {{ overflow: auto; height: 20px }} #root {{ display: block }} {css}"), kids);
        let got = (page.doc.page_extent().height - WINDOW.1).max(0.);
        (got != down).then(|| format!("{css} {kids:?}: {got}, not {down}"))
    }).collect();
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// What lies above or before the inner edge of a `body` that scrolls by itself is not there to scroll to, also in the other
/// axis and under its border. `html { overflow: clip }` changes nothing of that. Chromium moves the same at each scale.
#[test]
fn a_body_does_not_scroll_to_what_ends_before_its_inner_edge() {
    const LEFT: &str = "html { direction: rtl; overflow-x: clip } #root { position: absolute; left: 22px }";
    const RIGHT: &str = "html { overflow-x: clip } #root { position: absolute; right: 22px }";
    let cases = [
        (LEFT, "bottom: 63px; left: -54px", 0.),
        (RIGHT, "bottom: 63px; right: -54px", 0.),
        (LEFT, "top: 3px; left: -54px", 32.),
        (RIGHT, "top: 3px; right: -54px", 32.),
        // It ends under the upper border, and below it.
        (RIGHT, "top: -18px; right: -54px", 0.),
        (RIGHT, "top: -12px; right: -54px", 32.),
    ];
    for scale in [1., 2., 2.625, 3.] {
        for (css, at, way) in cases {
            unsafe {
                let body = "body { overflow: auto; position: relative; height: 100px; border: 5px solid }";
                let mut page = Page::new(&format!("{body} {css}"), &[&format!("position: absolute; width: 84px; height: 16px; {at}")]);
                page.doc.set_environment(false, scale, false, "en");
                page.doc.commit(WINDOW.0, WINDOW.1);
                let extent = page.doc.page_extent();
                assert!((extent.width - WINDOW.0 - way).abs() < 0.5 && extent.height <= WINDOW.1, "{css} {at} at {scale}: {extent:?}, not {way}");
            }
        }
    }
}

/// An animation that runs from the first layout, in a box of its own: at the end the page is as a new one with that transform.
#[test]
fn an_animation_from_the_first_layout_leaves_the_page_as_a_new_one() {
    const KEYS: &str = "@keyframes down { from, to { transform: translateY(300px) } } @keyframes late { to { transform: translateY(300px) } }";
    for (animation, ticks) in [("down 100ms forwards", 3), ("late 100ms forwards", 3), ("late 100ms forwards", 1)] {
        unsafe {
            let inner = |style: &str| format!("width: 50px; height: 50px; flex-shrink: 0 > width: 50px; height: 40px; flex-shrink: 0; {style}");
            let mut page = Page::new(KEYS, &[&inner(&format!("animation: {animation}"))]);
            page.doc.tick_motion_and_flush(0.);
            (1..=ticks).for_each(|i| drop(page.doc.tick_motion_and_flush(150. * f64::from(i))));
            let new = Page::new("", &[&inner("transform: translateY(300px)")]);
            let down = |page: &Page| (page.doc.page_extent().height, page.doc.host.page_heights.last().copied());
            assert_eq!(new.doc.page_extent().height, 340.);
            assert_eq!(down(&page), down(&new), "{animation}, {ticks}");
        }
    }
}

/// In a page that starts at its right end the first frame of an animation comes with the first layout, after the page has
/// asked for its start. At the end of the animation, and with a percentage at once, the page is as a new one.
#[test]
fn a_page_from_the_right_starts_where_an_animation_has_left_its_boxes() {
    const KEYS: &str = "@keyframes left { from, to { transform: translateX(-300px) } } @keyframes home { from, to { transform: translateX(0) } }";
    for (style, way) in [
        ("animation: left 100ms forwards", 300.),
        ("animation: left 100ms", 0.),
        ("transform: translateX(-200px); animation: home 100ms forwards", 0.),
        ("transform: translateX(-200px); animation: home 100ms", 200.),
        ("transform: translateX(-50%)", 140.),
    ] {
        unsafe {
            let mut page = Page::new(&format!("html {{ direction: rtl }} {KEYS}"), &[&format!("height: 90px; flex-shrink: 0; {style}")]);
            for now in [0., 50., 110.] {
                page.doc.tick_motion_and_flush(now);
            }
            assert_eq!(page.doc.page_extent().width - WINDOW.0, way, "{style}");
            let root = page.doc.root;
            page.doc.scroll_to(root, -9999., 0., false);
            let at = page.doc.scroll_from_start(root, ((*root).scroll_x, (*root).scroll_y));
            assert_eq!(at.0.abs(), way, "{style}");
        }
    }
}

/// A box holds the fixed boxes in it as long as it has an animation of `transform`, as in Chromium: in the delay
/// and from the first layout on. One that is over holds them no longer.
#[test]
fn an_animation_of_a_transform_holds_the_fixed_boxes_in_its_box() {
    const KEYS: &str = "@keyframes stay { from, to { transform: translateX(0) } } @keyframes fade { to { opacity: 0.5 } }";
    for (animation, held, held_after) in [
        ("none", false, false),
        ("stay 100ms", true, false),
        ("stay 100ms forwards", true, true),
        ("stay 100ms 50ms", true, false),
        ("fade 100ms", false, false),
    ] {
        unsafe {
            let outer = format!("height: 30px; flex-shrink: 0; animation: {animation} > position: fixed; top: 0; left: 0; width: 9px; height: 9px");
            let mut page = Page::new(KEYS, &["height: 70px; flex-shrink: 0", &outer]);
            let fixed = *page.nodes.last().unwrap();
            let y = |held| if held { 70. } else { 0. };
            assert_eq!(bounding_client_rect(fixed).y, y(held), "{animation}, at first");
            page.doc.tick_motion_and_flush(0.);
            page.doc.tick_motion_and_flush(60.);
            assert_eq!(bounding_client_rect(fixed).y, y(held), "{animation}, in the middle");
            page.doc.tick_motion_and_flush(200.);
            assert_eq!(bounding_client_rect(fixed).y, y(held_after), "{animation}, at the end");
        }
    }
}

/// A transition to `transform: none` holds the fixed boxes in its box until it is over, as in Chromium.
#[test]
fn a_transition_to_no_transform_lets_the_fixed_boxes_go_at_its_end() {
    unsafe {
        let outer = "height: 30px; flex-shrink: 0; transition: transform 100ms linear; transform: ";
        let mut page = Page::new("", &["height: 70px; flex-shrink: 0", &format!("{outer}translateX(10px) > position: fixed; top: 0; left: 0; width: 9px; height: 9px")]);
        let fixed = *page.nodes.last().unwrap();
        assert_eq!(bounding_client_rect(fixed).y, 70., "at first");
        page.doc.set_attr((*fixed).parent, "style", Some(&format!("{outer}none")));
        page.doc.commit(WINDOW.0, WINDOW.1);
        for (now, y) in [(0., 70.), (60., 70.), (200., 0.)] {
            page.doc.tick_motion_and_flush(now);
            assert_eq!(bounding_client_rect(fixed).y, y, "after {now} ms");
        }
    }
}

/// An animation that is taken away changes back with a transition, and at the end of that the fixed boxes go too.
#[test]
fn an_animation_that_is_taken_away_lets_the_fixed_boxes_go_after_the_transition() {
    for (keys, hovered) in [("translateX(0)", 0), ("translateX(9px)", 0), ("translateY(100%)", 0), ("scale(2)", 0), ("scale(2)", 1)] {
        unsafe {
            let css = format!("@keyframes a {{ from, to {{ transform: {keys} }} }} .s:hover {{ animation: a 100ms ease forwards }}");
            let outer = "height: 30px; flex-shrink: 0; transition: transform 100ms linear > position: fixed; top: 0; left: 0; width: 9px; height: 9px";
            let mut page = Page::new(&css, &["height: 70px; flex-shrink: 0", outer]);
            let (around, fixed) = (page.nodes[1], page.nodes[2]);
            page.doc.set_class_list(around, "s");
            page.doc.commit(WINDOW.0, WINDOW.1);
            let mut now = 0.;
            let mut settle = |page: &mut Page, over: *mut Node| {
                page.doc.input.set_hover(over);
                page.doc.commit(WINDOW.0, WINDOW.1);
                for way in [0., 0., 50., 50., 100., 100.] {
                    now += way;
                    page.doc.tick_motion_and_flush(now);
                }
            };
            settle(&mut page, [around, fixed][hovered]);
            assert_ne!(bounding_client_rect(fixed).y, 0., "SETUP: {keys} holds it");
            settle(&mut page, null_mut());
            let c = &(*around).computed;
            assert_eq!(bounding_client_rect(fixed).y, 0., "{keys}, {hovered}: {:?} {} {}", c.transform, c.has_transform, c.animates_transform);
        }
    }
}

/// A sticky box in a page whose `html`, `body` or `#root` is fixed stands where its edges put it, as in Chromium, also after the
/// page scrolled.
#[test]
fn a_sticky_box_in_a_fixed_page_stands_where_its_edges_put_it() {
    for (css, way) in [
        ("body { position: fixed; width: 100% }", 0.),
        ("html { position: fixed; width: 100% }", 0.),
        ("html { overflow: auto } body { overflow: clip; position: fixed; width: 100%; height: 100% }", 0.),
        ("#root { position: fixed; width: 100%; top: -17px }", 0.),
        ("html { transform: translateX(0) } body { position: fixed; width: 100% }", 40.),
        ("", 40.),
    ] {
        for (edge, y) in [("top: 10px", 10.), ("bottom: 0", 140.)] {
            unsafe {
                let sticky = format!("position: sticky; {edge}; height: 20px; flex-shrink: 0");
                let tall = "height: 300px; flex-shrink: 0";
                let kids = if y > 100. { vec![tall, &sticky, tall] } else { vec![&sticky, tall] };
                let mut page = Page::new(css, &kids);
                let (root, node) = (page.doc.root, page.nodes[kids.len() - 2]);
                assert_eq!((bounding_client_rect(node).y, page.drawn(node).1), (y, y), "{css}, {edge}, at first");
                let offset = page.doc.offset_box(node).offset.y;
                page.doc.scroll_to(root, 0., 40., false);
                assert_eq!((*root).scroll_y, way, "{css}, {edge}");
                assert_eq!((bounding_client_rect(node).y, page.drawn(node).1), (y, y), "{css}, {edge}, after a scroll");
                if way == 0. {
                    assert_eq!(page.doc.offset_box(node).offset.y, offset, "{css}, {edge}");
                }
            }
        }
    }
}

/// An absolute box lies in a scroller that does not place it. The page holds both, so the box stays where it is, also after
/// the scroller has scrolled, and in a page from right to left.
#[test]
fn a_held_box_in_a_scroller_that_does_not_place_it_stays_when_the_scroller_scrolls() {
    for (css, x, scrolled) in [
        ("html { position: fixed; width: 100% }", 3., 94.),
        ("html { position: fixed; width: 100%; direction: rtl }", 3., 94.),
        ("html { position: fixed; width: 0; direction: rtl }", 283., 94.),
        ("body { position: fixed; width: 100% }", 3., 94.),
        (BODY, 3., 94.),
        ("html { overflow: auto } body { overflow: auto; height: 100px; position: relative }", 3., 54.),
        ("", 3., 54.),
    ] {
        unsafe {
            let scroller = "height: 60px; flex-shrink: 0; overflow: auto";
            let mut page = Page::new(css, &[&format!("{scroller} > width: 20px; height: 300px; flex-shrink: 0"), "height: 300px; flex-shrink: 0"]);
            let (root, scroller, node) = (page.doc.root, page.nodes[0], page.doc.create_node(Tag::View));
            page.doc.set_attr(node, "style", Some("position: absolute; top: 94px; left: 3px; width: 24px; height: 20px"));
            page.doc.insert_node(scroller, node, null_mut());
            page.doc.commit(WINDOW.0, WINDOW.1);
            let at = || (bounding_client_rect(node).x, bounding_client_rect(node).y);
            assert_eq!(at(), (x, 94.), "{css}, at first");
            page.doc.scroll_to(scroller, 0., 30., false);
            assert_eq!((*scroller).scroll_y, 30., "SETUP: {css}");
            assert_eq!(at(), (x, 94.), "{css}, after the scroller scrolled");
            page.doc.scroll_to(root, 0., 40., false);
            assert_eq!(at(), (x, scrolled), "{css}, after the page scrolled");
        }
    }
}
