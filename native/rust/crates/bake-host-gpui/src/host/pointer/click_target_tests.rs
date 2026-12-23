//! Where a mouse click goes (UI Events, `click`): the nearest common ancestor of the pressed and
//! the released node, at any distance. Each case names what Chromium 159 and WebKit 27.2 do with
//! the same steps (#820).
use bake_core::node::Node;
use bake_core::press::Press;
use bake_core::style_keys::{HANDLER_POINTER, HANDLER_PRESS};
use bake_core::tags::Tag;

use crate::element::release_primary;
use crate::host::BakeDesktopHost;

type Point = (f32, f32);

// `left` holds two lines of text and has room below them; `right` is its neighbour in `row`.
const FIRST: Point = (40.0, 15.0);
const SECOND: Point = (40.0, 45.0);
const LEFT: Point = (40.0, 70.0);
const RIGHT: Point = (200.0, 40.0);
const EMPTY: Point = (40.0, 300.0);

/// Boot `body`, a script that builds a page with `add(parent, name, class, handlers)`. A `press`
/// or `pressoutside` the page hears is logged as `<type>@<name>`.
fn boot(css: &str, body: &str) -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet(&format!("body {{ margin: 0 }} {css}"));
    let js = format!(
        r#"
        var root = __bn.root(), names = {{}};
        var VIEW = {view}, MODAL = {modal}, INPUT = {input}, PRESS = {press};
        function add(parent, name, cls, handlers, tag) {{
            var n = __bn.create(tag === undefined ? VIEW : tag);
            __bn.className(n, cls);
            if (handlers) __bn.handlers(n, handlers);
            __bn.insert(parent, n, null);
            names[__bn.key(n)] = name;
            return n;
        }}
        globalThis.__bnDispatch = function(key, type) {{
            if (type === "press" || type === "pressoutside") console.log("ev=" + type + "@" + names[key]);
            if (type === "pointerdown" && globalThis.onDown) onDown(names[key]);
            return 1;
        }};
        {body}
        __bn.commit();
        "#,
        view = Tag::View as u32,
        modal = Tag::Modal as u32,
        input = Tag::TextInput as u32,
        press = HANDLER_POINTER | HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "click_target.js").expect("eval");
    host.build_scene(320.0, 480.0, 1.0);
    host
}

const ROW_CSS: &str = ".row { flex-direction: row; width: 320px; height: 80px } \
     .button { width: 150px; height: 80px } .line { width: 150px; height: 30px }";

fn row() -> BakeDesktopHost {
    boot(
        ROW_CSS,
        r#"
        var row = add(root, "row", "row", PRESS);
        var left = add(row, "left", "button", PRESS);
        add(left, "first", "line", 0);
        add(left, "second", "line", 0);
        add(row, "right", "button", PRESS);
        "#,
    )
}

fn events(host: &BakeDesktopHost) -> Vec<String> {
    host.logs().iter().filter_map(|(_, m)| m.strip_prefix("ev=")).map(str::to_owned).collect()
}

/// The node reached from the root by child places.
fn at(host: &BakeDesktopHost, path: &[usize]) -> *mut Node {
    path.iter().fold(host.doc.root, |node, &i| unsafe { (&(*node).children)[i] })
}

fn down(host: &mut BakeDesktopHost, at: Point) {
    host.handle_pointer_move(at.0, at.1, false);
    host.handle_pointer_down(at.0, at.1);
}

fn drag(host: &mut BakeDesktopHost, to: Point) {
    host.handle_pointer_move(to.0, to.1, true);
}

/// The release and the click, as the window sends them.
fn up(host: &mut BakeDesktopHost, at: Point) {
    host.handle_pointer_up(at.0, at.1);
    host.handle_click(at.0, at.1);
}

/// Press at the first point, move through the others, and release at the last.
fn press(host: &mut BakeDesktopHost, path: &[Point]) -> Vec<String> {
    let before = events(host).len();
    down(host, path[0]);
    for &p in &path[1..] {
        drag(host, p);
    }
    up(host, path[path.len() - 1]);
    events(host).split_off(before)
}

#[test]
fn a_click_inside_one_button_is_that_buttons_at_any_distance() {
    let mut host = row();
    for path in [
        &[FIRST][..],
        &[LEFT, (43.0, 70.0)],
        &[LEFT, (50.0, 70.0)],
        &[LEFT, (70.0, 70.0)],
        &[FIRST, SECOND],
        &[FIRST, LEFT],
        &[LEFT, FIRST],
        &[LEFT, EMPTY, LEFT],
        &[LEFT, RIGHT, LEFT],
    ] {
        assert_eq!(press(&mut host, path), ["press@left"], "{path:?}");
    }
}

#[test]
fn a_release_on_another_button_clicks_their_common_ancestor_only() {
    let mut host = row();
    assert_eq!(press(&mut host, &[(148.0, 40.0), (152.0, 40.0)]), ["press@row"], "4 px");
    assert_eq!(press(&mut host, &[LEFT, RIGHT]), ["press@row"]);
    assert_eq!(press(&mut host, &[RIGHT, FIRST]), ["press@row"]);
}

#[test]
fn a_press_or_a_release_outside_every_node_clicks_nothing() {
    let mut host = row();
    for path in [[LEFT, EMPTY], [EMPTY, LEFT], [LEFT, (-40.0, 15.0)]] {
        assert_eq!(press(&mut host, &path), [""; 0], "{path:?}");
    }
}

#[test]
fn a_press_whose_node_left_its_place_clicks_nothing() {
    // The pressed text is removed and the button stays; the button is removed; the button moves
    // among its siblings and is under the release again.
    for case in ["text removed", "button removed", "button moved"] {
        let mut host = row();
        let (row, left, first) = (at(&host, &[0]), at(&host, &[0, 0]), at(&host, &[0, 0, 0]));
        down(&mut host, FIRST);
        unsafe {
            match case {
                "text removed" => host.doc.remove_node(left, first),
                "button removed" => host.doc.remove_node(row, left),
                _ => host.doc.insert_node(row, left, at(&host, &[0, 1])),
            }
        }
        host.commit_current();
        up(&mut host, FIRST);
        assert_eq!(events(&host), [""; 0], "{case}");
        assert_eq!(press(&mut host, &[(10.0, 70.0)]).len(), 1, "{case}: the next click works");
    }
}

#[test]
fn a_neighbour_that_moves_under_a_still_pointer_is_not_clicked() {
    let mut host = row();
    let (row, left, right) = (at(&host, &[0]), at(&host, &[0, 0]), at(&host, &[0, 1]));
    down(&mut host, LEFT);
    unsafe { host.doc.insert_node(row, right, left) };
    host.commit_current();
    up(&mut host, LEFT);
    assert_eq!(events(&host), ["press@row"]);
}

#[test]
fn another_button_during_the_press_takes_it_over() {
    // Its release ends the press. Without one, the click is between its node and the release.
    let mut host = row();
    down(&mut host, FIRST);
    host.handle_secondary_button(FIRST.0, FIRST.1, true);
    host.handle_secondary_button(FIRST.0, FIRST.1, false);
    up(&mut host, FIRST);
    assert_eq!(events(&host), [""; 0], "pressed and released during the press");

    down(&mut host, FIRST);
    host.handle_middle_button(FIRST.0, FIRST.1, true);
    host.handle_middle_button(FIRST.0, FIRST.1, false);
    up(&mut host, FIRST);
    assert_eq!(events(&host), [""; 0], "the middle button");

    down(&mut host, FIRST);
    drag(&mut host, RIGHT);
    host.handle_secondary_button(RIGHT.0, RIGHT.1, true);
    up(&mut host, RIGHT);
    host.handle_secondary_button(RIGHT.0, RIGHT.1, false);
    assert_eq!(events(&host), ["press@right"], "still held at the release");
}

#[test]
fn a_press_that_got_no_click_does_not_change_a_later_one() {
    let mut host = row();
    down(&mut host, LEFT);
    host.handle_pointer_up(EMPTY.0, EMPTY.1);
    host.handle_click(RIGHT.0, RIGHT.1);
    assert_eq!(events(&host), ["press@right"]);
}

#[test]
fn one_press_makes_one_click() {
    // `handle_click` without a press is a whole click at its point. So the window asks for a press
    // first, and this goes through what the window calls for each release.
    let mut host = row();
    let origin = std::cell::RefCell::new(Some(LEFT));
    down(&mut host, LEFT);
    release_primary(&mut host, &origin, LEFT.0, LEFT.1, false);
    assert_eq!(events(&host), ["press@left"]);
    for again in [LEFT, RIGHT] {
        release_primary(&mut host, &origin, again.0, again.1, false);
        assert_eq!(events(&host), ["press@left"], "a second release at {again:?}");
        assert_eq!(host.doc.input.press, Press::Idle);
    }
}

#[test]
fn a_secondary_button_alone_clicks_nothing_and_leaves_the_next_click_alone() {
    let mut host = row();
    host.handle_secondary_button(LEFT.0, LEFT.1, true);
    host.handle_secondary_button(LEFT.0, LEFT.1, false);
    assert_eq!(events(&host), [""; 0]);
    assert_eq!(press(&mut host, &[LEFT]), ["press@left"]);
}

fn field() -> BakeDesktopHost {
    boot(
        ".field { width: 200px; height: 40px; font-size: 16px } .below { width: 200px; height: 80px }",
        r#"
        __bn.attr(add(root, "field", "field", 0, INPUT), "value", "some words");
        add(root, "below", "below", PRESS);
        "#,
    )
}

fn selected(host: &BakeDesktopHost) -> std::ops::Range<usize> {
    host.ime_selected_text_range().expect("the field has focus").0
}

/// What the window does with a held move in a focused field.
fn drag_text(host: &mut BakeDesktopHost, to: Point) {
    drag(host, to);
    host.place_caret_at_point(to.0, to.1, true, 1);
}

#[test]
fn text_selected_by_a_drag_stays_selected_after_the_release() {
    for release in [(70.0, 20.0), (70.0, 80.0)] {
        let mut host = field();
        down(&mut host, (10.0, 20.0));
        drag_text(&mut host, (70.0, 20.0));
        let range = selected(&host);
        assert!(range.end - range.start > 2, "the drag selected {range:?}");
        drag(&mut host, release);
        up(&mut host, release);
        assert_eq!(selected(&host), range, "released at {release:?}");
        assert_eq!(events(&host), [""; 0]);
    }
}

#[test]
fn a_word_selected_by_a_double_click_stays_selected_after_the_release() {
    let mut host = field();
    press(&mut host, &[(20.0, 20.0)]);
    down(&mut host, (20.0, 20.0));
    host.place_caret_at_point(20.0, 20.0, false, 2);
    assert_eq!(selected(&host), 0..4);
    up(&mut host, (20.0, 20.0));
    assert_eq!(selected(&host), 0..4);
}

// The card is 40..280 x 40..240 and its two buttons are the row's, at its corner.
const IN_CARD: Point = (60.0, 200.0);
const BUTTON: Point = (80.0, 110.0);
const NEIGHBOUR: Point = (240.0, 80.0);
const OUTSIDE: Point = (20.0, 300.0);

/// An open `<Modal onPressOutside>` as the renderers make it: the event is the Modal's own.
fn modal() -> BakeDesktopHost {
    boot(
        &format!(
            "{ROW_CSS} bake-modal {{ position: fixed; inset: 0; margin: 0; padding: 0; width: 100vw; height: 100vh }} \
             .card {{ position: absolute; left: 40px; top: 40px; width: 240px; height: 200px }}"
        ),
        r#"
        var modal = add(root, "modal", "", 0, MODAL);
        __bn.attr(modal, "data-bake-level", "1");
        var card = add(modal, "card", "card", 0);
        var row = add(card, "row", "row", 0);
        var left = add(row, "left", "button", PRESS);
        add(left, "first", "line", 0);
        add(left, "second", "line", 0);
        add(row, "right", "button", PRESS);
        __bn.showModal(modal);
        "#,
    )
}

#[test]
fn a_click_inside_an_open_modal_needs_no_distance() {
    let mut host = modal();
    for path in [
        &[BUTTON][..],
        &[BUTTON, (90.0, 110.0)],
        &[BUTTON, (110.0, 110.0)],
        &[(80.0, 55.0), (80.0, 85.0)],
        &[BUTTON, OUTSIDE, BUTTON],
    ] {
        assert_eq!(press(&mut host, path), ["press@left"], "{path:?}");
    }
    assert_eq!(press(&mut host, &[BUTTON, NEIGHBOUR]), [""; 0], "the neighbour was not pressed");
}

#[test]
fn a_modal_hears_a_press_outside_only_when_both_ends_are_outside_and_it_is_no_drag() {
    let mut host = modal();
    assert_eq!(press(&mut host, &[OUTSIDE]), ["pressoutside@modal"]);
    assert_eq!(press(&mut host, &[OUTSIDE, (23.0, 300.0)]), ["pressoutside@modal"], "3 px");
    for path in [
        &[OUTSIDE, (20.0, 330.0)][..],
        &[OUTSIDE, (20.0, 330.0), OUTSIDE],
        &[IN_CARD, OUTSIDE],
        &[OUTSIDE, IN_CARD],
        &[(42.0, 200.0), (38.0, 200.0)],
        &[(38.0, 200.0), (42.0, 200.0)],
        &[BUTTON, OUTSIDE],
        &[OUTSIDE, BUTTON],
    ] {
        assert_eq!(press(&mut host, path), [""; 0], "{path:?}");
    }
}

// In the sheet's button, and beside the sheet.
const IN_SHEET: Point = (90.0, 196.0);
const BACKDROP: Point = (10.0, 10.0);

/// An `open` dialog without a layer of its own: the host places it as a sheet, at (60, 180).
fn sheet() -> BakeDesktopHost {
    sheet_with("")
}

fn sheet_with(script: &str) -> BakeDesktopHost {
    boot(
        "bake-modal { width: 200px; height: 120px; margin: 0; padding: 0; border: 0 } .target { width: 120px; height: 40px }",
        &format!(
            r#"
            var sheet = add(root, "sheet", "", 0, MODAL);
            __bn.attr(sheet, "open", "");
            var target = add(sheet, "target", "target", PRESS);
            {script}
            "#
        ),
    )
}

fn sheet_is_open(host: &BakeDesktopHost) -> bool {
    unsafe { crate::scene::find_open_sheet_node(&host.doc) }.is_some()
}

#[test]
fn a_sheet_closes_only_when_both_ends_are_on_its_backdrop() {
    let (inside, backdrop) = (IN_SHEET, BACKDROP);
    for (path, open) in [
        (&[backdrop][..], false),
        (&[backdrop, (10.0, 60.0)], false),
        (&[inside, backdrop], true),
        (&[backdrop, inside], true),
        (&[inside], true),
    ] {
        let mut host = sheet();
        press(&mut host, path);
        assert_eq!(sheet_is_open(&host), open, "{path:?}");
    }
}

#[test]
fn a_press_in_a_sheet_whose_button_is_removed_does_not_close_the_sheet() {
    let mut host = sheet_with("globalThis.onDown = function() { __bn.remove(sheet, target); __bn.commit(); };");
    let dialog = at(&host, &[0]);
    press(&mut host, &[IN_SHEET, BACKDROP]);
    assert!(unsafe { (*dialog).children.is_empty() }, "the button's pointerdown removed it");
    assert!(sheet_is_open(&host));
    press(&mut host, &[BACKDROP]);
    assert!(!sheet_is_open(&host), "the next click on the backdrop closes it");
}

#[test]
fn another_button_during_a_press_decides_whether_the_backdrop_was_pressed() {
    // Each row: where the primary button goes down, where the other one does, whether that one is
    // released before the primary button is, on the backdrop, and whether the sheet stays open.
    type Button = fn(&mut BakeDesktopHost, Point, bool);
    let right: Button = |host, at, down| drop(host.handle_secondary_button(at.0, at.1, down));
    let middle: Button = |host, at, down| host.handle_middle_button(at.0, at.1, down);
    for (name, button) in [("right", right), ("middle", middle)] {
        for (start, second, released, open) in [
            (IN_SHEET, IN_SHEET, true, true),
            (BACKDROP, BACKDROP, true, true),
            (BACKDROP, IN_SHEET, false, true),
            (IN_SHEET, BACKDROP, false, false),
        ] {
            let mut host = sheet();
            down(&mut host, start);
            drag(&mut host, second);
            button(&mut host, second, true);
            if released {
                button(&mut host, second, false);
            }
            drag(&mut host, BACKDROP);
            up(&mut host, BACKDROP);
            assert_eq!(sheet_is_open(&host), open, "{name}: {start:?}, {second:?}, released first: {released}");
        }
    }
}
