use super::*;
use std::cell::Cell;

const LONGEST: Longest = Longest { letters: 8, width: 80.0 };

fn font(families: &[String]) -> PieceFont<'_> {
    PieceFont {
        families,
        default_font: Some("Default"),
        size: 16.0,
        weight: 400,
        italic: false,
        letter_spacing: 0.0,
        variant_numeric: 0,
        scale: (1.0, 1.0),
        registered: (1, 1),
    }
}

/// The answer is found once, and again after each change of what it depends on.
#[test]
fn whether_a_field_names_another_font_is_asked_again_only_after_a_change() {
    let kept = KeptPieces::default();
    let list = || Arc::new(vec!["A".to_owned()]);
    let (first, second) = (list(), list());
    let asked = Cell::new(0);
    let mut expected = 0;
    for (families, default_font, registered) in [
        (&first, None, (1, 1)),
        (&second, None, (1, 1)),
        (&second, Some("A"), (1, 1)),
        (&second, Some("B"), (1, 1)),
        (&second, Some("B"), (2, 1)),
        (&second, Some("B"), (2, 2)),
        (&first, None, (1, 1)),
    ] {
        expected += 1;
        // Another answer each time, so an old one is seen.
        let answer = [AnotherFont::No, AnotherFont::First, AnotherFont::Behind][expected % 3];
        for _ in 0..3 {
            let found = kept.another_font(families, default_font, registered, || {
                asked.set(asked.get() + 1);
                answer
            });
            assert_eq!(found, answer, "{default_font:?}, {registered:?}");
        }
        assert_eq!(asked.get(), expected, "{default_font:?}, {registered:?}");
    }
}

/// Each character is 10 wide, and 2 less between A and V.
fn wide(s: &str) -> f32 {
    let kerned = s.as_bytes().windows(2).filter(|w| matches!(*w, b"AV" | b"VA")).count();
    s.chars().count() as f32 * 10.0 - kerned as f32 * 2.0
}

#[test]
fn a_line_is_as_wide_as_its_pieces_and_each_starts_where_the_one_before_ends() {
    for text in ["", "ab", "AVAVAVAVAVAVAVAVAVAV", "one two three four five six", "한국어 문장이 여기에 길게 있다 그리고 더"] {
        let line = LinePieces::of(text, LONGEST, wide);
        assert_eq!(line.width, wide(text), "{text}");
        assert_eq!(line.pieces.iter().map(|p| &text[p.range.clone()]).collect::<String>(), text);
        for at in text.char_indices().map(|(at, _)| at).chain([text.len()]) {
            assert_eq!(line.advance(text, at, wide), wide(&text[..at]), "{text} at {at}");
        }
        for piece in &line.pieces {
            assert_eq!(line.at(piece.x + 1.0), Some(piece));
        }
        assert_eq!(line.at(-5.0), line.pieces.first());
        assert_eq!(line.at(1e6), line.pieces.last());
    }
}

#[test]
fn pieces_are_measured_once_until_something_changes() {
    let families = ["Own".to_owned()];
    let (kept, calls) = (KeptPieces::default(), Cell::new(0));
    let measure = |s: &str| {
        calls.set(calls.get() + 1);
        wide(s)
    };
    let text = "one two three four five six\nseven eight nine ten eleven";
    let ask = |text: &str, multiline: bool, font: PieceFont<'_>| {
        calls.set(0);
        let pieces = kept.of(text, multiline, font);
        assert!(pieces.fits(LONGEST, measure));
        let first = if multiline { text.split('\n').next().unwrap() } else { text };
        assert_eq!(*pieces.line(0, first, LONGEST, measure), LinePieces::of(first, LONGEST, wide));
        calls.get()
    };
    let base = font(&families);
    assert!(ask(text, true, base) > 0);
    assert_eq!(ask(text, true, base), 0, "nothing has changed");

    let other = ["Other".to_owned()];
    let changes: [(&str, PieceFont<'_>); 11] = [
        ("the font list", PieceFont { families: &other, ..base }),
        ("the default font", PieceFont { default_font: None, ..base }),
        ("the size", PieceFont { size: 17.0, ..base }),
        ("the weight", PieceFont { weight: 700, ..base }),
        ("the style", PieceFont { italic: true, ..base }),
        ("the spacing", PieceFont { letter_spacing: 1.0, ..base }),
        ("the digits", PieceFont { variant_numeric: 1, ..base }),
        ("the scale of the window", PieceFont { scale: (2.0, 1.0), ..base }),
        ("the scale of the engine", PieceFont { scale: (1.0, 2.0), ..base }),
        ("a font of the process", PieceFont { registered: (2, 1), ..base }),
        ("a font of the app", PieceFont { registered: (1, 2), ..base }),
    ];
    for (what, font) in changes {
        ask(text, true, base);
        assert!(ask(text, true, font) > 0, "{what}");
        assert_eq!(ask(text, true, font), 0, "{what}, a second time");
    }
    assert!(ask(text, false, base) > 0, "the lines");
    assert!(ask(&text.replace("one", "two"), false, base) > 0, "another text of the same length");
}

/// A field in a scaled box is laid out in one size and painted in another, in turns.
#[test]
fn two_sizes_of_one_text_are_kept_and_never_an_old_text() {
    let families = ["Own".to_owned()];
    let (layout, paint) = (font(&families), PieceFont { size: 32.0, ..font(&families) });
    let kept = KeptPieces::default();
    let first = [layout, paint].map(|font| kept.of("abc", false, font));
    for _ in 0..3 {
        for (font, first) in [layout, paint].into_iter().zip(&first) {
            assert!(Rc::ptr_eq(&kept.of("abc", false, font), first));
        }
    }
    kept.of("abcd", false, layout);
    let texts = kept.texts.borrow();
    assert_eq!(texts.iter().flatten().map(|kept| kept.key.text.as_str()).collect::<Vec<_>>(), ["abcd"]);
}

#[test]
fn a_piece_that_cannot_be_cut_must_be_narrower_than_the_widest_picture() {
    let wide = |s: &str| s.chars().count() as f32 * 10.0;
    let fits = |text: &str, multiline| {
        KeptPieces::default().of(text, multiline, font(&[])).fits(super::super::longest_piece(20.0, 0.0, 1.0), wide)
    };
    assert!(fits(&"שלום ".repeat(30), false), "1500 px in one piece");
    let words = "שלום ".repeat(50);
    assert!(!fits(&words, false), "2500 px in one piece");
    assert!(!fits(&format!("a\n{words}\nb"), true), "each line counts");
    let short = "שלום ".repeat(30);
    assert!(fits(&format!("{short}\n{short}"), true), "two lines of 1500 px");
    assert!(!fits(&format!("{short}\n{short}"), false), "a field with one line shows no break");
    assert!(fits(&"한".repeat(5000), false), "this line can be cut");
    assert!(fits(&"a".repeat(5000), false));
}
