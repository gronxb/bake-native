//! What a relayout of mixed text costs: host paint calls and allocations.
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
.pill { padding: 0 6px; border: 1px solid #0a84ff; border-radius: 6px; background-color: #eef6ff; }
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
        // No inline items at all, a pill, and a line cut by an ellipsis.
        for (class, span_class, texts) in [
            ("p", "", ["two", "longer"]),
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
        assert_eq!((*m.p).inline_items, 0);
        m.doc.set_class_list(m.span, "pill");
        assert_eq!(m.commit(), (1, 1));
        assert_eq!(decoded_paint(&m.doc, m.p).inline_boxes.len(), 1);
    }
}

#[test]
fn placing_a_paragraph_again_allocates_only_its_fragment_texts() {
    unsafe {
        for (class, span_class) in [("p", ""), ("p", "pill"), ("p nowrap", ""), ("p nowrap", "pill")] {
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
