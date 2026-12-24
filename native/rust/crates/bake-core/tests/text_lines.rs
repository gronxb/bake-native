//! Where the core puts an underline and a line-through, against the rows Chromium drew (#442, #1007).

use bake_core::text_extras::{compute_line_through_rect, compute_underline_rect};

/// One row of `text-lines.tsv`. `offset`: `Some(None)` is an underline with `auto`, `None` a line-through.
struct Row {
    offset: Option<Option<f32>>,
    scale: f32,
    size: f32,
    ascent: f32,
    top: i32,
    thickness: i32,
}

fn rows() -> Vec<Row> {
    let file = include_str!("../../bake-text/corpus/text-lines.tsv");
    let lines = file.lines().filter(|line| !line.starts_with('#')).skip(1);
    let rows: Vec<Row> = lines
        .map(|line| {
            let cell: Vec<&str> = line.split('\t').collect();
            let number = |i: usize| cell[i].parse::<f32>().unwrap_or_else(|_| panic!("{line}"));
            Row {
                offset: match (cell[0], cell[1]) {
                    ("line-through", _) => None,
                    ("underline", "auto") => Some(None),
                    ("underline", _) => Some(Some(number(1))),
                    other => panic!("{other:?}"),
                },
                scale: number(2),
                size: number(3),
                ascent: number(4),
                top: number(5) as i32,
                thickness: number(6) as i32,
            }
        })
        .collect();
    assert_eq!(rows.len(), 272);
    rows
}

/// Top and thickness in device px of the line of `row`, for a text whose box starts at `box_top` device px.
fn core(row: &Row, box_top: f32) -> (i32, i32) {
    let (baseline, size, s) = ((box_top + row.ascent) / row.scale, row.size, row.scale);
    let (top, thickness) = match row.offset {
        Some(offset) => compute_underline_rect(baseline, size, offset),
        None => compute_line_through_rect(baseline, size, row.ascent / s),
    };
    ((top * s).round() as i32, (thickness * s).round() as i32)
}

fn check(box_top: f32, rounded: i32) {
    let rows = rows();
    let wrong: Vec<String> = rows
        .iter()
        .filter_map(|row| {
            let want = (rounded + row.ascent as i32 + row.top, row.thickness);
            let got = core(row, box_top);
            (got != want).then(|| {
                format!("{:?} {}px at {}x, ascent {}: {got:?}, Chromium {want:?}", row.offset, row.size, row.scale, row.ascent)
            })
        })
        .collect();
    assert!(wrong.is_empty(), "{} of {} rows differ:\n{}", wrong.len(), rows.len(), wrong.join("\n"));
}

#[test]
fn both_lines_are_on_the_rows_chromium_drew() {
    check(100.0, 100);
}

#[test]
fn the_top_of_the_text_goes_to_the_nearest_device_pixel_first() {
    check(100.45, 100);
    check(100.5, 101);
    check(-3.55, -4);
}
