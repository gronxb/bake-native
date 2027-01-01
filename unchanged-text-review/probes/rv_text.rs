#![allow(unsafe_op_in_unsafe_fn, dead_code)]
mod support;
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_host::{HostCall, MockViewId};
use std::collections::BTreeMap;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind { Boxy, Plain, Run, Field }
#[derive(Clone)]
struct Item { kind: Kind, parent: usize, classes: String, style: Option<String>, text: String, live: bool }
#[derive(Clone)]
struct State { items: Vec<Item>, order: Vec<usize>, sheets: Vec<(Option<String>, String)>, size: (f32, f32), dark: bool, rtl: bool, dpr: f32, locale: &'static str, scale: f32, insets: [f32; 4],
    hover: Option<usize>, active: Option<usize>, focus: Option<usize> }
const TOP: usize = usize::MAX;

impl State {
    fn new(css: &str) -> Self { State { items: vec![], order: vec![], sheets: vec![(Some("app.css".into()), css.into())], size: (320., 480.), dark: false, rtl: false, dpr: 1., locale: "en", scale: 1., insets: [0.; 4], hover: None, active: None, focus: None } }
    fn add(&mut self, kind: Kind, parent: usize, classes: &str, text: &str) -> usize {
        self.items.push(Item { kind, parent, classes: classes.into(), style: None, text: text.into(), live: true });
        self.order.push(self.items.len() - 1); self.items.len() - 1
    }
    fn on_page(&self, mut i: usize) -> bool { loop { if i == TOP { return true; } if !self.items[i].live { return false; } i = self.items[i].parent; } }
}
struct Live { doc: Box<MockDoc>, nodes: Vec<*mut Node> }

fn new_doc() -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.styled_measure = Some(|_, families, text, size, weight, italic, _, width, _, _| {
        let f = match families.first().map(String::as_str) { Some("Mono") => 0.75, Some("Own") => 1.0, Some("Thin") => 0.35, _ => 0.5 };
        let letter = size * f * if weight >= 600 { 1.1 } else { 1. } * if italic { 0.95 } else { 1. };
        let all = text.chars().count() as f32 * letter;
        Some((all.min(width), (all / width.max(letter)).ceil().max(1.) * size * 1.25))
    });
    doc
}

unsafe fn make(doc: &mut MockDoc, item: &Item) -> *mut Node {
    let node = doc.create_node(match item.kind { Kind::Boxy => Tag::View, Kind::Field => Tag::TextInput, _ => Tag::Text });
    doc.set_class_list(node, &item.classes);
    if item.kind == Kind::Run { doc.set_attr(node, "data-bake-text", Some("")); }
    if item.kind == Kind::Field { doc.set_attr(node, "placeholder", Some(&item.text)); }
    else if !item.text.is_empty() { doc.set_text(node, &item.text); }
    if item.style.is_some() { doc.set_attr(node, "style", item.style.as_deref()); }
    node
}

unsafe fn sheets(doc: &mut MockDoc, state: &State) {
    for (key, css) in &state.sheets { match key { Some(k) => doc.set_stylesheet(k, css), None => doc.load_stylesheet(css) } }
}
unsafe fn around(doc: &mut MockDoc, s: &State) {
    doc.set_environment(s.dark, s.dpr, s.rtl, s.locale); doc.set_font_scale(s.scale); doc.set_root_insets(s.insets[0], s.insets[1], s.insets[2], s.insets[3]);
}
unsafe fn fill(doc: &mut MockDoc, state: &State) -> Vec<*mut Node> {
    let mut nodes: Vec<*mut Node> = state.items.iter().map(|i| if i.live { make(doc, i) } else { null_mut() }).collect();
    let root = doc.root;
    for &i in &state.order {
        let p = state.items[i].parent;
        if !state.on_page(i) { nodes[i] = null_mut(); continue; }
        doc.insert_node(if p == TOP { root } else { nodes[p] }, nodes[i], null_mut());
    }
    nodes
}
unsafe fn states(live: &mut Live, s: &State) {
    let at = |o: Option<usize>| o.map_or(null_mut(), |i| live.nodes[i]);
    let (h, a, f) = (at(s.hover), at(s.active), at(s.focus));
    live.doc.input.set_hover(h); live.doc.input.set_active(a); live.doc.focus_node(f, false);
}
unsafe fn build(state: &State, baked: bool) -> Live {
    let mut doc = new_doc();
    around(&mut doc, state);
    let nodes;
    if baked {
        let mut source = new_doc();
        fill(&mut source, state);
        let css = state.sheets.iter().map(|s| s.1.as_str()).collect::<Vec<_>>().join("\n");
        let bytes = encode_baked_from_doc(&source, &css, 0, 0, state.size.0, state.size.1);
        load_baked(&mut doc, &bytes, None).unwrap();
        let mut found = vec![];
        let mut stack = vec![doc.root];
        while let Some(n) = stack.pop() { for c in &(*n).classes { if let Some(k) = c.strip_prefix("id") { found.push((k.parse::<usize>().unwrap(), n)); } } stack.extend((&(*n).children).iter().copied()); }
        let mut all = vec![null_mut(); state.items.len()];
        for (i, n) in found { all[i] = n; }
        nodes = all;
    } else { sheets(&mut doc, state); nodes = fill(&mut doc, state); }
    let mut live = Live { doc, nodes };
    states(&mut live, state);
    live.doc.commit(state.size.0, state.size.1);
    live
}

fn words(w: Option<&Vec<u32>>) -> Vec<u32> {
    let mut w = w.cloned().unwrap_or_default();
    for item in w.chunks_mut(16) { if item.len() == 16 { item[2] = 0; item[3] = 0; } }
    w
}
// For every text the host shows: what was sent last, its pieces, its accessibility text, its frame.
unsafe fn shown(doc: &MockDoc) -> Vec<[String; 4]> {
    let mut out = vec![];
    unsafe fn walk(doc: &MockDoc, n: *mut Node, path: String, out: &mut Vec<[String; 4]>) {
        let node = &*n;
        if !node.is_root && (!node.view_attached || node.view.is_null()) { return; }
        if !node.is_root {
            let id = MockViewId(node.view as usize);
            if let Some(v) = doc.host.views.get(&id) && let Some(runs) = &v.text_runs && matches!(node.kind, Tag::Text | Tag::TextInput) && node.effective_view_kind() == if node.kind == Tag::Text { 1 } else { node.effective_view_kind() } {
                out.push([format!("{path} {runs:?}"), format!("{path} {:?}", words(doc.host.paint.get(&id))), format!("{path} {:?}", v.a11y.as_ref().map(|a| format!("{a:?}"))), format!("{path} {:.2?}", v.frame)]);
            }
        }
        for (i, &c) in node.children.iter().enumerate() { walk(doc, c, format!("{path}/{i}"), out); }
    }
    walk(doc, doc.root, String::new(), &mut out);
    out
}
const PARTS: [&str; 4] = ["text", "pieces", "accessibility", "frame"];
// A paint list of an older, larger drawing keeps its words, so the pieces count only when both have some.
fn compare(now: &[[String; 4]], new: &[[String; 4]]) -> (u8, String) {
    if now.len() != new.len() { return (16, format!("{} texts, not {}", now.len(), new.len())); }
    let (mut bits, mut why) = (0, String::new());
    for (a, b) in now.iter().zip(new) { for k in 0..4 { if a[k] != b[k] { if bits & 1 << k == 0 { why += &format!(" {}: {} NOT {};", PARTS[k], a[k], b[k]); } bits |= 1 << k; } } }
    (bits, why)
}
fn sent(doc: &MockDoc) -> usize { doc.host.calls.iter().filter(|c| matches!(c, HostCall::SetText { .. })).count() }

enum Step { Class(usize, &'static str), Css(String), Key(&'static str, String), Size(f32, f32), Text(usize, &'static str), Hover(Option<usize>), Active(Option<usize>), Insets(f32), Style(usize, Option<&'static str>), Tick(f64), Both(Vec<Step>) }
unsafe fn act(live: &mut Live, s: &mut State, step: &Step) {
    match step {
        Step::Class(i, c) => { let old = s.items[*i].classes.clone(); let keep = old.split(' ').next().unwrap().to_owned(); s.items[*i].classes = format!("{keep} {c}"); live.doc.set_class_list(live.nodes[*i], &s.items[*i].classes); }
        Step::Css(css) => { s.sheets = vec![(None, css.clone())]; live.doc.replace_stylesheet(css); }
        Step::Key(k, css) => { let at = s.sheets.iter().position(|x| x.0.as_deref() == Some(*k)); match at { Some(a) if css.is_empty() => { s.sheets.remove(a); } Some(a) => s.sheets[a].1 = css.clone(), None => s.sheets.push((Some((*k).into()), css.clone())) } live.doc.set_stylesheet(k, css); }
        Step::Size(w, h) => s.size = (*w, *h),
        Step::Text(i, t) => { s.items[*i].text = (*t).into(); live.doc.set_text(live.nodes[*i], t); }
        Step::Hover(i) => { s.hover = *i; live.doc.input.set_hover(i.map_or(null_mut(), |i| live.nodes[i])); }
        Step::Active(i) => { s.active = *i; live.doc.input.set_active(i.map_or(null_mut(), |i| live.nodes[i])); }
        Step::Insets(v) => { s.insets = [*v, 0., *v, 0.]; live.doc.set_root_insets(*v, 0., *v, 0.); }
        Step::Style(i, v) => { s.items[*i].style = v.map(str::to_owned); live.doc.set_attr(live.nodes[*i], "style", *v); }
        Step::Tick(t) => { live.doc.tick_motion_and_flush(*t); }
        Step::Both(all) => for x in all { act(live, s, x); },
    }
}

// One case: the steps, and after each what the host has against a page built new.
unsafe fn case(group: &str, name: &str, mut s: State, steps: Vec<Step>, tally: &mut BTreeMap<String, [u32; 3]>) {
    for baked in [false, true] {
        let mut s = s.clone();
        for (i, item) in s.items.iter_mut().enumerate() { item.classes = format!("id{i} {}", item.classes); }
        let mut live = build(&s, baked);
        let first = compare(&shown(&live.doc), &shown(&build(&s, false).doc));
        let (mut out, mut bad) = (vec![format!("first {}", first.0)], 0);
        for step in &steps {
            live.doc.host.calls.clear();
            act(&mut live, &mut s, step);
            live.doc.commit(s.size.0, s.size.1);
            let n = sent(&live.doc);
            let (bits, why) = compare(&shown(&live.doc), &shown(&build(&s, false).doc));
            bad |= bits;
            out.push(format!("sent {n} wrong {bits}{}", if bits & 7 != 0 { format!(" [{}]", why.chars().take(700).collect::<String>()) } else { String::new() }));
        }
        let t = tally.entry(group.into()).or_default();
        t[0] += steps.len() as u32; t[1] += u32::from(bad & 7 != 0); t[2] += 1;
        println!("FIXED {group} | {name} | {} | {} | {}", if baked { "restored" } else { "script" }, if bad & 7 == 0 { "right" } else { "WRONG" }, out.join(" ; "));
    }
    s.items.clear();
}

#[test]
fn rv_fixed() {
    let mut t = BTreeMap::new();
    let base = ".t { color: black } ";
    let tall = (320., 480.); let low = (320., 300.);
    unsafe {
        // 1. A text changes while it does not show itself, then the page shows it again.
        for (way, hide, show, css) in [
            ("window height", Step::Size(low.0, low.1), Step::Size(tall.0, tall.1), "@media (max-height: 400px) { .t { display: none } }"),
            ("window width", Step::Size(240., 480.), Step::Size(320., 480.), "@media (max-width: 300px) { .t { display: none } }"),
            ("stylesheet", Step::Key("m", ".t { display: none }".into()), Step::Key("m", "".into()), ""),
            ("stylesheet replaced", Step::Css(format!("{base} .t {{ display: none }} .m {{ font-family: Mono }} .b {{ white-space: pre }}")), Step::Css(format!("{base} .m {{ font-family: Mono }} .b {{ white-space: pre }}")), ""),
        ] {
            let css = format!("{base} .m {{ font-family: Mono }} .b {{ white-space: pre }} .k {{ word-break: break-all }} {css}");
            let dup = |s: &Step| match s { Step::Size(a, b) => Step::Size(*a, *b), Step::Key(a, b) => Step::Key(a, b.clone()), Step::Css(c) => Step::Css(c.clone()), _ => unreachable!() };
            for (what, change) in [("text", 0), ("family by class", 1), ("white space by class", 2), ("family of the box", 3), ("nothing", 4), ("colour", 5), ("word-break", 6)] {
                for kind in ["plain", "line", "holder"] {
                    let mut s = State::new(&css);
                    let page = s.add(Kind::Boxy, TOP, "page", "");
                    let (target, inner) = match kind {
                        "plain" => { let p = s.add(Kind::Plain, page, "t", "  old\twords "); (p, p) }
                        "line" => { let p = s.add(Kind::Plain, page, "t", ""); let a = s.add(Kind::Run, p, "", "old words "); let b = s.add(Kind::Plain, p, "q", ""); s.add(Kind::Run, b, "", "in a part"); (p, a) }
                        _ => { let p = s.add(Kind::Boxy, page, "t", ""); let a = s.add(Kind::Run, p, "", "old words"); (p, a) }
                    };
                    let step = match change { 0 => Step::Text(inner, "new words"), 1 => Step::Class(target, "t m"), 2 => Step::Class(target, "t b"), 3 => Step::Class(page, "page m"), 4 => Step::Insets(3.), 5 => Step::Style(target, Some("color: red")), _ => Step::Class(target, "t k") };
                    case("changed while hidden", &format!("{way}, {kind}, {what}"), s, vec![dup(&hide), step, dup(&show)], &mut t);
                }
            }
        }
        // 2. The display of a part of a paragraph.
        let shows = ["block", "inline", "none", "inline-block", "contents", "inline-flex"];
        for a in shows { for b in shows { if a == b { continue; }
            for way in ["class", "class above", "stylesheet", "other sheet", "height", "hover", "style"] {
                let css = match way {
                    "class" => format!(".p {{ display: {a} }} .p.n {{ display: {b} }}"), "class above" => format!(".p {{ display: {a} }} .n .p {{ display: {b} }}"),
                    "height" => format!(".p {{ display: {a} }} @media (max-height: 400px) {{ .p {{ display: {b} }} }}"), "hover" => format!(".p {{ display: {a} }} .p:hover {{ display: {b} }}"), "style" => String::new(),
                    _ => format!(".p {{ display: {a} }}") };
                let mut s = State::new(&format!("{base} {css}"));
                let line = s.add(Kind::Plain, TOP, "l", "");
                s.add(Kind::Run, line, "", "one ");
                let p = s.add(Kind::Plain, line, "p", "");
                s.add(Kind::Run, p, "", " two ");
                let q = s.add(Kind::Plain, p, "q", ""); s.add(Kind::Run, q, "", "nested ");
                s.add(Kind::Run, line, "", " three");
                let (sa, sb): (&'static str, &'static str) = (Box::leak(format!("display: {a}").into_boxed_str()), Box::leak(format!("display: {b}").into_boxed_str()));
                if way == "style" { s.items[p].style = Some(sa.into()); }
                let steps = match way { "class" => vec![Step::Class(p, "p n"), Step::Class(p, "p")], "class above" => vec![Step::Class(line, "l n"), Step::Class(line, "l")],
                    "stylesheet" => vec![Step::Css(format!("{base} .p {{ display: {b} }}")), Step::Css(format!("{base} {css}"))], "other sheet" => vec![Step::Key("m", format!(".p {{ display: {b} }}")), Step::Key("m", "".into())],
                    "height" => vec![Step::Size(low.0, low.1), Step::Size(tall.0, tall.1)], "hover" => vec![Step::Hover(Some(p)), Step::Hover(None)], _ => vec![Step::Style(p, Some(sb)), Step::Style(p, Some(sa))] };
                case("display of a part", &format!("{a} to {b} by {way}"), s, steps, &mut t);
            } } }
        // 3. A text without an element in a box: each style of the box, by each way.
        for (from, to) in [("", "font-family: Mono"), ("font-family: Mono", "font-family: Own, Mono"), ("", "font-synthesis: none"), ("", "white-space: pre"), ("white-space: pre-wrap", "white-space: pre-line"), ("white-space: pre-line", "white-space: pre-line; display: flex"),
            ("display: flex", "display: block"), ("display: block", "display: grid"), ("", "tab-size: 2; white-space: pre"), ("", "word-break: break-all"), ("", "text-transform: uppercase"), ("", "font-variant-numeric: tabular-nums"), ("", "text-decoration: underline"),
            ("", "display: contents"), ("display: none", "display: flex"), ("", "text-wrap: balance; width: 90px"), ("width: 90px; text-wrap: balance", "width: 90px"), ("", "overflow: hidden; text-overflow: ellipsis; white-space: nowrap; width: 40px"), ("", "letter-spacing: 1px; width: 90px"), ("", "direction: rtl"), ("", "text-shadow: 1px 1px red"), ("", "visibility: hidden"), ("", "--x: red"), ("", "text-align: right"), ("", "font-size: 2rem"), ("", "font-size: 5vh")] {
            for way in ["class", "class above", "stylesheet", "height", "hover"] {
                let css = match way { "class" => format!(".h {{ {from} }} .h.n {{ {to} }}"), "class above" => format!(".h {{ {from} }} .n .h {{ {to} }}"), "height" => format!(".h {{ {from} }} @media (max-height: 400px) {{ .h {{ {to} }} }}"), "hover" => format!(".h {{ {from} }} .h:hover {{ {to} }}"), _ => format!(".h {{ {from} }}") };
                for mixed in [false, true] {
                    let mut s = State::new(&format!("{base} {css}"));
                    let page = s.add(Kind::Boxy, TOP, "page", "");
                    let h = s.add(Kind::Boxy, page, "h", "");
                    s.add(Kind::Run, h, "", "  words in\ta box \n more ");
                    if mixed { s.add(Kind::Plain, h, "e", "an element "); s.add(Kind::Run, h, "", " behind it "); }
                    let steps = match way { "class" => vec![Step::Class(h, "h n"), Step::Class(h, "h")], "class above" => vec![Step::Class(page, "page n"), Step::Class(page, "page")], "stylesheet" => vec![Step::Css(format!("{base} .h {{ {to} }}")), Step::Css(format!("{base} {css}"))],
                        "height" => vec![Step::Size(low.0, low.1), Step::Size(tall.0, tall.1)], _ => vec![Step::Hover(Some(h)), Step::Hover(None)] };
                    case(&format!("text in a box by {way}"), &format!("{from} to {to}, mixed {mixed}"), s, steps, &mut t);
                }
            }
        }
        // 4. After a colour transition, whose last frame goes to the host without a commit.
        for (what, style, text) in [("break-all", "word-break: break-all", "some long words"), ("tabs", "white-space: pre", "a\tb"), ("last break", "white-space: pre", "a\n"), ("balance", "text-wrap: balance; width: 90px", "some long words in lines"), ("plain", "", "words")] {
            let css = format!("{base} .p {{ color: black; transition: color 100ms linear; {style} }} .p.n {{ color: red }}");
            let mut s = State::new(&css);
            let p = s.add(Kind::Plain, TOP, "p", text);
            case("after a transition", what, s, vec![Step::Both(vec![Step::Class(p, "p n")]), Step::Tick(0.), Step::Tick(50.), Step::Tick(500.), Step::Size(low.0, low.1)], &mut t);
        }
        // 5. The width that a text without an element was measured with, in a grid of fixed tracks that measures nothing.
        for (from, to) in [("font-family: Thin", "font-family: Own"), ("font-family: Own", "font-family: Thin")] { for way in ["class", "stylesheet"] {
            let css = format!("{base} .h {{ letter-spacing: 1px; width: 100px; {from} }} .h.g {{ display: grid; grid-template-columns: 100px; grid-template-rows: 30px; height: 30px }} .h.n {{ {to} }}");
            let mut s = State::new(&css);
            let h = s.add(Kind::Boxy, TOP, "h", ""); s.add(Kind::Run, h, "", "eight to");
            let last = if way == "class" { Step::Class(h, "h g n") } else { Step::Css(css.replace(from, to)) };
            case("unbroken in fixed tracks", &format!("{from} to {to} by {way}"), s, vec![Step::Class(h, "h g"), last], &mut t);
        } }
    }
    for (g, [steps, bad, all]) in &t { println!("FIXED-TOTAL {g}: {all} cases, {steps} compared commits, {bad} cases wrong"); }
}

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 { self.0 = self.0.wrapping_add(0x9e3779b97f4a7c15); let mut z = self.0; z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9); z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb); z ^ (z >> 31) }
    fn to(&mut self, n: usize) -> usize { (self.next() % n as u64) as usize }
    fn one(&mut self, percent: usize) -> bool { self.to(100) < percent }
    fn of<'a>(&mut self, v: &[&'a str]) -> &'a str { v[self.to(v.len())] }
}
const DECLS: &[&str] = &["color: red", "color: var(--a)", "font-size: 20px", "font-size: 1.5rem", "font-size: 1.2em", "font-size: 5vw", "font-size: 4vh", "font-weight: 700", "font-style: italic", "font-family: Mono", "font-family: Own, Mono", "font-family: Thin", "font-synthesis: none", "font-synthesis: weight",
    "letter-spacing: 1px", "letter-spacing: 0.1em", "line-height: 30px", "line-height: 1.5", "white-space: pre", "white-space: pre-wrap", "white-space: pre-line", "white-space: nowrap", "word-break: break-all", "overflow-wrap: anywhere", "tab-size: 2", "text-align: center", "text-align: right", "text-transform: uppercase", "text-transform: capitalize",
    "text-decoration: underline", "text-decoration: line-through", "overflow: hidden; text-overflow: ellipsis; white-space: nowrap", "display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1; overflow: hidden", "display: none", "display: none", "display: none", "display: flex", "display: grid", "display: block", "display: inline-block", "display: contents", "display: inline",
    "direction: rtl", "visibility: hidden", "text-wrap: balance", "text-wrap: pretty", "padding: 3px", "padding-top: env(safe-area-inset-top)", "opacity: 0.5", "text-shadow: 1px 1px 2px red", "text-shadow: 1px 1px currentColor", "width: 90px", "width: 50vw", "max-width: 60px", "height: 30px", "font-variant-numeric: tabular-nums", "background-color: yellow", "position: relative; left: 2px", "border: 1px solid", "--a: blue", "--a: green", "text-underline-offset: 3px", "overflow: clip auto", "margin-left: 5px"];
const TEXTS: &[&str] = &["words", " some longer words of a text ", "a\tb", "two\nlines\n", "one two three four five six seven", "x", "Un", "\u{645}\u{62d}", "\u{645}\u{62f} \u{645}", "12 34.5 "];

fn rule(rng: &mut Rng) -> String {
    let c = rng.to(10);
    let mut d = String::new(); for _ in 0..1 + rng.to(2) { d += DECLS[rng.to(DECLS.len())]; d += "; "; }
    match rng.to(16) {
        0..=4 => format!(".c{c} {{ {d} }} "), 5 | 6 => format!("@media (max-height: 400px) {{ .c{c} {{ {d} }} }} "), 7 => format!("@media (max-width: 300px) {{ .c{c} {{ {d} }} }} "), 8 => format!("@media (prefers-color-scheme: dark) {{ .c{c} {{ {d} }} }} "),
        9 => format!(".c{c}:hover {{ {d} }} "), 10 => format!(".c{c}:active {{ {d} }} "), 11 => format!(".c{c}:focus {{ {d} }} "), 12 => format!(".c{c} .c{} {{ {d} }} ", rng.to(10)), 13 => format!(".c{c}::{} {{ content: \"{}\"; {d} }} ", rng.of(&["before", "after"]), rng.of(&["*", "gen ", " g"])),
        14 => format!(".c{c} {{ container-type: inline-size }} @container (min-width: 150px) {{ .c{} {{ {d} }} }} ", rng.to(10)), _ => format!(".page {{ {d} }} "),
    }
}
fn css(rng: &mut Rng) -> String { (0..3 + rng.to(8)).map(|_| rule(rng)).collect() }
fn classes(rng: &mut Rng) -> String { (0..rng.to(4)).map(|_| format!(" c{}", rng.to(10))).collect() }

fn generate(rng: &mut Rng) -> State {
    let mut s = State::new(&css(rng));
    let page = s.add(Kind::Boxy, TOP, "id0 page", "");
    for _ in 0..3 + rng.to(4) {
        let put = |s: &mut State, rng: &mut Rng, kind: Kind, parent: usize, text: &str| { let c = format!("id{}{}", s.items.len(), if kind == Kind::Run { String::new() } else { classes(rng) }); s.add(kind, parent, &c, text) };
        match rng.to(6) {
            0 | 1 => { let x = TEXTS[rng.to(10)]; put(&mut s, rng, Kind::Plain, page, x); }
            2 => { put(&mut s, rng, Kind::Field, page, "hint"); }
            3 | 4 => { let b = put(&mut s, rng, Kind::Boxy, page, ""); for _ in 0..1 + rng.to(3) { let k = if rng.one(65) { Kind::Run } else { Kind::Plain }; let x = TEXTS[rng.to(10)]; put(&mut s, rng, k, b, x); } }
            _ => { let l = put(&mut s, rng, Kind::Plain, page, ""); for _ in 0..1 + rng.to(4) { let x = TEXTS[rng.to(10)]; if rng.one(50) { put(&mut s, rng, Kind::Run, l, x); } else { let p = put(&mut s, rng, Kind::Plain, l, ""); put(&mut s, rng, Kind::Run, p, x); if rng.one(30) { let q = put(&mut s, rng, Kind::Plain, p, ""); put(&mut s, rng, Kind::Run, q, x); } } } }
        }
    }
    s
}

unsafe fn change(rng: &mut Rng, live: &mut Live, s: &mut State, hidden_ok: bool) -> String {
    let on: Vec<usize> = (1..s.items.len()).filter(|&i| s.on_page(i)).collect();
    if on.is_empty() { return String::new(); }
    let i = on[rng.to(on.len())];
    match rng.to(22) {
        0..=3 => { s.size.1 = [300., 480., 390., 700.][rng.to(4)]; format!("height {}; ", s.size.1) }
        4 => { s.size.0 = [240., 320., 290.][rng.to(3)]; format!("width {}; ", s.size.0) }
        5 | 6 => { let all = s.sheets.iter().map(|x| x.1.as_str()).collect::<Vec<_>>().join("\n"); let k = format!("same{}", rng.to(3)); if s.sheets.iter().any(|x| x.0.as_deref() == Some(k.as_str())) { return String::new(); } live.doc.set_stylesheet(&k, &all); s.sheets.push((Some(k), all)); "same css; ".into() }
        7 | 8 => { let c = css(rng); let k = ["app.css", "module"][rng.to(2)]; match s.sheets.iter().position(|x| x.0.as_deref() == Some(k)) { Some(a) => s.sheets[a].1 = c.clone(), None => s.sheets.push((Some(k.into()), c.clone())) } live.doc.set_stylesheet(k, &c); format!("sheet {k}; ") }
        9 => { if s.sheets.len() < 2 { return String::new(); } let a = rng.to(s.sheets.len()); if s.sheets[a].0.is_none() { return String::new(); } let (k, _) = s.sheets.remove(a); live.doc.set_stylesheet(&k.unwrap(), ""); format!("sheet {a} goes; ") }
        10 => { let v = rng.to(3) as f32 * 7.; s.insets = [v, 0., v, 0.]; live.doc.set_root_insets(v, 0., v, 0.); format!("insets {v}; ") }
        11 => { match rng.to(5) { 0 => s.dark ^= true, 1 => s.rtl ^= true, 2 => s.dpr = [1., 2., 3.][rng.to(3)], 3 => s.locale = ["en", "tr", "ar"][rng.to(3)], _ => { s.scale = [1., 1.5][rng.to(2)]; live.doc.set_font_scale(s.scale); } } live.doc.set_environment(s.dark, s.dpr, s.rtl, s.locale); "around; ".into() }
        12 | 13 => { if s.items[i].kind == Kind::Run { return String::new(); } s.items[i].classes = format!("id{i}{}", classes(rng)); live.doc.set_class_list(live.nodes[i], &s.items[i].classes); format!("class {i}; ") }
        14 => { let v = rng.one(70).then(|| DECLS[rng.to(DECLS.len())].to_owned()); if s.items[i].kind == Kind::Run { return String::new(); } s.items[i].style = v; live.doc.set_attr(live.nodes[i], "style", s.items[i].style.as_deref()); format!("style {i} {:?}; ", s.items[i].style) }
        15 | 16 => { if matches!(s.items[i].kind, Kind::Boxy | Kind::Field) || s.items[i].text.is_empty() { return String::new(); } let x = TEXTS[rng.to(10)]; s.items[i].text = x.into(); live.doc.set_text(live.nodes[i], x); format!("text {i}; ") }
        17 => { s.hover = rng.one(60).then_some(i); live.doc.input.set_hover(s.hover.map_or(null_mut(), |i| live.nodes[i])); format!("hover {:?}; ", s.hover) }
        18 => { s.active = rng.one(60).then_some(i); live.doc.input.set_active(s.active.map_or(null_mut(), |i| live.nodes[i])); format!("active {:?}; ", s.active) }
        19 => { let _ = hidden_ok; let p = s.items[i].parent; let at = s.order.iter().position(|&x| x == i).unwrap(); s.order.remove(at); s.order.push(i); let pn = if p == TOP { live.doc.root } else { live.nodes[p] }; live.doc.insert_node(pn, live.nodes[i], null_mut());
            // What stands in it keeps its order, as the order of a parent before its children is needed.
            let mut from = vec![i]; while let Some(x) = from.pop() { let kids: Vec<usize> = s.order.iter().copied().filter(|&k| s.items[k].parent == x).collect(); s.order.retain(|k| !kids.contains(k)); s.order.extend(&kids); from.extend(kids); } format!("move {i}; ") }
        20 => { if [s.hover, s.active, s.focus].iter().any(Option::is_some) { return String::new(); } let p = s.items[i].parent; let pn = if p == TOP { live.doc.root } else { live.nodes[p] }; live.doc.remove_node(pn, live.nodes[i]); s.items[i].live = false; format!("remove {i}; ") }
        _ => { let p = if rng.one(50) { 0 } else { *on.iter().find(|&&x| s.items[x].kind == Kind::Boxy).unwrap_or(&0) }; let k = if rng.one(50) { Kind::Run } else { Kind::Plain }; let c = format!("id{}{}", s.items.len(), if k == Kind::Run { String::new() } else { classes(rng) }); let n = s.add(k, p, &c, TEXTS[rng.to(10)]); let node = make(&mut live.doc, &s.items[n]); live.nodes.push(node); live.doc.insert_node(live.nodes[p], node, null_mut()); format!("insert {n} in {p}; ") }
    }
}

unsafe fn sequence(seed: u64, counts: &mut [u64; 4], log: &mut Vec<String>, loud: bool) -> String {
    let mut rng = Rng(seed.wrapping_mul(0x2545F4914F6CDD1D));
    let mut s = generate(&mut rng);
    let baked = rng.one(40);
    let mut live = build(&s, baked);
    if baked { let css = s.sheets[0].1.clone(); s.sheets = vec![(None, css.clone())]; live.doc.set_stylesheet("app.css", &css); s.sheets.push((Some("app.css".into()), css)); }
    let mut line = format!("{seed}");
    let mut history = String::new();
    for step in 0..8 {
        live.doc.host.calls.clear();
        let mut what = String::new();
        for _ in 0..1 + rng.to(2) { what += &change(&mut rng, &mut live, &mut s, true); }
        live.doc.commit(s.size.0, s.size.1);
        let n = sent(&live.doc);
        let fresh = build(&s, false);
        let (now, new) = (shown(&live.doc), shown(&fresh.doc));
        let (bits, why) = compare(&now, &new);
        let mut h = std::collections::hash_map::DefaultHasher::new();
        std::hash::Hash::hash(&new, &mut h);
        line += &format!(" {bits}:{n}:{}:{:08x}", now.len(), std::hash::Hasher::finish(&h) as u32);
        counts[0] += 1; counts[1] += now.len() as u64; counts[2] += n as u64; counts[3] += u64::from(bits & 1 != 0);
        history += &format!("[{step}: {what}sent {n} wrong {bits}] ");
        if loud { let tree: String = s.items.iter().enumerate().map(|(i, t)| format!("\n   {i} {:?} in {} live {} {{{}}} style {:?} text {:?}", t.kind, t.parent as isize, t.live, t.classes, t.style, t.text)).collect(); log.push(format!("seed {seed} baked {baked} {history}\n  {why}\n  sheets {:?}{tree}", s.sheets)); }
    }
    line
}

#[test]
fn rv_random() {
    let env = |name: &str, or: u64| std::env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or(or);
    std::panic::set_hook(Box::new(|_| {}));
    let (from, n, secs) = (env("RV_FROM", 0), env("RV_SEEDS", 200), env("RV_SECS", 100));
    if let Ok(list) = std::env::var("RV_LIST") {
        for seed in list.split(',').map(|x| x.parse().unwrap()) { let mut log = vec![]; let r = catch_unwind(AssertUnwindSafe(|| unsafe { sequence(seed, &mut [0; 4], &mut log, true) })); println!("LIST {seed} {:?}", r.ok()); for l in log { println!("{l}"); } }
        return;
    }
    let (start, mut counts, mut panics, mut out) = (std::time::Instant::now(), [0u64; 4], 0, String::new());
    let mut done = 0;
    for seed in from..from + n {
        if start.elapsed().as_secs() >= secs { break; }
        match catch_unwind(AssertUnwindSafe(|| unsafe { sequence(seed, &mut counts, &mut vec![], false) })) { Ok(l) => { out += &l; out += "\n"; } Err(_) => { panics += 1; out += &format!("{seed} panic\n"); } }
        done += 1;
    }
    if let Ok(p) = std::env::var("RV_OUT") { std::fs::write(p, out).unwrap(); }
    println!("RANDOM from {from}: {done} sequences, {panics} panics, {} commits, {} texts compared, {} texts sent, {} commits with a wrong text, {:.0} s", counts[0], counts[1], counts[2], counts[3], start.elapsed().as_secs_f32());
}
