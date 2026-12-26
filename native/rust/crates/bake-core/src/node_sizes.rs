//! Probe, not for main: what a node's own bytes are, and which parts most nodes leave as they were at the start.
//! `--nocapture` prints them. The two pages are those of the memory probe.
#![allow(unsafe_op_in_unsafe_fn)]
use crate::a11y::{A11yProps, AppliedA11y};
use crate::doc::Doc;
use crate::node::Node;
use crate::style::{Applied, AppliedVisual, StyleComputed};
use crate::tags::Tag;
use bake_host::MockHostConfig;
use std::cell::Cell;
use std::fmt::Debug;
use std::mem::size_of;
use std::ptr::null_mut;

type MockDoc = Doc<MockHostConfig>;

thread_local! {
    static BYTES: Cell<isize> = const { Cell::new(0) };
}

/// Counts the bytes that each thread has. The one allocator of these tests (`placement_doc_tests.rs`) calls it.
pub(crate) fn count(bytes: isize) {
    // A thread that ends frees memory after its counter is gone.
    let _ = BYTES.try_with(|b| b.set(b.get() + bytes));
}

fn size<O, F>(_: fn(&O) -> &F) -> usize {
    size_of::<F>()
}

/// The text of a value, to compare it. A type without `Debug` has none.
struct Shown<'a, T>(&'a T);
impl<T: Debug> Shown<'_, T> {
    fn text(&self) -> Option<String> {
        Some(format!("{:?}", self.0))
    }
}
trait NotShown {
    fn text(&self) -> Option<String> {
        None
    }
}
impl<T> NotShown for Shown<'_, T> {}

macro_rules! sizes {
    ($page:expr, $what:ident, $pairs:expr, $($field:ident)*) => {{
        let pairs: Vec<(&$what, &$what)> = $pairs;
        let mut all = vec![$({
            let texts = pairs.iter().map(|(now, new)| (Shown(&now.$field).text(), Shown(&new.$field).text()));
            let (mut same, mut known) = (0, true);
            for (now, new) in texts {
                known &= now.is_some();
                same += usize::from(now == new);
            }
            (size::<$what, _>(|n| &n.$field), stringify!($field), known.then_some(same))
        }),*];
        let sum: usize = all.iter().map(|f| f.0).sum();
        let idle: usize = all.iter().filter(|f| f.2 == Some(pairs.len())).map(|f| f.0).sum();
        println!(
            "SIZE {}|{}|{} bytes|{} fields|{} of padding|{idle} bytes in fields that no node of the page changed",
            $page, stringify!($what), size_of::<$what>(), all.len(), size_of::<$what>() - sum,
        );
        all.sort_unstable_by(|a, b| b.cmp(a));
        for (bytes, field, same) in all {
            let same = same.map_or("not known".into(), |n| format!("{} of {} nodes differ from a new node", pairs.len() - n, pairs.len()));
            println!("SIZE {}|{}.{field}|{bytes}|{same}", $page, stringify!($what));
        }
    }};
}

const CSS: &str = "
.page { padding: 16px; gap: 12px; }
.mine { align-self: flex-end; max-width: 280px; padding: 10px 14px; border-radius: 18px; background-color: #2563eb; }
.mine-text { font-size: 15px; line-height: 22px; color: #ffffff; }
.answer { gap: 8px; }
.p { font-size: 15px; line-height: 22px; color: #18181b; }
.strong { font-weight: 700; }
.em { font-style: italic; }
.code { font-family: monospace; font-size: 13px; background-color: #f4f4f5; border-radius: 4px; padding: 1px 5px; }
.link { color: #2563eb; text-decoration: underline; }
.list { padding-left: 20px; }
.block { border-radius: 8px; border: 1px solid #e4e4e7; background-color: #fafafa; }
.block-head { flex-direction: row; justify-content: space-between; padding: 6px 12px; }
.lang { font-size: 12px; color: #71717a; }
.across { flex-direction: row; overflow-x: auto; }
.block-text { padding: 12px; font-family: monospace; font-size: 13px; line-height: 19px; color: #18181b; }
.row { flex-direction: row; align-items: center; gap: 12px; padding: 12px; border-radius: 12px; border: 1px solid #e4e4e7;
  background-color: #ffffff; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12); }
.thumb { width: 56px; height: 56px; border-radius: 8px; }
.names { flex: 1; min-width: 0; }
.title { font-size: 16px; font-weight: 600; color: #18181b; }
.note { font-size: 13px; line-height: 18px; color: #71717a; }
.price { font-size: 15px; font-weight: 600; color: #18181b; }
";

const CODE: &str = "export function total(items: Item[]) {\n  let sum = 0;\n  for (const item of items) {\n    \
    if (item.hidden) continue;\n    sum += item.price * item.count;\n  }\n  return sum;\n}\n\n\
    console.log(total(cart));";

struct Page<'a> {
    doc: &'a mut MockDoc,
    held: &'a mut Vec<*mut Node>,
}

impl Page<'_> {
    unsafe fn add(&mut self, parent: *mut Node, kind: Tag, class: &str) -> *mut Node {
        let node = self.doc.create_node(kind);
        self.held.push(node);
        if !class.is_empty() {
            self.doc.set_class_list(node, class);
        }
        if !parent.is_null() {
            self.doc.insert_node(parent, node, null_mut());
        }
        node
    }
    unsafe fn text(&mut self, parent: *mut Node, class: &str, text: &str) -> *mut Node {
        let node = self.add(parent, Tag::Text, class);
        self.doc.set_text(node, text);
        node
    }
    /// A text of several styled runs. Its plain runs are nodes without a class.
    unsafe fn runs(&mut self, parent: *mut Node, role: &str, runs: &[(&str, &str)]) {
        let p = self.add(parent, Tag::Text, "p");
        self.doc.set_attr(p, "role", Some(role));
        for (class, text) in runs {
            let run = self.text(p, class, text);
            if *class == "link" {
                self.doc.set_attr(run, "role", Some("link"));
            }
        }
    }
}

/// One question and one answer.
unsafe fn message(page: &mut Page, top: *mut Node, i: usize) {
    let mine = page.add(top, Tag::View, "mine");
    page.text(mine, "mine-text", &format!("Question {i}: why does the total of my cart include the hidden items?"));
    let answer = page.add(top, Tag::View, "answer");
    page.runs(
        answer,
        "paragraph",
        &[
            ("", "The loop adds "),
            ("strong", "every item"),
            ("", ", also those with "),
            ("code", "hidden"),
            ("", " set. Skip them before the sum, as the "),
            ("link", "guide for lists"),
            ("", " shows. The change is small and touches "),
            ("em", "only one"),
            ("", " function."),
        ],
    );
    let list = page.add(answer, Tag::View, "list");
    page.doc.set_attr(list, "role", Some("list"));
    for (name, rest) in [("cart.ts", " skips the hidden items"), ("cart.test.ts", " has a case for them")] {
        page.runs(list, "listitem", &[("", "\u{2022} "), ("code", name), ("", rest)]);
    }
    let block = page.add(answer, Tag::View, "block");
    let head = page.add(block, Tag::View, "block-head");
    page.text(head, "lang", "typescript");
    let copy = page.text(head, "lang", "Copy");
    page.doc.set_attr(copy, "role", Some("button"));
    let scroll = page.add(block, Tag::ScrollView, "across");
    page.text(scroll, "block-text", CODE);
    page.text(answer, "p", "Run the tests again after the change.");
}

/// A row with an image, a border and a shadow.
unsafe fn row(page: &mut Page, top: *mut Node, i: usize) {
    let row = page.add(top, Tag::View, "row");
    page.doc.set_attr(row, "role", Some("button"));
    page.doc.set_attr(row, "aria-label", Some(&format!("Product {i}")));
    let image = page.add(row, Tag::Image, "thumb");
    page.doc.set_image_source(image, &format!("https://images.example.com/products/{i}/thumb.webp"));
    page.doc.set_attr(image, "alt", Some("Photo of the product"));
    page.doc.set_intrinsic_size(image, 112., 112.);
    let names = page.add(row, Tag::View, "names");
    page.text(names, "title", &format!("Product {i}"));
    page.text(names, "note", "In stock, arrives tomorrow");
    page.text(row, "price", "$24.00");
}

type Part = unsafe fn(&mut Page, *mut Node, usize);

unsafe fn open(doc: &mut MockDoc, held: &mut Vec<*mut Node>, parts: usize, part: Part) -> *mut Node {
    let mut page = Page { doc, held };
    let top = page.add(null_mut(), Tag::View, "page");
    for i in 0..parts {
        part(&mut page, top, i);
    }
    let root = doc.root;
    doc.insert_node(root, top, null_mut());
    doc.commit(390., 844.);
    top
}

/// What each field owns on the heap: the bytes that go when all nodes of the page lose it.
unsafe fn heap(name: &str, held: &[*mut Node], shown: isize) {
    let nodes = (held.len() * size_of::<Node>()) as isize;
    println!("SIZE {name}|shown {shown}|nodes {nodes}|heap beside the nodes {}", shown - nodes);
    let mut known = 0;
    macro_rules! owned {
        ($($($field:ident).+)*) => {$(
            let before = BYTES.get();
            for &node in held {
                (*node).$($field).+ = Default::default();
            }
            let bytes = before - BYTES.get();
            known += bytes;
            println!("SIZE {name}|heap of {}|{bytes}", stringify!($($field).+));
        )*};
    }
    owned!(children style id classes attributes pending_pseudo_css css_computed text balanced_text image_src custom control
        paragraph a11y applied.image_spec applied.background_image applied.a11y);
    println!("SIZE {name}|heap that no field above owns|{}", shown - nodes - known);
}

unsafe fn look(name: &str, parts: usize, part: Part) {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    doc.styled_measure =
        Some(|_, _, text, size, _, _, _, _, _, _| Some((text.chars().count() as f32 * size * 0.5, size * 1.25)));
    doc.load_stylesheet(CSS);
    let mut held = Vec::with_capacity(200 * parts);
    // The tables of the document (layout, caches) grow with the first page and stay.
    let cold = BYTES.get();
    for _ in 0..2 {
        let top = open(&mut doc, &mut held, parts, part);
        doc.host = MockHostConfig::new();
        println!("SIZE {name}|page and document tables since the first page: {} bytes", BYTES.get() - cold);
        doc.remove_node(doc.root, top);
        held.drain(..).for_each(|n| Doc::release_node_async(n));
        doc.commit(390., 844.);
        doc.host = MockHostConfig::new();
    }
    println!("SIZE {name}|tables that stay in the document: {} bytes", BYTES.get() - cold);
    let empty = BYTES.get();
    open(&mut doc, &mut held, parts, part);
    doc.host = MockHostConfig::new();
    let shown = BYTES.get() - empty;
    let new: Vec<Node> = held
        .iter()
        .map(|&n| Node::new((*n).doc, (*n).release_queue.clone(), (*n).kind, false, (*n).layout_id, 1, false))
        .collect();
    let pairs: Vec<(&Node, &Node)> = held.iter().map(|&n| &*n).zip(&new).collect();
    let paragraphs = pairs.iter().filter(|(n, _)| n.paragraph.is_some()).count();
    println!("SIZE {name}|{} nodes, {paragraphs} with a paragraph", pairs.len());
    sizes!(name, Node, pairs.clone(), doc kind is_root parent children walk_index style id classes attributes is_virtual_list element_state generated pending_pseudo_css css_computed container_size computed keyboard_y keyboard_carries direct_transform direct_transform_origin direct_opacity text pending_text_width balanced_text image_src image_natural_size custom control default_width paragraph text_item_insets unbroken_from balanced_from shared_line_limit a11y tab_index relational_key scroll_x scroll_y scroll_limit list_slot_binding list_content_extent handlers layout_id applied paint_span paint_records inline_items paint_colors paint_ring paint_order_dirty layout_reordered reordered children_reordered parked holds_parked stack_key applied_transform_origin dirty refs release_queue attached_to_tree view view_attached host_view_args removed);
    sizes!(name, Applied, pairs.iter().map(|(a, b)| (&a.applied, &b.applied)).collect(), view_kind frame snapped_frame visual transform text_meta snapped_insets unbroken text_applied image_spec custom_floats_applied custom_payload_applied chart_color payload_arg list_config handlers sticky has_lift_candidate place lifted a11y background_image);
    sizes!(name, StyleComputed, pairs.iter().map(|(a, b)| (&a.computed, &b.computed)).collect(), display box_sizing width height min_width max_width min_height max_height aspect_ratio flex flex_grow flex_shrink flex_basis flex_direction flex_wrap align_items align_self align_content justify_content justify_items justify_self gap row_gap column_gap order padding_top padding_right padding_bottom padding_left margin_top margin_right margin_bottom margin_left position top right bottom left z_index overflow_x overflow_y grid_columns grid_rows grid_col_start grid_col_end grid_row_start grid_row_end grid_auto_flow background_color gradient background_clip opacity border_radius_tl border_radius_tr border_radius_br border_radius_bl border_curve border_width_top border_width_right border_width_bottom border_width_left border_color_top border_color_right border_color_bottom border_color_left border_style border_is_ring ring_width ring_color clip_path_empty outline_width outline_color outline_offset shadow filter_blur backdrop_blur appearance_auto field_sizing_content object_fit object_pos_x_pct object_pos_x_px object_pos_y_pct object_pos_y_px touch_action transform has_transform transform_origin_x transform_origin_y transform_origin_px_x transform_origin_px_y inherited text_decoration text_overflow number_of_lines line_color list_item_count list_item_height list_horizontal list_flags);
    sizes!(name, A11yProps, pairs.iter().map(|(a, b)| (&a.a11y, &b.a11y)).collect(), role_override label labelled_by hint described_by error_message value value_text test_id hidden disabled selected modal busy invalid required has_popup checked checked_mixed pressed expanded heading_level live_region range_min range_max range_now);
    println!("SIZE {name}|AppliedA11y {}|AppliedVisual {}", size_of::<AppliedA11y>(), size_of::<AppliedVisual>());
    drop(pairs);
    drop(new);
    heap(name, &held, shown);
    // Its nodes have lost their contents.
    std::mem::forget(doc);
}

unsafe fn new_doc() -> Box<MockDoc> {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    doc.styled_measure =
        Some(|_, _, text, size, _, _, _, _, _, _| Some((text.chars().count() as f32 * size * 0.5, size * 1.25)));
    doc.load_stylesheet(CSS);
    doc
}

/// Adds the bytes that went since the last call to the part of that name, in the order of the first page.
struct Steps {
    before: isize,
    all: Vec<(&'static str, isize)>,
}
impl Steps {
    fn new() -> Self {
        // Room for all, so that the list itself takes nothing while it counts.
        Self { all: Vec::with_capacity(100), before: BYTES.get() }
    }
    fn step(&mut self, part: &'static str) {
        let bytes = self.before - BYTES.get();
        match self.all.iter_mut().find(|p| p.0 == part) {
            Some(p) => p.1 += bytes,
            None => self.all.push((part, bytes)),
        }
        self.before = BYTES.get();
    }
    fn print(&self, name: &str) {
        for (part, bytes) in &self.all {
            println!("PART {name}|{part}|{bytes}");
        }
        println!("PART {name}|sum|{}", self.all.iter().map(|p| p.1).sum::<isize>());
    }
}

unsafe fn parts_of(name: &str, parts: usize, part: Part) {
    let mut held = Vec::with_capacity(200 * parts);
    let mut doc = new_doc();
    let cold = BYTES.get();
    open(&mut doc, &mut held, parts, part);
    doc.host = MockHostConfig::new();
    println!("PART {name}|{} nodes, first page with its tables {}", held.len(), BYTES.get() - cold);
    for (what, count) in doc.layout.probe_sizes() {
        println!("PART {name}|{what}|{count}");
    }

    let mut paragraphs: Vec<*mut Node> = held.iter().copied().filter(|&n| (*n).paragraph.is_some()).collect();
    println!("PART {name}|paragraphs {}", paragraphs.len());
    println!("PART {name}|letters in them {}", paragraphs.iter()
        .flat_map(|&n| (&(*n).children).iter()).map(|&c| (*c).text.as_deref().map_or(0, str::len)).sum::<usize>());
    let mut steps = Steps::new();
    for node in paragraphs.drain(..) {
        let state = (*node).paragraph.as_deref_mut().unwrap();
        state.probe_empty(&mut |part| steps.step(part));
        (*node).paragraph = None;
        steps.step("the state itself");
    }
    steps.print(&format!("{name} paragraphs"));

    let mut steps = Steps::new();
    doc.core.probe_empty(&mut |part| steps.step(part));
    steps.print(&format!("{name} tables"));
    std::mem::forget(doc);

    let mut empty = new_doc();
    let mut steps = Steps::new();
    empty.core.probe_empty(&mut |part| steps.step(part));
    steps.print(&format!("{name} tables without a page"));
    std::mem::forget(empty);
}

#[test]
fn what_tables_and_paragraphs_are_made_of() {
    unsafe {
        parts_of("chat", 25, message);
        parts_of("list", 50, row);
    }
}

#[test]
fn what_a_node_is_made_of() {
    unsafe {
        look("chat", 25, message);
        look("list", 50, row);
    }
}
