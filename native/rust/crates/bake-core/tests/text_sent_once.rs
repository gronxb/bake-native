//! When the whole page restyles, the host gets only the texts that changed for it. A start does this to every page: after
//! the first paint of a restored screen, JavaScript registers the stylesheets that the screen came with.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::{
    baked::{encode_baked_from_doc, load_baked},
    node::Node,
    tags::Tag,
};
use bake_host::{Frame, HostCall, MockViewId, OwnedTextRuns};
use std::{cell::Cell, ptr::null_mut};
use support::{MockDoc, mock_doc};

const SIZE: (f32, f32) = (320., 480.);
const PAGE: &str = ".page { padding-top: env(safe-area-inset-top) } .plain { max-height: 100vh }";
const FONT: &str = ".page { font-family: Own }";

thread_local! {
    /// The app has registered the font `Own`. Its letters are twice as wide as those of the font before it.
    static REGISTERED: Cell<bool> = const { Cell::new(false) };
}

/// Who makes the page: JavaScript, or the `.baked` file of the first screen.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Origin {
    Script,
    Baked,
}

fn new_doc() -> Box<MockDoc> {
    REGISTERED.set(false);
    let mut doc = mock_doc();
    doc.styled_measure = Some(|_, families, text, size, _, _, _, width, _, _| {
        let own = REGISTERED.get() && families.iter().any(|family| family == "Own");
        let mono = families.iter().any(|family| family == "Mono");
        let letter = size
            * if own {
                1.
            } else if mono {
                0.75
            } else {
                0.5
            };
        let all = text.chars().count() as f32 * letter;
        Some((all.min(width), (all / width).ceil().max(1.) * size * 1.25))
    });
    doc
}

unsafe fn add(
    doc: &mut MockDoc,
    parent: *mut Node,
    tag: Tag,
    class: &str,
    text: &str,
) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_class_list(node, class);
    // As the renderers mark a text that stands in a box or beside other texts, without an element of its own.
    if class.is_empty() {
        doc.set_attr(node, "data-bake-text", Some(""));
    }
    if !text.is_empty() {
        doc.set_text(node, text);
    }
    doc.insert_node(parent, node, null_mut());
    node
}

/// One of each kind of text: a plain one, one without an element in a box, and a line with parts, one of them nested.
unsafe fn fill(doc: &mut MockDoc, rows: usize) {
    let root = doc.root;
    let page = add(doc, root, Tag::View, "page", "");
    for _ in 0..rows {
        add(doc, page, Tag::Text, "plain", "some\tplain words of a text");
        let holder = add(doc, page, Tag::View, "holder", "");
        add(doc, holder, Tag::Text, "", "  words in a box ");
        let line = add(doc, page, Tag::Text, "line", "");
        add(doc, line, Tag::Text, "", "un");
        let part = add(doc, line, Tag::Text, "part", "");
        add(doc, part, Tag::Text, "", "believ");
        add(doc, line, Tag::Text, "last", "able words in a line");
    }
}

/// The page after its first paint.
unsafe fn page(from: Origin, css: &str, rows: usize) -> Box<MockDoc> {
    let mut doc = new_doc();
    if from == Origin::Script {
        doc.set_stylesheet("app.css", css);
        fill(&mut doc, rows);
    } else {
        let mut source = mock_doc();
        fill(&mut source, rows);
        let bytes = encode_baked_from_doc(&source, css, 0, 0, SIZE.0, SIZE.1);
        load_baked(&mut doc, &bytes, None).unwrap();
    }
    doc.host.calls.clear();
    doc.commit(SIZE.0, SIZE.1);
    assert_eq!(
        sent(&doc),
        3 * rows,
        "SETUP: the first paint sends each text once"
    );
    doc.host.calls.clear();
    doc
}

/// How many texts the host got since the last `clear`.
fn sent(doc: &MockDoc) -> usize {
    doc.host
        .calls
        .iter()
        .filter(|call| matches!(call, HostCall::SetText { .. }))
        .count()
}

unsafe fn find(from: *mut Node, class: &str) -> *mut Node {
    let mut stack = vec![from];
    while let Some(node) = stack.pop() {
        let n = &*node;
        if n.classes.first().is_some_and(|first| first == class) {
            return node;
        }
        stack.extend(n.children.iter().rev());
    }
    panic!("no .{class}")
}

type Shown = Vec<(MockViewId, Option<Frame>, OwnedTextRuns, Option<Vec<u32>>)>;

/// What the host draws of each text: its box, its runs, and the places of its pieces.
fn shown(doc: &MockDoc) -> Shown {
    let live = doc.host.views.iter().filter(|(_, view)| !view.released);
    live.filter_map(|(id, view)| {
        Some((
            *id,
            view.frame,
            view.text_runs.clone()?,
            doc.host.paint.get(id).cloned(),
        ))
    })
    .collect()
}

/// What the host draws when it gets every text again. What it drew before has to be the same.
unsafe fn sent_again(doc: &mut MockDoc) -> Shown {
    doc.invalidate_font_metrics();
    let (w, h) = (doc.viewport_w, doc.viewport_h);
    doc.commit(w, h);
    shown(doc)
}

/// Changes what the page reads, and no text of it.
type Change = fn(&mut MockDoc, css: &str) -> (f32, f32);

#[test]
fn a_page_that_restyles_to_the_same_texts_sends_none() {
    const SAME: &[(&str, Change)] = &[
        ("the same CSS under another key", |doc, css| {
            unsafe { doc.set_stylesheet("module", css) };
            SIZE
        }),
        ("another height", |_, _| (SIZE.0, 300.)),
        ("both", |doc, css| {
            unsafe { doc.set_stylesheet("module", css) };
            (SIZE.0, 300.)
        }),
        ("the safe area", |doc, _| {
            unsafe { doc.set_root_insets(20., 0., 10., 0.) };
            SIZE
        }),
        ("a rule for nothing on the page", |doc, _| {
            unsafe { doc.load_stylesheet(".other { color: red }") };
            SIZE
        }),
    ];
    let mut wrong = Vec::new();
    for from in [Origin::Script, Origin::Baked] {
        for (font, css) in [
            ("", PAGE.to_owned()),
            ("its own font", format!("{PAGE} {FONT}")),
        ] {
            for (what, change) in SAME.iter().copied() {
                unsafe {
                    // Two kinds of text with a view of their own, and a line with parts: 1,002 texts.
                    let mut doc = page(from, &css, 334);
                    let before = shown(&doc);
                    let (w, h) = change(&mut doc, &css);
                    doc.commit(w, h);
                    let count = sent(&doc);
                    if count != 0 {
                        wrong.push(format!("{from:?}, {font}, {what}: {count} texts"));
                    }
                    let runs = |shown: Shown| {
                        shown
                            .into_iter()
                            .map(|(id, _, runs, _)| (id, runs))
                            .collect::<Vec<_>>()
                    };
                    assert_eq!(
                        runs(shown(&doc)),
                        runs(before),
                        "SETUP: {what} changes no text"
                    );
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// A change of a style: what has it, the declaration before, and the one after.
const STYLES: &[(&str, &str, &str)] = &[
    ("page", "", "color: red"),
    ("page", "", "font-size: 20px"),
    ("page", "", "font-weight: 700"),
    ("page", "", "font-style: italic"),
    ("page", "", "font-family: Mono"),
    ("page", "font-family: Mono", "font-family: Times"),
    ("page", "font-family: Mono", ""),
    ("page", "", "font-synthesis: none"),
    ("page", "", "line-height: 30px"),
    ("page", "", "letter-spacing: 2px"),
    ("page", "", "text-transform: uppercase"),
    ("page", "", "white-space: pre"),
    ("page", "", "word-break: break-all"),
    ("page", "", "tab-size: 2; white-space: pre"),
    ("page", "", "text-align: center"),
    ("page", "", "visibility: hidden"),
    ("page", "", "direction: rtl"),
    ("plain", "", "text-decoration: underline"),
    (
        "plain",
        "",
        "-webkit-line-clamp: 1; display: -webkit-box; -webkit-box-orient: vertical; overflow: hidden",
    ),
    (
        "plain",
        "",
        "overflow: hidden; white-space: nowrap; text-overflow: ellipsis",
    ),
    ("plain", "", "padding: 3px"),
    // The text in the box has no style of its own, and the box cuts the spaces at its ends only as a flex container.
    ("holder", "", "font-family: Mono"),
    // One line in the first font, two in the second.
    ("holder", "width: 120px", "width: 120px; font-family: Mono"),
    ("holder", "", "font-synthesis: none"),
    ("holder", "font-family: Mono", ""),
    ("holder", "", "text-decoration: underline"),
    (
        "holder",
        "white-space: pre-line",
        "white-space: pre-line; display: block",
    ),
    ("holder", "display: block", "display: flex"),
    ("holder", "display: block", "display: grid"),
    ("line", "", "font-family: Mono"),
    ("line", "", "text-decoration: underline"),
    ("part", "", "font-family: Mono"),
    ("part", "font-family: Mono", ""),
    ("part", "", "position: relative; left: 4px"),
    ("part", "", "font-synthesis: none"),
    ("part", "", "color: red"),
    ("part", "", "background-color: red; padding: 2px"),
    ("part", "", "display: none"),
    ("part", "display: none", "display: inline"),
    ("part", "", "display: inline-block"),
];

/// By another stylesheet, as in `bake dev`, and by another class of the element.
#[test]
fn a_text_follows_each_style_that_it_is_drawn_with() {
    let mut wrong = Vec::new();
    for from in [Origin::Script, Origin::Baked] {
        for by_class in [false, true] {
            for (on, before, after) in STYLES.iter().copied() {
                // Another class takes no declaration away.
                if by_class && after.is_empty() {
                    continue;
                }
                unsafe {
                    let base = format!("{PAGE} .{on} {{ {before} }}");
                    let css = if by_class {
                        format!("{base} .{on}.new {{ {after} }}")
                    } else {
                        base
                    };
                    let mut doc = page(from, &css, 1);
                    let old = shown(&doc);
                    if by_class {
                        let node = find(doc.root, on);
                        doc.set_class_list(node, &format!("{on} new"));
                    } else {
                        doc.replace_stylesheet(&format!("{PAGE} .{on} {{ {after} }}"));
                    }
                    doc.commit(SIZE.0, SIZE.1);
                    let now = shown(&doc);
                    let case =
                        format!("{from:?}, by class: {by_class}, .{on}: `{before}` to `{after}`");
                    if now == old {
                        wrong.push(format!("{case}: nothing changed"));
                    }
                    let again = sent_again(&mut doc);
                    if now != again {
                        let of = |shown: &Shown, all: &Shown| {
                            shown
                                .iter()
                                .filter(|text| !all.contains(text))
                                .map(|text| format!("{text:?}"))
                                .collect::<Vec<_>>()
                        };
                        wrong.push(format!(
                            "{case}: {:#?}, not {:#?}",
                            of(&now, &again),
                            of(&again, &now)
                        ));
                    }
                }
            }
        }
    }
    assert!(
        wrong.is_empty(),
        "{} wrong: {}",
        wrong.len(),
        wrong.join("\n")
    );
}

/// What is around the page changed. The host can draw the same text in another way then, so it gets each one again.
#[test]
fn a_text_follows_what_is_around_the_page() {
    const AROUND: &[(&str, bool, Change)] = &[
        ("the font scale", true, |doc, _| {
            unsafe { doc.set_font_scale(1.5) };
            SIZE
        }),
        ("the pixel ratio", true, |doc, _| {
            unsafe { doc.set_environment(false, 3., false, "en") };
            SIZE
        }),
        ("the pixel ratio, written by the host", true, |doc, _| {
            doc.dpr = 3.;
            SIZE
        }),
        ("the color scheme", true, |doc, _| {
            unsafe { doc.set_environment(true, 1., false, "en") };
            SIZE
        }),
        ("the direction", true, |doc, _| {
            unsafe { doc.set_environment(false, 1., true, "en") };
            SIZE
        }),
        ("the language", true, |doc, _| {
            unsafe { doc.set_environment(false, 1., false, "tr") };
            SIZE
        }),
        ("a font that arrives late", true, |doc, _| {
            REGISTERED.set(true);
            unsafe { doc.invalidate_font_metrics() };
            SIZE
        }),
        ("a width with other lines", false, |_, _| (90., SIZE.1)),
    ];
    let css = format!(
        "{PAGE} {FONT} .page {{ font-size: 1rem }} @media (prefers-color-scheme: dark) {{ .page {{ color: white }} }}"
    );
    for from in [Origin::Script, Origin::Baked] {
        for (what, all, change) in AROUND.iter().copied() {
            unsafe {
                let mut doc = page(from, &css, 1);
                doc.set_environment(false, 1., false, "en");
                doc.commit(SIZE.0, SIZE.1);
                doc.host.calls.clear();
                let old = shown(&doc);
                let (w, h) = change(&mut doc, &css);
                doc.commit(w, h);
                let now = shown(&doc);
                if all {
                    assert_eq!(sent(&doc), 3, "{from:?}, {what}");
                }
                // A language changes nothing that the core gives the host. At another ratio the lines can be the same.
                if !what.contains("language") && !what.contains("ratio") {
                    assert_ne!(now, old, "{from:?}, {what}");
                }
                assert_eq!(now, sent_again(&mut doc), "{from:?}, {what}");
            }
        }
    }
}

/// Without a stylesheet the host gets no font family, and with the first one it gets the initial one.
#[test]
fn the_first_stylesheet_sends_the_texts() {
    unsafe {
        let mut doc = new_doc();
        fill(&mut doc, 1);
        doc.commit(SIZE.0, SIZE.1);
        doc.host.calls.clear();
        doc.set_stylesheet("app.css", ".other { color: red }");
        doc.commit(SIZE.0, SIZE.1);
        assert_eq!(sent(&doc), 3);
        assert_eq!(shown(&doc), sent_again(&mut doc));

        // The last one goes: the initial font goes too.
        doc.host.calls.clear();
        doc.set_stylesheet("app.css", "");
        doc.commit(SIZE.0, SIZE.1);
        assert_eq!(sent(&doc), 3);
        assert_eq!(shown(&doc), sent_again(&mut doc));
    }
}

/// Two changes before one commit: none of them hides what the other one has to send.
#[test]
fn a_change_of_the_page_keeps_the_marks_of_a_text() {
    unsafe {
        for from in [Origin::Script, Origin::Baked] {
            let mut doc = page(from, PAGE, 1);
            let plain = find(doc.root, "plain");
            doc.set_text(plain, "another text");
            doc.set_stylesheet("module", PAGE);
            doc.commit(SIZE.0, 300.);
            assert_eq!(sent(&doc), 1, "{from:?}: the text that changed");
            assert_eq!(shown(&doc), sent_again(&mut doc), "{from:?}");

            doc.host.calls.clear();
            doc.set_environment(false, 2., false, "en");
            doc.set_root_insets(20., 0., 0., 0.);
            doc.commit(SIZE.0, SIZE.1);
            assert_eq!(
                sent(&doc),
                3,
                "{from:?}: another pixel ratio, then the safe area"
            );
        }
    }
}

/// The line has as many parts as before, each drawn as before, and another text.
#[test]
fn a_line_follows_the_display_of_its_parts() {
    const LINES: &[(&str, &str, &str)] = &[
        (
            "one shows and one hides",
            ".b { display: none }",
            ".a { display: none }",
        ),
        (
            "the spaces at the ends of a part",
            "",
            ".a { display: inline-block }",
        ),
    ];
    for (what, before, after) in LINES {
        for by_class in [false, true] {
            unsafe {
                let mut doc = new_doc();
                let after_on_line = after.replace(".a", ".new .a");
                let css = if by_class {
                    // The first rule goes with the old class.
                    format!("{} {after_on_line}", before.replace(".b", ".old .b"))
                } else {
                    (*before).to_owned()
                };
                doc.set_stylesheet("app.css", &format!(".other {{ color: red }} {css}"));
                let root = doc.root;
                let line = add(&mut doc, root, Tag::Text, "old", "");
                add(&mut doc, line, Tag::Text, "a", " first ");
                add(&mut doc, line, Tag::Text, "b", " second ");
                doc.commit(SIZE.0, SIZE.1);
                let old = shown(&doc);
                if by_class {
                    doc.set_class_list(line, "new");
                } else {
                    doc.set_stylesheet("app.css", &format!(".other {{ color: red }} {after}"));
                }
                doc.commit(SIZE.0, SIZE.1);
                let now = shown(&doc);
                let again = sent_again(&mut doc);
                assert_ne!(again, old, "SETUP: {what}, by class: {by_class}");
                assert_eq!(now, again, "{what}, by class: {by_class}");
            }
        }
    }
}

/// The element that is `display: none`, around the text that changes.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Hides {
    TheText,
    ItsBox,
    ItsParagraph,
    ItsPartOfALine,
}

/// What hides the element and shows it again.
#[derive(Clone, Copy, Debug)]
enum By {
    Width,
    AddedSheet,
    ReplacedSheet,
    OwnClass,
    ClassAbove,
}

/// Everything that decides how the page of a hidden text looks.
#[derive(Clone)]
struct Page {
    hides: Hides,
    width: f32,
    app: String,
    extra: &'static str,
    page: String,
    hidden: String,
    text: &'static str,
}

const WIDE: f32 = 320.;
const NARROW: f32 = 240.;
const LOOKS: &str = ".mono { font-family: Mono } .no-synthesis { font-synthesis: none } .pre { white-space: pre } \
    .tab { tab-size: 2 } .break { word-break: break-all }";
const OFF: &str = ".t { display: none }";
const ON: &str = ".t { display: block }";

impl Page {
    fn new(hides: Hides, by: By, hidden: &str) -> Page {
        let app = match by {
            By::Width => format!("{LOOKS} @media (max-width: 300px) {{ {OFF} }}"),
            By::OwnClass => format!("{LOOKS} .off {{ display: none }}"),
            By::ClassAbove => format!("{LOOKS} .above .t {{ display: none }}"),
            By::AddedSheet | By::ReplacedSheet => LOOKS.to_owned(),
        };
        let text = "old\twords  here";
        Page { hides, width: WIDE, app, extra: "", page: "page".to_owned(), hidden: hidden.to_owned(), text }
    }

    /// `over`: the sheet that hides the element stays, as that of a `.baked` file does, so a later rule shows it.
    fn hide(&mut self, by: By, off: bool, over: bool) {
        let rule = if off { OFF } else if over { ON } else { "" };
        match by {
            By::Width => self.width = if off { NARROW } else { WIDE },
            By::AddedSheet => self.extra = rule,
            By::ReplacedSheet => self.app = format!("{LOOKS} {rule}"),
            By::OwnClass if off => self.hidden += " off",
            By::OwnClass => self.hidden = self.hidden.replace(" off", ""),
            By::ClassAbove if off => self.page += " above",
            By::ClassAbove => self.page = self.page.replace(" above", ""),
        }
    }

    unsafe fn fill(&self, doc: &mut MockDoc) {
        let root = doc.root;
        let page = add(doc, root, Tag::View, &self.page, "");
        match self.hides {
            Hides::TheText => {
                add(doc, page, Tag::Text, &self.hidden, self.text);
            }
            Hides::ItsBox => {
                let holder = add(doc, page, Tag::View, &self.hidden, "");
                add(doc, holder, Tag::Text, "", self.text);
            }
            Hides::ItsParagraph => {
                let line = add(doc, page, Tag::Text, &self.hidden, "");
                add(doc, line, Tag::Text, "", self.text);
                let part = add(doc, line, Tag::Text, "part", "");
                add(doc, part, Tag::Text, "", "tail");
            }
            Hides::ItsPartOfALine => {
                let line = add(doc, page, Tag::Text, "line", "");
                add(doc, line, Tag::Text, "", "head ");
                let part = add(doc, line, Tag::Text, &self.hidden, "");
                add(doc, part, Tag::Text, "", self.text);
            }
        }
    }

    unsafe fn open(&self, from: Origin) -> Box<MockDoc> {
        let mut doc = new_doc();
        if from == Origin::Baked {
            let mut source = new_doc();
            self.fill(&mut source);
            let css = format!("{}\n{}", self.app, self.extra);
            let bytes = encode_baked_from_doc(&source, &css, 0, 0, self.width, SIZE.1);
            load_baked(&mut doc, &bytes, None).unwrap();
            doc.commit(self.width, SIZE.1);
        }
        doc.set_stylesheet("app.css", &self.app);
        doc.set_stylesheet("extra.css", self.extra);
        if from == Origin::Script {
            self.fill(&mut doc);
        }
        doc.commit(self.width, SIZE.1);
        doc
    }

    /// Makes `doc`, which shows this page, show `next`. The answer is how many texts the host got.
    unsafe fn go(&mut self, doc: &mut MockDoc, next: Page) -> usize {
        let page = (&(*doc.root).children)[0];
        let first = (&(*page).children)[0];
        let (hidden, text) = match self.hides {
            Hides::TheText => (first, first),
            Hides::ItsBox | Hides::ItsParagraph => (first, (&(*first).children)[0]),
            Hides::ItsPartOfALine => {
                let part = (&(*first).children)[1];
                (part, (&(*part).children)[0])
            }
        };
        doc.host.calls.clear();
        doc.set_stylesheet("app.css", &next.app);
        doc.set_stylesheet("extra.css", next.extra);
        if self.page != next.page {
            doc.set_class_list(page, &next.page);
        }
        if self.hidden != next.hidden {
            doc.set_class_list(hidden, &next.hidden);
        }
        doc.set_text(text, next.text);
        doc.commit(next.width, SIZE.1);
        *self = next;
        sent(doc)
    }
}

/// The texts in the views that are on the screen. A restored line also has empty runs, which draw nothing.
unsafe fn on_screen(doc: &MockDoc) -> Vec<String> {
    let mut texts = Vec::new();
    let mut stack = vec![doc.root];
    while let Some(node) = stack.pop() {
        let n = &*node;
        if !n.is_root && (!n.view_attached || n.view.is_null()) {
            continue;
        }
        let view = doc.host.views.get(&MockViewId(n.view as usize));
        if n.kind == Tag::Text && let Some(all) = view.and_then(|view| view.text_runs.as_ref()) {
            let runs = all.runs.iter().filter(|run| !run.text.is_empty());
            let run = |run: &bake_host::OwnedTextRun| format!("{:?} {} {} {}", run.text, run.font_family, run.synthesis, run.joins_previous);
            texts.push(runs.map(run).collect::<Vec<_>>().join(" + "));
        }
        stack.extend(n.children.iter().rev());
    }
    texts
}

/// What changes while the text is hidden, each step with a commit of its own.
type Steps = &'static [fn(&mut Page)];

/// A hidden text is not sent, and the host still has the old one. It is sent when it shows, also when that is the work of
/// a stylesheet or a media query, which mark no text.
#[test]
fn a_text_that_changed_while_hidden_is_new_when_it_shows() {
    const CHANGES: [(&str, Steps); 9] = [
        ("nothing", &[]),
        ("the text", &[|page| page.text = "new words"]),
        ("the text, twice", &[|page| page.text = "middle", |page| page.text = "new words"]),
        ("the font", &[|page| page.hidden += " mono"]),
        ("font-synthesis", &[|page| page.hidden += " no-synthesis"]),
        ("white-space", &[|page| page.hidden += " pre"]),
        ("tab-size", &[|page| page.hidden += " tab"]),
        ("word-break", &[|page| page.hidden += " break"]),
        ("the font of the page", &[|page| page.page += " mono"]),
    ];
    let (mut cases, mut wrong, mut needless) = (0, Vec::new(), Vec::new());
    for hides in [Hides::TheText, Hides::ItsBox, Hides::ItsParagraph, Hides::ItsPartOfALine] {
        for by in [By::Width, By::AddedSheet, By::ReplacedSheet, By::OwnClass, By::ClassAbove] {
            for (shown_before, from) in
                [(true, Origin::Script), (true, Origin::Baked), (false, Origin::Script), (false, Origin::Baked)]
            {
                for (what, steps) in CHANGES {
                    unsafe {
                        let case = format!("{hides:?}, {by:?}, {from:?}, shown before: {shown_before}, {what}");
                        // A tab has a size only where the spaces stay.
                        let mut page = Page::new(hides, by, if what == "tab-size" { "t pre" } else { "t" });
                        let mut off = page.clone();
                        off.hide(by, true, false);
                        let mut doc = page_shown_or_not(&mut page, off, shown_before, from);
                        let rest = usize::from(hides == Hides::ItsPartOfALine);
                        assert_eq!(on_screen(&doc).len(), rest, "SETUP: {case}: hidden");
                        for step in steps {
                            let mut next = page.clone();
                            step(&mut next);
                            page.go(&mut doc, next);
                        }
                        let mut next = page.clone();
                        next.hide(by, false, from == Origin::Baked && !shown_before);
                        let count = page.go(&mut doc, next);
                        let (now, new) = (on_screen(&doc), on_screen(&page.open(Origin::Script)));
                        assert_eq!(new.len(), 1, "SETUP: {case}: shown");
                        cases += 1;
                        if now != new {
                            wrong.push(format!("{case}: {now:?}, not {new:?}"));
                        }
                        if steps.is_empty() && shown_before && rest == 0 && count != 0 {
                            needless.push(format!("{case}: {count}"));
                        }
                    }
                }
            }
        }
    }
    println!("{cases} cases, {} wrong", wrong.len());
    assert_eq!(cases, 720);
    assert!(wrong.is_empty(), "{} wrong: {}", wrong.len(), wrong.join("\n"));
    assert!(needless.is_empty(), "sent again without a change: {needless:#?}");
}

/// The page with the text hidden. `shown_before`: the host has its text already.
unsafe fn page_shown_or_not(page: &mut Page, off: Page, shown_before: bool, from: Origin) -> Box<MockDoc> {
    if shown_before {
        let mut doc = page.open(from);
        page.go(&mut doc, off);
        return doc;
    }
    *page = off;
    page.open(from)
}
