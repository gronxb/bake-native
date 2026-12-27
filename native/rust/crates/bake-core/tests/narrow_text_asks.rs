//! How often the core asks its host for a size before a text is drawn (#532). To know whether a word is wider than its
//! box costs next to nothing when no word is: a list mounts and binds such rows all the time.
//! The letters are as wide as Helvetica's (its AFM file), so a cut is searched for as on a device.
use bake_core::doc::{Doc, HostFontMetrics};
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_host::MockHostConfig;
use std::cell::RefCell;

const CSS: &str = "
.text { width: 280px; font-size: 15px; line-height: 20px; }
.cut { overflow: hidden; -webkit-line-clamp: 1; text-overflow: ellipsis; }
";

/// Three rows of `benchmarks/text-mount`. `main` asks once for each.
const WRAPPED: &str = "R0011 pesanen makepans vedesa buzekan dakabens nesevan gasapens zadebe";
const FITS: &str = "R0012 bezezeve basezezan sanazagan kagevens pebenan sademans makakabe";
const ADDRESS: &str = "R0011,bezezeve.com/basezezan/kagevens/pebenan/sademans/makakabe/vedesan/sanazagan";

thread_local! {
    /// The texts the host was asked for, in order.
    static ASKED: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
    /// How wide "m" is, in 1/1000 em.
    static M: std::cell::Cell<f32> = const { std::cell::Cell::new(833.) };
}

fn advance(c: char) -> f32 {
    let thousandths = match c {
        'i' | 'j' | 'l' => 222.,
        ' ' | ',' | '.' | '/' | 'f' | 't' => 278.,
        'r' | '-' => 333.,
        'c' | 'k' | 's' | 'v' | 'x' | 'y' | 'z' => 500.,
        'R' | 'w' => 722.,
        'm' => M.get(),
        'W' => 944.,
        '…' => 1000.,
        // Wider than most fonts have it.
        '가'..='힣' => 1200.,
        _ => 556.,
    };
    thousandths / 1000.
}

fn log(text: &str) {
    ASKED.with_borrow_mut(|asked| asked.push(text.to_owned()));
}

unsafe extern "C" fn measure(
    _: *mut std::ffi::c_void, text: *const u8, len: usize, size: f32, _: u16, max_lines: u8, max_w: f32,
    w: *mut f32, h: *mut f32,
) {
    unsafe {
        let text = std::str::from_utf8(std::slice::from_raw_parts(text, len)).unwrap();
        log(text);
        let full = text.chars().map(advance).sum::<f32>() * size;
        let lines = if max_w.is_finite() { (full / max_w).ceil().max(1.) } else { 1. };
        *w = full.min(max_w);
        *h = 20. * if max_lines > 0 { lines.min(f32::from(max_lines)) } else { lines };
    }
}

/// `advances`: the host tells the width of each character in one call, as Android does.
unsafe fn text(advances: bool, class: &str, content: &str) -> (Box<Doc<MockHostConfig>>, *mut Node) {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.hooks_mut().measure_text = Some(measure);
        if advances {
            doc.run_advances = Some(|_, text, size, _, _, _, _| {
                log(text);
                Some(text.chars().flat_map(|c| [advance(c) * size].into_iter().chain((c.len_utf16() == 2).then_some(0.))).collect())
            });
        }
        doc.load_stylesheet(CSS);
        let node = doc.create_node(Tag::Text);
        doc.set_class_list(node, class);
        doc.set_text(node, content);
        doc.insert_node(doc.root, node, std::ptr::null_mut());
        ASKED.take();
        doc.commit(390., 844.);
        (doc, node)
    }
}

/// The asks of the last commit for the text itself. "Ag", "W" and "…" are asked once for each font.
fn own_asks() -> Vec<String> {
    ASKED.take().into_iter().filter(|text| !matches!(&**text, "Ag" | "W" | "…")).collect()
}

#[test]
fn a_text_takes_few_asks_when_it_mounts_and_when_a_row_is_bound() {
    let mut wrong = Vec::new();
    for advances in [false, true] {
        // At most one ask more than on `main`. Without the advances of its characters, four more when the core cuts a word.
        let cut = if advances { 2 } else { 5 };
        for (kind, class, content, pieces, limit) in
            [("wrapped", "text", WRAPPED, 0, 2), ("fits", "text cut", FITS, 0, 2), ("address", "text cut", ADDRESS, 2, cut)]
        {
            unsafe {
                let (doc, node) = text(advances, class, content);
                let mount = own_asks();
                assert_eq!((*node).text_fragments().len(), pieces, "{kind}: who lays it out");
                assert_eq!(doc.node_rect(node).h, if kind == "wrapped" { 40. } else { 20. }, "{kind}");

                // The row of a list that was another row before.
                let (mut doc, node) = text(advances, class, "R0001 bana");
                ASKED.take();
                doc.set_text(node, content);
                doc.commit(390., 844.);
                let bind = own_asks();
                assert_eq!((*node).text_fragments().len(), pieces, "{kind}: who lays it out");

                for (when, asked) in [("mount", mount), ("bind", bind)] {
                    println!("ASKS {kind} {when} advances={advances}: {}", asked.len());
                    assert!(!asked.is_empty(), "{kind}: nothing was counted");
                    if asked.len() > limit {
                        wrong.push(format!("{kind}, {when}, advances {advances}: {} asks, not {limit}: {asked:?}", asked.len()));
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// In a narrow column most words could be too wide. Then each of them is asked for, once.
#[test]
fn a_narrow_column_asks_for_each_word_once() {
    let words: Vec<String> = (0..40).map(|n| format!("bana{}{}na", char::from(b'a' + n % 26), n)).collect();
    for advances in [false, true] {
        // Each word is about 70px wide and could be 135px. At 90px all fit; at 50px none does, and the core breaks the lines.
        for (width, core) in [(90., false), (50., true)] {
            unsafe {
                let (mut doc, node) = text(advances, "text", "");
                doc.load_stylesheet(&format!("{CSS} .text {{ width: {width}px }}"));
                ASKED.take();
                doc.set_text(node, &words.join(" "));
                doc.commit(390., 844.);
                let asked = own_asks();
                assert_eq!(!(*node).text_fragments().is_empty(), core, "at {width}px");
                let each = words.iter().all(|word| asked.contains(word));
                assert!(core || each, "at {width}px, advances {advances}: not each word was asked for: {asked:?}");
                // The text itself and each word. The lines of the core need the width of each word too: one ask, or two for
                // each word and its space.
                let limit = 1 + words.len() + if !core { 0 } else if advances { 1 } else { 2 * words.len() };
                println!("ASKS column {width}px advances={advances}: {}", asked.len());
                assert!(asked.len() <= limit, "at {width}px, advances {advances}: {} asks, not {limit}: {asked:?}", asked.len());
            }
        }
    }
}

/// "W" is asked once for each font, and its width counts with letter spacing and for the text as it is drawn.
#[test]
fn the_widest_letter_is_asked_for_each_font_and_counts_as_the_text_is_drawn() {
    let asked_w = || ASKED.take().iter().filter(|text| *text == "W").count();
    unsafe {
        let (mut doc, _) = text(false, "text", WRAPPED);
        assert_eq!(asked_w(), 1);
        for (style, count) in [("", 0), ("font-weight: 700", 1), ("font-weight: 700", 0), ("font-size: 14px", 1), ("font-style: italic", 1)] {
            let node = doc.create_node(Tag::Text);
            doc.set_class_list(node, "text");
            doc.set_attr(node, "style", Some(style));
            doc.set_text(node, &format!("{FITS} {style}"));
            doc.insert_node(doc.root, node, std::ptr::null_mut());
            doc.commit(390., 844.);
            assert_eq!(asked_w(), count, "{style:?}");
        }
        // (the style, the text, the word that is wider than the box)
        for (style, content, word) in [
            ("width: 130px", "bananana bananana", None),
            ("width: 130px; letter-spacing: 10px", "bananana bananana", Some("bananana")),
            ("width: 90px", "wwwwwww wwwwwww", None),
            ("width: 90px; text-transform: uppercase", "wwwwwww wwwwwww", Some("WWWWWWW")),
            // 5 characters of 18px: Hangul may be wider than 1 em.
            ("width: 80px; word-break: keep-all", "안녕하세요 안녕하세요", Some("안녕하세요")),
            ("width: 95px; word-break: keep-all", "안녕하세요 안녕하세요", None),
        ] {
            let (mut doc, node) = text(false, "text", "");
            doc.set_attr(node, "style", Some(style));
            doc.set_text(node, content);
            doc.commit(390., 844.);
            assert_eq!((*node).text_fragments().first().map(|f| f.text.trim()), word, "{style}");
        }
    }
}

/// "W" belongs to the `font-family` too: in a font with letters twice as wide, the bound is twice as wide.
#[test]
fn the_widest_letter_is_asked_for_each_font_family() {
    unsafe {
        let (mut doc, _) = text(false, "text", "");
        doc.styled_measure = Some(|_, families, text, size, _, _, max_lines, max_w, _, _| {
            let family = if families[0] == "Wide" { 2. } else { 1. };
            let (mut w, mut h) = (0., 0.);
            measure(std::ptr::null_mut(), text.as_ptr(), text.len(), size * family, 400, max_lines, max_w, &mut w, &mut h);
            Some((w, h))
        });
        doc.styled_font_metrics = Some(|_, _, _, _, _| Some(HostFontMetrics { normal_line_height: 20., ..HostFontMetrics::default() }));
        // (the family, how often "W" is asked, whether the core breaks the lines). "mmmm" is 50 or 100px wide, and 1 em
        // for each character would be 60px.
        for (n, (family, count, core)) in
            [("Plain", 1, false), ("Wide", 1, true), ("Plain", 0, false), ("Wide", 0, true)].into_iter().enumerate()
        {
            let node = doc.create_node(Tag::Text);
            doc.set_class_list(node, "text");
            doc.set_attr(node, "style", Some(&format!("width: 90px; font-family: {family}")));
            doc.set_text(node, &format!("mmmm mmmm {n}"));
            doc.insert_node(doc.root, node, std::ptr::null_mut());
            ASKED.take();
            doc.commit(390., 844.);
            let asked = ASKED.take();
            assert_eq!(asked.iter().filter(|text| *text == "W").count(), count, "{family} {n}: {asked:?}");
            assert_eq!(!(*node).text_fragments().is_empty(), core, "{family} {n}");
        }
    }
}

/// "W" and "…" are asked once for each font, not once for each text: also after a page of more texts than the text cache
/// keeps (2,048), none of which needs them.
#[test]
fn the_widest_letter_and_the_ellipsis_are_asked_once_for_each_font() {
    let shared = |asked: &[String]| asked.iter().filter(|text| matches!(&***text, "W" | "…")).count();
    unsafe {
        let (mut doc, wrapped) = text(false, "text", WRAPPED);
        let address = doc.create_node(Tag::Text);
        doc.set_class_list(address, "text cut");
        doc.set_text(address, ADDRESS);
        doc.insert_node(doc.root, address, std::ptr::null_mut());
        doc.commit(390., 844.);
        assert_eq!(shared(&ASKED.take()), 2, "SETUP: the first texts of the font ask for both");

        // Another row of the same kind: how often "W" and "…" are asked.
        let bind = |doc: &mut Doc<MockHostConfig>, node, content: &str, n: usize| {
            doc.set_text(node, &format!("R{n:04}{}", &content[5..]));
            doc.commit(390., 844.);
            let asked = ASKED.take();
            assert!(!asked.is_empty(), "SETUP: row {n} was not measured");
            shared(&asked)
        };
        for page in 0..2 {
            for (node, content) in [(wrapped, WRAPPED), (address, ADDRESS)] {
                assert_eq!(bind(&mut doc, node, content, page + 1), 0, "after {page} pages: {content}");
            }
            for n in 0..2100 {
                doc.set_text(wrapped, &format!("bana {page} {n}"));
                doc.commit(390., 844.);
            }
            ASKED.take();
        }
        // SETUP: the page was long enough. The text cache has dropped a text from before it.
        assert!(bind(&mut doc, wrapped, WRAPPED, 1) == 0 && bind(&mut doc, address, ADDRESS, 1) == 0);
        // A new stylesheet can bring new fonts, so both are asked again.
        doc.load_stylesheet(&format!("{CSS} .new {{ color: red }}"));
        ASKED.take();
        assert_eq!(bind(&mut doc, wrapped, WRAPPED, 3) + bind(&mut doc, address, ADDRESS, 3), 2, "after a new stylesheet");
    }
}

/// The core keeps the widths of 32 fonts. A font that 32 others pushed out still has its "W" and "…" in the text cache, and
/// when that has dropped them too, each is asked once more. Even that text stays within the limits of a bound row.
#[test]
fn a_font_that_was_pushed_out_asks_once_more() {
    let shared = |asked: &[String]| asked.iter().filter(|text| matches!(&***text, "W" | "…")).count();
    unsafe {
        let (mut doc, wrapped) = text(false, "text", WRAPPED);
        let [address, other] = ["text cut", "text"].map(|class| {
            let node = doc.create_node(Tag::Text);
            doc.set_class_list(node, class);
            doc.insert_node(doc.root, node, std::ptr::null_mut());
            node
        });
        doc.set_text(address, ADDRESS);
        doc.commit(390., 844.);
        let bind = |doc: &mut Doc<MockHostConfig>, node, content: &str, n: usize| {
            doc.set_text(node, &format!("R{n:04}{}", &content[5..]));
            doc.commit(390., 844.);
            ASKED.take()
        };
        for (page, again) in [(0, 0), (2100, 1)] {
            // 32 other fonts, each with a "W" of its own.
            ASKED.take();
            for n in 0..32 {
                doc.set_attr(other, "style", Some(&format!("font-size: {}px", 10. + (page + n) as f32 / 1000.)));
                doc.set_text(other, &format!("{WRAPPED} {page} {n}"));
                doc.commit(390., 844.);
            }
            let fonts = ASKED.take().iter().filter(|text| *text == "W").count();
            assert_eq!(fonts, 32, "SETUP: other fonts");
            for n in 0..page {
                doc.set_text(wrapped, &format!("bana {n}"));
                doc.commit(390., 844.);
            }
            for (node, content, limit) in [(wrapped, WRAPPED, 2), (address, ADDRESS, 5)] {
                ASKED.take();
                let asked = bind(&mut doc, node, content, page + 1);
                println!("ASKS after 32 fonts and {page} texts: {}, {} of them for W and …", asked.len(), shared(&asked));
                assert_eq!(shared(&asked), again, "after 32 fonts and {page} texts: {asked:?}");
                assert!(asked.len() <= limit, "after 32 fonts and {page} texts: {asked:?}");
                // And the next text has them again.
                assert_eq!(shared(&bind(&mut doc, node, content, page + 2)), 0, "the text after it");
            }
        }
    }
}

/// Without `run_advances` a narrow text asks for its words, and its lines are the ones of a host that has it.
#[test]
fn a_narrow_text_has_the_same_lines_with_and_without_advances() {
    for content in ["Mina made a well-known vase", "合同 ab合cd e", "a\u{200b}bc  de\u{a0}fg", ADDRESS, "😀m im m😀x y"] {
        for width in [0., 7., 13., 40.] {
            for class in ["text", "text rtl"] {
                let lines = [false, true].map(|advances| unsafe {
                    let (mut doc, node) = text(advances, class, content);
                    doc.load_stylesheet(&format!("{CSS} .text {{ width: {width}px }} .rtl {{ direction: rtl; }}"));
                    doc.commit(390., 844.);
                    let pieces = (*node).text_fragments();
                    pieces.iter().map(|f| ((f.line, f.text.clone()), [f.frame.x, f.frame.w])).collect::<Vec<_>>()
                });
                let [asked, told] = &lines;
                assert!(asked.iter().map(|f| &f.0).eq(told.iter().map(|f| &f.0)), "{content:?} {class:?} at {width}px: {lines:?}");
                // Each piece is rounded up to 1/64px, so the noise of an `f32` can move it by that much.
                let places = |lines: &[((u32, String), [f32; 2])]| lines.iter().flat_map(|f| f.1).collect::<Vec<_>>();
                let near = places(asked).iter().zip(places(told)).all(|(a, b)| (a - b).abs() <= 1. / 32.);
                assert!(near, "{content:?} {class:?} at {width}px: {lines:?}");
                assert!(!asked.is_empty() || width == 40., "{content:?} {class:?} at {width}px: the host has it");
            }
        }
    }
}

/// The limit of "this word surely fits". In a font with an "m" of 2 em, "mmmm" is 120px wide and is taken for 60px at most.
/// In a box of 100px it stays with the host, which cuts it, as before #532. In a box of 50px it is measured.
#[test]
fn a_word_of_letters_wider_than_an_em_and_a_w_can_stay_with_the_host() {
    unsafe {
        M.set(2000.);
        for (width, core) in [(100., false), (50., true)] {
            let (mut doc, node) = text(false, "text", "mmmm mmmm");
            doc.load_stylesheet(&format!("{CSS} .text {{ width: {width}px }}"));
            doc.commit(390., 844.);
            assert_eq!(!(*node).text_fragments().is_empty(), core, "at {width}px");
        }
        // One thin letter for each wide one is enough to be right again.
        let (mut doc, node) = text(false, "text", "mimimimi mi");
        doc.load_stylesheet(&format!("{CSS} .text {{ width: 100px }}"));
        doc.commit(390., 844.);
        assert_eq!((*node).text_fragments().len(), 2);
        M.set(833.);
    }
}
