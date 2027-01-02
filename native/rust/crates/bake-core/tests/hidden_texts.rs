//! A text that gets other words while it has no box shows them when it comes back, whatever hides and shows it. The host
//! hears of them once, when it shows.
use bake_core::{doc::Doc, node::{DIRTY_SUBTREE, Node}, style::Dim, tags::Tag};
use bake_host::{HostCall, MockHostConfig, MockViewId};
use std::ptr::null_mut;

type MockDoc = Doc<MockHostConfig>;

const CSS: &str = ".fixed { width: 200px; height: 20px } .gone { display: none } .off .rule { display: none }
    .box .query { display: none }
    .box:focus-within .query { display: block } .off .seat { display: none }";

unsafe fn child(doc: &mut MockDoc, parent: *mut Node, tag: Tag, attrs: &[(&str, &str)]) -> *mut Node {
    let node = doc.create_node(tag);
    attrs.iter().for_each(|(name, value)| doc.set_attr(node, name, Some(value)));
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn calls(doc: &MockDoc, text: *mut Node) -> usize {
    let of = MockViewId((*text).view as usize);
    doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetText { view, .. } if *view == of)).count()
}

/// The words that the host has of `text`, by the last call for them.
unsafe fn words(doc: &MockDoc, text: *mut Node) -> String {
    let of = MockViewId((*text).view as usize);
    let sent = doc.host.calls.iter().rev().find_map(|call| match call {
        HostCall::SetText { view, runs } if *view == of => Some(runs.runs.iter().map(|run| run.text.as_str()).collect()),
        _ => None,
    });
    sent.unwrap_or_default()
}

#[test]
fn a_text_that_changes_while_it_is_hidden_comes_back_with_its_new_words() {
    let mut wrong = Vec::new();
    // What hides it: its own class, a class of the box around it, that box itself, or the focus that goes late in the commit,
    // with its element.
    for (hides, class, around) in [("its class", "", ""), ("a rule", "rule", ""), ("the box", "", ""), ("the focus", "query", "box")] {
        for (fixed, kind) in [false, true].into_iter().flat_map(|fixed| ["a text", "a heading", "a button", "a label", "a child"].map(|kind| (fixed, kind))) {
            for when in ["never", "hidden", "twice while hidden", "as it hides", "as it shows", "all in one commit"] {
                unsafe {
                    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                    doc.set_stylesheet("app.css", CSS);
                    let root = doc.root;
                    let outer = child(&mut doc, root, Tag::View, &[("class", around)]);
                    let attrs: &[(&str, &str)] = match kind {
                        "a heading" => &[("role", "heading")],
                        "a button" => &[("role", "button")],
                        "a label" => &[("for", "f")],
                        _ => &[],
                    };
                    let text = child(&mut doc, outer, Tag::Text, attrs);
                    let holder = if kind == "a child" { child(&mut doc, text, Tag::Text, &[("data-bake-text", "1")]) } else { text };
                    _ = doc.set_text(holder, "old");
                    child(&mut doc, root, Tag::TextInput, &[("id", "f")]);
                    let seat = child(&mut doc, outer, Tag::View, &[("class", "seat")]);
                    if hides == "the focus" { doc.focus_node(seat, false); }
                    let own = format!("{class}{}", if fixed { " fixed" } else { "" });
                    doc.set_class_list(text, &own);
                    doc.commit(320.0, 480.0);
                    assert_eq!(words(&doc, text), "old", "SETUP");
                    let show = |doc: &mut MockDoc, shows: bool| match hides {
                        "its class" => doc.set_class_list(text, &if shows { own.clone() } else { format!("{own} gone") }),
                        "the box" => doc.set_class_list(outer, if shows { "" } else { "gone" }),
                        _ => {
                            doc.set_class_list(outer, &if shows { around.to_owned() } else { format!("{around} off") });
                            if shows && hides == "the focus" { doc.focus_node(seat, false); }
                        }
                    };
                    show(&mut doc, false);
                    if !matches!(when, "as it hides" | "all in one commit") {
                        doc.commit(320.0, 480.0);
                    }
                    let before = calls(&doc, text);
                    if when == "twice while hidden" {
                        _ = doc.set_text(holder, "other");
                        doc.commit(320.0, 480.0);
                        _ = doc.set_text(holder, "third");
                    }
                    if when != "never" { _ = doc.set_text(holder, "new"); }
                    if !matches!(when, "as it shows" | "all in one commit") {
                        doc.commit(320.0, 480.0);
                    }
                    let hidden = calls(&doc, text) - before;
                    show(&mut doc, true);
                    doc.commit(320.0, 480.0);
                    let shown = calls(&doc, text) - before - hidden;
                    if when.ends_with("hidden") && (hidden, shown) != (0, 1) {
                        wrong.push(format!("{kind}, fixed {fixed}, {hides} hides it, new words {when}: {hidden} calls while it is hidden, {shown} later"));
                    }
                    if words(&doc, text) != (if when == "never" { "old" } else { "new" }) {
                        wrong.push(format!("{kind}, fixed {fixed}, {hides} hides it, new words {when}: {:?}", words(&doc, text)));
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} of 240 wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// A hidden text gives its words to who names it with `aria-labelledby`, also when they change alone. To its field, a
/// hidden label gives none.
#[test]
fn a_hidden_text_gives_its_new_words_to_who_it_names() {
    for (fixed, hidden, label) in [false, true].into_iter().flat_map(|fixed| {
        ["its class", "the box"].into_iter().flat_map(move |hidden| [false, true].map(|label| (fixed, hidden, label)))
    }) {
        unsafe {
            let mut doc: Box<MockDoc> = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.set_stylesheet("app.css", CSS);
            let root = doc.root;
            let outer = child(&mut doc, root, Tag::View, &[]);
            let text = child(&mut doc, outer, Tag::Text, &[("id", "t")]);
            if label {
                doc.set_attr(text, "for", Some("f"));
            }
            let class = if fixed { "fixed" } else { "" };
            doc.set_class_list(text, class);
            _ = doc.set_text(text, "old");
            let group = child(&mut doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", "t")]);
            let field = child(&mut doc, root, Tag::TextInput, &[("id", "f")]);
            let names = |node: *mut Node| (*node).applied.a11y.as_ref().unwrap().label.clone();
            doc.commit(320.0, 480.0);
            assert_eq!([group, field].map(names), ["old", if label { "old" } else { "" }]);
            match hidden {
                "the box" => doc.set_class_list(outer, "gone"),
                _ => doc.set_class_list(text, &format!("{class} gone")),
            }
            doc.commit(320.0, 480.0);
            assert_eq!([group, field].map(names), ["old", ""]);
            for words in ["new", "newer"] {
                _ = doc.set_text(text, words);
                doc.commit(320.0, 480.0);
                assert_eq!([group, field].map(names), [words, ""], "fixed {fixed}, hidden by {hidden}, a label {label}");
            }
        }
    }
}

/// A text has its own view, then it is a part of a line, where its parent draws it, and then it has its own view again.
/// What changed in between reaches the host, also when the text or its parent was hidden on the way.
#[test]
fn a_text_that_leaves_a_line_has_its_new_words_and_name() {
    let mut wrong = Vec::new();
    for way in ["at once", "its parent hides", "it hides", "it hides, and the line ends with it"] {
        for when in ["never", "in the line", "while it is hidden"] {
            unsafe {
                let mut doc: Box<MockDoc> = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                doc.set_stylesheet("app.css", ".gone { display: none } .apart { display: flex }");
                let root = doc.root;
                let outer = child(&mut doc, root, Tag::Text, &[("class", "apart")]);
                let text = child(&mut doc, outer, Tag::Text, &[("aria-label", "old name")]);
                _ = doc.set_text(text, "old");
                doc.commit(320.0, 480.0);
                let view = MockViewId((*text).view as usize);
                assert_eq!(words(&doc, text), "old", "SETUP");

                doc.set_class_list(outer, "");
                doc.commit(320.0, 480.0);
                assert!(!(*text).view_attached, "SETUP: its parent draws it");
                let change = |doc: &mut MockDoc| {
                    _ = doc.set_text(text, "new");
                    doc.set_attr(text, "aria-label", Some("new name"));
                };
                if when == "in the line" {
                    change(&mut doc);
                    doc.commit(320.0, 480.0);
                }
                match way {
                    "its parent hides" => doc.set_class_list(outer, "gone"),
                    "it hides" => doc.set_class_list(text, "gone"),
                    "it hides, and the line ends with it" => {
                        doc.set_class_list(text, "gone");
                        doc.set_class_list(outer, "apart");
                    }
                    _ => {}
                }
                doc.commit(320.0, 480.0);
                if when == "while it is hidden" {
                    change(&mut doc);
                    doc.commit(320.0, 480.0);
                }
                doc.set_class_list(text, "");
                doc.set_class_list(outer, "apart");
                doc.commit(320.0, 480.0);

                assert_eq!(MockViewId((*text).view as usize), view, "SETUP: the same view");
                assert!((*text).view_attached, "SETUP: a view of its own, {way}");
                let name = doc.host.views[&view].a11y.as_ref().map(|a11y| a11y.label.clone());
                let want = if when == "never" { ("old", "old name") } else { ("new", "new name") };
                if (words(&doc, text).as_str(), name.as_deref()) != (want.0, Some(want.1)) {
                    wrong.push(format!("{way}, changes {when}: {:?} {name:?}", words(&doc, text)));
                }
                doc.host.calls.clear();
                doc.commit(320.0, 480.0);
                assert_eq!(doc.host.calls, [], "{way}, changes {when}: nothing more to send");
            }
        }
    }
    assert!(wrong.is_empty(), "{} of 12 wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// The same for all that a screen reader hears of it, with each source of it that changes while the parent draws the text:
/// then the core keeps an old record of it. The host must have the one of a page that opens so.
#[test]
fn a_text_that_gets_its_own_view_has_the_accessibility_data_of_a_new_page() {
    // On the text itself, or on the element that gives it a name or an error.
    const CHANGES: [(&str, &[(&str, Option<&str>)], &[(&str, Option<&str>)]); 9] = [
        ("a name", &[("aria-label", Some("one"))], &[("aria-label", Some("two"))]),
        ("a name comes", &[], &[("aria-label", Some("two"))]),
        ("a name goes", &[("aria-label", Some("one"))], &[("aria-label", None)]),
        ("a search comes", &[], &[("role", Some("search")), ("aria-label", Some("two"))]),
        ("a search goes", &[("role", Some("search"))], &[("role", None)]),
        ("the name of a search", &[("role", Some("search")), ("aria-label", Some("one"))], &[("aria-label", Some("two"))]),
        ("a heading and a state", &[("role", Some("heading"))], &[("role", Some("button")), ("aria-selected", Some("true"))]),
        ("another source", &[("role", Some("group")), ("aria-labelledby", Some("a"))], &[("aria-labelledby", Some("b"))]),
        ("another error", &[("aria-invalid", Some("true")), ("aria-errormessage", Some("a"))], &[("aria-errormessage", Some("b"))]),
    ];
    unsafe fn set(doc: &mut MockDoc, node: *mut Node, attrs: &[(&str, Option<&str>)]) {
        attrs.iter().for_each(|(name, value)| doc.set_attr(node, name, *value));
    }
    /// The line of the text, the text, and the element with the id `a`. `own`: the text has a view of its own.
    unsafe fn open(own: bool, attrs: &[&[(&str, Option<&str>)]], source: &str) -> (Box<MockDoc>, *mut Node, *mut Node, *mut Node) {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.set_stylesheet("app.css", ".apart { display: flex }");
        let root = doc.root;
        let [a, b] = [("a", source), ("b", "from b")].map(|(id, words)| {
            let node = child(&mut doc, root, Tag::Text, &[("id", id)]);
            _ = doc.set_text(node, words);
            node
        });
        assert!(a != b);
        let outer = child(&mut doc, root, Tag::Text, &[("class", if own { "apart" } else { "" })]);
        let text = child(&mut doc, outer, Tag::Text, &[]);
        _ = doc.set_text(text, "words");
        attrs.iter().for_each(|attrs| set(&mut doc, text, attrs));
        doc.commit(320.0, 480.0);
        assert_eq!((*text).view_attached, own, "SETUP");
        (doc, outer, text, a)
    }
    /// What the host has for the text, and what the core keeps as sent. An empty one is the same as none.
    unsafe fn told(doc: &MockDoc, text: *mut Node) -> String {
        let host = doc.host.views[&MockViewId((*text).view as usize)].a11y.as_ref();
        let host = host.map(|a| (a.role, a.heading_level, a.flags, a.label.clone(), a.value.clone(), a.hint.clone())).unwrap_or_default();
        let kept = (*text).applied.a11y.as_ref().unwrap();
        format!("host {host:?}, kept {:?}", (kept.role, kept.flags, &kept.label, &kept.value, &kept.error))
    }
    let mut wrong = Vec::new();
    for (what, first, then) in CHANGES {
        for had_view in [false, true] {
            for source in ["from a", "new words in a"] {
                for together in [false, true] {
                    unsafe {
                        let (mut doc, outer, text, a) = open(had_view, &[first], "from a");
                        if had_view {
                            doc.set_class_list(outer, "");
                            doc.commit(320.0, 480.0);
                            assert!(!(*text).view_attached, "SETUP: its parent draws it");
                        }
                        _ = doc.set_text(a, source);
                        // `another source` and `another error` keep the first one when only its words change.
                        let then: &[_] = if source != "from a" && what.starts_with("another") { &[] } else { then };
                        set(&mut doc, text, then);
                        if !together {
                            doc.commit(320.0, 480.0);
                        }
                        doc.set_class_list(outer, "apart");
                        doc.commit(320.0, 480.0);
                        let (new, _, new_text, _) = open(true, &[first, then], source);
                        let (now, want) = (told(&doc, text), told(&new, new_text));
                        if now != want {
                            wrong.push(format!("{what}, had a view {had_view}, {source:?}, in one commit {together}: {now}, a new page {want}"));
                        }
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} of 72 wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// The boxes that say "something below changed" while one around them does not. `mark_dirty` stops at such a box, and the
/// next change inside it is lost.
unsafe fn lost_marks(node: *const Node, clean_around: bool) -> usize {
    let marked = (*node).dirty & DIRTY_SUBTREE != 0;
    let inside = |&child: &*mut Node| lost_marks(child, clean_around || !marked);
    usize::from(marked && clean_around) + (*node).children.iter().map(inside).sum::<usize>()
}

/// Each change inside a hidden box is heard, not only the first one: its style and its words are right at once, also for
/// the element that the text names.
#[test]
fn hidden_box_hears_each_change_inside_it() {
    let mut wrong = Vec::new();
    for class in ["", "after"] {
        for what in ["its words", "its class", "its style"] {
            unsafe {
                let mut doc: Box<MockDoc> = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                doc.set_stylesheet("app.css", ".gone { display: none } .after::after { content: '' } .w1 { width: 11px; opacity: 0.1 } .w2 { width: 12px; opacity: 0.2 } .w3 { width: 13px; opacity: 0.3 }");
                let root = doc.root;
                let outer = child(&mut doc, root, Tag::View, &[]);
                let middle = child(&mut doc, outer, Tag::View, &[]);
                let text = child(&mut doc, middle, Tag::Text, &[("id", "t"), ("class", class)]);
                let group = child(&mut doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", "t")]);
                _ = doc.set_text(text, "w0");
                doc.commit(320.0, 480.0);
                doc.set_class_list(outer, "gone");
                doc.commit(320.0, 480.0);
                for round in 1..=3 {
                    match what {
                        "its words" => _ = doc.set_text(text, &format!("w{round}")),
                        "its class" => doc.set_class_list(text, &format!("{class} w{round}")),
                        _ => doc.set_attr(text, "style", Some(&format!("width: {}px; opacity: 0.{round}", 10 + round))),
                    }
                    doc.commit(320.0, 480.0);
                    let name = (*group).applied.a11y.as_ref().unwrap().label.clone();
                    let (width, lost) = ((*text).computed.width, lost_marks(root, false));
                    // `getComputedStyle` ends here.
                    let opacity = doc.computed_style_prop(text, "opacity");
                    let want = match what {
                        "its words" => (format!("w{round}"), Dim::Auto, 0, "1".into()),
                        _ => ("w0".into(), Dim::Point(10.0 + round as f32), 0, format!("0.{round}")),
                    };
                    if (name.clone(), width, lost, opacity.clone()) != want {
                        wrong.push(format!("hidden, class {class:?}, {what}, change {round}: {name:?} {width:?} opacity {opacity}, {lost} marks lost"));
                    }
                }
                doc.set_class_list(outer, "");
                doc.commit(320.0, 480.0);
                let width = (*text).applied.frame.unwrap().w;
                assert_eq!(width == 13.0, what != "its words", "{what}: it shows with its last style");
                assert_eq!(lost_marks(root, false), 0);
            }
        }
    }
    assert!(wrong.is_empty(), "{} of 18 wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// A group takes its name from a text with a `::before`. In an element with `display: none` the `::before` has no words,
/// and the text says its own ones once. The names are those of Chromium 159 for the same page.
#[test]
fn a_hidden_text_gives_its_name_without_its_pseudo_element() {
    let mut wrong = Vec::new();
    for (list, class, chromium) in [("gone", "new", "text"), ("gone", "last", "text"), ("gone", "", "text"), ("", "new", "new text")] {
        // The page has all of it from the start, or the list and the text get their classes later.
        for later in [false, true] {
            unsafe {
                let mut doc: Box<MockDoc> = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                doc.set_stylesheet("app.css", ".gone { display: none } .new::before { content: 'new ' } .last::before { content: 'last ' }");
                let root = doc.root;
                let group = child(&mut doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", "t")]);
                let outer = child(&mut doc, root, Tag::View, &[]);
                let row = child(&mut doc, outer, Tag::View, &[]);
                let text = child(&mut doc, row, Tag::Text, &[("id", "t")]);
                _ = doc.set_text(text, "text");
                if later {
                    doc.commit(320.0, 480.0);
                }
                for (node, class) in [(outer, list), (text, class)] {
                    doc.set_class_list(node, class);
                    if later {
                        doc.commit(320.0, 480.0);
                    }
                }
                doc.commit(320.0, 480.0);
                let view = &doc.host.views[&MockViewId((*group).view as usize)];
                let name = view.a11y.as_ref().map(|a11y| a11y.label.clone()).unwrap_or_default();
                if name != chromium {
                    wrong.push(format!("list `{list}`, class `{class}`, later {later}: {name:?}, Chromium {chromium:?}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} of 8 wrong:\n{}", wrong.len(), wrong.join("\n"));
}
