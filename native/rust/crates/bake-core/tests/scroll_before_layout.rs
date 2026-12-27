//! For every scroll that an app asks for, the offset after the next commit is the wanted one. It is limited by the
//! content at the call when nothing was waiting for a layout, and otherwise by the content of that commit. A later change
//! of the content limits it again. The last wish wins, and the host moves the content once, to the final offset.
//! The numbers are Chromium 159's for the same steps in one task, where setting `scrollTop` first brings the layout up to
//! date. The one difference: with something waiting, what changes after the call counts too.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::list_goal::Request;
use bake_core::node::Node;
use bake_core::style_keys::{BAKE_LIST_FLAG_STICKY_BOTTOM, StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host::{HostCall, ListConfig, MockHostConfig, NativeHostConfig};
use std::ptr::null_mut;
use support::{mock_doc, MockDoc as Doc};

const W: f32 = 390.;
const H: f32 = 800.;
const BOX: &str = "height:150px;flex-shrink:0";
const ROW: &str = "height:50px;flex-shrink:0";

unsafe fn node(doc: &mut Doc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let n = doc.create_node(tag);
    set_style(doc, n, style);
    doc.insert_node(parent, n, null_mut());
    n
}

/// `ScrollView` of React and Octane always has `overflow: scroll`.
unsafe fn set_style(doc: &mut Doc, n: *mut Node, style: &str) {
    let overflow = if (*n).kind == Tag::ScrollView { "overflow:scroll;" } else { "" };
    doc.set_attr(n, "style", Some(&format!("{overflow}{style}")));
}

/// Scroll views in one document. `rows` belong to the last box that `show` made.
struct Page { doc: Box<Doc>, scroll: *mut Node, rows: Vec<*mut Node> }

impl Page {
    /// A box of 150 px with `rows` of 50 px, not committed yet.
    unsafe fn new(rows: usize) -> Self {
        let mut page = Page { doc: mock_doc(), scroll: null_mut(), rows: vec![] };
        page.show(rows);
        page
    }

    /// The same after its first commit.
    unsafe fn committed(rows: usize) -> Self {
        let mut page = Self::new(rows);
        page.commit();
        page
    }

    unsafe fn show(&mut self, rows: usize) {
        let root = self.doc.root;
        self.scroll = node(&mut self.doc, root, Tag::ScrollView, BOX);
        self.rows.clear();
        self.add(rows);
    }

    unsafe fn add(&mut self, rows: usize) {
        for _ in 0..rows {
            self.rows.push(node(&mut self.doc, self.scroll, Tag::View, ROW));
        }
    }

    unsafe fn cut(&mut self, rows: usize) {
        for row in self.rows.split_off(self.rows.len() - rows) {
            self.doc.remove_node(self.scroll, row);
        }
    }

    unsafe fn style(&mut self, style: &str) {
        set_style(&mut self.doc, self.scroll, style);
    }

    unsafe fn to(&mut self, y: f32) {
        self.doc.scroll_to(self.scroll, 0., y, false);
    }

    unsafe fn smooth(&mut self, y: f32) {
        self.doc.scroll_to(self.scroll, 0., y, true);
    }

    /// Commits, and returns the offset with all scroll commands that the host got since the last commit.
    unsafe fn commit(&mut self) -> (f32, Vec<(f32, bool)>) {
        self.doc.commit(W, H);
        ((*self.scroll).scroll_y, told(&mut self.doc, self.scroll))
    }
}

/// The scroll commands for `n`: the offset, and whether it is animated.
unsafe fn told(doc: &mut Doc, n: *mut Node) -> Vec<(f32, bool)> {
    let id = MockHostConfig::view_from_raw((*n).view);
    std::mem::take(&mut doc.host.calls).into_iter().filter_map(|call| match call {
        HostCall::SetScrollTo { view, y, animated, .. } if view == id => Some((y, animated)),
        _ => None,
    }).collect()
}

/// The host of a list knows how high its rows are, and that they end at `end`. When the commit closes it goes to the last
/// place that the document asked for, as near as that end lets it, and reports where it is. Returns what it was asked.
unsafe fn host_closes(doc: &mut Doc, list: *mut Node, end: f32) -> Option<f32> {
    let asked = told(doc, list).last().map(|&(y, _)| y);
    let y = asked.unwrap_or((*list).scroll_y).min(end);
    doc.set_scroll_offset(list, 0., y);
    asked
}

const AT_ONCE: bool = false;
const SMOOTH: bool = true;

/// What changed before the call counts.
#[test]
fn a_scroll_after_a_change_ends_where_the_new_content_lets_it() {
    unsafe {
        let mut page = Page::new(6);
        page.to(100.);
        assert_eq!(page.commit(), (100., vec![(100., AT_ONCE)]), "a new box");

        let mut page = Page::committed(6);
        page.add(4);
        page.to(9999.);
        assert_eq!(page.commit(), (350., vec![(350., AT_ONCE)]), "4 rows added, then to the end");

        let mut page = Page::committed(6);
        page.style("height:250px;flex-shrink:0");
        page.to(9999.);
        assert_eq!(page.commit(), (50., vec![(50., AT_ONCE)]), "a taller box, then to the end");

        let mut page = Page::committed(6);
        page.cut(4);
        page.to(150.);
        assert_eq!(page.commit(), (0., vec![]), "4 rows removed, then to 150: nothing moves");

        let mut page = Page::committed(6);
        page.add(4);
        page.to(-40.);
        assert_eq!(page.commit(), (0., vec![]), "a negative wish is the start");
    }
}

#[test]
fn a_scroll_with_nothing_waiting_is_limited_by_the_content_at_the_call() {
    unsafe {
        let mut page = Page::committed(6);
        page.to(9999.);
        assert_eq!((*page.scroll).scroll_y, 150., "at once, without a commit");
        page.add(4);
        assert_eq!(page.commit(), (150., vec![(150., AT_ONCE)]), "4 rows added after it");

        let mut page = Page::committed(6);
        page.to(150.);
        page.cut(4);
        let (end, told) = page.commit();
        assert_eq!((end, told.last()), (0., Some(&(0., AT_ONCE))), "4 rows removed after it");

        let mut page = Page::committed(6);
        page.to(150.);
        page.cut(2);
        page.add(2);
        assert_eq!(page.commit(), (150., vec![(150., AT_ONCE)]), "2 rows removed and 2 added after it");
    }
}

#[test]
fn a_later_change_of_the_content_limits_the_wish_again() {
    unsafe {
        let mut page = Page::committed(6);
        page.add(4);
        page.to(350.);
        page.cut(5);
        assert_eq!(page.commit(), (100., vec![(100., AT_ONCE)]), "in the same commit");
        page.cut(2);
        assert_eq!(page.commit(), (0., vec![(0., AT_ONCE)]), "in the next one");
        page.add(8);
        assert_eq!(page.commit(), (0., vec![]), "an old wish does not come back");
    }
}

#[test]
fn the_last_wish_wins() {
    unsafe {
        let mut page = Page::new(6);
        page.to(100.);
        page.to(40.);
        assert_eq!(page.commit(), (40., vec![(40., AT_ONCE)]));

        let mut page = Page::new(6);
        page.smooth(100.);
        page.to(40.);
        assert_eq!(page.commit(), (40., vec![(40., AT_ONCE)]), "smooth, then at once");

        let mut page = Page::committed(6);
        page.to(100.);
        page.add(4);
        page.to(9999.);
        let (end, told) = page.commit();
        assert_eq!((end, told.last()), (350., Some(&(350., AT_ONCE))), "one before the change and one after it");

        let mut page = Page::committed(6);
        page.add(4);
        page.to(100.);
        page.to(0.);
        assert_eq!(page.commit(), (0., vec![]), "back to where it is");
    }
}

#[test]
fn a_smooth_scroll_leaves_as_one_animated_command() {
    unsafe {
        let mut page = Page::committed(6);
        page.add(4);
        page.smooth(9999.);
        assert_eq!(page.commit().1, [(350., SMOOTH)]);

        // The commit first moves the content to its new end. The scroll starts there.
        let mut page = Page::committed(10);
        page.doc.set_scroll_offset(page.scroll, 0., 350.);
        page.cut(4);
        page.smooth(20.);
        assert_eq!(page.commit().1, [(150., AT_ONCE), (20., SMOOTH)]);
    }
}

/// Something waits, but it changes no box: an opacity. (A new `style` attribute always asks for a layout.)
#[test]
fn a_wish_does_not_need_a_layout() {
    unsafe {
        let mut page = Page::committed(6);
        let runs = page.doc.layout_runs;
        page.doc.set_style(page.scroll, StyleKey::Opacity, 0.5, UNIT_POINT);
        assert!((*page.doc.root).dirty != 0 && !page.doc.layout_dirty(), "SETUP: a commit without a layout waits");
        page.to(100.);
        assert_eq!(page.commit(), (100., vec![(100., AT_ONCE)]));
        assert_eq!(page.doc.layout_runs, runs, "SETUP: no layout ran");
    }
}

#[test]
fn a_box_that_is_shown_again_takes_a_wish() {
    unsafe {
        let mut page = Page::committed(6);
        page.style("display:none");
        page.commit();
        page.style(BOX);
        page.to(100.);
        assert_eq!(page.commit(), (100., vec![(100., AT_ONCE)]));
    }
}

/// The page itself is a scroll view, with a stylesheet as a block box and without one as a flex box.
#[test]
fn the_page_takes_a_wish_too() {
    unsafe {
        for sheet in ["", "body { margin: 0 }"] {
            let mut doc = mock_doc();
            let root = doc.root;
            if !sheet.is_empty() {
                doc.load_stylesheet(sheet);
            }
            let rows = [(); 6].map(|()| node(&mut doc, root, Tag::View, ROW));
            doc.commit(W, 150.);
            doc.host.calls.clear();
            (0..4).for_each(|_| { node(&mut doc, root, Tag::View, ROW); });
            doc.scroll_to(root, 0., 9999., false);
            doc.commit(W, 150.);
            assert_eq!(((*root).scroll_y, told(&mut doc, root)), (350., vec![(350., AT_ONCE)]), "{sheet:?}: 4 rows added");
            rows.iter().for_each(|&row| doc.remove_node(root, row));
            doc.scroll_to(root, 0., 9999., false);
            doc.commit(W, 150.);
            assert_eq!(((*root).scroll_y, told(&mut doc, root)), (50., vec![(50., AT_ONCE)]), "{sheet:?}: 6 rows removed");
        }
    }
}

#[test]
fn the_page_with_nothing_waiting_is_limited_at_the_call() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        (0..6).for_each(|_| { node(&mut doc, root, Tag::View, ROW); });
        doc.commit(W, 150.);
        doc.host.calls.clear();
        doc.scroll_to(root, 0., 9999., false);
        assert_eq!(((*root).scroll_y, told(&mut doc, root)), (150., vec![(150., AT_ONCE)]));
    }
}

/// A node that was removed never comes back: the same content is a new node, at its start. A move keeps the node.
#[test]
fn a_wish_goes_with_its_node() {
    unsafe {
        let mut page = Page::committed(6);
        let root = page.doc.root;
        page.add(4);
        page.to(200.);
        page.doc.remove_node(root, page.scroll);
        page.show(10);
        assert_eq!(page.commit(), (0., vec![]), "the box leaves, and another one comes");

        let mut page = Page::committed(6);
        let root = page.doc.root;
        let around = node(&mut page.doc, root, Tag::View, "flex-shrink:0");
        page.add(4);
        page.to(200.);
        page.doc.insert_node(around, page.scroll, null_mut());
        let (end, told) = page.commit();
        assert_eq!((end, told.last()), (200., Some(&(200., AT_ONCE))), "the box moves to another parent");
    }
}

#[test]
fn a_wish_in_one_root_leaves_another_root_alone() {
    unsafe {
        let (mut one, mut two) = (Page::committed(6), Page::committed(6));
        one.add(4);
        two.add(4);
        one.to(9999.);
        assert_eq!(two.commit(), (0., vec![]));
        assert_eq!(one.commit(), (350., vec![(350., AT_ONCE)]));
    }
}

#[test]
fn a_wish_sideways_works_as_one_down() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let scroll = node(&mut doc, root, Tag::ScrollView, "width:150px;height:60px;flex-direction:row;flex-shrink:0");
        (0..6).for_each(|_| { node(&mut doc, scroll, Tag::View, "width:50px;height:50px;flex-shrink:0"); });
        doc.scroll_to(scroll, 9999., 0., false);
        doc.commit(W, H);
        assert_eq!(((*scroll).scroll_x, (*scroll).scroll_y), (150., 0.));
    }
}

unsafe fn list(doc: &mut Doc, rows: u32) -> *mut Node {
    let root = doc.root;
    let list = doc.create_node(Tag::List);
    doc.set_attr(list, "style", Some("width:200px;height:200px;flex-shrink:0"));
    doc.set_list_config(list, &ListConfig { item_count: rows, item_height: 48., horizontal: 0, flags: 1, ..Default::default() });
    doc.insert_node(root, list, null_mut());
    list
}

/// 45 rows of 48 in a box of 200: the end is 1960. With a commit before the scroll nothing waits any more, and the core
/// knows the box already. Without one the host hears the number of the app, and limits it itself.
#[test]
fn a_new_list_takes_a_scroll_in_the_event_that_creates_it() {
    unsafe {
        for (wanted, end) in [(265., 265.), (9999., 1960.)] {
            for commit_first in [false, true] {
                let mut doc = mock_doc();
                let list = list(&mut doc, 45);
                if commit_first {
                    doc.commit(W, H);
                }
                doc.scroll_to(list, 0., wanted, false);
                doc.commit(W, H);
                let what = format!("to {wanted}, a commit first: {commit_first}");
                let host_hears = if commit_first { end } else { wanted };
                assert_eq!(((*list).scroll_y, told(&mut doc, list)), (end, vec![(host_hears, AT_ONCE)]), "{what}");
            }
        }
    }
}

/// 3 rows of 48 in a box of 200: with these numbers nothing scrolls. The host knows the real heights, so it gets the number
/// that the app asked for. The document, and what JavaScript reads, stays within the range until the host reports.
#[test]
fn a_list_whose_estimates_are_lower_than_its_box_hears_where_the_app_wants_it() {
    unsafe {
        for (wanted, host_hears) in [(144., 144.), (9999., 9999.), (0., 0.), (-40., 0.), (f32::INFINITY, 0.), (f32::NAN, 0.)] {
            for commit_first in [false, true] {
                let mut doc = mock_doc();
                let list = list(&mut doc, 3);
                if commit_first {
                    doc.commit(W, H);
                    // Else the scroll does not wait for a commit.
                    doc.set_style(list, StyleKey::Opacity, 0.5, UNIT_POINT);
                }
                let what = format!("to {wanted}, a commit first: {commit_first}");
                doc.scroll_to(list, 0., wanted, false);
                assert_eq!((*list).scroll_y, 0., "{what}: right after the call");
                doc.commit(W, H);
                assert_eq!(((*list).scroll_y, told(&mut doc, list)), (0., vec![(host_hears, AT_ONCE)]), "{what}");
            }
        }
    }
}

/// The host has reported 45 rows. Its next report comes after the commit.
#[test]
fn a_list_with_new_rows_scrolls_to_its_new_end() {
    unsafe {
        let mut doc = mock_doc();
        let list = list(&mut doc, 45);
        doc.commit(W, H);
        doc.set_list_content_size(list, 200., 2160.);
        doc.host.calls.clear();
        doc.set_style(list, StyleKey::ListItemCount, 50., UNIT_POINT);
        doc.scroll_to(list, 0., 9999., false);
        doc.commit(W, H);
        assert_eq!(((*list).scroll_y, told(&mut doc, list)), (2200., vec![(9999., AT_ONCE)]));
    }
}

/// Ten rows of 50 that the app said are 40, and the host has reported 500. The list is at 350, its end. 40 px of padding
/// make another end, which only the host knows: with the rows of 40 the document finds nothing to move.
#[test]
fn a_smooth_scroll_of_a_list_is_smooth_also_when_the_document_sees_nothing_to_move() {
    unsafe {
        for (asked, smooth) in [(380., SMOOTH), (9999., SMOOTH), (380., AT_ONCE)] {
            let mut doc = mock_doc();
            let list = list(&mut doc, 10);
            doc.set_attr(list, "style", Some("width:200px;height:150px;flex-shrink:0"));
            doc.set_style(list, StyleKey::ListItemHeight, 40., UNIT_POINT);
            doc.commit(W, H);
            doc.set_list_content_size(list, 200., 500.);
            doc.set_scroll_offset(list, 0., 350.);
            doc.host.calls.clear();
            doc.set_attr(list, "style", Some("width:200px;height:150px;flex-shrink:0;padding-bottom:40px"));
            doc.scroll_to(list, 0., asked, smooth);
            doc.commit(W, H);
            assert_eq!(told(&mut doc, list), [(asked, smooth)]);
        }
    }
}

/// The end has the padding and the border of the same commit too, down and across, and the heights that only the host
/// knows. So the host hears the number of the app, and the document takes what it reports.
#[test]
fn a_list_with_new_rows_and_new_edges_scrolls_to_its_new_end() {
    unsafe {
        let mut wrong = vec![];
        for across in [false, true] {
            let padding = if across { "padding-right:40px" } else { "padding-bottom:40px" };
            // The size of the box and of a row, the rows and the edges before, the content that the host reported, the
            // rows and the edges after, and the new end.
            for (size, item, (rows, edges), reported, (new_rows, new_edges), end) in [
                (200., 48., (45, padding), 2200., (50, padding), 2240.),
                (150., 50., (10, ""), 500., (10, padding), 390.),
                (150., 50., (10, ""), 500., (10, "border:2px solid"), 354.),
                // The rows are higher than the app said. One that comes counts with what the app said.
                (150., 40., (10, ""), 500., (10, padding), 390.),
                (150., 40., (10, padding), 540., (12, ""), 430.),
                (150., 40., (10, ""), 500., (12, padding), 470.),
                // Two rows are lower than the box, and the host reports the box.
                (150., 50., (2, ""), 150., (10, padding), 390.),
            ] {
                let mut doc = mock_doc();
                let list = list(&mut doc, 0);
                let dress = |doc: &mut Doc, rows: u32, edges: &str| {
                    let style = format!("width:{size}px;height:{size}px;flex-shrink:0;{edges}");
                    doc.set_attr(list, "style", Some(&style));
                    doc.set_style(list, StyleKey::ListItemCount, rows.into(), UNIT_POINT);
                };
                doc.set_style(list, StyleKey::ListItemHeight, item, UNIT_POINT);
                doc.set_style(list, StyleKey::ListHorizontal, across.into(), UNIT_POINT);
                dress(&mut doc, rows, edges);
                doc.commit(W, H);
                let (w, h) = if across { (reported, size) } else { (size, reported) };
                doc.set_list_content_size(list, w, h);
                doc.host.calls.clear();

                dress(&mut doc, new_rows, new_edges);
                let to = if across { (9999., 0.) } else { (0., 9999.) };
                doc.scroll_to(list, to.0, to.1, false);
                doc.commit(W, H);
                let id = MockHostConfig::view_from_raw((*list).view);
                let host_heard: Vec<_> = doc.host.calls.iter().filter_map(|call| match call {
                    HostCall::SetScrollTo { view, x, y, .. } if *view == id => Some((*x, *y)),
                    _ => None,
                }).collect();
                let want = if across { (end, 0.) } else { (0., end) };
                let at = host_heard.last().map_or((0., 0.), |at| (at.0.min(want.0), at.1.min(want.1)));
                doc.set_scroll_offset(list, at.0, at.1);
                let got = ((*list).scroll_x, (*list).scroll_y);
                if got != want || host_heard != [to] {
                    let what = format!("across {across}, {new_rows} rows, {new_edges}");
                    wrong.push(format!("{what}: at {got:?}, not {want:?}; the host heard {host_heard:?}, not [{to:?}]"));
                }
            }
        }
        assert!(wrong.is_empty(), "{wrong:#?}");
    }
}

/// Rows that are not all as high as the app said, in a box of 150: the host alone knows where they end. The document
/// passes the wish on as it is, and has no say in the limit.
#[test]
fn a_wish_reaches_the_host_of_a_list_without_a_limit() {
    unsafe {
        // The height that the app says, the rows, and the padding below them; first the ones before the commit. Then what
        // the host reported before it, the wish, and the end that the host finds.
        for (what, before, after, reported, wanted, end) in [
            ("nine rows of 60, and the last one of 10 goes", (50., 10, 0), (50., 9, 0), 550., 380., 390.),
            ("rows of 50, and the app says 30 now and not 40", (40., 10, 0), (30., 10, 40), 500., 380., 390.),
            ("the wish is too far", (50., 10, 0), (50., 9, 0), 550., 9999., 390.),
            ("the wish is before the start", (50., 10, 0), (50., 9, 0), 550., -20., 390.),
        ] {
            let mut doc = mock_doc();
            let list = list(&mut doc, 0);
            let take = |doc: &mut Doc, (height, rows, below): (f64, u32, u32)| {
                let style = format!("width:200px;height:150px;flex-shrink:0;padding-bottom:{below}px");
                doc.set_attr(list, "style", Some(&style));
                doc.set_style(list, StyleKey::ListItemHeight, height, UNIT_POINT);
                doc.set_style(list, StyleKey::ListItemCount, rows.into(), UNIT_POINT);
            };
            take(&mut doc, before);
            doc.commit(W, H);
            doc.set_list_content_size(list, 200., reported);
            take(&mut doc, after);
            doc.scroll_to(list, 0., wanted, false);
            doc.commit(W, H);
            let asked = host_closes(&mut doc, list, end);
            let place = f32::clamp(wanted, 0., end);
            assert_eq!((asked, (*list).scroll_y), (Some(f32::max(wanted, 0.)), place), "{what}");
        }
    }
}

/// Any mix of new rows, padding and box in one commit, on rows that are not as high as the app said: the host is sent far
/// enough to stand at the end that it finds.
#[test]
fn the_end_of_a_commit_is_the_one_that_the_host_will_have() {
    let mut random = 7u32;
    let mut pick = |choices: &[f32]| {
        random = random.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        choices[(random >> 16) as usize % choices.len()]
    };
    let mut wrong = vec![];
    for at in 0..300 {
        unsafe {
            let mut doc = mock_doc();
            let list = list(&mut doc, 0);
            let (said, real) = (pick(&[20., 40., 50.]), pick(&[20., 40., 50., 64., 90.]));
            doc.set_style(list, StyleKey::ListItemHeight, said.into(), UNIT_POINT);
            let mut rows = pick(&[20., 45., 100.]);
            let mut content = rows * real;
            let mut take = |doc: &mut Doc, rows: f32| {
                let (size, above, below) = (pick(&[100., 150., 160.]), pick(&[0., 12., 90.]), pick(&[0., 40., 300.]));
                let style = format!("width:200px;height:{size}px;flex-shrink:0;padding:{above}px 0 {below}px");
                doc.set_attr(list, "style", Some(&style));
                doc.set_style(list, StyleKey::ListItemCount, rows.into(), UNIT_POINT);
                // A box is never smaller than its padding (CSS Sizing 3, `box-sizing`). Without this, content + padding -
                // size was a wrong end in 3 of the 900. They passed as long as the core limited the request by the same
                // wrong end.
                (size.max(above + below), above + below)
            };
            let (_, padding) = take(&mut doc, rows);
            doc.commit(W, H);
            doc.set_list_content_size(list, 200., content + padding);
            for step in 0..3 {
                rows += step as f32;
                content += step as f32 * said;
                let (size, padding) = take(&mut doc, rows);
                doc.scroll_to(list, 0., 1e6, false);
                doc.commit(W, H);
                let end = (content + padding - size).max(0.);
                host_closes(&mut doc, list, end);
                if ((*list).scroll_y - end).abs() > 0.05 {
                    wrong.push(format!("{at}.{step}: rows of {real}, said {said}: {}, not {end}", (*list).scroll_y));
                }
                doc.set_list_content_size(list, 200., content + padding);
            }
        }
    }
    assert!(wrong.is_empty(), "{} of 900: {:#?}", wrong.len(), &wrong[..wrong.len().min(8)]);
}

/// The scrolls of `commits.json`, with every other part of a commit. The host has `end`.
#[test]
fn a_scroll_in_a_commit_of_the_table_ends_where_it_says() {
    let table: serde_json::Value =
        serde_json::from_str(include_str!("../../../../../docs/design/list-place/commits.json")).unwrap();
    let all = table["cases"].as_array().unwrap();
    let cases: Vec<_> = all.iter().filter(|case| !case["set"]["to"].is_null()).collect();
    assert_eq!(cases.len(), 46, "SETUP");
    let mut wrong = vec![];
    for case in cases {
        let set = &case["set"];
        let part = |name: &str, before: f64| set[name].as_f64().unwrap_or(before);
        let flags = |follows: bool| f64::from(if follows { BAKE_LIST_FLAG_STICKY_BOTTOM } else { 0 });
        let at_end = case["atEnd"] == true;
        unsafe {
            let mut doc = mock_doc();
            let list = list(&mut doc, 10);
            let row_8 = node(&mut doc, list, Tag::View, ROW);
            let take = |doc: &mut Doc, [size, below, rows, height, flags]: [f64; 5]| {
                let style = format!("width:200px;height:{size}px;flex-shrink:0;padding-bottom:{below}px");
                doc.set_attr(list, "style", Some(&style));
                doc.set_style(list, StyleKey::ListItemCount, rows, UNIT_POINT);
                doc.set_style(list, StyleKey::ListItemHeight, height, UNIT_POINT);
                doc.set_style(list, StyleKey::ListFlags, flags, UNIT_POINT);
            };
            take(&mut doc, [150., 60., 10., 50., flags(at_end)]);
            doc.commit(W, H);
            doc.set_list_content_size(list, 200., 560.);
            let follows = at_end || set["follows"] == true;
            let [size, below, rows] = [part("box", 150.), part("below", 60.), part("count", 10.)];
            take(&mut doc, [size, below, rows, part("row", 50.), flags(follows)]);
            if !set["measured"].is_null() {
                set_style(&mut doc, row_8, &format!("height:{}px;flex-shrink:0", part("measured", 50.)));
            }
            doc.scroll_to(list, 0., part("to", 0.) as f32, false);
            doc.commit(W, H);
            host_closes(&mut doc, list, case["end"].as_f64().unwrap() as f32);
            let (got, want) = ((*list).scroll_y, case["offset"].as_f64().unwrap() as f32);
            if got != want {
                wrong.push(format!("{}: {got}, not {want}", case["name"]));
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// Its host places the rows from the upper end down, so `scrollTop` counts from there, unlike in a scroll box.
#[test]
fn a_list_with_column_reverse_starts_at_its_upper_end() {
    unsafe {
        let mut doc = mock_doc();
        let list = list(&mut doc, 10);
        let style = "width:200px;height:150px;flex-shrink:0;padding-bottom:60px;flex-direction:column-reverse";
        doc.set_attr(list, "style", Some(style));
        doc.commit(W, H);
        doc.set_list_content_size(list, 200., 540.);
        doc.commit(W, H);
        assert_eq!((doc.scroll_offset(list), (*list).scroll_y), ((0., 0.), 0.));
        for (asked, offset) in [(100., 100.), (-50., 0.), (9999., 390.)] {
            doc.scroll_to(list, 0., asked, false);
            doc.commit(W, H);
            assert_eq!((doc.scroll_offset(list), (*list).scroll_y), ((0., offset), offset), "to {asked}");
        }
    }
}

/// `scrollToIndex` is an attribute, and the host turns it into an offset. It is a wish like the others: one that comes
/// after a `scrollTo` replaces it, and one that comes before is replaced.
#[test]
fn the_last_of_scroll_to_and_scroll_to_index_wins() {
    unsafe {
        let mut doc = mock_doc();
        let first = list(&mut doc, 45);
        doc.scroll_to(first, 0., 265., false);
        doc.set_attr(first, "data-bake-scroll-index", Some("1:20:0"));
        doc.commit(W, H);
        assert_eq!(told(&mut doc, first), vec![], "to 265, then to row 20: no command for 265");

        let mut doc = mock_doc();
        let second = list(&mut doc, 45);
        doc.set_attr(second, "data-bake-scroll-index", Some("1:20:0"));
        doc.scroll_to(second, 0., 265., false);
        doc.commit(W, H);
        assert_eq!(told(&mut doc, second), vec![(265., AT_ONCE)], "to row 20, then to 265");
    }
}

/// A list with its box, without a stylesheet and without a `style` attribute.
unsafe fn plain_list(doc: &mut Doc) -> *mut Node {
    let root = doc.root;
    let list = doc.create_node(Tag::List);
    doc.set_style(list, StyleKey::Width, 200., UNIT_POINT);
    doc.set_style(list, StyleKey::Height, 200., UNIT_POINT);
    doc.set_list_config(list, &ListConfig { item_count: 45, item_height: 48., horizontal: 0, flags: 1, ..Default::default() });
    doc.insert_node(root, list, null_mut());
    doc.commit(W, H);
    doc.host.calls.clear();
    list
}

/// JSI tells the host of a commit that visited a node, called the host or ran a layout.
#[test]
fn a_command_for_a_list_is_enough_for_a_commit_and_runs_no_layout() {
    unsafe {
        for (name, first, next) in [
            ("data-bake-scroll-index", "1:20:0", "2:20:0"),
            // As many rows added as removed.
            ("data-bake-list-rows", "1:0:1:1", "1:0:1:1;2:0:1:1"),
        ] {
            let mut doc = mock_doc();
            let list = plain_list(&mut doc);
            for (value, visited) in [(first, 2), (first, 0), (next, 2)] {
                doc.set_attr(list, name, Some(value));
                let stats = doc.commit(W, H);
                assert_eq!((stats.nodes_visited, stats.host_calls, stats.layout_ms), (visited, 0, 0.), "{name} {value}");
            }
        }
    }
}

#[test]
fn a_row_to_scroll_to_runs_no_layout_with_a_stylesheet() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(".row { height: 48px }");
        let list = plain_list(&mut doc);
        doc.set_attr(list, "data-bake-scroll-index", Some("1:20:0"));
        let stats = doc.commit(W, H);
        assert_eq!((stats.nodes_visited, stats.layout_ms), (2, 0.));
    }
}

/// Both in one event, in a list that is there already.
#[test]
fn the_last_wish_wins_in_a_list_without_a_stylesheet() {
    unsafe {
        let mut doc = mock_doc();
        let list = plain_list(&mut doc);
        doc.scroll_to(list, 0., 100., false);
        doc.set_attr(list, "data-bake-scroll-index", Some("1:20:0"));
        assert!(doc.commit(W, H).nodes_visited > 0, "to 100, then to row 20: the host looks");
        assert_eq!(bake_core::node::parse_list_scroll_index_attr(list), Some((1, Request::Row(20), false)));

        doc.host.calls.clear();
        doc.set_attr(list, "data-bake-scroll-index", Some("2:30:0"));
        doc.scroll_to(list, 0., 265., false);
        doc.commit(W, H);
        assert_eq!(told(&mut doc, list), vec![(265., AT_ONCE)], "to row 30, then to 265");
        assert_eq!(bake_core::node::parse_list_scroll_index_attr(list), None);
    }
}

/// The host may still go to the row of an earlier commit. An offset ends that, also one where the list already is.
#[test]
fn an_offset_replaces_the_row_of_an_earlier_commit() {
    unsafe {
        for wanted in [0., 100.] {
            for something_waits in [false, true] {
                let mut doc = mock_doc();
                let list = plain_list(&mut doc);
                doc.set_attr(list, "data-bake-scroll-index", Some("1:20:0"));
                doc.commit(W, H);
                if something_waits {
                    doc.set_style(list, StyleKey::Height, 199., UNIT_POINT);
                }
                doc.scroll_to(list, 0., wanted, false);
                doc.commit(W, H);
                let waits = (*list).get_attr("data-bake-scroll-index");
                let what = format!("to {wanted}, something waits: {something_waits}");
                assert_eq!((waits, told(&mut doc, list)), (None, vec![(wanted, AT_ONCE)]), "{what}");
            }
        }
    }
}
