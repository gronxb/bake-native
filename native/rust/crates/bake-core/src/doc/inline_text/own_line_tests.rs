//! Texts with a part that is a block: each place and size is Chromium's (`own-line-cases.txt`).
use super::tests::fixed_measure;
use super::*;
use bake_host::MockHostConfig;

thread_local! {
    pub(super) static PREPARED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    /// How many of them were shaped.
    pub(super) static SHAPED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    /// How many times one was laid out for its content widths.
    pub(super) static SIZED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    static ALIVE: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// Counts the kept letters.
pub(super) struct Alive;

impl Default for Alive {
    fn default() -> Self {
        ALIVE.set(ALIVE.get() + 1);
        Self
    }
}

impl Drop for Alive {
    fn drop(&mut self) {
        ALIVE.set(ALIVE.get() - 1);
    }
}

/// Builds `aa <b margin-top:8px>bb</b> cc`: `b` is a block, `i` an inline-block, `s` has no `display`.
unsafe fn build(doc: &mut Doc<MockHostConfig>, root: *mut Node, markup: &str, css: &mut String) -> Vec<*mut Node> {
    let (mut open, mut made, mut rest) = (vec![root], Vec::new(), markup);
    while !rest.is_empty() {
        if let Some(tag) = rest.strip_prefix('<') {
            let (tag, after) = tag.split_once('>').unwrap();
            rest = after;
            if tag.starts_with('/') {
                open.pop();
                continue;
            }
            let node = doc.create_node(Tag::Text);
            let class = format!("c{}", css.len());
            let display = match &tag[..1] { "b" => "display: block;", "i" => "display: inline-block;", _ => "" };
            css.push_str(&format!(".{class} {{ box-sizing: content-box; {display} {} }}\n", tag[1..].trim()));
            doc.set_class_list(node, &class);
            doc.insert_node(*open.last().unwrap(), node, std::ptr::null_mut());
            open.push(node);
            made.push(node);
        } else {
            let (text, after) = rest.split_at(rest.find('<').unwrap_or(rest.len()));
            rest = after;
            let node = doc.create_node(Tag::Text);
            doc.set_attr(node, "data-bake-text", Some("1"));
            doc.set_text(node, text);
            doc.insert_node(*open.last().unwrap(), node, std::ptr::null_mut());
        }
    }
    made
}

/// What the core makes of a case, in the words of the file.
unsafe fn measured(markup: &str) -> String {
    let n = |v: f32| ((v * 10.).round() / 10.).to_string();
    let mut all = Vec::new();
    for width in ["width: 320px;", "align-self: flex-start;"] {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.styled_measure = Some(fixed_measure);
        let mut css = format!(".page {{ width: 320px; }} .t {{ {width} font-size: 10px; line-height: 20px; letter-spacing: 1px; }}\n");
        let p = doc.create_node(Tag::Text);
        doc.set_class_list(p, "t");
        let made = build(&mut doc, p, markup, &mut css);
        doc.load_stylesheet(&css);
        let page = doc.create_node(Tag::View);
        doc.set_class_list(page, "page");
        doc.insert_node(doc.root, page, std::ptr::null_mut());
        doc.insert_node(page, p, std::ptr::null_mut());
        doc.commit(320., 900.);
        let frame = (*p).applied.frame.unwrap();
        if all.is_empty() {
            all.push(n(frame.h));
            let boxes = made.iter().map(|&node| {
                let (mut r, mut up) = ((*node).applied.frame.unwrap_or_default(), (*node).parent);
                while up != p {
                    let f = (*up).applied.frame.unwrap_or_default();
                    (r.x, r.y, up) = (r.x + f.x, r.y + f.y, (*up).parent);
                }
                [r.x, r.y, r.w, r.h].map(n).join(" ")
            });
            all.push(boxes.collect::<Vec<_>>().join(", "));
        } else {
            all.insert(1, n(frame.w));
        }
    }
    all.join(" | ")
}

#[test]
fn a_block_in_a_text_has_the_place_and_size_of_chromium() {
    let wrong: Vec<String> = include_str!("own-line-cases.txt").lines().filter(|line| !line.starts_with('#')).filter_map(|line| {
        let (markup, want) = line.split_once(" | ").unwrap();
        let got = unsafe { measured(markup) };
        (got != want).then(|| format!("{markup}\n     want {want}\n     got  {got}"))
    }).collect();
    assert!(wrong.is_empty(), "{} cases differ:\n{}", wrong.len(), wrong.join("\n"));
}

/// A page 320 wide with one text in it. `a` and `b` are classes of its parts.
unsafe fn page(markup: &str, root: &str) -> (Box<Doc<MockHostConfig>>, *mut Node, Vec<*mut Node>) {
    page_with(markup, root, |_, _, _| ())
}

/// The same page after `change`, which comes before its first layout.
unsafe fn page_with(
    markup: &str, root: &str, change: impl FnOnce(&mut Doc<MockHostConfig>, *mut Node, &[*mut Node]),
) -> (Box<Doc<MockHostConfig>>, *mut Node, Vec<*mut Node>) {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    doc.styled_measure = Some(fixed_measure);
    let mut css = format!(".t {{ width: 320px; font-size: 10px; line-height: 20px; letter-spacing: 1px; {root} }} .b {{ display: block; }}\n");
    let p = doc.create_node(Tag::Text);
    doc.set_class_list(p, "t");
    let made = build(&mut doc, p, markup, &mut css);
    doc.load_stylesheet(&css);
    doc.insert_node(doc.root, p, std::ptr::null_mut());
    change(&mut doc, p, &made);
    doc.commit(320., 900.);
    (doc, p, made)
}

unsafe fn shown(p: *mut Node) -> Vec<(u32, String, f32, f32)> {
    (*p).text_fragments().iter().map(|f| (f.line, f.text.clone(), f.frame.x, f.frame.y)).collect()
}

#[test]
fn a_clamp_counts_the_lines_in_a_block() {
    unsafe {
        let long = ["word"; 20].join(" ");
        // Chromium: the line in which the clamp falls is the last one, also inside the block.
        for (markup, heights) in [(format!("aa <b>{long}</b> cc"), [20., 40., 60., 80.]), ("aa <b>bb</b> cc".into(), [20., 40., 60., 60.])] {
            for (clamp, height) in (1..).zip(heights) {
                let (_doc, p, made) = page(&markup, &format!("-webkit-line-clamp: {clamp}; overflow: hidden;"));
                let lines = (*p).paragraph.as_ref().unwrap();
                assert_eq!(((*p).applied.frame.unwrap().h, lines.layout.lines.len()), (height, height as usize / 20), "{markup} {clamp}");
                let whole = height == *heights.last().unwrap() && clamp >= heights.iter().position(|h| *h == height).unwrap() + 1;
                assert_eq!(lines.has_ellipsis(), !whole, "{markup} {clamp}");
                let sign = (*p).text_fragments().iter().filter(|f| f.is_ellipsis).map(|f| f.line as usize + 1).collect::<Vec<_>>();
                assert_eq!(sign, if whole { vec![] } else { vec![clamp] }, "{markup} {clamp}");
                // The box of the block ends with the text.
                let block = (*made[0]).applied.frame.unwrap();
                assert!(clamp == 1 || block.y + block.h <= height, "{markup} {clamp}: {block:?}");
            }
        }
    }
}

#[test]
fn the_text_of_a_block_is_drawn_inside_it_and_the_words_stay_apart() {
    unsafe {
        let (_doc, p, _) = page("aa <b padding:4px 8px>bb <b>cc</b></b> dd", "");
        // The letters are 12.5 high and stand in the middle of their line.
        assert_eq!(shown(p).iter().map(|(line, text, x, _)| (*line, text.as_str(), *x)).collect::<Vec<_>>(), [
            (0, "aa", 0.), (1, "bb", 8.), (2, "cc", 8.), (3, "dd", 0.)
        ]);
        let tops: Vec<f32> = shown(p).iter().map(|f| f.3).collect();
        assert_eq!(tops.iter().map(|y| y - tops[0]).collect::<Vec<_>>(), [0., 24., 44., 68.]);
        let text: String = (*p).paragraph.as_ref().unwrap().runs.iter().map(|r| r.text.as_str()).collect();
        assert_eq!(text, "aa bb cc dd");
    }
}

#[test]
fn a_part_becomes_a_block_and_a_part_of_the_line_again() {
    unsafe {
        for (line, block) in [("aa <s>bb</s> cc", "aa <b>bb</b> cc"), ("aa <s>x <s>bb</s></s> cc", "aa <s>x <b>bb</b></s> cc")] {
            let (mut doc, p, made) = page(line, "");
            let (fresh, other) = (page(block, ""), page(line, ""));
            for _ in 0..2 {
                doc.set_class_list(*made.last().unwrap(), "b");
                doc.commit(320., 900.);
                assert_eq!(((*p).applied.frame.unwrap().h, shown(p)), (60., shown(fresh.1)));
                doc.set_class_list(*made.last().unwrap(), "s");
                doc.commit(320., 900.);
                assert_eq!(((*p).applied.frame.unwrap().h, shown(p)), (20., shown(other.1)));
            }
        }
    }
}

#[test]
fn a_part_becomes_a_block_by_a_rule_on_another_element() {
    unsafe {
        let (mut doc, p, made) = page("aa <s>bb</s> cc", "} .page[data-on] .part { display: block;");
        let wrap = doc.create_node(Tag::View);
        doc.set_class_list(wrap, "page");
        doc.insert_node(doc.root, wrap, std::ptr::null_mut());
        doc.insert_node(wrap, p, std::ptr::null_mut());
        doc.set_class_list(made[0], "part");
        doc.commit(320., 900.);
        let (line, block) = (shown(p), shown(page("aa <b>bb</b> cc", "").1));
        for _ in 0..2 {
            doc.set_attr(wrap, "data-on", Some(""));
            doc.commit(320., 900.);
            assert_eq!(((*p).applied.frame.unwrap().h, shown(p)), (60., block.clone()));
            doc.set_attr(wrap, "data-on", None);
            doc.commit(320., 900.);
            assert_eq!(((*p).applied.frame.unwrap().h, shown(p)), (20., line.clone()));
        }
    }
}

#[test]
fn a_part_becomes_a_block_by_its_inline_style() {
    unsafe {
        let (mut doc, p, made) = page("aa <s>bb</s> cc", "");
        let (line, block) = (shown(p), shown(page("aa <b>bb</b> cc", "").1));
        for _ in 0..2 {
            doc.set_style(made[0], StyleKey::Display, f64::from(DISPLAY_BLOCK), crate::style_keys::UNIT_POINT);
            doc.commit(320., 900.);
            assert_eq!(((*p).applied.frame.unwrap().h, shown(p)), (60., block.clone()));
            doc.set_style(made[0], StyleKey::Display, 0., crate::style_keys::UNIT_UNSET);
            doc.commit(320., 900.);
            assert_eq!(((*p).applied.frame.unwrap().h, shown(p)), (20., line.clone()));
        }
    }
}

#[test]
fn a_block_follows_a_new_width_and_a_new_text() {
    unsafe {
        let long = ["word"; 20].join(" ");
        for markup in [format!("aa <b text-align:right>{long}</b> cc"), format!("aa <b>bb</b> <i>{long}</i> cc"), format!("aa <i>{long}</i> cc")] {
            let (mut doc, p, made) = page(&markup, "width: auto;");
            for width in [320., 200., 640., 320.] {
                doc.commit(width, 900.);
                let mut fresh = page(&markup, "width: auto;");
                fresh.0.commit(width, 900.);
                assert_eq!(((*p).applied.frame, shown(p)), ((*fresh.1).applied.frame, shown(fresh.1)), "{markup} {width}");
                assert_eq!((*made[0]).applied.frame, (*fresh.2[0]).applied.frame, "{markup} {width}");
            }
            doc.set_text((&(*made[0]).children)[0], "bb");
            doc.commit(320., 900.);
            assert_eq!((*made[0]).applied.frame.unwrap().h, 20., "{markup}");
        }
    }
}

#[test]
fn the_sign_of_a_cut_text_stays_inside_the_block() {
    unsafe {
        let (_doc, p, _) = page(&format!("aa <b padding:0 43px>{}</b>", ["word"; 20].join(" ")), "-webkit-line-clamp: 2; overflow: hidden;");
        let sign = (*p).text_fragments().iter().find(|f| f.is_ellipsis).unwrap();
        // Eight words fill the place from 43 to 277, so the sign takes that of some letters.
        assert_eq!(sign.line, 1);
        let end = sign.frame.x + sign.frame.w;
        assert!((247. ..=277.).contains(&end), "{end}");
    }
}

#[test]
fn a_press_finds_the_block_over_its_whole_width() {
    unsafe {
        let (_doc, p, made) = page("aa <s>bb <b>cc</b></s> dd", "");
        let state = (*p).paragraph.as_ref().unwrap();
        assert_eq!(state.hit(&*p, 300., 30.), Some(made[1]));
        assert_eq!(state.hit(&*p, 20., 10.), Some(made[0]));
        assert_eq!(state.hit(&*p, 300., 10.), None);
        assert_eq!(state.hit(&*p, 5., 50.), None);
    }
}

/// The colors that the host gets for the words and the boxes.
unsafe fn colors(p: *mut Node) -> String {
    let state = (*p).paragraph.as_ref().unwrap();
    format!("{:?} {:?}", state.box_paint, state.run_paints.iter().map(|paint| paint.argb).collect::<Vec<_>>())
}

/// How many texts and parts of texts were laid out since the last call, how many of them were shaped, and how
/// many were laid out for their content widths.
fn work() -> [usize; 3] {
    [PREPARED.take(), SHAPED.take(), SIZED.take()]
}

#[test]
fn a_change_does_only_the_work_that_it_needs() {
    const CLASSES: &str = "width: auto; } .red { color: red; } .back { background-color: red; } .pad { padding-top: 6px !important; } .size { width: 90px; height: 70px; }
        .big { font-size: 20px; } .family { font-family: Other; } .spaced { letter-spacing: 3px; } .upper { text-transform: uppercase;";
    unsafe {
        let long = ["word"; 20].join(" ");
        // The text is laid out once, and so is each block.
        for (markup, texts, block) in [
            (format!("aa <b>{long}</b> cc"), 2, 0),
            (format!("aa <s>x <b padding:4px>{long} <s>y</s></b></s> cc"), 2, 1),
            (format!("aa <b>x <b>{long}</b></b> cc"), 3, 0),
        ] {
            work();
            let (mut doc, p, made) = page(&markup, CLASSES);
            assert_eq!(work(), [texts; 3], "{markup}");
            let block_node = made[block];
            let class = (*block_node).classes.join(" ");
            let before = (shown(p), (*p).applied.frame);
            for other in ["red", "", "back", "red back", ""] {
                let other = format!("{class} {other}");
                work();
                doc.set_class_list(block_node, &other);
                doc.commit(320., 900.);
                assert_eq!(work(), [0, 0, 0], "{markup} {other}");
                assert_eq!((shown(p), (*p).applied.frame), before, "{markup} {other}");
                let (_fresh, fresh_p, _) = page_with(&markup, CLASSES, |doc, _, made| doc.set_class_list(made[block], &other));
                assert_eq!(colors(p), colors(fresh_p), "{markup} {other}");
            }
            work();
            doc.commit(300., 900.);
            assert_eq!(work(), [texts, 0, 0], "a new width breaks the lines of the same letters: {markup}");
            // A new color at the same time as a new width.
            doc.set_class_list(block_node, &format!("{class} red"));
            doc.commit(200., 900.);
            let (mut fresh, fresh_p, _) = page_with(&markup, CLASSES, |doc, _, made| doc.set_class_list(made[block], &format!("{class} red")));
            fresh.commit(200., 900.);
            assert!(shown(p) != before.0);
            assert_eq!((shown(p), colors(p), (*p).applied.frame), (shown(fresh_p), colors(fresh_p), (*fresh_p).applied.frame), "{markup}");
            // Whatever can move a letter makes new lines.
            for other in ["pad", "size", "big", "family", "spaced", "upper"] {
                doc.set_class_list(block_node, &class);
                doc.commit(320., 900.);
                assert_eq!((shown(p), (*p).applied.frame), before, "before {other}: {markup}");
                work();
                doc.set_class_list(block_node, &format!("{class} {other}"));
                doc.commit(320., 900.);
                assert!(work()[0] > 0, "{other}: {markup}");
                // The font for this test has the same letters for every family.
                assert_eq!((shown(p), (*p).applied.frame) == before, other == "family", "{other}: {markup}");
            }
            doc.set_class_list(block_node, &class);
            doc.commit(320., 900.);
            work();
            doc.invalidate_font_metrics();
            doc.set_class_list(block_node, &format!("{class} red"));
            doc.commit(320., 900.);
            assert_eq!(work(), [texts; 3], "other fonts: {markup}");
            // Other letters of the same widths: the block is asked for its widths, and the text around it has no reason to.
            let words = (&(*block_node).children)[0];
            let same_widths = (*words).text.as_deref().unwrap().replace("wo", "ow").replace('x', "z");
            doc.set_text(words, &same_widths);
            doc.commit(320., 900.);
            assert_eq!(work(), [texts, 1, 1], "other letters in the block: {markup}");
            assert!(shown(p) != before.0 && (*p).applied.frame == before.1, "{markup}");
            doc.set_text(words, "other");
            doc.commit(320., 900.);
            // "other" is the longest word, so the text around the block is asked for its widths again, too.
            assert_eq!(work(), [texts, 1, 2], "a word in the block: {markup}");
            assert!(shown(p) != before.0, "{markup}");
            let with_word = shown(p);
            doc.remove_node(block_node, (&(*block_node).children)[0]);
            doc.commit(320., 900.);
            assert!(work()[0] > 0 && shown(p) != with_word, "a part that leaves: {markup}");
        }
    }
}

/// Each part gets each kind of style and loses it again. The page is then the one that had it from the start.
#[test]
fn a_changed_page_is_as_a_new_one() {
    const STYLES: [(&str, &str); 12] = [("right", "text-align: right"), ("tall", "line-height: 30px"), ("rtl", "direction: rtl"), ("cut", "word-break: break-all"),
        ("line", "white-space: nowrap"), ("padded", "padding: 0 7px"), ("apart", "margin: 0 9px"), ("framed", "border: 2px solid red"), ("high", "padding-top: 6px"),
        ("big", "font-size: 20px"), ("red", "color: red"), ("moved", "position: relative; left: 3px")];
    let mut css = String::from("width: auto; }");
    for (name, style) in STYLES {
        css.push_str(&format!(" .{name} {{ {} !important; }}", style.replace(';', " !important;")));
    }
    css.push_str(" .end { color: blue;");
    unsafe fn all(p: *mut Node, made: &[*mut Node]) -> String {
        let frames: Vec<_> = made.iter().map(|&part| (*part).applied.frame).collect();
        format!("{:?} {:?} {frames:?} {}", shown(p), (*p).applied.frame, colors(p))
    }
    let long = ["word"; 20].join(" ");
    let mut wrong = Vec::new();
    for markup in [format!("aa <s>bb</s> <b>x <s>{long}</s></b> cc"), format!("aa <s>bb <b>{long}</b> dd</s> cc"), format!("aa <s>bb</s> <i>{long} <s>y</s></i> cc"),
        format!("<b>aa <i>x <s>y</s></i></b><b>{long}</b>")] {
        unsafe {
            let (mut doc, p, made) = page(&markup, &css);
            let before = all(p, &made);
            for part in 0..=made.len() {
                for (name, _) in STYLES {
                    let node = |p: *mut Node, made: &[*mut Node]| made.get(part).copied().unwrap_or(p);
                    let class = (*node(p, &made)).classes.join(" ");
                    let other = format!("{class} {name}");
                    doc.set_class_list(node(p, &made), &other);
                    doc.commit(320., 900.);
                    let (_fresh, fresh_p, fresh_made) = page_with(&markup, &css, |doc, p, made| doc.set_class_list(node(p, made), &other));
                    if all(p, &made) != all(fresh_p, &fresh_made) {
                        wrong.push(format!("{name} on part {part} of {markup}"));
                    }
                    doc.set_class_list(node(p, &made), &class);
                    doc.commit(320., 900.);
                    if all(p, &made) != before {
                        wrong.push(format!("without {name} again on part {part} of {markup}"));
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{}:\n{}", wrong.len(), wrong.join("\n"));
}

#[test]
fn the_letters_of_a_part_go_with_it() {
    unsafe {
        let (mut doc, p, made) = page("aa <b>bb <b>cc</b></b> <i>dd</i>", "");
        assert_eq!(ALIVE.get(), 4, "the text and its three parts");
        doc.commit(200., 900.);
        assert_eq!(ALIVE.get(), 4);
        doc.remove_node(p, made[0]);
        doc.commit(320., 900.);
        for part in [made[0], made[1]] {
            Doc::release_node_async(part);
        }
        doc.commit(200., 900.);
        assert_eq!(ALIVE.get(), 2, "the text and its inline-block");
        let root = doc.root;
        doc.remove_node(root, p);
        for part in [made[2], p] {
            Doc::release_node_async(part);
        }
        doc.commit(320., 900.);
        assert_eq!(ALIVE.get(), 0);
        // A text without parts that are laid out on their own keeps nothing.
        let (doc, ..) = page("aa <s>bb</s> cc", "");
        assert_eq!(ALIVE.get(), 0);
        drop(doc);
    }
}
