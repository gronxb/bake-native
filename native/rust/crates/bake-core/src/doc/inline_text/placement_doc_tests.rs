//! What a relayout of mixed text costs: host paint calls, host measurements and allocations.
//! Every glyph is half its font size wide (`fixed_measure`), so 8px at 16px.
use super::tests::{decoded_paint, fixed_measure};
use super::*;
use bake_host::{HostCall, MockHostConfig, NativeHostConfig};
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

/// Counts the allocations of the test thread that asks for it.
struct CountAllocations;
thread_local! {
    static ALLOCATIONS: Cell<Option<usize>> = const { Cell::new(None) };
}
#[global_allocator]
static ALLOCATOR: CountAllocations = CountAllocations;

// SAFETY: both operations forward the original pointer and layout to System.
unsafe impl GlobalAlloc for CountAllocations {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        ALLOCATIONS.with(|count| count.set(count.get().map(|n| n + 1)));
        System.alloc(layout)
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        System.dealloc(ptr, layout);
    }
}

const CSS: &str = r#"
.p { width: 240px; height: 24px; font-size: 16px; line-height: 24px; font-family: One, Two; }
.nowrap { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.narrow { width: 60px; }
.clamp2 { -webkit-line-clamp: 2; overflow: hidden; }
.rtl { direction: rtl; }
.pill { padding: 0 6px; border: 1px solid #0a84ff; border-radius: 6px; background-color: #eef6ff; }
.solo { font-family: Three; }
.pair { font-family: Three, Four; }
.other { font-family: Three, Five; }
.unslanted { font-synthesis: weight; }
.real { font-synthesis: none; }
.gone { display: none; }
"#;

struct Mixed {
    doc: Box<Doc<MockHostConfig>>,
    p: *mut Node,
    lead: *mut Node,
    span: *mut Node,
}

/// "Hi ", a span with "one", " end".
unsafe fn mixed(class: &str, span_class: &str) -> Mixed {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    doc.styled_measure = Some(fixed_measure);
    doc.load_stylesheet(CSS);
    let p = doc.create_node(Tag::Text);
    doc.set_class_list(p, class);
    doc.insert_node(doc.root, p, std::ptr::null_mut());
    let mut add = |class: &str, text: &str| {
        let n = doc.create_node(Tag::Text);
        doc.set_class_list(n, class);
        doc.set_text(n, text);
        doc.insert_node(p, n, std::ptr::null_mut());
        n
    };
    let lead = add("", "Hi ");
    let span = add(span_class, "one");
    add("", " end");
    doc.commit(300., 200.);
    Mixed { doc, p, lead, span }
}

impl Mixed {
    /// Commits and counts the paragraph's `(paint, text)` host calls.
    unsafe fn commit(&mut self) -> (usize, usize) {
        self.doc.host.calls.clear();
        self.doc.commit(300., 200.);
        let id = MockHostConfig::view_from_raw((*self.p).view);
        let calls = &self.doc.host.calls;
        let count = |f: &dyn Fn(&HostCall) -> bool| calls.iter().filter(|c| f(c)).count();
        (
            count(&|c| matches!(c, HostCall::SetVisual { view, .. } if *view == id)),
            count(&|c| matches!(c, HostCall::SetText { view, .. } if *view == id)),
        )
    }

    unsafe fn color(&mut self, argb: u32) {
        self.doc.set_style(self.span, StyleKey::Color, f64::from(argb), UNIT_POINT);
    }

    unsafe fn run_text_and_color(&self) -> (String, u32) {
        let id = MockHostConfig::view_from_raw((*self.p).view);
        let run = &self.doc.host.views[&id].text_runs.as_ref().unwrap().runs[1];
        (run.text.clone(), run.argb)
    }
}

#[test]
fn a_text_or_color_change_with_equal_paint_items_makes_no_paint_call() {
    unsafe {
        // Text alone, a pill, and a line cut by an ellipsis.
        for (class, span_class, texts) in [
            ("p", "", ["two", "six"]),
            ("p", "pill", ["two", "six"]),
            ("p nowrap narrow", "", ["two", "six"]),
            ("p nowrap narrow", "pill", ["two", "six"]),
        ] {
            let mut m = mixed(class, span_class);
            for text in texts {
                m.doc.set_text(m.span, text);
                assert_eq!(m.commit(), (0, 1), "{class} {span_class}: text {text}");
                assert_eq!(m.run_text_and_color().0, text);
            }
            for argb in [0xff11_2233, 0xff44_5566] {
                m.color(argb);
                assert_eq!(m.commit(), (0, 1), "{class} {span_class}: color {argb:x}");
                assert_eq!(m.run_text_and_color().1, argb);
            }
        }
    }
}

/// The items name the places of the pieces, so a text of another width sends them with its runs, in one call.
#[test]
fn a_text_that_moves_the_pieces_behind_it_makes_one_paint_call() {
    unsafe {
        let mut m = mixed("p", "");
        let end = |m: &Mixed| decoded_paint(&m.doc, m.p).inline_texts[2].xywh[0];
        let before = end(&m);
        m.doc.set_text(m.span, "longer");
        assert_eq!(m.commit(), (1, 1));
        assert_eq!(end(&m) - before, 24.0, "three more characters before it");
    }
}

#[test]
fn a_pill_that_moves_or_is_repainted_makes_one_paint_call() {
    unsafe {
        let mut m = mixed("p", "pill");
        let before = decoded_paint(&m.doc, m.p).inline_boxes[0].xywh[0];
        m.doc.set_text(m.lead, "Hello ");
        assert_eq!(m.commit(), (1, 1));
        let paint = decoded_paint(&m.doc, m.p);
        assert_eq!(paint.inline_boxes[0].xywh[0] - before, 24.0, "three more characters before it");
        assert_eq!(paint.inline_texts.len(), 3);

        // Its own paint: the runs stay as they are.
        m.doc.set_style(m.span, StyleKey::BackgroundColor, f64::from(0xff00_aa00u32), UNIT_POINT);
        assert_eq!(m.commit(), (1, 0));
        assert_eq!(decoded_paint(&m.doc, m.p).inline_boxes[0].bg_argb, 0xff00_aa00);

        // A pill that appears and one that goes away.
        m.doc.set_class_list(m.span, "");
        m.doc.set_style(m.span, StyleKey::BackgroundColor, 0., crate::style_keys::UNIT_UNSET);
        assert_eq!(m.commit().0, 1);
        assert!(decoded_paint(&m.doc, m.p).inline_boxes.is_empty());
        assert_eq!((*m.p).inline_items, 3, "the text stays");
        m.doc.set_class_list(m.span, "pill");
        assert_eq!(m.commit(), (1, 1), "another class sends the runs again");
        assert_eq!(decoded_paint(&m.doc, m.p).inline_boxes.len(), 1);
    }
}

#[test]
fn placing_a_paragraph_again_allocates_only_its_fragment_texts() {
    unsafe {
        for (class, span_class) in [("p", ""), ("p", "pill"), ("p nowrap", ""), ("p nowrap", "pill"), ("p", "solo")] {
            let mut m = mixed(class, span_class);
            let frame = (*m.p).applied.frame.unwrap();
            // (positioned already, allocations): one text for each of the three fragments.
            for (positioned, want) in [(true, 0), (false, 3), (true, 0), (false, 3)] {
                (*m.p).paragraph.as_mut().unwrap().positioned = positioned;
                let mut stats = CommitStats::default();
                ALLOCATIONS.set(Some(0));
                let changes = m.doc.place_paragraph(m.p, frame, &mut stats);
                let allocations = ALLOCATIONS.replace(None).unwrap();
                assert_eq!(allocations, want, "{class} {span_class}, positioned: {positioned}");
                assert_eq!(changes, Default::default(), "{class} {span_class}: nothing is new for the host");
            }
        }
    }
}

/// The host has the lines of every paragraph. It gets them once, and again only when they are other ones.
#[test]
fn a_commit_that_does_not_change_a_paragraph_sends_and_allocates_nothing_for_it() {
    for class in ["p", "p clamp2"] {
        unsafe { nothing_for_an_unchanged_paragraph(class) };
    }
}

unsafe fn nothing_for_an_unchanged_paragraph(class: &str) {
    unsafe {
        let mut m = mixed(class, "");
        assert_eq!(decoded_paint(&m.doc, m.p).inline_texts.len(), 3, "SETUP: the host has the three fragments");
        // The paragraph has a box of a fixed size, so the other text moves nothing of it.
        let other = m.doc.create_node(Tag::Text);
        // Its own box takes its size from the text, so another text needs a layout.
        m.doc.set_class_list(other, "solo");
        m.doc.set_text(other, "before");
        m.doc.insert_node(m.doc.root, other, std::ptr::null_mut());
        assert_eq!(m.commit(), (0, 0), "another text comes");
        let layouts = m.doc.layout_runs;
        m.doc.set_text(other, "after and longer");
        assert_eq!(m.commit(), (0, 0), "the other text changes");
        assert!(m.doc.layout_runs > layouts, "SETUP: that commit had a layout");
        m.doc.set_style(other, StyleKey::Color, f64::from(0xff11_2233u32), UNIT_POINT);
        assert_eq!(m.commit(), (0, 0), "the other text has a new color");

        let frame = (*m.p).applied.frame.unwrap();
        for place in [true, false] {
            let mut stats = CommitStats::default();
            ALLOCATIONS.set(Some(0));
            let changes = if place {
                m.doc.place_paragraph(m.p, frame, &mut stats)
            } else {
                m.doc.refresh_paragraph_visuals(m.p, frame)
            };
            let allocations = ALLOCATIONS.replace(None).unwrap();
            assert_eq!((allocations, changes), (0, Default::default()), "placed again: {place}");
        }

        // The control: its own text is sent.
        m.doc.set_text(m.span, "longer");
        assert_eq!(m.commit(), (1, 1), "its own text changes");
    }
}

/// What a paragraph that only moved costs: its items are written into the host's words, and nothing else.
#[test]
fn writing_the_inline_items_from_a_snapped_corner_allocates_nothing() {
    unsafe {
        let m = mixed("p", "pill");
        let mut items = [bake_host::paint::PaintItem::default(); 8];
        let count = (*m.p).inline_items as usize;
        assert!((*m.p).inline_items > 3, "a box and three texts");
        let corner = crate::doc::snap::SnappedCorner::new([-0.19, 0., 0., 0.095], 2.625);
        ALLOCATIONS.set(Some(0));
        crate::doc::display_list::record_inline((*m.p).paragraph.as_ref().unwrap(), items[..count].iter_mut(), corner);
        assert_eq!(ALLOCATIONS.replace(None), Some(0));
        let exact = decoded_paint(&m.doc, m.p).inline_boxes[0].xywh;
        assert_ne!(items[0].xywh, exact, "the box was written");
    }
}

/// Another layout that leaves the text where it was costs nothing for its image.
#[test]
fn placing_an_image_again_makes_no_host_call_and_no_allocation() {
    unsafe {
        for (class, span_class) in [("p", ""), ("p", "pill")] {
            let mut m = mixed(class, span_class);
            let icon = m.doc.create_node(Tag::Image);
            m.doc.set_intrinsic_size(icon, 16., 16.);
            m.doc.insert_node(m.p, icon, m.span);
            m.commit();
            assert!((*icon).view_attached);
            let (frame, origin) = ((*m.p).applied.frame.unwrap(), m.doc.snapped_origin(m.p));
            m.doc.host.calls.clear();
            let mut stats = CommitStats::default();
            ALLOCATIONS.set(Some(0));
            m.doc.place_paragraph(m.p, frame, &mut stats);
            m.doc.apply_images(m.p, true, origin, frame, &mut stats);
            assert_eq!(ALLOCATIONS.replace(None), Some(0), "{class} {span_class}");
            assert_eq!((stats.host_calls, m.doc.host.calls.len()), (0, 0), "{class} {span_class}");
        }
    }
}

/// An animation of an image in a line touches the view of that image and nothing of the text around it, and it
/// allocates what the same image outside of a text does.
#[test]
fn a_new_opacity_or_transform_of_an_image_costs_the_same_in_a_text_and_outside() {
    const CHANGES: [&str; 3] = ["style opacity", "direct opacity", "direct transform"];
    let mut wrong = Vec::new();
    let mut outside = Vec::new();
    unsafe {
        for (place, span_opacity) in [("outside", 1.), ("in the text", 1.), ("in a span", 1.), ("in a span", 0.5)] {
            let mut m = mixed("p", "pill");
            m.doc.set_style(m.span, StyleKey::Opacity, span_opacity, UNIT_POINT);
            let icon = m.doc.create_node(Tag::Image);
            m.doc.set_intrinsic_size(icon, 16., 16.);
            let (parent, before) = match place {
                "outside" => (m.doc.root, std::ptr::null_mut()),
                "in the text" => (m.p, m.span),
                _ => (m.span, std::ptr::null_mut()),
            };
            m.doc.insert_node(parent, icon, before);
            m.commit();
            assert!((*icon).view_attached, "SETUP");
            let image = MockHostConfig::view_from_raw((*icon).view);
            for (at, change) in CHANGES.into_iter().enumerate() {
                // The first round fills the buffers that later commits reuse, and a first override changes its owner.
                for round in 0..4 {
                    let value = 0.2 + 0.1 * f64::from(round);
                    m.doc.host.calls.clear();
                    let (layouts, painted) = (m.doc.layout_runs, (*m.p).paint_records);
                    ALLOCATIONS.set(Some(0));
                    match change {
                        "style opacity" => m.doc.set_style(icon, StyleKey::Opacity, value, UNIT_POINT),
                        "direct opacity" => m.doc.set_opacity_direct(icon, value as f32),
                        _ => {
                            let moved = Transform2D { tx: value as f32, ..Transform2D::IDENTITY };
                            assert!(m.doc.set_transform_direct(icon, moved));
                        }
                    }
                    m.doc.commit(300., 200.);
                    let allocations = ALLOCATIONS.replace(None).unwrap();
                    if place == "outside" && round == 1 {
                        outside.push(allocations);
                    }
                    // The mock host notes a paint on the view, not as a call.
                    let view = &m.doc.host.views[&image];
                    let shown = value as f32 * span_opacity as f32;
                    let told = match change {
                        "style opacity" => view.visual.as_ref().unwrap().opacity == shown,
                        "direct opacity" => view.opacity_direct == Some(shown),
                        _ => view.transform.is_some_and(|(t, ..)| t.tx == value as f32),
                    };
                    let told_text = m.doc.host.calls.iter().any(|call| matches!(call, HostCall::SetText { .. }));
                    for (bad, what) in [
                        (!told, "the image has another value"),
                        (told_text, "the host gets the text"),
                        (m.doc.layout_runs != layouts, "a layout ran"),
                        ((*m.p).paint_records != painted, "the text is painted"),
                        (round > 0 && allocations != outside[at], "it allocates more or less than outside"),
                        (round > 0 && at > 0 && allocations > 0, "a direct change allocates"),
                    ] {
                        if bad {
                            let calls = &m.doc.host.calls;
                            wrong.push(format!("{place}, {span_opacity}, {change}, round {round}: {what} ({allocations} allocations, {calls:?})"));
                        }
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "outside {outside:?}, {} wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// What a child with `display: none` adds to a commit is what it added before a text could hold images (measured on
/// a89eb4aba with this test). It has no view to take away.
#[test]
fn a_hidden_child_of_a_text_without_an_image_costs_what_it_cost_before() {
    let mut added = std::collections::BTreeSet::new();
    unsafe {
        for (class, span_class) in [("p", ""), ("p", "pill"), ("p nowrap narrow", "pill")] {
            let costs = [false, true].map(|with_hidden| {
                let mut m = mixed(class, span_class);
                let hidden = m.doc.create_node(if with_hidden { Tag::Text } else { Tag::View });
                if with_hidden {
                    m.doc.set_class_list(hidden, "gone");
                    m.doc.set_text(hidden, "never shown");
                    m.doc.insert_node(m.p, hidden, m.span);
                }
                let mut costs = Vec::new();
                // The first round fills the buffers and caches that later commits reuse.
                for round in 0..3 {
                    for (text, argb, opacity) in [("two", 0xff11_2233u32, 0.5), ("six", 0xff44_5566, 0.75)] {
                        for change in 0..4 {
                            match change {
                                0 => m.doc.set_text(m.lead, text),
                                1 => m.color(argb),
                                2 => m.doc.set_style(m.p, StyleKey::Opacity, opacity, UNIT_POINT),
                                _ => {} // Nothing is new.
                            }
                            m.doc.host.calls.clear();
                            ALLOCATIONS.set(Some(0));
                            let stats = m.doc.commit(300., 200.);
                            let allocations = ALLOCATIONS.replace(None).unwrap();
                            if round > 0 {
                                costs.push((change, stats.host_calls, m.doc.host.calls.clone(), allocations));
                            }
                        }
                    }
                }
                assert!((*hidden).view.is_null() && !(*hidden).view_attached, "it has no view");
                costs
            });
            assert!(costs[0].iter().any(|c| c.1 > 0), "the commits do reach the host");
            for (without, with) in costs[0].iter().zip(&costs[1]) {
                let new: Vec<_> = with.2.iter().filter(|call| !without.2.contains(call)).collect();
                assert!(new.iter().all(|call| matches!(call, HostCall::SetText { .. })), "{class} {span_class}: {new:?}");
                assert_eq!(with.1 - without.1, new.len() as u32, "{class} {span_class}: no call goes and none is doubled");
                added.insert((class, span_class, with.0, new.len(), with.3 as i64 - without.3 as i64));
            }
        }
    }
    let added: Vec<_> = added.into_iter().filter(|a| (a.3, a.4) != (0, 0)).collect();
    // A new opacity (2) sends the text again: a known cost of `main` (#1159).
    let as_before = [("p", "", 46), ("p", "pill", 46), ("p nowrap narrow", "pill", 52)]
        .map(|(class, span, opacity)| [(class, span, 0, 0, 7), (class, span, 1, 0, 6), (class, span, 2, 1, opacity)]);
    assert_eq!(added, as_before.concat(), "(class, class of the span, change, texts sent, allocations)");
}

#[test]
fn a_view_created_again_gets_the_runs_and_items_of_an_unchanged_paragraph() {
    unsafe {
        for (class, span_class) in
            [("p", ""), ("p", "pill"), ("p nowrap narrow", ""), ("p nowrap narrow", "pill")]
        {
            let mut m = mixed(class, span_class);
            let old = MockHostConfig::view_from_raw((*m.p).view);
            let runs = m.doc.host.views[&old].text_runs.clone();
            let items = m.doc.host.paint[&old].clone();
            let (layouts, inline_items) = (m.doc.layout_runs, (*m.p).inline_items);
            assert_eq!(runs.as_ref().unwrap().runs[1].text, "one");

            // Another custom type needs another host view. Nothing in the paragraph changes.
            m.doc.set_custom_type(m.p, 501);
            assert_eq!(m.commit(), (1, 1), "{class} {span_class}: the new view gets both once");
            let new = MockHostConfig::view_from_raw((*m.p).view);
            assert_ne!(new, old, "{class} {span_class}: the view is created again");
            assert!(m.doc.host.views[&old].released);
            assert_eq!(m.doc.layout_runs, layouts, "no layout that could hide a missing update");
            assert_eq!((*m.p).inline_items, inline_items);
            assert_eq!(m.doc.host.views[&new].text_runs, runs, "{class} {span_class}: runs");
            assert_eq!(m.doc.host.paint[&new], items, "{class} {span_class}: paint items");
        }
    }
}

#[test]
fn two_runs_with_inline_paint_reach_a_new_view_and_a_reused_one() {
    unsafe {
        let mut m = mixed("p", "pill");
        let end = *(*m.p).children.last().unwrap();
        m.doc.remove_node(m.p, end);
        m.commit();
        let texts = |m: &Mixed| {
            let id = MockHostConfig::view_from_raw((*m.p).view);
            let runs = &m.doc.host.views[&id].text_runs.as_ref().unwrap().runs;
            runs.iter().map(|r| r.text.clone()).collect::<Vec<_>>()
        };
        let old = MockHostConfig::view_from_raw((*m.p).view);
        assert_eq!(texts(&m), ["Hi ", "one"]);

        // The paragraph has inline items before the view is created again, so their appearance
        // cannot be what sends the runs.
        assert_ne!((*m.p).inline_items, 0);
        m.doc.set_custom_type(m.p, 501);
        assert_eq!(m.commit(), (1, 1));
        let new = MockHostConfig::view_from_raw((*m.p).view);
        assert_ne!(new, old);
        assert_eq!(texts(&m), ["Hi ", "one"]);
        let paint = decoded_paint(&m.doc, m.p);
        assert_eq!((paint.inline_boxes.len(), paint.inline_texts.len()), (1, 2));

        // A list slot shows another row in the same view. Equal widths: the paint stays as it is.
        m.doc.set_text(m.lead, "Yo ");
        m.doc.set_text(m.span, "two");
        assert_eq!(m.commit(), (0, 1));
        assert_eq!(MockHostConfig::view_from_raw((*m.p).view), new);
        assert_eq!(texts(&m), ["Yo ", "two"]);
    }
}

#[test]
fn a_run_uses_its_live_font_list_after_it_shrinks_and_grows_back() {
    unsafe {
        let mut m = mixed("p", "pair");
        let families = |m: &Mixed| {
            let id = MockHostConfig::view_from_raw((*m.p).view);
            let runs = &m.doc.host.views[&id].text_runs.as_ref().unwrap().runs;
            runs.iter().map(|r| r.font_family.clone()).collect::<Vec<_>>()
        };
        assert_eq!(families(&m), ["One, Two", "Three, Four", "One, Two"]);
        for (list, want) in [("pair", "Three, Four"), ("other", "Three, Five"), ("pair", "Three, Four")] {
            let kept = (*m.p).paragraph.as_ref().unwrap().run_families[1].clone();
            m.doc.set_class_list(m.span, "solo");
            assert_eq!(m.commit().1, 1);
            // The old list is still stored. The host must not get it, in this or a later update.
            assert_eq!((*m.p).paragraph.as_ref().unwrap().run_families[1], kept);
            assert_eq!(families(&m), ["One, Two", "Three", "One, Two"]);
            for argb in [0xff11_2233, 0xff44_5566] {
                m.color(argb);
                assert_eq!(m.commit().1, 1);
                assert_eq!(families(&m), ["One, Two", "Three", "One, Two"]);
            }
            m.doc.set_class_list(m.span, list);
            assert_eq!(m.commit().1, 1);
            assert_eq!(families(&m), ["One, Two", want, "One, Two"]);
        }
    }
}

/// The host has the runs of every paragraph already, so a background comes and goes with the paint alone. In a commit
/// that changes the text too, the paint comes before the runs.
#[test]
fn a_background_sends_the_paint_alone_and_before_the_runs_of_another_text() {
    unsafe {
        let mut m = mixed("p", "");
        let end = *(*m.p).children.last().unwrap();
        m.doc.remove_node(m.p, end);
        m.commit();
        let view = MockHostConfig::view_from_raw((*m.p).view);
        assert_eq!((*m.p).inline_items, 2, "SETUP: two pieces of text");
        let layouts = m.doc.layout_runs;
        // This paragraph's paint and text calls, in their order.
        let sent = |m: &Mixed| {
            m.doc.host.calls.iter().filter_map(|c| match c {
                HostCall::SetVisual { view: v, .. } if *v == view => Some("paint".to_owned()),
                HostCall::SetText { view: v, runs } if *v == view => {
                    Some(runs.runs.iter().map(|r| r.text.as_str()).collect::<Vec<_>>().join("|"))
                }
                _ => None,
            }).collect::<Vec<_>>()
        };
        for _ in 0..2 {
            m.doc.set_style(m.span, StyleKey::BackgroundColor, f64::from(0xff00_aa00u32), UNIT_POINT);
            m.commit();
            assert_eq!(sent(&m), ["paint"]);
            let paint = decoded_paint(&m.doc, m.p);
            assert_eq!((paint.inline_boxes.len(), paint.inline_texts.len()), (1, 2));

            m.doc.set_style(m.span, StyleKey::BackgroundColor, 0., crate::style_keys::UNIT_UNSET);
            m.commit();
            assert_eq!(sent(&m), ["paint"]);
            assert_eq!((*m.p).inline_items, 2);
        }
        assert_eq!(m.doc.layout_runs, layouts, "only the style changed");

        // The background goes in the commit that changes the text.
        m.doc.set_style(m.span, StyleKey::BackgroundColor, f64::from(0xff00_aa00u32), UNIT_POINT);
        m.commit();
        m.doc.set_style(m.span, StyleKey::BackgroundColor, 0., crate::style_keys::UNIT_UNSET);
        m.doc.set_text(m.span, "longer");
        m.commit();
        assert_eq!(sent(&m), ["paint", "Hi |longer"]);
        assert_eq!((*m.p).inline_items, 2);
    }
}

thread_local! {
    /// How often the host was asked for the advances of a text.
    static MEASURED: Cell<usize> = const { Cell::new(0) };
}

/// On Android each question is a JNI call. The direction of the text must not add any.
#[test]
fn a_text_is_one_host_measurement_whatever_directions_it_has() {
    unsafe {
        for (name, class, span_class, lead, [short, long], end) in [
            ("plain", "p", "", "Hi ", ["one", "longer"], " end"),
            ("boxes", "p", "pill", "Hi ", ["one", "longer"], " end"),
            ("mixed", "p rtl", "", "אב 120 ", ["RTL", "LONGER"], " גד 45"),
            ("mixed boxes", "p rtl", "pill", "אב 120 ", ["RTL", "LONGER"], " גד 45"),
            ("mixed, left to right", "p", "", "ab 120 ", ["אב", "אבגד"], " cd 45"),
        ] {
            let mut m = mixed(class, span_class);
            m.doc.run_advances = Some(|_, text, _, _, _, direction, _| {
                MEASURED.set(MEASURED.get() + 1);
                let units = text.encode_utf16().count();
                ALLOCATIONS.set(Some(0));
                let end = direction.parts(units).last().map(|(end, _)| end);
                assert_eq!(ALLOCATIONS.replace(None), Some(0), "the cut points allocate");
                assert_eq!(end, Some(units));
                Some(vec![8.; units])
            });
            let last = *(*m.p).children.last().unwrap();
            m.doc.set_text(m.lead, lead);
            m.doc.set_text(last, end);
            // The setup has the short text already, and a commit without a change measures nothing.
            for text in [long, short, long] {
                MEASURED.set(0);
                m.doc.set_text(m.span, text);
                m.commit();
                assert_eq!(MEASURED.get(), 3, "{name}: {text}");
                m.commit();
                assert_eq!(MEASURED.get(), 3, "{name}: the same text again");
            }
        }
    }
}

/// A joined word is one question instead of three. A text without one asks as often as it has texts, and looking for
/// the edges adds no allocation: Arabic with its edges at spaces has as many as Hebrew, which has no such letters.
#[test]
fn only_a_joined_word_changes_the_measurements() {
    unsafe {
        let measure = |lead: &str, span: [&str; 2], end: &str| {
            let mut m = mixed("p rtl", "");
            m.doc.run_advances = Some(|_, text, _, _, _, _, _| {
                MEASURED.set(MEASURED.get() + 1);
                Some(vec![8.; text.encode_utf16().count()])
            });
            let last = *(*m.p).children.last().unwrap();
            m.doc.set_text(m.lead, lead);
            m.doc.set_text(last, end);
            // The second round has the buffers of the first one.
            for text in [span[0], span[1], span[0]] {
                m.doc.set_text(m.span, text);
                m.doc.commit(300., 200.);
            }
            m.doc.set_text(m.span, span[1]);
            MEASURED.set(0);
            ALLOCATIONS.set(Some(0));
            m.doc.commit(300., 200.);
            (MEASURED.get(), ALLOCATIONS.replace(None).unwrap())
        };
        let (hebrew, allocations) = measure("אב ", ["גד ", "דג "], "הו");
        assert_eq!(hebrew, 3);
        assert_eq!(measure("مح ", ["دم ", "مد "], "حم"), (3, allocations), "Arabic, edges at spaces");
        assert_eq!(measure("مح", ["محم", "حمح"], "حم").0, 1, "one joined word");
    }
}

/// The `font-synthesis` of each run the host has: bit 0 allows a bold, bit 1 a slant.
unsafe fn run_synthesis(doc: &Doc<MockHostConfig>, text: *mut Node) -> Vec<u8> {
    let id = MockHostConfig::view_from_raw((*text).view);
    doc.host.views[&id].text_runs.as_ref().unwrap().runs.iter().map(|r| r.synthesis).collect()
}

#[test]
fn a_run_has_the_font_synthesis_of_its_own_element() {
    unsafe {
        for (class, span_class) in [("p", ""), ("p", "pill")] {
            let mut m = mixed(class, span_class);
            assert_eq!(run_synthesis(&m.doc, m.p), [3, 3, 3], "the initial value");
            for (own, want) in [("unslanted", 1), ("real", 0), ("", 3)] {
                m.doc.set_class_list(m.span, &format!("{span_class} {own}"));
                assert_eq!(m.commit(), (0, 1), "{span_class} {own}: the runs are sent once");
                assert_eq!(run_synthesis(&m.doc, m.p), [3, want, 3], "{span_class} {own}");
                assert_eq!(m.commit(), (0, 0), "{span_class} {own}: an unchanged commit sends nothing");
            }
            m.doc.set_class_list(m.p, "p real");
            m.doc.set_class_list(m.span, &format!("{span_class} unslanted"));
            m.commit();
            assert_eq!(run_synthesis(&m.doc, m.p), [0, 1, 0], "{span_class}: the span keeps its own");
        }

        // The ellipsis is styled as the block is, not as the span it cuts.
        let mut m = mixed("p nowrap narrow real", "unslanted");
        m.commit();
        assert_eq!(run_synthesis(&m.doc, m.p).last(), Some(&0));
    }
}

/// Only the inherited value changes: no text, color, font or size with it.
#[test]
fn a_changed_font_synthesis_of_an_ancestor_reaches_the_runs() {
    unsafe {
        for spans in [&["one"][..], &["Hi ", "one"]] {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.styled_measure = Some(fixed_measure);
            doc.load_stylesheet(CSS);
            let outer = doc.create_node(Tag::View);
            doc.insert_node(doc.root, outer, std::ptr::null_mut());
            let p = doc.create_node(Tag::Text);
            doc.set_class_list(p, "p");
            doc.insert_node(outer, p, std::ptr::null_mut());
            if let [text] = spans {
                doc.set_text(p, text);
            } else {
                for text in spans {
                    let n = doc.create_node(Tag::Text);
                    doc.set_text(n, text);
                    doc.insert_node(p, n, std::ptr::null_mut());
                }
            }
            doc.commit(300., 200.);
            for (class, want) in [("real", 0), ("unslanted", 1), ("", 3)] {
                doc.set_class_list(outer, class);
                doc.commit(300., 200.);
                assert_eq!(run_synthesis(&doc, p), vec![want; spans.len()], "{spans:?} {class}");
            }
        }
    }
}

/// An inline-block is laid out once, also with an image in percent in it, however many boxes are around it.
#[test]
fn an_image_in_percent_costs_the_same_in_one_box_and_in_many() {
    unsafe {
        for every_second in ["", ";width:200px"] {
            // The first document of a thread also fills what all of them share, so its costs do not count.
            let costs = [1, 1, 5, 10].map(|depth| {
                let [percent, pixels] = ["width:50%", "width:40px"].map(|size| {
                    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                    doc.styled_measure = Some(fixed_measure);
                    let mut parent = doc.root;
                    let mut add = |tag: Tag, style: &str| {
                        let node = doc.create_node(tag);
                        doc.set_attr(node, "style", Some(style));
                        doc.insert_node(parent, node, std::ptr::null_mut());
                        parent = node;
                        node
                    };
                    add(Tag::Text, "display:block;width:300px;font-size:16px;line-height:24px");
                    for i in 0..depth {
                        add(Tag::Text, &format!("display:inline-block{}", if i % 2 == 0 { every_second } else { "" }));
                    }
                    let icon = add(Tag::Image, size);
                    doc.set_intrinsic_size(icon, 40., 20.);
                    ALLOCATIONS.set(Some(0));
                    doc.commit(300., 200.);
                    let allocations = ALLOCATIONS.replace(None).unwrap() as isize;
                    assert!((*icon).applied.frame.unwrap().w > 0., "SETUP: {size} in {depth} boxes{every_second}");
                    allocations
                });
                (percent, percent - pixels)
            });
            let [_, one, five, ten] = costs;
            assert!(ten.0 < 3 * five.0, "{every_second:?}: twice the boxes cost about twice as much: {costs:?}");
            assert!(five.1 == one.1 && ten.1 == one.1, "{every_second:?}: more than for an image in px: {costs:?}");
        }
    }
}

/// A touch asks every image in the text. That needs no list of them.
#[test]
fn a_touch_on_a_text_with_images_allocates_what_one_on_a_text_does() {
    unsafe {
        let [text, one, many] = [0, 1, 12].map(|images| {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.styled_measure = Some(fixed_measure);
            let mut add = |parent: *mut Node, tag: Tag, style: &str| {
                let node = doc.create_node(tag);
                doc.set_attr(node, "style", Some(style));
                doc.insert_node(parent, node, std::ptr::null_mut());
                node
            };
            let line = add(std::ptr::null_mut(), Tag::Text, "display:block;width:300px;font-size:16px;line-height:24px");
            let word = add(line, Tag::Text, "");
            let icons: Vec<_> = (0..images).map(|_| add(line, Tag::Image, "width:16px;height:16px")).collect();
            doc.set_text(word, "word");
            let page = doc.root;
            doc.insert_node(page, line, std::ptr::null_mut());
            doc.commit(300., 200.);
            ALLOCATIONS.set(Some(0));
            let found = [8., 32. + 8., 290.].map(|x| doc.hit_test(x, 12.));
            let allocations = ALLOCATIONS.replace(None).unwrap();
            assert_eq!(found[1], icons.first().copied().unwrap_or(line), "SETUP: {images} images");
            allocations
        });
        assert_eq!((one, many), (text, text), "with 1 and with 12 images, and without one");
    }
}
