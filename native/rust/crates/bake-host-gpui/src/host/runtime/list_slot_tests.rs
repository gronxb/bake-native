//! Each row in view has a slot, whatever number of slots a List starts with. The host asks JavaScript for the slots that
//! it lacks: it binds a slot that is not there yet to the row that needs it.

use super::*;
use bake_core::node::{ListSlotBinding, Node};
use bake_core::style_keys::{
    BAKE_LIST_FLAG_ALIGN_END, BAKE_LIST_FLAG_DYNAMIC_HEIGHT, BAKE_LIST_FLAG_INVERTED, BAKE_LIST_FLAG_STICKY_BOTTOM,
    HANDLER_SCROLL, StyleKey,
};
use bake_core::tags::{DISPLAY_FLEX, DISPLAY_NONE, Tag};

const VIEW: f32 = 600.;

struct Page {
    host: BakeDesktopHost,
    list: *mut Node,
}

/// A list of 600 px in a page that is larger than it, with the pool of the renderers: an ask gives as many slots and a
/// quarter more. `high` is the height of a row, in JavaScript. Without `answers` a render waits for `render()`.
fn open(rows: u32, slots: u32, estimate: f32, flags: u32, high: &str, answers: bool) -> Page {
    let mut host = BakeDesktopHost::new(400., 800., 1.);
    host.set_root_window_origin(60., 90.);
    let js = format!(
        "var list = __bn.create({list}), slots = [], shown = [], named = [], capacity = {slots}, answers = {answers};
        var asks = 0, renders = 0, drawn = {{}}, rows = {rows};
        function high(row) {{ return {high}; }}
        function draw(id, row) {{
            if (shown[id] === row) return;
            shown[id] = row;
            drawn[row] = (drawn[row] || 0) + 1;
            __bn.style(slots[id], {height}, high(row), 0);
        }}
        function render() {{
            renders++;
            while (slots.length > rows) {{
                __bn.remove(list, slots.pop());
                shown.pop();
            }}
            while (slots.length < Math.min(capacity, rows)) {{
                var id = slots.length, slot = __bn.create({view});
                __bn.style(slot, {width}, 200, 0);
                __bn.style(slot, {shrink}, 0, 0);
                slots.push(slot);
                draw(id, named[id] === undefined ? id : named[id]);
                __bn.insert(list, slot, null);
            }}
        }}
        function data(count) {{
            rows = count;
            __bn.style(list, {count}, rows, 0);
            render();
            __bn.commit();
        }}
        function twice() {{ return named.filter(function (row) {{ return drawn[row] > 1; }}).length; }}
        __bnDispatch = function (key, type, n) {{
            if (type !== 'bind') return 0;
            var id = Math.floor(n / 16777216), row = n % 16777216;
            if (id === 65535) return 0;
            if (id < slots.length) return draw(id, row), 1;
            asks++;
            named[id] = row;
            if (id < capacity) return 1;
            capacity = id + 1 + Math.ceil((id + 1) / 4);
            if (answers) render();
            return 1;
        }};
        __bn.style(list, {width}, 200, 0);
        __bn.style(list, {height}, {VIEW}, 0);
        __bn.style(list, {shrink}, 0, 0);
        __bn.style(list, {item_height}, {estimate}, 0);
        __bn.style(list, {list_flags}, {flags}, 0);
        __bn.style(list, {count}, {rows}, 0);
        __bn.handlers(list, {HANDLER_SCROLL});
        render();
        __bn.insert(__bn.root(), list, null);
        __bn.commit();",
        list = Tag::List as u32,
        view = Tag::View as u32,
        width = StyleKey::Width as u32,
        height = StyleKey::Height as u32,
        shrink = StyleKey::FlexShrink as u32,
        item_height = StyleKey::ListItemHeight as u32,
        list_flags = StyleKey::ListFlags as u32,
        count = StyleKey::ListItemCount as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "slots.js").unwrap();
    let list = unsafe { (&(*host.document_mut().root).children)[0] };
    Page { host, list }
}

impl Page {
    /// One frame. Gives how many pixels of the view have no row.
    fn frame(&mut self) -> f32 {
        self.host.flush_rafs();
        self.host.build_scene(400., 800., 1.);
        self.blank()
    }

    fn blank(&self) -> f32 {
        let list = unsafe { &*self.list };
        let covered: f32 = list
            .children
            .iter()
            .filter_map(|&slot| {
                let slot = unsafe { &*slot };
                let ListSlotBinding::Bound { offset: Some((_, y)), .. } = slot.list_slot_binding else { return None };
                let top = y - list.scroll_y;
                Some((top + slot.applied.frame?.h).min(VIEW) - top.max(0.))
            })
            .filter(|&height| height > 0.)
            .sum();
        VIEW - covered
    }

    fn slots(&self) -> usize {
        unsafe { (*self.list).children.len() }
    }

    fn eval(&mut self, js: &str) -> Vec<String> {
        let before = self.host.logs().len();
        self.host.runtime.as_ref().unwrap().eval_bundle(js.as_bytes(), "step.js").unwrap();
        self.host.logs()[before..].iter().map(|(_, line)| line.clone()).collect()
    }

    fn number(&mut self, js: &str) -> usize {
        self.eval(&format!("console.log({js})"))[0].parse().unwrap()
    }
}

#[test]
fn masonry_uses_new_slot_heights_on_the_frame_that_changes_columns() {
    use bake_core::style_keys::{BAKE_LIST_COLUMNS_SHIFT, BAKE_LIST_FLAG_MASONRY};

    let flags = BAKE_LIST_FLAG_DYNAMIC_HEIGHT | BAKE_LIST_FLAG_MASONRY;
    let mut page = open(6, 6, 50., flags | (2 << BAKE_LIST_COLUMNS_SHIFT), "120", true);
    page.frame();
    page.eval(&format!(
        "__bn.style(list, {}, {}, 0);
         slots.forEach(function(slot) {{ __bn.style(slot, {}, 80, 0); }});
         __bn.commit()",
        StyleKey::ListFlags as u32,
        flags | (1 << BAKE_LIST_COLUMNS_SHIFT),
        StyleKey::Height as u32,
    ));
    page.frame();
    let list = unsafe { &*page.list };
    let last = unsafe { &*list.children[5] };
    assert_eq!(last.list_slot_binding, ListSlotBinding::Bound { row: 5, offset: Some((100., 160.)) });
    assert_eq!(page.number("asks"), 0);
}

/// The first frames are drawn while JavaScript answers. At most two of them have a blank place.
#[test]
fn each_row_in_view_has_a_slot_whatever_the_first_number_is() {
    for (what, estimate, flags, high) in [
        ("one height", 50., 0, "50"),
        ("as high as the estimate", 50., BAKE_LIST_FLAG_DYNAMIC_HEIGHT, "50"),
        ("lower than the estimate", 100., BAKE_LIST_FLAG_DYNAMIC_HEIGHT, "30"),
    ] {
        let mut page = open(400, 3, estimate, flags, high, true);
        let blank: Vec<f32> = (0..5).map(|_| page.frame()).collect();
        assert!(blank[2..].iter().all(|&px| px <= 0.), "{what}: blank px per frame: {blank:?}");
        assert_eq!(page.number("twice()"), 0, "{what}: a row that the host asked for is drawn twice");
        let renders = page.number("renders");
        for to in [900., 5000., -400.] {
            assert!(page.host.handle_scroll(100., 300., 0., to), "SETUP: {what}");
            let blank: Vec<f32> = (0..3).map(|_| page.frame()).collect();
            assert!(blank[2] <= 0., "{what}: scrolled by {to}: {blank:?}");
        }
        assert!(page.number("renders") <= renders + 1, "{what}: a scroll finds the slots");
    }
}

#[test]
fn each_row_in_view_has_a_slot_in_a_list_that_is_laid_out_from_its_end() {
    for (what, flag) in [("stickyToBottom", BAKE_LIST_FLAG_STICKY_BOTTOM), ("inverted", BAKE_LIST_FLAG_INVERTED)] {
        let mut page = open(400, 3, 50., BAKE_LIST_FLAG_DYNAMIC_HEIGHT | flag, "50", true);
        let blank: Vec<f32> = (0..5).map(|_| page.frame()).collect();
        assert!(blank[4] <= 0., "{what}: blank px per frame: {blank:?}");
        for by in [-900., -5000., 400.] {
            assert!(page.host.handle_scroll(100., 300., 0., by), "SETUP: {what}");
            let blank: Vec<f32> = (0..3).map(|_| page.frame()).collect();
            assert!(blank[2] <= 0., "{what}: scrolled by {by}: {blank:?}");
        }
    }
    // 8 rows are lower than the view, and stand at its end.
    let mut page = open(8, 3, 50., BAKE_LIST_FLAG_DYNAMIC_HEIGHT | BAKE_LIST_FLAG_ALIGN_END, "50", true);
    let blank: Vec<f32> = (0..5).map(|_| page.frame()).collect();
    assert_eq!((blank[4], page.slots()), (VIEW - 8. * 50., 8), "alignToEnd: blank px per frame: {blank:?}");
}

/// The 3 rows with a slot fill half of the view. The other half has 30 rows by their estimate, and two rows more on each
/// side. Only 6 rows are in view when all have their height, but nobody knows that at the ask.
#[test]
fn rows_that_are_not_measured_count_by_their_estimate() {
    let mut page = open(400, 3, 10., BAKE_LIST_FLAG_DYNAMIC_HEIGHT, "100", true);
    for _ in 0..5 {
        page.frame();
    }
    assert!(page.blank() <= 0.);
    assert_eq!(page.number("renders"), 2, "one ask");
    let most = 3 + 30 + 4;
    assert!((6..=most + most / 4 + 1).contains(&page.slots()), "{} slots", page.slots());
}

#[test]
fn a_slow_render_is_asked_for_once_and_a_larger_view_asks_again() {
    let mut page = open(400, 3, 50., 0, "50", false);
    page.frame();
    let asks = page.number("asks");
    assert!(asks > 0, "the view has 12 rows and 3 slots");
    for _ in 0..5 {
        assert!(page.host.handle_scroll(100., 300., 0., 10.), "SETUP");
        page.frame();
    }
    assert_eq!(page.number("asks"), asks, "the render is on its way");
    page.eval(&format!("__bn.style(list, {}, 1500, 0); __bn.commit()", StyleKey::Height as u32));
    page.frame();
    assert!(page.number("asks") > asks, "30 rows in view");
    page.eval("render(); __bn.commit()");
    page.frame();
    assert!(page.slots() >= 31, "{} slots", page.slots());
    assert_eq!(page.number("renders"), 2);
}

#[test]
fn data_that_shrinks_before_the_render_has_its_slots_when_it_grows_again() {
    let mut page = open(400, 3, 50., 0, "50", false);
    page.frame();
    let asks = page.number("asks");
    assert!(asks > 0, "SETUP: the view has 12 rows and 3 slots");
    page.eval("data(2)");
    page.frame();
    assert_eq!(page.slots(), 2);
    page.eval("data(400)");
    for _ in 0..3 {
        page.frame();
    }
    assert!(page.blank() <= 0., "{} px without a row, {} slots", page.blank(), page.slots());
    assert_eq!(page.number("asks"), asks, "the need was told, and JavaScript kept it");
}

/// A list that is not displayed has no view, and gets a new one when it is back.
#[test]
fn a_new_view_of_the_list_has_the_slots_that_the_old_one_asked_for() {
    for rendered in ["hidden", "shown again"] {
        let mut page = open(400, 3, 50., 0, "50", false);
        page.frame();
        assert!(page.number("asks") > 0, "SETUP: the view has 12 rows and 3 slots");
        let display = |value: u8| format!("__bn.style(list, {}, {value}, 0); __bn.commit()", StyleKey::Display as u32);
        page.eval(&display(DISPLAY_NONE));
        page.frame();
        if rendered == "hidden" {
            page.eval("render(); __bn.commit()");
            page.frame();
        }
        page.eval(&display(DISPLAY_FLEX));
        page.frame();
        if rendered != "hidden" {
            page.eval("render(); __bn.commit()");
        }
        for _ in 0..3 {
            page.frame();
        }
        assert!(page.blank() <= 0., "rendered while {rendered}: {} px without a row", page.blank());
        assert_eq!(page.number("renders"), 2, "rendered while {rendered}");
    }
}

/// Of rows without a height more and more fit into the view. The list has to look at all of them, with the slots it has.
#[test]
fn rows_of_height_0_ask_for_no_slots() {
    let mut page = open(10_000, 24, 50., BAKE_LIST_FLAG_DYNAMIC_HEIGHT, "0", true);
    for _ in 0..100 {
        page.frame();
    }
    assert_eq!((page.slots(), page.number("renders")), (24, 1));
}

/// 30 headers of 20 px fill the view, and each closed section between them needs one slot, to tell when it opens.
/// The bound: those 60, two more headers with a section at each edge, the ones that the edges cut, and the quarter more.
#[test]
fn closed_sections_get_a_slot_each_and_not_one_for_each_row() {
    let mut page = open(10_000, 24, 50., BAKE_LIST_FLAG_DYNAMIC_HEIGHT, "row % 50 ? 0 : 20", true);
    let mut blank = 0.;
    for _ in 0..100 {
        blank = page.frame();
    }
    assert!(blank <= 0., "{blank} px without a row");
    assert!((60..=90).contains(&page.slots()), "{} slots", page.slots());
}

/// By the estimate 60 rows are in view. The ones that have a slot say that 6 are.
#[test]
fn an_estimate_that_is_too_low_asks_for_nothing() {
    let mut page = open(400, 24, 10., BAKE_LIST_FLAG_DYNAMIC_HEIGHT, "100", true);
    for _ in 0..5 {
        page.frame();
    }
    assert!(page.blank() <= 0.);
    assert_eq!((page.slots(), page.number("asks")), (24, 0));
}
