use super::*;
use bake_core::style_keys::{BAKE_LIST_FLAG_DYNAMIC_HEIGHT, BAKE_LIST_FLAG_INVERTED, BAKE_LIST_FLAG_STICKY_BOTTOM};

#[test]
fn gpui_virtual_list_scroll_recycles_slots_and_clips_viewport() {
    let mut vl = GpuiVirtualListState::new(1000, 50.0, false, 16);
    assert_eq!(vl.slot_visual_offset(0), Some((0.0, 0.0)));
    assert_eq!(vl.slot_visual_offset(1), Some((0.0, 50.0)));

    // Scroll down 500px (rows 10..20 visible in 500px viewport)
    let events = vl.scroll_by(500.0, 500.0);
    assert!(events.iter().any(|e| matches!(e, SlotEvent::Unbind { .. })));
    assert!(events.iter().any(|e| matches!(e, SlotEvent::Bind { row_pos, .. } if *row_pos >= 16)));
    let slot_for_10 = *vl.row_to_slot.get(&10).expect("row 10 bound");
    assert_eq!(vl.slot_visual_offset(slot_for_10), Some((0.0, 0.0)));

    // End-to-end with BakeDesktopHost + Hermes List
    let js = format!(
        r#"
        var root = __bn.root();
        var list = __bn.create({});
        __bn.style(list, {}, 300, 0);
        __bn.style(list, {}, 200, 0);
        __bn.style(list, {}, 100, 0);
        __bn.style(list, {}, 50, 0);
        __bn.handlers(list, {});
        var listKey = __bn.key(list);
        var boundRows = [];
        globalThis.__bnDispatch = function(key, type, payload) {{
            if (key === listKey && type === "bind") {{
                var slot = Math.floor(payload / 16777216);
                var pos = payload % 16777216;
                boundRows.push(slot + ":" + pos);
                return true;
            }}
            return false;
        }};
        for (var i = 0; i < 8; i++) {{
            var slot = __bn.create({});
            __bn.style(slot, {}, 300, 0);
            __bn.style(slot, {}, 50, 0);
            __bn.insert(list, slot, null);
        }}
        __bn.insert(root, list, null);
        __bn.commit();
        globalThis.__bound = boundRows;
        "#,
        Tag::List as u32,
        StyleKey::Width as u32,
        StyleKey::Height as u32,
        StyleKey::ListItemCount as u32,
        StyleKey::ListItemHeight as u32,
        HANDLER_SCROLL,
        Tag::View as u32,
        StyleKey::Width as u32,
        StyleKey::Height as u32,
    );
    let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
    host.boot_hermes_and_eval(js.as_bytes(), "gpui_list.js")
        .expect("list eval");
    let _ = host.build_scene(300.0, 200.0, 1.0);
    assert!(host.handle_scroll(100.0, 100.0, 0.0, 350.0));
    let scene = host.build_scene(300.0, 200.0, 1.0);
    assert!(scene.records.len() >= 2);
    for rec in scene.records.iter().skip(1) {
        let clip = rec.clip_rect.expect("list children must have viewport clip");
        assert_eq!(clip.w, 300.0);
        assert_eq!(clip.h, 200.0);
    }
}

#[test]
fn gpui_dynamic_chat_timeline_measures_heights_sticks_to_bottom_and_reports_a11y_frames() {
    use bake_core::style_keys::{
        BAKE_LIST_FLAG_ALIGN_END, BAKE_LIST_FLAG_DYNAMIC_HEIGHT, BAKE_LIST_FLAG_STICKY_BOTTOM,
    };
    let flags = BAKE_LIST_FLAG_DYNAMIC_HEIGHT | BAKE_LIST_FLAG_STICKY_BOTTOM | BAKE_LIST_FLAG_ALIGN_END;
    let js = format!(
        r#"
        var root = __bn.root();
        var list = __bn.create({tag_list});
        __bn.attr(list, "data-testid", "chat-list");
        __bn.style(list, {k_w}, 300, 0);
        __bn.style(list, {k_h}, 200, 0);
        __bn.style(list, {k_cnt}, 4, 0);
        __bn.style(list, {k_ih}, 50, 0);
        __bn.style(list, {k_flags}, {flags}, 0);
        __bn.handlers(list, {h_scroll});
        var listKey = __bn.key(list);
        var rowHeights = [40, 80, 60, 100, 90];
        var slots = [];
        var labels = [];
        for (var i = 0; i < 6; i++) {{
            var slot = __bn.create({tag_view});
            __bn.style(slot, {k_w}, 300, 0);
            __bn.style(slot, {k_h}, rowHeights[i] || 50, 0);
            var txt = __bn.create({tag_text});
            __bn.text(txt, "Msg " + i);
            __bn.insert(slot, txt, null);
            __bn.insert(list, slot, null);
            slots.push(slot);
            labels.push(txt);
        }}
        var btn = __bn.create({tag_btn});
        __bn.attr(btn, "role", "button");
        __bn.style(btn, {k_w}, 300, 0);
        __bn.style(btn, {k_h}, 40, 0);
        __bn.handlers(btn, {h_press});
        var btnKey = __bn.key(btn);
        __bn.insert(root, list, null);
        __bn.insert(root, btn, null);
        globalThis.__scrollEvents = [];
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            if (key === listKey && type === "bind") {{
                var slot = Math.floor(payload / 16777216);
                var pos = payload % 16777216;
                __bn.style(slots[slot], {k_h}, rowHeights[pos] || 50, 0);
                __bn.text(labels[slot], "Msg " + pos);
                return true;
            }}
            if (key === listKey && type === "scroll") {{
                globalThis.__scrollEvents.push(payload);
                return false;
            }}
            if (key === btnKey && (type === "press" || type === "click")) {{
                __bn.style(list, {k_cnt}, 5, 0);
                __bn.commit();
                return true;
            }}
            return false;
        }};
        __bn.commit();
        "#,
        tag_list = Tag::List as u32,
        tag_view = Tag::View as u32,
        tag_text = Tag::Text as u32,
        tag_btn = Tag::View as u32,
        k_w = StyleKey::Width as u32,
        k_h = StyleKey::Height as u32,
        k_cnt = StyleKey::ListItemCount as u32,
        k_ih = StyleKey::ListItemHeight as u32,
        k_flags = StyleKey::ListFlags as u32,
        flags = flags,
        h_scroll = HANDLER_SCROLL,
        h_press = HANDLER_PRESS,
    );
    let mut host = BakeDesktopHost::new(300.0, 260.0, 1.0);
    host.boot_hermes_and_eval(js.as_bytes(), "gpui_timeline.js")
        .expect("timeline eval");
    let _ = host.build_scene(300.0, 260.0, 1.0);

    // 4 rows measured [40, 80, 60, 100] -> total 280 -> stickyToBottom starts at scroll_y = 80!
    // Unbound slots 4 & 5 must NOT appear in layout dump or a11y tree!
    let dump = host.layout_dump_json();
    assert!(!dump.contains("Msg 4"), "unbound slot 4 must not leak into layout dump: {dump}");
    assert!(!dump.contains("Msg 5"), "unbound slot 5 must not leak into layout dump: {dump}");
    // Row 3 (height 100) sits at content y=180, minus scroll_y=80 => screen y=100!
    let ax = host.a11y_tree().expect("a11y tree");
    fn find_ax(n: &bake_host_gpui::a11y::DesktopA11yNode, name: &str) -> Option<bake_core::style::Frame> {
        if n.label == name {
            return Some(n.frame);
        }
        n.children.iter().find_map(|c| find_ax(c, name))
    }
    let msg3 = find_ax(&ax, "Msg 3").expect("Msg 3 in a11y tree");
    assert!((msg3.y - 100.0).abs() <= 1.0, "Msg 3 should sit flush at bottom (y=100), got {}", msg3.y);
    assert!(find_ax(&ax, "Msg 4").is_none(), "unbound Msg 4 must not appear in a11y tree");

    // Streaming append via clicking button at y=220: 5th row (height 90) -> total 370 -> stickyToBottom auto-follows to scroll_y = 170!
    assert!(host.handle_click(150.0, 220.0));
    let _ = host.build_scene(300.0, 260.0, 1.0);
    let ax2 = host.a11y_tree().expect("a11y tree after append");
    let msg4 = find_ax(&ax2, "Msg 4").expect("Msg 4 bound after append");
    assert!((msg4.y - 110.0).abs() <= 1.0, "Msg 4 (h=90) should sit at y=110 (200 - 90), got {}", msg4.y);

    // User scrolls up 80px -> pauses stickyToBottom and emits scroll event to JS!
    assert!(host.handle_scroll(150.0, 100.0, 0.0, -80.0));
    let off = host.scroll_container_for_test(Some("chat-list"), 0.0, 90.0).expect("scroll offset");
    assert!((off.1 - 90.0).abs() <= 1.0, "scroll offset should be 90, got {:?}", off);
}

#[test]
fn programmatic_page_scroll_notifies_virtual_rows_with_the_clamped_viewport() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 2.0);
    host.load_stylesheet("html, body { margin: 0; } .page { height: 2000px; }");
    let js = format!(
        r#"
        var page = __bn.create({div});
        __bn.className(page, "page");
        __bn.insert(__bn.root(), page, null);
        __bnHostListeners.scroll = [function(v) {{ console.log("page=" + v.y + "," + v.height); }}];
        __bn.commit();
        "#,
        div = Tag::View as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "page_scroll.js").unwrap();
    host.build_scene(320.0, 480.0, 2.0);
    for y in [1200.0, 2400.0, 2400.0, 0.0] {
        host.scroll_container_for_test(None, 0.0, y).unwrap();
    }
    let events: Vec<_> = host.logs().iter().filter_map(|(_, s)| s.strip_prefix("page=").map(str::to_owned)).collect();
    assert_eq!(events, ["1200,480", "1520,480", "0,480"]);
}

#[test]
fn scrolling_rows_clip_to_the_padding_box_inside_the_list_border() {
    let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 }
         .list { box-sizing: border-box; height: 200px; overflow-y: auto; border: 3px solid black; }
         .rows { height: 600px; background-color: blue; }",
    );
    let list = unsafe {
        let doc = host.document_mut();
        let list = doc.create_node(Tag::View);
        let rows = doc.create_node(Tag::View);
        doc.set_class_list(list, "list");
        doc.set_class_list(rows, "rows");
        doc.insert_node(list, rows, std::ptr::null_mut());
        doc.insert_node(doc.root, list, std::ptr::null_mut());
        list
    };
    host.commit_current();
    for offset in [0.0, 100.0] {
        unsafe { host.document_mut().set_scroll_offset(list, 0.0, offset) };
        let scene = host.build_scene(390.0, 844.0, 1.0);
        let clip = scene.records[1].clip_rect.expect("rows have a scroll clip");
        assert_eq!((clip.x, clip.y, clip.w, clip.h), (3.0, 3.0, 384.0, 194.0));
    }
}

/// 400 rows that render nothing, then rows of 100, in 24 slots. A change of the viewport's width gives row 200
/// another item, which is 50 high.
fn list_with_many_empty_rows() -> String {
    format!(
        r#"
        var root = __bn.root(), list = __bn.create({tag_list}), slots = [], labels = [];
        var rows = [], asked = 0, open = -1;
        __bn.style(list, {k_w}, 300, 0);
        __bn.style(list, {k_h}, 200, 0);
        __bn.style(list, {k_cnt}, 405, 0);
        __bn.style(list, {k_ih}, 50, 0);
        __bn.style(list, {k_flags}, {flags}, 0);
        __bn.handlers(list, {h_scroll});
        var listKey = __bn.key(list);
        var show = function(slot, row) {{
            rows[slot] = row;
            __bn.style(slots[slot], {k_h}, row === open ? 50 : row < 400 ? 0 : 100, 0);
            __bn.text(labels[slot], row === open || row >= 400 ? "Row " + row : "");
        }};
        for (var i = 0; i < 24; i++) {{
            slots.push(__bn.create({tag_view}));
            labels.push(__bn.create({tag_text}));
            __bn.style(slots[i], {k_w}, 300, 0);
            __bn.insert(slots[i], labels[i], null);
            __bn.insert(list, slots[i], null);
            show(i, i);
        }}
        __bn.insert(root, list, null);
        globalThis.__bnDispatch = function(key, type, payload) {{
            if (key !== listKey || type !== "bind") return false;
            if (payload === 0xffff * 16777216) {{
                asked++;
                return false;
            }}
            show(Math.floor(payload / 16777216), payload % 16777216);
            return true;
        }};
        globalThis.__bnHostEvent = function(name) {{
            if (name !== "resize") return;
            open = 200;
            // As the slot pool does: nobody hears of the item who did not ask, once.
            if (asked === 1) __bn.attr(list, "data-bake-list-changed", "1:200:1");
            rows.forEach(function(row, slot) {{ show(slot, row); }});
            __bn.commit();
        }};
        __bn.commit();
        "#,
        tag_list = Tag::List as u32,
        tag_view = Tag::View as u32,
        tag_text = Tag::Text as u32,
        k_w = StyleKey::Width as u32,
        k_h = StyleKey::Height as u32,
        k_cnt = StyleKey::ListItemCount as u32,
        k_ih = StyleKey::ListItemHeight as u32,
        k_flags = StyleKey::ListFlags as u32,
        flags = bake_core::style_keys::BAKE_LIST_FLAG_DYNAMIC_HEIGHT,
        h_scroll = HANDLER_SCROLL,
    )
}

/// The frames that the host asks for, and the tops of these rows after them.
fn tops_after_frames(host: &mut BakeDesktopHost, width: f32, names: [&str; 2]) -> (usize, [Option<f32>; 2]) {
    let _ = host.build_scene(width, 200.0, 1.0);
    let mut frames = 0;
    while host.has_pending_rafs() {
        frames += 1;
        assert!(frames < 100, "the list still asks for frames");
        host.flush_rafs();
        let _ = host.build_scene(width, 200.0, 1.0);
    }
    fn place(node: &bake_host_gpui::a11y::DesktopA11yNode, name: &str) -> Option<(f32, f32)> {
        let here = (node.label == name).then_some((node.frame.y, node.frame.h));
        here.or_else(|| node.children.iter().find_map(|child| place(child, name)))
    }
    let tree = host.a11y_tree().expect("a11y tree");
    (frames, names.map(|name| place(&tree, name).map(|(y, _)| y.round())))
}

/// Nobody touches the list: each frame that the host asks for measures more rows, until the screen is full.
#[test]
fn a_list_with_many_empty_rows_fills_without_another_event() {
    let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
    host.boot_hermes_and_eval(list_with_many_empty_rows().as_bytes(), "gpui_empty_rows.js").expect("empty rows eval");
    let (frames, tops) = tops_after_frames(&mut host, 300.0, ["Row 400", "Row 401"]);
    assert_eq!(tops, [Some(0.0), Some(100.0)], "after {frames} frames");
}

/// No slot shows row 200, so nothing measures it. The host asks JavaScript once to name such rows.
#[test]
fn an_empty_row_without_a_slot_opens_when_it_gets_another_item() {
    let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
    host.boot_hermes_and_eval(list_with_many_empty_rows().as_bytes(), "gpui_empty_rows.js").expect("empty rows eval");
    let (_, tops) = tops_after_frames(&mut host, 300.0, ["Row 200", "Row 400"]);
    assert_eq!(tops, [None, Some(0.0)], "SETUP: row 200 is empty");
    let (frames, tops) = tops_after_frames(&mut host, 301.0, ["Row 200", "Row 400"]);
    assert_eq!(tops, [Some(0.0), Some(50.0)], "after {frames} frames");
}

/// A list of 300 x 120 and below it a button that does the next one of `steps`. The 40 rows are 50 high, 10 more than
/// their estimate.
fn list_with_button(flags: u32, steps: &str) -> String {
    format!(
        r#"
        var root = __bn.root(), list = __bn.create({tag_list}), slots = [], labels = [];
        __bn.style(list, {k_w}, 300, 0);
        __bn.style(list, {k_h}, 120, 0);
        __bn.style(list, {k_cnt}, 40, 0);
        __bn.style(list, {k_ih}, 40, 0);
        __bn.style(list, {k_flags}, {flags}, 0);
        __bn.handlers(list, {h_scroll});
        for (var i = 0; i < 14; i++) {{
            slots.push(__bn.create({tag_view}));
            labels.push(__bn.create({tag_text}));
            __bn.style(slots[i], {k_w}, 300, 0);
            __bn.style(slots[i], {k_h}, 50, 0);
            __bn.text(labels[i], "Row " + i);
            __bn.insert(slots[i], labels[i], null);
            __bn.insert(list, slots[i], null);
        }}
        var button = __bn.create({tag_view});
        __bn.attr(button, "role", "button");
        __bn.style(button, {k_w}, 300, 0);
        __bn.style(button, {k_h}, 40, 0);
        __bn.handlers(button, {h_press});
        __bn.insert(root, list, null);
        __bn.insert(root, button, null);
        var steps = [{steps}];
        globalThis.__bnDispatch = function(key, type, payload) {{
            if (key === __bn.key(list) && type === "bind") {{
                __bn.text(labels[Math.floor(payload / 16777216)], "Row " + payload % 16777216);
                return true;
            }}
            if (key !== __bn.key(button) || type !== "press") return false;
            steps.shift()();
            __bn.commit();
            return true;
        }};
        __bn.commit();
        "#,
        tag_list = Tag::List as u32,
        tag_view = Tag::View as u32,
        tag_text = Tag::Text as u32,
        k_w = StyleKey::Width as u32,
        k_h = StyleKey::Height as u32,
        k_cnt = StyleKey::ListItemCount as u32,
        k_ih = StyleKey::ListItemHeight as u32,
        k_flags = StyleKey::ListFlags as u32,
        h_scroll = HANDLER_SCROLL,
        h_press = HANDLER_PRESS,
    )
}

fn top_of(node: &bake_host_gpui::a11y::DesktopA11yNode, name: &str) -> Option<f32> {
    if node.label == name { Some(node.frame.y) } else { node.children.iter().find_map(|child| top_of(child, name)) }
}

fn settle(host: &mut BakeDesktopHost) {
    for _ in 0..30 {
        let _ = host.build_scene(300.0, 160.0, 1.0);
        host.flush_rafs();
    }
}

/// Where row `target` is in a list of 300 x 120 after `scrollToIndex`, with and without animation. The rows are
/// 50 high, 10 more than their estimate, and there are 40 of them, or 41 with `add`. A click on the button below the
/// list does the next step.
fn tops_after_scroll_to_index(add: bool, target: u32) -> Vec<(bool, Option<f32>)> {
    let run = |animated: bool| {
        let (count, items) = (StyleKey::ListItemCount as u32, u32::from(add));
        let add_step = format!(
            r#"function() {{ __bn.attr(list, "data-bake-list-rows", "1:40:0:1"); __bn.style(list, {count}, 41, 0); }},"#
        );
        let scroll = format!(
            r#"function() {{ __bn.attr(list, "data-bake-scroll-index", "1:{target}:{}:{items}"); }}"#,
            u32::from(animated)
        );
        let steps = if add { add_step + &scroll } else { scroll };
        let js = list_with_button(BAKE_LIST_FLAG_DYNAMIC_HEIGHT, &steps);
        let mut host = BakeDesktopHost::new(300.0, 160.0, 1.0);
        host.boot_hermes_and_eval(js.as_bytes(), "scroll_goal.js").expect("list eval");
        settle(&mut host);
        for _ in 0..1 + usize::from(add) {
            assert!(host.handle_click(150.0, 140.0), "SETUP: the button takes the click");
            settle(&mut host);
        }
        let tree = host.a11y_tree().expect("a11y tree");
        assert_eq!(top_of(&tree, "Row 0"), None, "SETUP: the list scrolled");
        top_of(&tree, &format!("Row {target}"))
    };
    [true, false].map(|animated| (animated, run(animated))).to_vec()
}

#[test]
fn scroll_to_index_ends_at_a_row_when_the_rows_are_higher_than_their_estimate() {
    assert_eq!(tops_after_scroll_to_index(false, 20), [(true, Some(0.0)), (false, Some(0.0))]);
}

#[test]
fn scroll_to_index_ends_at_a_new_last_row_when_the_rows_are_higher_than_their_estimate() {
    assert_eq!(tops_after_scroll_to_index(true, 40), [(true, Some(70.0)), (false, Some(70.0))]);
}

/// Where two rows are before and after a commit that adds a row at `at` and gives the list the flags `next`.
fn tops_around_new_flags(start: u32, at: u32, next: u32, names: [&str; 2]) -> [[Option<f32>; 2]; 2] {
    let step = format!(
        r#"function() {{
            __bn.attr(list, "data-bake-list-rows", "1:{at}:0:1");
            __bn.style(list, {}, 41, 0);
            __bn.style(list, {}, {}, 0);
        }}"#,
        StyleKey::ListItemCount as u32,
        StyleKey::ListFlags as u32,
        next | BAKE_LIST_FLAG_DYNAMIC_HEIGHT,
    );
    let js = list_with_button(start | BAKE_LIST_FLAG_DYNAMIC_HEIGHT, &step);
    let mut host = BakeDesktopHost::new(300.0, 160.0, 1.0);
    host.boot_hermes_and_eval(js.as_bytes(), "new_flags.js").expect("list eval");
    settle(&mut host);
    let tops = |host: &mut BakeDesktopHost| {
        let tree = host.a11y_tree().expect("a11y tree");
        names.map(|name| top_of(&tree, name))
    };
    let before = tops(&mut host);
    assert!(host.handle_click(150.0, 140.0), "SETUP: the button takes the click");
    settle(&mut host);
    [before, tops(&mut host)]
}

/// A part of a chat opens behind row 38, and the app turns `stickyToBottom` off in the same commit. The list no longer
/// follows its end, so the rows on the screen stay.
#[test]
fn a_list_at_its_end_that_stops_being_sticky_keeps_its_rows_when_one_comes() {
    let [before, after] = tops_around_new_flags(BAKE_LIST_FLAG_STICKY_BOTTOM, 39, 0, ["Row 38", "Row 39"]);
    assert_eq!(before, [Some(20.0), Some(70.0)], "SETUP: the list is at its end");
    assert_eq!(after, [Some(20.0), Some(70.0)]);
}

#[test]
fn a_list_that_becomes_sticky_when_a_row_comes_goes_to_its_end() {
    let [before, after] = tops_around_new_flags(0, 39, BAKE_LIST_FLAG_STICKY_BOTTOM, ["Row 39", "Row 40"]);
    assert_eq!(before, [None, None], "SETUP: the list is at its top");
    assert_eq!(after, [Some(20.0), Some(70.0)]);
}

/// Row 0 is at the lower edge of an `inverted` list, and stays there with both values.
#[test]
fn an_inverted_list_stays_at_its_start_when_sticky_changes_and_a_row_comes() {
    let (inverted, both) = (BAKE_LIST_FLAG_INVERTED, BAKE_LIST_FLAG_INVERTED | BAKE_LIST_FLAG_STICKY_BOTTOM);
    for (start, next) in [(both, inverted), (inverted, both)] {
        let tops = tops_around_new_flags(start, 1, next, ["Row 1", "Row 0"]);
        assert_eq!(tops, [[Some(20.0), Some(70.0)]; 2], "from {start} to {next}");
    }
}
