//! A name follows its source also when that changes late in a commit: in the second restyle, after the focus goes with
//! its element, or in the layout, by a container query. Each name goes to the host once.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::doc::Doc;
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// When the source changes, and the class of the card that makes it change then.
const WHEN: [(&str, &str); 3] = [("the first restyle", "card plain"), ("the second restyle", "card gone"), ("the layout", "card narrow")];

/// `of` has the style `start` until the card gets one of the classes of [`WHEN`], and then `end`. In the second restyle
/// and in the layout it has `early` first.
fn css(of: &str, start: &str, early: &str, end: &str) -> String {
    format!(
        ".card {{ container-type: inline-size; width: 300px }} .narrow {{ width: 100px }} .gone .field {{ display: none }}
        {of} {{ {start} }} .plain {of}, .gone {of} {{ {end} }} .narrow {of}, .gone:focus-within {of} {{ {early} }}
        @container (max-width: 200px) {{ .narrow {of} {{ {end} }} }}"
    )
}

unsafe fn child(doc: &mut MockDoc, parent: *mut Node, tag: Tag, attrs: &[(&str, &str)]) -> *mut Node {
    let node = doc.create_node(tag);
    attrs.iter().for_each(|(name, value)| doc.set_attr(node, name, Some(value)));
    doc.insert_node(parent, node, null_mut());
    node
}

/// A card with a text "old" and its second part "part" in a box, and who can be named by it.
struct Page {
    doc: Box<MockDoc>,
    card: *mut Node,
    text: *mut Node,
    button: *mut Node,
    fields: [*mut Node; 2],
    group: *mut Node,
}

impl Page {
    unsafe fn new(css: &str, in_button: bool, text_attrs: &[(&str, &str)]) -> Page {
        let mut doc = mock_doc();
        doc.set_stylesheet("app.css", css);
        let root = doc.root;
        let button = child(&mut doc, root, Tag::View, if in_button { &[("role", "button")] } else { &[] });
        let fields = ["f", "g"].map(|id| child(&mut doc, root, Tag::TextInput, &[("id", id)]));
        let group = child(&mut doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", "s")]);
        let card = child(&mut doc, button, Tag::View, &[("class", "card")]);
        let around = child(&mut doc, card, Tag::View, &[("class", "box")]);
        let text = child(&mut doc, around, Tag::Text, &[("id", "s"), ("class", "s")]);
        text_attrs.iter().for_each(|(name, value)| doc.set_attr(text, name, Some(value)));
        for (class, words) in [("o", "old"), ("p", "part")] {
            let part = child(&mut doc, text, Tag::Text, &[("class", class)]);
            doc.set_text(part, words);
        }
        let focused = child(&mut doc, card, Tag::View, &[("class", "field")]);
        doc.focus_node(focused, false);
        doc.commit(320.0, 480.0);
        assert!(!doc.input.focused.is_null(), "SETUP");
        Page { doc, card, text, button, fields, group }
    }

    /// The name that the host has of `node`.
    unsafe fn name(&self, node: *const Node) -> String {
        let view = &self.doc.host.views[&MockViewId((*node).view as usize)];
        view.a11y.as_ref().map(|a11y| a11y.label.clone()).unwrap_or_default()
    }

    /// Commits after the card got `class`. Returns how often the host was told a name of `node`.
    unsafe fn turn(&mut self, class: &str, node: *const Node) -> usize {
        self.doc.set_class_list(self.card, class);
        self.doc.host.calls.clear();
        self.doc.commit(320.0, 480.0);
        assert_eq!(self.doc.input.focused.is_null(), class == "card gone", "SETUP: the focus goes with its element");
        let of = MockViewId((*node).view as usize);
        self.doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetA11y { view, .. } if *view == of)).count()
    }
}

const SHOWN: &str = "display: flex";
const GONE: &str = "display: none";

#[test]
fn each_kind_of_name_follows_a_late_change() {
    let changes = [
        ("other words", ".s::before", "content: '*'", "content: '+'", "*oldpart", "+oldpart"),
        ("words go", ".s::before", "content: '*'", "content: ''", "*oldpart", "oldpart"),
        ("a ::before comes", ".s::before", "content: '*'; display: none", "content: '*'; display: inline", "oldpart", "*oldpart"),
        ("a ::before goes", ".s::before", "content: '*'; display: inline", "content: '*'; display: none", "*oldpart", "oldpart"),
        ("a part hides", ".p", "display: inline", GONE, "oldpart", "old"),
        ("upper case", ".s", "text-transform: none", "text-transform: uppercase", "oldpart", "OLDPART"),
    ];
    for who in ["a button around it", "itself", "a field by `for`", "a group by `aria-labelledby`"] {
        for (when, class) in WHEN {
            for (what, of, start, end, before, after) in changes {
                unsafe {
                    let case = format!("{who}, {when}, {what}");
                    let attrs: &[(&str, &str)] = match who {
                        "itself" => &[("role", "heading")],
                        "a field by `for`" => &[("for", "f")],
                        _ => &[],
                    };
                    let mut page = Page::new(&css(of, start, start, end), who == "a button around it", attrs);
                    let named = match who {
                        "a button around it" => page.button,
                        "itself" => page.text,
                        "a field by `for`" => page.fields[0],
                        _ => page.group,
                    };
                    assert_eq!(page.name(named), before, "SETUP: {case}");
                    assert_eq!(page.turn(class, named), 1, "{case}: the host is told once");
                    assert_eq!(page.name(named), after, "{case}");
                    page.turn(class, named);
                    assert_eq!(page.doc.host.calls, [], "{case}: nothing more to send");
                }
            }
        }
    }
}

#[test]
fn a_field_follows_a_label_that_comes_or_goes_late() {
    for (when, class) in WHEN {
        // The label itself, whose parts are no longer in one line as a flex container, and the box around it.
        for (of, words) in [(".s", "old part"), (".box", "oldpart")] {
            for (start, end, before, after) in [(SHOWN, GONE, words, ""), (GONE, SHOWN, "", words)] {
                unsafe {
                    let case = format!("{when}, {of}: {end}");
                    let mut page = Page::new(&css(of, start, start, end), false, &[("for", "f")]);
                    let field = page.fields[0];
                    assert_eq!(page.name(field), before, "SETUP: {case}");
                    assert_eq!(page.turn(class, field), 1, "{case}: the host is told once");
                    assert_eq!(page.name(field), after, "{case}");
                }
            }
        }
    }
}

/// The app changes who the label names, and the words of the label change late in the same commit.
#[test]
fn a_late_change_goes_to_the_field_that_the_label_names_now() {
    let css = css(".s::before", "content: '*'", "content: '*'", "content: '+'");
    for (when, class) in WHEN {
        unsafe {
            let mut page = Page::new(&css, false, &[("for", "f")]);
            let [f, g] = page.fields;
            page.doc.set_attr(page.text, "for", Some("g"));
            assert_eq!(page.turn(class, g), 1, "{when}: the host is told once");
            assert_eq!([page.name(f), page.name(g)], ["", "+oldpart"], "{when}: another `for`");

            let mut page = Page::new(&css, false, &[("for", "f")]);
            let [f, g] = page.fields;
            page.doc.set_attr(f, "id", Some("h"));
            page.doc.set_attr(g, "id", Some("f"));
            assert_eq!(page.turn(class, g), 1, "{when}: the host is told once");
            assert_eq!([page.name(f), page.name(g)], ["", "+oldpart"], "{when}: another id of the field");

            let mut page = Page::new(&css, false, &[("for", "f")]);
            let (root, [f, g]) = (page.doc.root, page.fields);
            let second = child(&mut page.doc, root, Tag::Text, &[("for", "f")]);
            page.doc.set_text(second, "second");
            page.doc.commit(320.0, 480.0);
            assert_eq!([page.name(f), page.name(g)], ["*oldpart second", ""], "SETUP: two labels");
            assert_eq!((page.turn(class, f), page.name(f)), (1, "+oldpart second".into()), "{when}: two labels");
        }
    }
}

/// The words change in the first restyle, and change again later in the same commit.
#[test]
fn a_name_that_changes_early_and_late_is_sent_once() {
    for (when, class) in &WHEN[1..] {
        unsafe {
            let css = css(".s::before", "content: '*'", "content: '-'", "content: '+'");
            let mut page = Page::new(&css, true, &[("for", "f")]);
            let named = [page.button, page.fields[0], page.group];
            assert_eq!(named.map(|node| page.name(node)), ["*oldpart"; 3], "SETUP");
            page.turn(class, named[0]);
            let calls = named.map(|node| {
                let of = MockViewId((*node).view as usize);
                page.doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetA11y { view, .. } if *view == of)).count()
            });
            assert_eq!((named.map(|node| page.name(node)), calls), (["+oldpart"; 3].map(String::from), [1; 3]), "{when}");
        }
    }
}

/// One page goes through four commits: a focus comes, it goes with its element, a container gets narrow, and wide again.
/// A name that was right after one of them is right after the next one.
#[test]
fn a_name_follows_one_late_change_after_another() {
    let css = r#".fi { container-type: inline-size; width: 300px } .narrow .fi { width: 100px } .hide .hd { display: none }
        @container (max-width: 200px) { .fa::after { content: "C" } } .fi:focus-within .fa::after { content: "F" }"#;
    for who in ["for", "aria-labelledby"] {
        unsafe {
            let mut doc = mock_doc();
            doc.set_stylesheet("app.css", css);
            let root = doc.root;
            let outer = child(&mut doc, root, Tag::View, &[]);
            let button = child(&mut doc, outer, Tag::View, &[("class", "fi"), ("role", "button")]);
            let word = child(&mut doc, button, Tag::Text, &[("class", "fa")]);
            doc.set_text(word, "word");
            let focused = child(&mut doc, button, Tag::TextInput, &[("class", "hd")]);
            let label = child(&mut doc, button, Tag::Text, &[("class", "fa"), ("id", "n")]);
            doc.set_text(label, "Name");
            let named = if who == "for" {
                doc.set_attr(label, "for", Some("f"));
                child(&mut doc, root, Tag::TextInput, &[("id", "f")])
            } else {
                child(&mut doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", "n")])
            };
            let name = |doc: &MockDoc| doc.host.views[&MockViewId((*named).view as usize)].a11y.as_ref().unwrap().label.clone();
            doc.commit(320.0, 480.0);
            assert_eq!(name(&doc), "Name", "SETUP: {who}");
            doc.focus_node(focused, false);
            for (class, want) in [("", "NameF"), ("hide", "Name"), ("narrow", "NameC"), ("", "Name")] {
                doc.set_class_list(outer, class);
                doc.commit(320.0, 480.0);
                assert_eq!(name(&doc), want, "{who}, `{class}`");
            }
        }
    }
}

/// A sign that `:focus-within` gives to a text goes with the element that has the focus: from the screen and from the name.
/// When something else goes, the focus stays, and so does the sign. The host hears nothing about the focus in both.
#[test]
fn a_sign_of_focus_within_goes_with_the_focused_element() {
    unsafe {
        for (what, want) in [("the field", "Name"), ("a box around the field", "Name"), ("another element", "Name*")] {
            let mut doc = mock_doc();
            doc.set_stylesheet("app.css", ".card:focus-within .sign::after { content: '*' }");
            let root = doc.root;
            let card = child(&mut doc, root, Tag::View, &[("class", "card")]);
            let around = child(&mut doc, card, Tag::View, &[]);
            let field = child(&mut doc, around, Tag::TextInput, &[]);
            let other = child(&mut doc, card, Tag::TextInput, &[]);
            let text = child(&mut doc, card, Tag::Text, &[("id", "t"), ("class", "sign")]);
            doc.set_text(text, "Name");
            let group = child(&mut doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", "t")]);
            let host = |doc: &MockDoc| {
                let [text, group] = [text, group].map(|node| &doc.host.views[&MockViewId((*node).view as usize)]);
                let shown: String = text.text_runs.as_ref().unwrap().runs.iter().map(|run| run.text.as_str()).collect();
                (shown, group.a11y.as_ref().unwrap().label.clone())
            };
            doc.focus_node(field, false);
            doc.commit(320.0, 480.0);
            assert_eq!(host(&doc), ("Name*".into(), "Name*".into()), "SETUP: {what}");
            doc.host.calls.clear();
            let (parent, goes) = match what {
                "the field" => (around, field),
                "a box around the field" => (card, around),
                _ => (card, other),
            };
            doc.remove_node(parent, goes);
            doc.commit(320.0, 480.0);
            assert_eq!(host(&doc), (want.into(), want.into()), "{what} goes");
            assert_eq!(doc.input.focused.is_null(), goes != other, "{what} goes: the focus");
            assert!(!doc.host.calls.iter().any(|call| matches!(call, HostCall::SetFocus { .. })), "{what} goes: a focus call");
        }
    }
}

/// 40 elements with new names, in the order in which the host hears of them. `reused`: elements go before the last 20
/// come, so that these get used places in the memory and used numbers in the layout.
unsafe fn told_order(source: &str, fixed: bool, reused: bool) -> Vec<usize> {
    let mut doc = mock_doc();
    doc.set_stylesheet("app.css", if fixed { ".t { width: 200px; height: 20px }" } else { "" });
    let root = doc.root;
    let number = |node: *mut Node| u64::from((*node).layout_id) as u32;
    let gone: Vec<_> = (0..20).map(|_| child(&mut doc, root, Tag::View, &[])).collect();
    let numbers: Vec<_> = gone.iter().map(|&node| number(node)).collect();
    let (mut texts, mut named) = (Vec::new(), Vec::new());
    for at in 0..40 {
        if at == 20 && reused {
            for &node in &gone {
                doc.remove_node(root, node);
                Doc::release_node_async(node);
            }
            doc.commit(320.0, 480.0);
        }
        let id = format!("f{at}");
        if at == 0 || source == "for" {
            let text = child(&mut doc, root, Tag::Text, &[("class", "t"), if source == "for" { ("for", &id) } else { ("id", "t") }]);
            doc.set_text(text, "Name");
            texts.push(text);
        }
        named.push(match source {
            "for" => child(&mut doc, root, Tag::TextInput, &[("id", &id)]),
            _ => child(&mut doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", "t")]),
        });
    }
    assert_eq!(named.iter().any(|&node| numbers.contains(&number(node))), reused, "SETUP: a number of the layout is used again");
    doc.commit(320.0, 480.0);
    doc.host.calls.clear();
    texts.iter().rev().for_each(|&text| _ = doc.set_text(text, "Other"));
    let visited = doc.commit(320.0, 480.0).nodes_visited;
    assert_eq!(visited == 0, fixed, "SETUP: {source}: {visited} nodes");
    let place = |view: &MockViewId| named.iter().position(|&node| MockViewId((*node).view as usize) == *view);
    doc.host.calls.iter().filter_map(|call| if let HostCall::SetA11y { view, .. } = call { place(view) } else { None }).collect()
}

/// The host hears of new names in an order that does not change from run to run. 40 elements are too many to be in it by
/// chance. New words in a fixed box need no full commit, and those in a box that grows do.
#[test]
fn names_go_to_the_host_in_a_fixed_order() {
    unsafe {
        for (source, fixed) in [("aria-labelledby", true), ("aria-labelledby", false), ("for", true), ("for", false)] {
            let what = format!("{source}, fixed: {fixed}");
            // A full commit tells them in the order of the page. Without one it is the order in which they were asked: that of
            // the words, and the last label gets new ones first.
            let mut want: Vec<_> = (0..40).collect();
            if fixed && source == "for" {
                want.reverse();
            }
            assert_eq!(told_order(source, fixed, false), want, "{what}");
            // The same page again and again. What is kept between them gives each one other addresses.
            let first = told_order(source, fixed, true);
            let mut kept = Vec::new();
            for page in 1..10 {
                kept.push(vec![0_u8; 3000 * page]);
                assert_eq!(told_order(source, fixed, true), first, "{what}, page {page}");
            }
            let mut all = first;
            all.sort_unstable();
            assert_eq!(all, (0..40).collect::<Vec<_>>(), "{what}: each one once");
        }
    }
}
