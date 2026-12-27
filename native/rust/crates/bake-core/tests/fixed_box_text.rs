//! Text in a box of fixed width and height (#532). A new text there runs no layout, so the core
//! has to find out by itself whether a word is wider than the box. A host cuts that word; CSS lets it stick out.
//! Most of these boxes hold prices that tick. A tick has to stay free: no commit and no measure.
use bake_core::doc::{Doc, HostFontMetrics};
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_host::{HostCall, MockHostConfig};
use std::cell::RefCell;
use std::ffi::c_void;

/// A page as high as the window: one that grows ends with its last box, and then more lines count.
const CSS: &str = "
html, body, #root { height: 100%; margin: 0 }
.box { width: 96px; height: 22px; font-size: 20px; line-height: 22px; }
.large { font-size: 24px; }
.red { color: red; }
";

/// 4.5 em: 90px at 20px, and 108px at 24px.
const PRICE: &str = "$64,231.50";

type Screen = Box<Doc<MockHostConfig>>;

thread_local! {
    /// The texts the host was asked for, in order.
    static ASKED: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
}

/// In em. Halves and quarters, so that every sum is exact.
fn advance(c: char) -> f32 {
    match c {
        ',' | '.' | ' ' | 'i' | 'l' => 0.25,
        '가'..='힣' | 'W' | 'M' => 1.,
        _ => 0.5,
    }
}

fn log(text: &str) {
    ASKED.with_borrow_mut(|asked| asked.push(text.to_owned()));
}

unsafe extern "C" fn measure(
    _: *mut c_void, text: *const u8, len: usize, size: f32, _: u16, _: u8, max_w: f32, w: *mut f32, h: *mut f32,
) {
    unsafe {
        let text = std::str::from_utf8(std::slice::from_raw_parts(text, len)).unwrap();
        log(text);
        let whole = text.chars().map(advance).sum::<f32>() * size;
        *w = whole.min(max_w);
        *h = 22. * (whole / max_w).ceil().max(1.);
    }
}

/// `advances`: the host tells the width of each character in one call.
unsafe fn screen(advances: bool) -> Screen {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.hooks_mut().measure_text = Some(measure);
        if advances {
            doc.run_advances = Some(|_, text, size, _, _, _, _| {
                log(text);
                Some(text.chars().map(|c| advance(c) * size).collect())
            });
        }
        doc.load_stylesheet(CSS);
        doc
    }
}

unsafe fn add(doc: &mut Screen, class: &str, text: &str) -> *mut Node {
    unsafe {
        let node = doc.create_node(Tag::Text);
        doc.set_class_list(node, class);
        doc.set_text(node, text);
        let root = doc.root;
        doc.insert_node(root, node, std::ptr::null_mut());
        node
    }
}

/// The asks since the last time, without "Ag" and "W", which are asked once for each font.
fn asks() -> Vec<String> {
    ASKED.take().into_iter().filter(|text| !matches!(&**text, "Ag" | "W")).collect()
}

/// Whether the new text reached the host at once, without a commit.
unsafe fn ticks(doc: &mut Screen, node: *mut Node, text: &str) -> bool {
    unsafe {
        doc.host.calls.clear();
        doc.set_text(node, text);
        doc.host.calls.iter().any(|call| matches!(call, HostCall::SetText { .. }))
    }
}

/// Whether the core lays the text out, so that no host cuts its words.
unsafe fn by_core(node: *const Node) -> bool {
    unsafe { !(*node).text_fragments().is_empty() }
}

#[test]
fn a_word_wider_than_its_fixed_box_is_not_left_to_the_host() {
    for advances in [false, true] {
        unsafe {
            let mut doc = screen(advances);
            let fits = add(&mut doc, "box", PRICE);
            let sticks_out = add(&mut doc, "box large", PRICE);
            doc.commit(390., 844.);
            assert!(!by_core(fits), "advances {advances}: 90px fit in 96px");
            assert!(by_core(sticks_out), "advances {advances}: 108px do not fit in 96px");
            assert_eq!(doc.node_rect(sticks_out).h, 22., "the box keeps its height");
            let pieces = (*sticks_out).text_fragments();
            assert_eq!((pieces.len(), &*pieces[0].text), (1, PRICE), "one line, whole");
        }
    }
}

#[test]
fn a_fixed_box_is_too_narrow_from_one_layout_unit_on() {
    for (width, core) in [(108., false), (108. - 1. / 64., true)] {
        unsafe {
            let mut doc = screen(true);
            let node = add(&mut doc, "box large", PRICE);
            doc.set_attr(node, "style", Some(&format!("width: {width}px")));
            doc.commit(390., 844.);
            assert_eq!(by_core(node), core, "at {width}px");
        }
    }
}

/// The direct way of a tick to the host must not skip the question.
#[test]
fn a_tick_to_a_word_that_is_too_wide_goes_to_the_core_and_back() {
    unsafe {
        let mut doc = screen(true);
        let node = add(&mut doc, "box large", "$1.50");
        doc.commit(390., 844.);
        for (text, core) in [("$2.50", false), (PRICE, true), ("$3.50", false), ("$4.50", false), (PRICE, true)] {
            doc.set_text(node, text);
            doc.commit(390., 844.);
            assert_eq!(by_core(node), core, "{text}");
        }
    }
}

/// The first tick may ask for the widths of the characters. All ticks after it ask nothing and need no commit.
#[test]
fn a_price_that_ticks_asks_nothing_after_its_first_tick() {
    for (before, after) in [("$", ""), ("₩", ""), ("", "원"), ("+", "%"), ("", " USD")] {
        unsafe {
            let mut doc = screen(true);
            let price = |n: usize| format!("{before}{},{:03}{after}", n % 9 + 1, n * 7919 % 1000);
            let node = add(&mut doc, "box", &price(0));
            ASKED.take();
            doc.commit(390., 844.);
            // Without this the test would pass for a core that never asks, and so never knows.
            assert!(!asks().is_empty(), "{}: nobody asked whether it fits", price(0));
            doc.set_text(node, &price(1));
            doc.commit(390., 844.);
            ASKED.take();
            for n in 2..1000 {
                assert!(ticks(&mut doc, node, &price(n)), "{} needs a commit", price(n));
                assert_eq!(asks(), [""; 0], "{}", price(n));
            }
        }
    }
}

/// Without that call the core still knows: it measures each new price once. Slower, and right.
#[test]
fn a_host_without_advances_measures_each_new_price_once() {
    unsafe {
        let mut doc = screen(false);
        let node = add(&mut doc, "box large", "$1.50");
        for (text, core) in [("$1.50", false), ("$2.50", false), (PRICE, true), ("$3.50", false)] {
            doc.set_text(node, text);
            doc.commit(390., 844.);
            // The core may ask once more for a piece that it places itself.
            let (asked, most) = (asks(), if core { 2 } else { 1 });
            assert!((1..=most).contains(&asked.len()), "{text}: {asked:?}");
            assert!(asked.iter().all(|asked| asked == text), "{text}: {asked:?}");
            assert_eq!(by_core(node), core, "{text}");
            doc.commit(390., 844.);
            assert_eq!(asks(), [""; 0], "{text}: nothing new");
        }
    }
}

/// A text without a digit is a label. It is asked for when it is new, and not when something else changes.
#[test]
fn a_label_is_asked_for_once() {
    unsafe {
        let mut doc = screen(true);
        let node = add(&mut doc, "box", "Wrapped");
        let mut commit = |change: &dyn Fn(&mut Screen)| {
            change(&mut doc);
            doc.commit(390., 844.);
            asks().len()
        };
        assert_eq!(commit(&|_| {}), 1, "a new text");
        assert_eq!(commit(&|doc| doc.set_class_list(node, "box red")), 0, "a new color");
        assert_eq!(commit(&|doc| doc.set_text(node, "Wrapped")), 0, "the same text");
        assert_eq!(commit(&|doc| doc.set_attr(node, "style", Some("width: 90px"))), 1, "another width runs a layout");
        assert_eq!(commit(&|doc| doc.set_text(node, "Bitcoin")), 1, "another text");
        assert_eq!(commit(&|doc| doc.set_class_list(node, "box large")), 1, "another font size");
    }
}

/// Each frame of an animated font size is a new font. It is worth one ask for each text, but no table of characters.
#[test]
fn an_animated_font_size_asks_only_for_the_texts_themselves() {
    unsafe {
        let mut doc = screen(true);
        let texts = ["$1,234", "$5,678", "9,012원"];
        let nodes = texts.map(|text| add(&mut doc, "box", text));
        doc.commit(390., 844.);
        for frame in 0..30 {
            ASKED.take();
            for node in nodes {
                doc.set_attr(node, "style", Some(&format!("font-size: {}px", 10. + frame as f32 / 8.)));
            }
            doc.commit(390., 844.);
            assert_eq!(asks(), texts, "frame {frame}");
        }
    }
}

/// An app's own font can have digits that are wider than 1 em and "W". Then only a measure or the font's own numbers tell.
#[test]
fn wide_digits_of_an_apps_own_font_do_not_pass_for_a_word_that_fits() {
    for advances in [false, true] {
        unsafe {
            let mut doc = screen(advances);
            // Digits of 1.5 em, all others 0.5 em.
            fn of(c: char) -> f32 { if c.is_ascii_digit() { 1.5 } else { 0.5 } }
            doc.styled_measure = Some(|_, _, text, size, _, _, _, room, _, _| {
                let width = text.chars().map(of).sum::<f32>() * size;
                Some((width.min(room), 22. * (width / room).ceil().max(1.)))
            });
            doc.styled_font_metrics =
                Some(|_, _, _, _, _| Some(HostFontMetrics { normal_line_height: 22., ..HostFontMetrics::default() }));
            if advances {
                doc.run_advances = Some(|_, text, size, _, _, _, _| Some(text.chars().map(|c| of(c) * size).collect()));
            }
            doc.load_stylesheet(".own { font-family: Own; width: 96px; height: 22px; font-size: 20px; line-height: 22px; }");
            // 90 px, and 120 px: four characters are 80 px at 1 em each.
            let node = add(&mut doc, "own", "123");
            doc.commit(390., 844.);
            for (text, core) in [("456", false), ("7890", true), ("123", false), ("4567", true), ("8901", true)] {
                doc.set_text(node, text);
                doc.commit(390., 844.);
                assert_eq!(by_core(node), core, "advances {advances}: {text}");
            }
        }
    }
}

/// The width of a number is added up from its characters. Many small errors must not make one that is too wide fit.
#[test]
fn a_long_number_sticks_out_whatever_the_page_knows_of_its_digits() {
    unsafe {
        let draw = |old: Option<&str>| {
            let mut doc = screen(true);
            doc.dpr = 3.;
            let node = add(&mut doc, "box", old.unwrap_or(""));
            let style = "flex-shrink: 0; width: 3738.75px; overflow: hidden; font-size: 22px; letter-spacing: 1.38px";
            doc.set_attr(node, "style", Some(style));
            doc.commit(390., 844.);
            // 302 x 12.38px are 3738.76px, one hundredth more than the box has.
            doc.set_text(node, &"1".repeat(302));
            doc.commit(390., 844.);
            by_core(node)
        };
        assert_eq!([draw(None), draw(Some("1"))], [true, true], "in a page without a number, and with one");
    }
}

/// Android cuts a font size to 1/64 px. A word is measured at 64 times its size, where this is nearly nothing, and the
/// characters of a number at their own size, where it is not. The second word has no digit: a host that adds up its letters
/// in `f32` gets a little more than letters times size.
#[test]
fn a_word_sticks_out_however_its_host_rounds_the_size_and_the_sum() {
    fn cut(size: f32, steps: f32) -> f32 {
        (size * steps).floor() / steps
    }
    fn letter(c: char, size: f32, steps: f32) -> f32 {
        match c {
            '0'..='9' => cut(size, steps) / 2.,
            'W' => 8.,
            _ => size,
        }
    }
    unsafe extern "C" fn measure(
        _: *mut c_void, text: *const u8, len: usize, size: f32, _: u16, _: u8, max_w: f32, w: *mut f32, h: *mut f32,
    ) {
        unsafe {
            let text = std::str::from_utf8(std::slice::from_raw_parts(text, len)).unwrap();
            let whole = text.chars().fold(0_f32, |sum, c| sum + letter(c, size, 64. * 64.));
            *w = whole.min(max_w);
            *h = 22. * (whole / max_w).ceil().max(1.);
        }
    }
    for (word, dpr, style) in [
        // 160.146px, and 160px from the table.
        ("1".repeat(20), 1., "width: 160.109375px; font-size: 16.0146484375px"),
        // 3892.075px, and 465 x 8.37px are 3892.050px.
        ("M".repeat(465), 1.5, "width: 3892.0625px; font-size: 8.37px"),
    ] {
        for old in [None, Some("1"), Some("a")] {
            unsafe {
                let mut doc = screen(true);
                doc.dpr = dpr;
                doc.hooks_mut().measure_text = Some(measure);
                doc.run_advances =
                    Some(|_, text, size, _, _, _, _| Some(text.chars().map(|c| letter(c, size, 64.)).collect()));
                let node = add(&mut doc, "box", old.unwrap_or(&word));
                doc.set_attr(node, "style", Some(&format!("flex-shrink: 0; overflow: hidden; {style}")));
                doc.commit(390., 844.);
                doc.set_text(node, &word);
                doc.commit(390., 844.);
                assert!(by_core(node), "{} letters after {old:?}", word.len());
            }
        }
    }
}

/// A font with kerning, in em: a "1" is narrower before "," or ".", and wider before "7".
fn kerned(text: &str) -> Vec<f32> {
    let chars: Vec<char> = text.chars().collect();
    let kerning = |at: usize| match (chars[at], chars.get(at + 1)) {
        ('1', Some(',' | '.')) => -0.125,
        ('1', Some('7')) => 0.125,
        _ => 0.,
    };
    (0..chars.len()).map(|at| advance(chars[at]) + kerning(at)).collect()
}

/// A word that ticks through a font with kerning sticks out exactly when it is wider alone than its box, also when all that
/// the core knows are the advances of characters that it saw beside others.
#[test]
fn a_kerned_word_sticks_out_exactly_when_it_is_wider_alone_than_its_box() {
    unsafe extern "C" fn measure(
        _: *mut c_void, text: *const u8, len: usize, size: f32, _: u16, _: u8, max_w: f32, w: *mut f32, h: *mut f32,
    ) {
        unsafe {
            let text = std::str::from_utf8(std::slice::from_raw_parts(text, len)).unwrap();
            log(text);
            let whole = kerned(text).iter().sum::<f32>() * size;
            *w = whole.min(max_w);
            *h = 22. * (whole / max_w).ceil().max(1.);
        }
    }
    unsafe {
        let mut doc = screen(true);
        doc.hooks_mut().measure_text = Some(measure);
        doc.run_advances = Some(|_, text, size, _, _, _, _| {
            log(text);
            Some(kerned(text).iter().map(|advance| advance * size).collect())
        });
        // All widths are a multiple of 2px, so each sum is exact.
        let boxes = [40., 46., 56., 64.].map(|width: f32| {
            let node = add(&mut doc, "box", "$1");
            doc.set_attr(node, "style", Some(&format!("width: {width}px; font-size: 16px")));
            (width, node)
        });
        doc.commit(390., 844.);
        let (mut seen, mut free) = ([0; 2], 0);
        for n in 0..4096_usize {
            let digits = n * 7919 % 100_003;
            let word = match n % 4 {
                0 => format!("${},{:03}", digits / 1000 % 100, digits % 1000),
                1 => format!("+{}.{:02}%", digits / 100 % 1000, digits % 100),
                2 => format!("{},17{}%", digits % 100, digits / 100 % 10),
                _ => format!("{digits}"),
            };
            for (_, node) in boxes {
                doc.set_text(node, &word);
            }
            doc.commit(390., 844.);
            free += usize::from(asks().is_empty());
            let alone = kerned(&word).iter().sum::<f32>() * 16.;
            for (width, node) in boxes {
                assert_eq!(by_core(node), alone > width, "{word:?} is {alone}px wide in {width}px");
                seen[usize::from(alone > width)] += 1;
            }
        }
        println!("kerned words: {seen:?} fit and stick out, {free} commits asked nothing");
        assert!(seen.into_iter().all(|count| count > 1000), "SETUP: {seen:?}");
    }
}
