//! Long text in a desktop text field (#747): the caret stays in view, and a click, the wheel, Up, Down and the input
//! method agree on where the text is. The calls are the ones GPUI makes.
use super::*;

const TOP: f32 = 40.0;
const LEFT: f32 = 30.0;
const WIDTH: f32 = 120.0;

/// Its padding: top, right, bottom, left.
const PADDING: [f32; 4] = [6.0, 8.0, 6.0, 8.0];

/// A field at (30, 40), 120 wide with its padding, on a page that scrolls.
fn field(attrs: &[(&str, &str)], height: f32, value: &str) -> BakeDesktopHost {
    field_at(2.0, attrs, height, value)
}

fn field_at(scale: f32, attrs: &[(&str, &str)], height: f32, value: &str) -> BakeDesktopHost {
    styled_field_at(scale, attrs, &[], height, value)
}

fn styled_field_at(
    scale: f32,
    attrs: &[(&str, &str)],
    styles: &[(StyleKey, f32)],
    height: f32,
    value: &str,
) -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(400.0, 300.0, scale);
    let attrs: String = attrs
        .iter()
        .map(|(name, v)| format!("__bn.attr(input, {name:?}, {v:?});"))
        .collect();
    let [top, right, bottom, left] = PADDING;
    let padding = [
        (StyleKey::BoxSizing, 1.0),
        (StyleKey::PaddingTop, top),
        (StyleKey::PaddingRight, right),
        (StyleKey::PaddingBottom, bottom),
        (StyleKey::PaddingLeft, left),
    ];
    let styles: String = padding
        .iter()
        .chain(styles)
        .map(|&(key, v)| format!("__bn.style(input, {}, {v}, 0);", key as u32))
        .collect();
    let js = format!(
        r#"
        var pad = __bn.create({view});
        __bn.style(pad, {pt}, {TOP}, 0);
        __bn.style(pad, {pl}, {LEFT}, 0);
        __bn.style(pad, {h}, 900, 0);
        __bn.style(pad, {shrink}, 0, 0);
        var input = __bn.create({input});
        __bn.style(input, {w}, {WIDTH}, 0);
        __bn.style(input, {h}, {height}, 0);
        {attrs}
        {styles}
        __bn.attr(input, "value", {value:?});
        __bn.insert(pad, input, null);
        __bn.insert(__bn.root(), pad, null);
        __bn.commit();
        globalThis.__bnDispatch = function() {{ return 0; }};
        "#,
        view = Tag::View as u32,
        input = Tag::TextInput as u32,
        pt = StyleKey::PaddingTop as u32,
        pl = StyleKey::PaddingLeft as u32,
        w = StyleKey::Width as u32,
        h = StyleKey::Height as u32,
        shrink = StyleKey::FlexShrink as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "text-field.js")
        .expect("eval the field");
    let _ = host.build_scene(400.0, 300.0, scale);
    host.handle_click(LEFT + 10.0, TOP + 10.0);
    assert!(host.focused_is_text_input(), "the click focuses the field");
    host
}

fn key(host: &mut BakeDesktopHost, name: &str) {
    assert!(host.handle_key_down(name, false), "{name}");
}

fn cursor(host: &BakeDesktopHost) -> usize {
    host.focused_text_edit_state().expect("focus").1.cursor
}

/// Where the text of the field is drawn: how far it has scrolled.
fn drawn_scroll(host: &mut BakeDesktopHost) -> (f32, f32) {
    let scale = host.document().dpr;
    host.build_scene(400.0, 300.0, scale)
        .records
        .iter()
        .find_map(|r| match &r.content {
            PaintContent::Control { scroll, .. } => Some((scroll.x, scroll.y)),
            _ => None,
        })
        .expect("a field is drawn")
}

/// The caret's box, as the input method gets it. It must be inside the field.
fn caret_in_view(host: &mut BakeDesktopHost, height: f32) -> (f32, f32) {
    let _ = drawn_scroll(host);
    let (at, _) = host.ime_selected_text_range().expect("focus");
    let b = host.ime_bounds_for_utf16_range(at.end..at.end).expect("bounds");
    let inside = b.x >= LEFT && b.x <= LEFT + WIDTH && b.y >= TOP && b.y + b.h <= TOP + height;
    assert!(inside, "caret at {}, {} (h {}) is outside the field", b.x, b.y, b.h);
    (b.x, b.y)
}

/// Chromium 159: the text starts where the padding ends, at 0 also with `padding: 0; border: 0`.
#[test]
fn the_text_starts_where_the_padding_ends_and_a_click_on_the_first_letter_means_it() {
    for [top, right, bottom, left] in [[0.0; 4], [1.0, 2.0, 1.0, 2.0], [3.0, 5.0, 7.0, 11.0], [0.0, 0.0, 0.0, 9.0]] {
        for attrs in [&[][..], &[("multiline", "true")]] {
            let own = [
                (StyleKey::PaddingTop, top),
                (StyleKey::PaddingRight, right),
                (StyleKey::PaddingBottom, bottom),
                (StyleKey::PaddingLeft, left),
            ];
            let mut host = styled_field_at(2.0, attrs, &own, 60.0, "MMMM");
            key(&mut host, "Home");
            let (x, y) = caret_in_view(&mut host, 60.0);
            assert_eq!(x, LEFT + left, "{own:?} {attrs:?}");
            if !attrs.is_empty() {
                assert_eq!(y, TOP + top, "{own:?}");
            }
            key(&mut host, "End");
            host.handle_click(x + 1.0, y + 5.0);
            assert_eq!(cursor(&host), 0, "a click on the first letter, {own:?} {attrs:?}");
        }
    }
}

#[test]
fn one_long_line_follows_the_caret_and_a_click_means_the_text_under_it() {
    let mut host = field(&[], 36.0, "");
    for _ in 0..12 {
        assert!(host.insert_text_at_cursor("abcde"));
        caret_in_view(&mut host, 36.0);
    }
    let (x, _) = drawn_scroll(&mut host);
    assert!(x > 100.0, "60 letters do not fit in 104: {x}");

    key(&mut host, "ArrowLeft");
    key(&mut host, "ArrowLeft");
    let (cx, cy) = caret_in_view(&mut host, 36.0);
    assert_eq!(drawn_scroll(&mut host).0, x, "a caret in view moves nothing");
    let at = cursor(&host);
    key(&mut host, "End");
    let _ = drawn_scroll(&mut host);
    host.handle_click(cx + 0.5, cy + 5.0);
    assert_eq!(cursor(&host), at, "a click where the caret was");

    key(&mut host, "Home");
    assert_eq!(drawn_scroll(&mut host).0, 0.0);
}

#[test]
fn the_scale_of_the_display_moves_neither_the_text_nor_the_caret() {
    let places = [1.0, 1.5, 2.0].map(|scale| {
        let attrs: [&[(&str, &str)]; 2] = [&[], &[("multiline", "true")]];
        let texts = ["1234567890".repeat(6), ["1", "2", "3", "4", "5", "6", "7", "8", "9"].join("\n")];
        [(attrs[0], 36.0, &texts[0]), (attrs[1], 72.0, &texts[1])].map(|(attrs, height, text)| {
            let mut host = field_at(scale, attrs, height, "");
            assert!(host.insert_text_at_cursor(text));
            let (x, y) = caret_in_view(&mut host, height);
            let scroll = drawn_scroll(&mut host);
            assert!(scroll.0 + scroll.1 > 0.0, "the text does not fit at {scale}");
            key(&mut host, "ArrowLeft");
            host.handle_click(x + 0.5, y + 5.0);
            assert_eq!(cursor(&host), text.len(), "a click at the caret at {scale}");
            (x, y, scroll)
        })
    });
    assert_eq!(places[0], places[1], "1.0 and 1.5");
    assert_eq!(places[0], places[2], "1.0 and 2.0");
}

#[test]
fn one_line_shows_its_start_again_after_it_loses_focus() {
    let mut host = field(&[], 36.0, "abcdefghijklmnopqrstuvwxyz0123456789");
    key(&mut host, "End");
    assert!(drawn_scroll(&mut host).0 > 0.0);
    host.handle_click(300.0, 250.0);
    assert!(!host.focused_is_text_input());
    assert_eq!(drawn_scroll(&mut host).0, 0.0);
}

#[test]
fn a_syllable_composed_at_the_end_of_a_full_field_stays_in_view() {
    let mut host = field(&[], 36.0, "가나다라마바사아자차카타파하");
    key(&mut host, "End");
    let mut scrolls = Vec::new();
    for syllable in ["ㅎ", "하", "한"] {
        assert!(host.ime_replace_and_mark_text_in_range(None, syllable, Some(1..1)));
        caret_in_view(&mut host, 36.0);
        scrolls.push(drawn_scroll(&mut host).0);
    }
    assert!(scrolls[0] > 0.0);
    assert!(scrolls.iter().all(|&x| x == scrolls[0]), "the text stands still: {scrolls:?}");
}

#[test]
fn many_lines_follow_the_caret_and_the_wheel_moves_them_before_the_page() {
    let mut host = field(&[("multiline", "true")], 80.0, "");
    for line in 0..10 {
        assert!(host.insert_text_at_cursor(&format!("{line}😀한\n")));
        caret_in_view(&mut host, 80.0);
    }
    let end = drawn_scroll(&mut host).1;
    assert!(end > 0.0);

    let (x, y) = (LEFT + 10.0, TOP + 20.0);
    assert!(host.handle_scroll(x, y, 0.0, -30.0));
    assert_eq!(drawn_scroll(&mut host).1, end - 30.0, "the caret does not pull it back");
    assert!(host.handle_scroll(x, y, 0.0, 500.0));
    assert_eq!(drawn_scroll(&mut host).1, end);
    let page = |host: &BakeDesktopHost| unsafe { (*host.document().root).scroll_y };
    assert_eq!(page(&host), 0.0);
    assert!(host.handle_scroll(x, y, 0.0, 25.0));
    assert_eq!(page(&host), 25.0, "at the end of the text the page moves");
}

#[test]
fn the_lines_of_a_field_are_as_far_apart_as_its_line_height() {
    // `codex-relay-editor`: 12px text in 19px lines, and a line height below the font's own.
    for (font_size, line_height) in [(12.0, 19.0), (16.0, 32.0), (16.0, 14.0)] {
        let styles = [(StyleKey::FontSize, font_size), (StyleKey::LineHeight, line_height)];
        let mut host = styled_field_at(2.0, &[("multiline", "true")], &styles, 120.0, "a\nb\nc");
        key(&mut host, "ArrowUp");
        key(&mut host, "ArrowUp");
        let mut tops = vec![caret_in_view(&mut host, 120.0).1];
        for _ in 0..2 {
            key(&mut host, "ArrowDown");
            tops.push(caret_in_view(&mut host, 120.0).1);
        }
        let steps: Vec<f32> = tops.windows(2).map(|y| y[1] - y[0]).collect();
        assert_eq!(steps, [line_height; 2], "{font_size}px text");
    }
}

#[test]
fn the_lines_of_a_field_are_found_once_for_each_change_of_its_value() {
    let text = "abc\n".repeat(500);
    let mut host = field(&[("multiline", "true")], 80.0, &text);
    let lines = |host: &mut BakeDesktopHost| {
        host.build_scene(400.0, 300.0, 2.0)
            .records
            .iter()
            .find_map(|r| match &r.content {
                PaintContent::Control { lines, .. } => lines.clone(),
                _ => None,
            })
            .expect("a field with several lines keeps them")
    };
    let first = lines(&mut host);
    assert_eq!(first.len(), 501);
    let same = |host: &mut BakeDesktopHost, after: &str| {
        host.commit_current();
        assert!(std::sync::Arc::ptr_eq(&first, &lines(host)), "{after}");
    };
    same(&mut host, "a commit without a change");
    key(&mut host, "ArrowDown");
    same(&mut host, "the caret");
    assert!(host.handle_scroll(LEFT + 10.0, TOP + 20.0, 0.0, 30.0));
    same(&mut host, "the wheel");

    assert!(host.insert_text_at_cursor("\n"));
    let changed = lines(&mut host);
    assert_eq!(changed.len(), 502);
    let value = host.focused_text_edit_state().expect("focus").0;
    assert_eq!(changed.last().expect("a line").end, value.len());
}

#[test]
fn up_and_down_keep_their_place_through_a_short_line_and_scroll() {
    let mut host = field(&[("multiline", "true")], 56.0, "abcdef\na\nabcdef\n\nabcdef");
    host.handle_click(LEFT + 10.0, TOP + 10.0);
    key(&mut host, "Home");
    for _ in 0..4 {
        key(&mut host, "ArrowRight");
    }
    let mut stops = Vec::new();
    for name in ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp"] {
        key(&mut host, name);
        caret_in_view(&mut host, 56.0);
        stops.push(cursor(&host));
    }
    assert_eq!(stops[..5], [8, 13, 16, 21, 23]);
    assert_eq!(stops[5], 16, "up from the end");
    key(&mut host, "ArrowRight");
    assert_eq!(cursor(&host), 17);
}

/// The caret after Down from 1 to 8, select all (0..27) and the given key.
fn after_select_all(name: &str) -> usize {
    let mut host = field(&[("multiline", "true")], 120.0, "abcdef\nabcdef\nabcdef\nabcdef");
    host.handle_click(LEFT + 10.0, TOP + 10.0);
    key(&mut host, "Home");
    key(&mut host, "ArrowRight");
    key(&mut host, "ArrowDown");
    assert_eq!(cursor(&host), 8);
    let mac = cfg!(target_os = "macos");
    assert!(host.handle_key_down_with_modifiers("a", false, !mac, false, mac));
    assert_eq!(host.ime_selected_text_range().expect("focus").0, 0..27);
    key(&mut host, name);
    cursor(&host)
}

/// Chromium 159 gives 20 on Windows and 0 on macOS, where Up starts at the start of the selection.
/// The macOS rule is still missing here (#747).
#[cfg(not(target_os = "macos"))]
#[test]
fn up_after_select_all_starts_from_the_end_of_the_text_and_not_from_the_move_before() {
    assert_eq!(after_select_all("ArrowUp"), 20);
}

/// Chromium 159 gives 27 on Windows and on macOS.
#[test]
fn down_after_select_all_stays_at_the_end_of_the_text() {
    assert_eq!(after_select_all("ArrowDown"), 27);
}

#[test]
fn a_click_in_a_password_counts_bullets_and_not_the_letters_behind_them() {
    let mut host = field(&[("type", "password")], 36.0, "iiiiWWWW");
    key(&mut host, "Home");
    let mut xs = Vec::new();
    for at in 0..=8 {
        let (x, y) = caret_in_view(&mut host, 36.0);
        xs.push(x);
        host.handle_click(x + 0.5, y + 5.0);
        assert_eq!(cursor(&host), at);
        if at < 8 {
            key(&mut host, "ArrowRight");
        }
    }
    // Without a window a width is an estimate that adds the same to every text but the empty one.
    let steps: Vec<f32> = xs[1..].windows(2).map(|x| x[1] - x[0]).collect();
    assert!(steps[0] > 0.0);
    assert!(
        steps.iter().all(|step| (step - steps[0]).abs() < 0.1),
        "all bullets are equally wide: {xs:?}"
    );
}

#[test]
fn the_painter_gets_the_whole_font_list_for_the_value_and_the_placeholder() {
    for (name, text) in [("value", "abc"), ("placeholder", "abc")] {
        let mut host = field(&[(name, text)], 36.0, if name == "value" { text } else { "" });
        let mut families = |css: &str| {
            host.load_stylesheet(css);
            host.commit_current();
            let scene = host.build_scene(400.0, 300.0, 2.0);
            let face = scene.records.iter().find_map(|r| match &r.content {
                PaintContent::Control { face, .. } => Some(face.families.to_vec()),
                _ => None,
            });
            face.expect("the field is drawn")
        };
        assert_eq!(families("input { font-family: 'First Font', Second }"), ["First Font", "Second"], "{name}");
        assert_eq!(families("input { font-family: Third }"), ["Third"], "{name}, after a change");
    }
}
