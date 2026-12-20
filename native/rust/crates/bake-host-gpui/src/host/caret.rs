//! Text hit testing in field-local coordinates, using the host's width measurement.
use crate::text_edit::clamp_char_boundary;

#[allow(clippy::too_many_arguments)]
pub(super) fn byte_index_for_local_point(
    measure: impl Fn(&str) -> f32,
    val: &str,
    local_x_raw: f32,
    local_y: f32,
    font_size: f32,
    multiline: bool,
    inner_w: f32,
    text_align: u8,
) -> usize {
    if val.is_empty() {
        return 0;
    }
    let lh = (font_size * 1.25).ceil().max(1.0);
    let target_line = if multiline {
        (local_y / lh).floor().max(0.0) as usize
    } else {
        0
    };
    let mut line_start = 0usize;
    let mut line_slice = val;
    if multiline {
        let mut cur_line = 0usize;
        for (idx, part) in val.split('\n').enumerate() {
            if idx == target_line {
                line_slice = part;
                break;
            }
            line_start += part.len() + 1;
            cur_line = idx + 1;
            line_slice = part;
        }
        if cur_line < target_line {
            line_start = val.len().saturating_sub(line_slice.len());
        }
    }
    let line_w = measure(line_slice);
    let extra = (inner_w - line_w).max(0.0);
    let align_offset = match text_align {
        1 => extra * 0.5,
        2 => extra,
        _ => 0.0,
    };
    let local_x = (local_x_raw - align_offset).max(0.0);
    let mut best_off = line_slice.len();
    let mut prev_w = 0.0f32;
    for (b_idx, ch) in line_slice.char_indices() {
        let next_end = b_idx + ch.len_utf8();
        let w = measure(&line_slice[..next_end]);
        let mid = (prev_w + w) * 0.5;
        if local_x < mid {
            best_off = b_idx;
            break;
        }
        prev_w = w;
    }
    clamp_char_boundary(val, line_start + best_off)
}

#[test]
fn aligned_multiline_hit_returns_a_utf8_boundary() {
    let hit = |x| {
        byte_index_for_local_point(
            |s| s.chars().count() as f32 * 10.,
            "a\n\u{e9}x",
            x,
            15.,
            10.,
            true,
            40.,
            1,
        )
    };
    assert_eq!(hit(14.), 2);
    assert_eq!(hit(16.), 4);
    assert_eq!(hit(32.), 5);
}
