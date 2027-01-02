use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::doc::Doc;
use bake_core::ffi::{bake_node_first_child, bake_node_next_sibling};
use bake_core::node::{GeneratedKind, Node};
use bake_core::tags::Tag;
use bake_host::{MockHostConfig, MockViewId, OwnedA11y};

fn make_doc() -> Box<Doc<MockHostConfig>> {
    Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID)
}

// CSS Flexbox §5.1 and §8.2. A generated flex box starts as a row. The mock
// measures "1." at 12px, so its end in a 120px LTR row is at x=120 (left 108).
#[test]
fn before_and_after_justify_their_text_at_the_end_of_a_row() {
    unsafe {
        let mut doc = make_doc();
        doc.load_stylesheet(
            r#".item::before, .item::after {
                content: "1."; display: flex; width: 120px; justify-content: flex-end;
                font-size: 10px; line-height: 20px;
            }
            .item::after { direction: rtl }"#,
        );
        let item = doc.create_node(Tag::View);
        doc.set_class_list(item, "item");
        doc.insert_node(doc.root, item, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        assert_eq!((*item).computed.flex_direction, 1, "the View remains a column");
        let children = &(*item).children;
        assert_eq!(children.len(), 2);
        for (child, kind, left, right) in [
            (children[0], GeneratedKind::Before, 108.0, 0.0),
            (children[1], GeneratedKind::After, 0.0, 108.0),
        ] {
            assert_eq!((*child).generated, Some(kind));
            let text = (*child).applied.text_meta.expect("generated text sent to the host");
            assert_eq!([text.inset_left, text.inset_right], [left, right], "{kind:?}");
        }
    }
}

#[test]
fn removing_an_explicit_column_restores_the_pseudo_elements_row() {
    unsafe {
        let mut doc = make_doc();
        doc.load_stylesheet(
            r#".item::after {
                content: "1."; display: inline-flex; width: 120px; justify-content: flex-end;
                font-size: 10px; line-height: 20px;
            }
            .column::after { flex-direction: column }"#,
        );
        let item = doc.create_node(Tag::View);
        doc.insert_node(doc.root, item, std::ptr::null_mut());
        for (class, direction, left) in [("item column", 1, 0.0), ("item", 0, 108.0)] {
            doc.set_class_list(item, class);
            doc.commit(390.0, 844.0);
            let children = &(*item).children;
            let after = *children.last().expect("::after");
            assert_eq!((*after).generated, Some(GeneratedKind::After));
            assert_eq!((*after).computed.flex_direction, direction, "{class}");
            assert_eq!((*after).applied.text_meta.unwrap().inset_left, left, "{class}");
        }
    }
}

#[test]
fn before_and_after_generate_flex_items_without_leaking_into_author_tree() {
    unsafe {
        let mut doc = make_doc();
        doc.set_stylesheet(
            "test",
            r#"
            .c1-list { margin: 0; padding: 0; width: 240px; }
            .c1-item { flex-direction: row; height: 20px; font-size: 14px; line-height: 20px; }
            .c1-item::before { content: attr(data-n) ". "; color: #6366f1; }
            .c1-item.done::after { content: " (done)"; color: #16a34a; }
            .c1-list::after { content: ""; display: block; height: 6px; background-color: #6366f1; }
            .c1-item:first-child { letter-spacing: 1px; }
            "#,
        );

        let ul = doc.create_node(Tag::View);
        doc.set_class_list(ul, "c1-list");

        let li1 = doc.create_node(Tag::View);
        doc.set_class_list(li1, "c1-item");
        doc.set_attr(li1, "data-n", Some("1"));
        doc.set_text(li1, "First");

        let li2 = doc.create_node(Tag::View);
        doc.set_class_list(li2, "c1-item done");
        doc.set_attr(li2, "data-n", Some("2"));
        doc.set_text(li2, "Second");

        doc.insert_node(ul, li1, std::ptr::null_mut());
        doc.insert_node(ul, li2, std::ptr::null_mut());
        let root = doc.root;
        doc.insert_node(root, ul, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        // 1. ul.c1-list height = 20 + 20 + 6 (from ::after block) = 46.
        let ul_frame = (*ul).applied.frame.expect("ul frame");
        assert_eq!(ul_frame.h, 46.0, "ul height must include 6px ::after block");

        // 2. li1 has ::before ("1. ") + AnonymousText ("First"), laid out on one 20px line.
        let li1_frame = (*li1).applied.frame.expect("li1 frame");
        assert_eq!(li1_frame.h, 20.0);
        let li1_kids = &(*li1).children;
        assert_eq!(li1_kids.len(), 2);
        assert_eq!((*li1_kids[0]).generated, Some(GeneratedKind::Before));
        assert_eq!((*li1_kids[0]).text.as_deref(), Some("1. "));
        assert_eq!((*li1_kids[0]).computed.inherited.color, 0xFF63_66F1);
        assert_eq!((*li1_kids[1]).generated, Some(GeneratedKind::AnonymousText));
        assert_eq!((*li1_kids[1]).text.as_deref(), Some("First"));
        // :first-child still matches li1 even though ul has ::after.
        assert_eq!((*li1).computed.inherited.letter_spacing, 1.0);
        assert_eq!((*li2).computed.inherited.letter_spacing, 0.0);

        // 3. li2 has ::before ("2. ") + AnonymousText ("Second") + ::after (" (done)").
        let li2_frame = (*li2).applied.frame.expect("li2 frame");
        assert_eq!(li2_frame.h, 20.0);
        let li2_kids = &(*li2).children;
        assert_eq!(li2_kids.len(), 3);
        assert_eq!((*li2_kids[0]).text.as_deref(), Some("2. "));
        assert_eq!((*li2_kids[1]).text.as_deref(), Some("Second"));
        assert_eq!((*li2_kids[2]).generated, Some(GeneratedKind::After));
        assert_eq!((*li2_kids[2]).text.as_deref(), Some(" (done)"));
        assert_eq!((*li2_kids[2]).computed.inherited.color, 0xFF16_A34A);

        // 4. Generated children stay invisible to FFI DOM traversal (hydration adoption).
        assert_eq!(bake_node_first_child(ul), li1);
        assert_eq!(bake_node_next_sibling(li1), li2);
        assert!(bake_node_next_sibling(li2).is_null());
        assert!(bake_node_first_child(li1).is_null());
        assert!(bake_node_first_child(li2).is_null());

        // 5. Layout dump reports only real DOM nodes (ul -> li1, li2) with ul h=46 and li texts intact.
        let dump = doc.layout_dump_json();
        assert!(dump.contains("\"text\":\"First\""), "dump: {dump}");
        assert!(dump.contains("\"text\":\"Second\""), "dump: {dump}");
        assert!(!dump.contains("\"1. \""), "pseudo text must not emit extra DOM nodes: {dump}");
        assert!(!dump.contains("\" (done)\""), "pseudo text must not emit extra DOM nodes: {dump}");

        // 6. Dynamic updates: changing attr(data-n) updates ::before, removing .done removes ::after.
        doc.set_attr(li2, "data-n", Some("9"));
        doc.set_class_list(li2, "c1-item");
        doc.commit(390.0, 844.0);
        let li2_kids = &(*li2).children;
        assert_eq!(li2_kids.len(), 2);
        assert_eq!((*li2_kids[0]).text.as_deref(), Some("9. "));
        assert_eq!((*li2_kids[1]).text.as_deref(), Some("Second"));
    }
}

#[test]
fn newly_generated_pseudo_element_with_transition_does_not_start_frame0_transition() {
    unsafe {
        let mut doc = make_doc();
        doc.set_stylesheet(
            "test",
            r#"
            .tab { position: relative; width: 80px; height: 28px; }
            .tab::after {
                content: "";
                position: absolute;
                left: 0;
                right: 0;
                bottom: -5px;
                height: 2px;
                background-color: #0a0a0a;
                opacity: 0;
                transition: opacity 150ms ease;
            }
            .tab.line::after { opacity: 1; }
            "#,
        );

        let btn = doc.create_node(Tag::View);
        doc.set_class_list(btn, "tab");
        doc.set_text(btn, "Account");
        let root = doc.root;
        doc.insert_node(root, btn, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        let after = (*btn)
            .children
            .iter()
            .copied()
            .find(|&c| (*c).generated == Some(GeneratedKind::After))
            .expect("generated ::after node");
        // CSS Transitions Level 1: newly generated pseudo-element has no before-change style,
        // so `opacity: 0` commits immediately on frame 0 instead of transitioning from 1 -> 0.
        assert_eq!(
            (*after).computed.opacity,
            0.0,
            "new ::after with opacity:0 + transition must commit opacity 0 on frame 0"
        );
        assert!(
            doc.motion.is_empty(),
            "new ::after must not start a spurious frame-0 opacity transition"
        );

        // Subsequent style update (`0 -> 1`) DOES have a real before-change style and starts a transition.
        doc.set_class_list(btn, "tab line");
        doc.commit(390.0, 844.0);
        assert!(
            !doc.motion.is_empty(),
            "subsequent ::after opacity change (0 -> 1) should start its transition"
        );
    }
}

/// A `<Text>` with one string has the text itself, and one with more in it has a child for each string.
unsafe fn labelled_page(doc: &mut Doc<MockHostConfig>, tag: Tag, classes: &str, role: Option<&str>, in_child: bool) {
    let (row, element) = (doc.create_node(Tag::View), doc.create_node(tag));
    let root = doc.root;
    doc.set_class_list(row, "row");
    doc.set_class_list(element, classes);
    doc.set_attr(element, "id", Some("label"));
    doc.set_attr(element, "role", role);
    if in_child {
        let text = doc.create_node(Tag::Text);
        doc.set_attr(text, "data-bake-text", Some("1"));
        doc.set_text(text, "some words");
        doc.insert_node(element, text, std::ptr::null_mut());
    } else {
        doc.set_text(element, "some words");
    }
    let named = doc.create_node(Tag::View);
    doc.set_class_list(named, "named");
    doc.set_attr(named, "role", Some("group"));
    doc.set_attr(named, "aria-labelledby", Some("label"));
    doc.insert_node(row, element, std::ptr::null_mut());
    doc.insert_node(row, named, std::ptr::null_mut());
    doc.insert_node(root, row, std::ptr::null_mut());
}

unsafe fn element_of(doc: &Doc<MockHostConfig>) -> *mut Node {
    let row = (&(*doc.root).children)[0];
    (&(*row).children)[0]
}

/// What the host has of the element, of the texts in it and of the box that takes its name from it. A restored paragraph
/// has empty runs too, and they draw nothing.
unsafe fn shown(doc: &Doc<MockHostConfig>) -> Vec<String> {
    let element = element_of(doc);
    let named = (&(*(*element).parent).children)[1];
    let parts = [element, named].into_iter().chain((&(*element).children).iter().copied());
    let views = parts.filter_map(|node| doc.host.views.get(&MockViewId((*node).view as usize)));
    views
        .map(|view| {
            let runs = view.text_runs.iter().flat_map(|all| &all.runs).filter(|run| !run.text.is_empty());
            format!("{:?} {:?} {:?}", runs.collect::<Vec<_>>(), view.frame, view.a11y)
        })
        .collect()
}

/// The words on the screen, without the spaces at the ends of a flex item.
unsafe fn words(doc: &Doc<MockHostConfig>) -> String {
    let element = element_of(doc);
    let parts = std::iter::once(element).chain((&(*element).children).iter().copied());
    let views = parts.filter_map(|node| doc.host.views.get(&MockViewId((*node).view as usize)));
    let runs = views.flat_map(|view| view.text_runs.iter().flat_map(|all| &all.runs));
    runs.map(|run| run.text.trim()).filter(|text| !text.is_empty()).collect::<Vec<_>>().join(" ")
}

unsafe fn name_by_the_label(doc: &Doc<MockHostConfig>) -> String {
    let named = (&(*(*element_of(doc)).parent).children)[1];
    doc.host.views[&MockViewId((*named).view as usize)].a11y.as_ref().unwrap().label.clone()
}

#[test]
fn a_text_beside_a_pseudo_element_is_the_same_on_the_element_and_in_a_child() {
    const SIGNS: [(&str, &str, &str); 3] = [
        ("before", "- some words", "- new"),
        ("after", "some words !", "new !"),
        ("before after", "- some words !", "- new !"),
    ];
    const CSS: &str = ".row { flex-direction: row; align-items: flex-start } .named { width: 10px; height: 10px }
        .before::before { content: \"- \" } .after::after { content: \" !\"; color: red }
        .box { width: 200px; height: 30px } .capitals { text-transform: uppercase }";
    for (signs, first, later) in SIGNS {
        for look in ["", "box", "capitals"] {
            for (tag, role) in [Tag::Text, Tag::View].into_iter().flat_map(|tag| [(tag, None), (tag, Some("heading"))]) {
                for restored in [false, true] {
                    unsafe {
                        let with = format!("{signs} {look}");
                        let [mut own, mut child] = [false, true].map(|in_child| {
                            let mut doc = make_doc();
                            if restored {
                                let mut source = make_doc();
                                labelled_page(&mut source, tag, &with, role, in_child);
                                let bytes = encode_baked_from_doc(&source, CSS, 0, 0, 320.0, 480.0);
                                load_baked(&mut doc, &bytes, None).unwrap();
                            } else {
                                doc.set_stylesheet("app.css", CSS);
                                labelled_page(&mut doc, tag, &with, role, in_child);
                            }
                            doc.commit(320.0, 480.0);
                            doc
                        });
                        let mut check = |step: &str, classes: &str, text: &str, want: &str| {
                            for (doc, in_child) in [(&mut own, false), (&mut child, true)] {
                                let element = element_of(doc);
                                doc.set_class_list(element, classes);
                                let kids = &(*element).children;
                                let run = kids.iter().copied().find(|&kid| (*kid).generated.is_none());
                                doc.set_text(if in_child { run.unwrap() } else { element }, text);
                                // A name from another element does not follow its text yet, so the box asks for it again.
                                let named = (&(*(*element).parent).children)[1];
                                doc.set_attr(named, "aria-labelledby", None);
                                doc.set_attr(named, "aria-labelledby", Some("label"));
                                doc.commit(320.0, 480.0);
                            }
                            let case = format!("{tag:?} `{with}`, role {role:?}, restored {restored}: {step}");
                            let want = if look == "capitals" { want.to_uppercase() } else { want.to_owned() };
                            assert_eq!(words(&child), want, "SETUP: {case}");
                            assert_eq!(name_by_the_label(&child).replace(' ', ""), want.replace(' ', ""), "SETUP: {case}");
                            // A View draws no text of its own. The renderers put each string in it into a child.
                            if tag == Tag::Text {
                                assert_eq!(words(&own), want, "{case}");
                            }
                            // Without a role and a pseudo-element, only a Text with its own text has the role of a text.
                            if classes != look || (tag == Tag::Text && role.is_some()) {
                                assert_eq!(shown(&own), shown(&child), "{case}");
                            }
                        };
                        check("the first screen", &with, "some words", first);
                        check("a new text", &with, "new", later);
                        check("the class goes", look, "new", "new");
                        check("a text without it", look, "some words", "some words");
                        check("the class comes back", &with, "some words", first);
                        check("a class and a text", look, "new", "new");
                        check("both back", &with, "some words", first);
                    }
                }
            }
        }
    }
}

/// A box with a role around a text with a role, `role` on one of the two. `class` on the box chooses the pseudo-elements.
unsafe fn named_page(css: &str, on_box: bool, role: &str, in_child: bool, look: &str, class: &str) -> Box<Doc<MockHostConfig>> {
    let mut doc = make_doc();
    doc.set_stylesheet("app.css", css);
    let (outer, element, root) = (doc.create_node(Tag::View), doc.create_node(Tag::Text), doc.root);
    doc.set_class_list(outer, class);
    doc.set_class_list(element, look);
    doc.set_attr(if on_box { outer } else { element }, "role", Some(role));
    if in_child {
        let text = doc.create_node(Tag::Text);
        doc.set_attr(text, "data-bake-text", Some("1"));
        doc.set_text(text, "word");
        doc.insert_node(element, text, std::ptr::null_mut());
    } else {
        doc.set_text(element, "word");
    }
    doc.insert_node(outer, element, std::ptr::null_mut());
    doc.insert_node(root, outer, std::ptr::null_mut());
    doc.commit(320.0, 480.0);
    doc
}

/// The names that the host has of the box and of the text.
unsafe fn names(doc: &Doc<MockHostConfig>) -> [String; 2] {
    let outer = (&(*doc.root).children)[0];
    [outer, (&(*outer).children)[0]].map(|node| {
        let view = doc.host.views.get(&MockViewId((*node).view as usize));
        view.and_then(|view| view.a11y.as_ref()).map(|a11y| a11y.label.clone()).unwrap_or_default()
    })
}

/// The views of the box and of the text.
unsafe fn named_views(doc: &Doc<MockHostConfig>) -> [MockViewId; 2] {
    let outer = (&(*doc.root).children)[0];
    [outer, (&(*outer).children)[0]].map(|node| MockViewId((*node).view as usize))
}

/// All that the host has of the box and of the text. `None`: nothing that differs from a plain view.
unsafe fn known(doc: &Doc<MockHostConfig>) -> [Option<OwnedA11y>; 2] {
    named_views(doc).map(|view| {
        doc.host.views.get(&view).and_then(|view| view.a11y.clone()).filter(|a11y| {
            a11y.role != 0 || a11y.heading_level != 0 || a11y.flags != 0 || !(a11y.label.is_empty() && a11y.value.is_empty() && a11y.test_id.is_empty())
        })
    })
}

/// How often the host was told a name of each of the two. A pseudo-element in a flex box has a view and a role of its own.
unsafe fn names_sent(doc: &Doc<MockHostConfig>) -> [usize; 2] {
    named_views(doc).map(|of| {
        doc.host.calls.iter().filter(|call| matches!(call, bake_host::HostCall::SetA11y { view, .. } if *view == of)).count()
    })
}

/// One call for an element with something new for the host, and none for another. A new view knows nothing yet.
fn calls_are_right(had: &Option<OwnedA11y>, want: &Option<OwnedA11y>, same_view: bool, calls: usize) -> bool {
    calls == usize::from(if same_view { had != want } else { want.is_some() })
}

/// The expected names are those of Chromium 159 for the same page.
#[test]
fn a_name_follows_a_pseudo_element_that_loses_or_gets_its_words() {
    const CSS: &str = r#".fr { display: flex; flex-direction: row } .ce::after { content: "*" } .on .ce::after { content: "" }
        .ab::before { content: "*"; position: absolute } .on .ab::before { content: "" }"#;
    for (look, with) in [("fr ce", "word *"), ("ab", "* word")] {
        for (on_box, role) in [(false, "heading"), (true, "button"), (true, "link"), (true, "checkbox")] {
            for in_child in [false, true] {
                unsafe {
                    let mut doc = named_page(CSS, on_box, role, in_child, look, "");
                    let case = format!("`{look}`, role {role}, text in a child {in_child}");
                    let at = usize::from(!on_box);
                    assert_eq!(names(&doc)[at], with, "{case}: the first screen");
                    for (class, want) in [("on", "word"), ("", with), ("on", "word")] {
                        doc.host.calls.clear();
                        let outer = (&(*doc.root).children)[0];
                        doc.set_class_list(outer, class);
                        doc.commit(320.0, 480.0);
                        assert_eq!(names(&doc)[at], want, "{case}: class `{class}`");
                        assert_eq!(names_sent(&doc).iter().sum::<usize>(), 1, "{case}: class `{class}`");
                    }
                }
            }
        }
    }
}

#[test]
fn after_a_change_of_a_pseudo_element_the_names_are_those_of_a_new_page() {
    // What one pseudo-element can be: nothing, a box without words, words in the line and words in a box of their own.
    const LOOKS: [&str; 8] = [
        "", r#"content: """#, r#"content: "*""#, r#"content: "+ +""#, r#"content: ""; position: absolute"#,
        r#"content: "*"; position: absolute"#, r#"content: "*"; display: flex"#, r#"content: "*"; visibility: hidden"#,
    ];
    let mut css = String::from(".fr { display: flex; flex-direction: row } .in { display: inline }");
    for (at, look) in LOOKS.iter().enumerate() {
        css += &format!(".b{at} .x::before {{ {look} }} .a{at} .x::after {{ {look} }}");
    }
    let (mut changed, mut new_views, mut wrong) = (0, 0, Vec::new());
    for side in ["b", "a", "b2 a"] {
        for (on_box, role) in [(false, "heading"), (false, "button"), (true, "button"), (true, "heading"), (true, "group")] {
            for (look, in_child) in ["x", "x fr", "x in"].into_iter().flat_map(|look| [(look, false), (look, true)]) {
                let class = |at: usize| format!("{side}{at}");
                let new_pages: Vec<_> =
                    (0..LOOKS.len()).map(|at| unsafe { known(&named_page(&css, on_box, role, in_child, look, &class(at))) }).collect();
                for (from, to) in (0..LOOKS.len()).flat_map(|from| (0..LOOKS.len()).map(move |to| (from, to))) {
                    unsafe {
                        let [old, new] = [from, to].map(|at| &new_pages[at]);
                        let mut doc = named_page(&css, on_box, role, in_child, look, &class(from));
                        for (at, had, want) in [(to, old, new), (from, new, old)] {
                            doc.host.calls.clear();
                            let (outer, views) = ((&(*doc.root).children)[0], named_views(&doc));
                            doc.set_class_list(outer, &class(at));
                            doc.commit(320.0, 480.0);
                            let (got, sent, now) = (known(&doc), names_sent(&doc), named_views(&doc));
                            // A `<Text>` with a pseudo-element has no role of a text, and with a box in it it has a new view.
                            let calls_wrong = (0..2).any(|i| {
                                let label = |a11y: &Option<OwnedA11y>| a11y.as_ref().map(|a11y| a11y.label.clone()).unwrap_or_default();
                                changed += usize::from(label(&had[i]) != label(&want[i]));
                                new_views += usize::from(views[i] != now[i]);
                                !calls_are_right(&had[i], &want[i], views[i] == now[i], sent[i])
                            });
                            if got != *want || calls_wrong {
                                wrong.push(format!("`{}` to `{}`, {side}, `{look}`, role {role} on the box {on_box}, text in a child {in_child}: {got:?}, a new page {want:?}, had {had:?}, calls {sent:?}", LOOKS[from], LOOKS[to]));
                            }
                        }
                    }
                }
            }
        }
    }
    // An equal name that is sent again must not pass.
    unsafe {
        let mut doc = named_page(&css, false, "heading", false, "x", "b2");
        let (had, view) = (known(&doc), named_views(&doc)[1]);
        doc.host.calls.clear();
        assert!(calls_are_right(&had[1], &known(&doc)[1], true, names_sent(&doc)[1]), "SETUP");
        doc.host.calls.push(bake_host::HostCall::SetA11y { view, a11y: had[1].clone().unwrap() });
        assert!(!calls_are_right(&had[1], &known(&doc)[1], true, names_sent(&doc)[1]), "an equal name again is not seen");
    }
    println!("PSEUDO-NAMES {changed} names changed, {new_views} new views, {} steps are wrong", wrong.len());
    assert!(changed > 1000, "SETUP: {changed}");
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong[..wrong.len().min(12)].join("\n"));
}

/// What a desktop reader gets. The element with its own text has the same tree as the one with the text in a child.
#[test]
fn the_accessibility_tree_has_a_text_beside_a_pseudo_element_once() {
    use bake_core::a11y::AxNodeSnapshot;
    fn told(node: &AxNodeSnapshot, out: &mut Vec<[String; 4]>) {
        out.push([format!("{:?}", node.role), node.label.clone(), node.value.clone(), node.text.clone()]);
        node.children.iter().for_each(|child| told(child, out));
    }
    const CSS: &str = r#".before::before { content: "- " } .after::after { content: " !" }"#;
    for signs in ["before", "after", "before after"] {
        for tag in [Tag::Text, Tag::View] {
            for role in [None, Some("heading"), Some("button"), Some("group"), Some("status"), Some("row"), Some("listitem")] {
                unsafe {
                    let [own, child] = [false, true].map(|in_child| {
                        let mut doc = make_doc();
                        doc.set_stylesheet("app.css", CSS);
                        labelled_page(&mut doc, tag, signs, role, in_child);
                        doc.commit(320.0, 480.0);
                        let mut out = Vec::new();
                        told(&doc.a11y_snapshot().unwrap(), &mut out);
                        out
                    });
                    assert_eq!(own, child, "{tag:?} `{signs}`, role {role:?}");
                }
            }
        }
    }
}

/// The `::before` comes to a text inside the named box, by a class of that text. The names are those of Chromium 159.
#[test]
fn a_name_follows_a_pseudo_element_of_a_text_inside() {
    const CSS: &str = r#".no { white-space: normal } .b2::before { content: "*" } .b3::before { content: "+" } .b4::before { content: "" }"#;
    for (role, in_child) in ["heading", "button"].into_iter().flat_map(|role| [(role, false), (role, true)]) {
        unsafe {
            let mut doc = named_page(CSS, true, role, in_child, "", "");
            let inner = (&(*(&(*doc.root).children)[0]).children)[0];
            let steps = [("no b2", "*word", 1), ("no b3", "+word", 1), ("no b4", "word", 1), ("no", "word", 0), ("b4", "word", 0), ("no b2", "*word", 1), ("", "word", 1)];
            for (class, want, sent) in steps {
                doc.host.calls.clear();
                doc.set_class_list(inner, class);
                doc.commit(320.0, 480.0);
                let case = format!("role {role}, text in a child {in_child}: class `{class}`");
                assert_eq!(names(&doc)[0], want, "{case}");
                let outer = MockViewId((*(&(*doc.root).children)[0]).view as usize);
                let calls = doc.host.calls.iter().filter(|call| matches!(call, bake_host::HostCall::SetA11y { view, .. } if *view == outer));
                assert_eq!(calls.count(), sent, "{case}");
            }
        }
    }
}
