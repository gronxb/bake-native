//! Intrinsic content boxes of HTML pickers. System picker measurements take precedence in layout.
use super::{ControlKind, NativeHostConfig, Node, author_select};
use crate::controls::SelectOptions;

pub(super) unsafe fn measure(n: &Node, kind: ControlKind, host: &mut super::measurement::Measurement<impl NativeHostConfig>, dpr: f32) -> Option<(f32, f32)> {
    use ControlKind::{Date, DateTime, Select, Time};
    if !matches!(kind, Select | Date | Time | DateTime) {
        return None;
    }
    let font = &n.computed.inherited;
    let fs = font.font_size;
    if !host.available() {
        return Some((0.0, (fs * 1.25).round()));
    };
    let mut metrics = |s: &str| host.measure(Some(n), s, fs, font.font_weight, 1, f32::INFINITY);
    let line = metrics("Ag").1;
    if kind == Select {
        let options = n.custom.as_ref().and_then(|c| c.payload.as_deref()).and_then(SelectOptions::parse);
        let widest = options.iter().flat_map(|o| &o.options).map(|(_, label)| metrics(label).0).fold(0.0, f32::max);
        if author_select(n) {
            let h = if font.line_height > 0.0 { font.line_height } else { line };
            return Some(((widest * dpr).ceil() / dpr, h));
        }
        // The default button reserves 4px before the label and 16px for the arrow.
        return Some((widest.ceil() + 20.0, line + 2.0));
    }
    // The English date editor reserves the wider of each placeholder and the largest
    // allowed field, including the six-digit HTML maximum year. Each field has 1px padding.
    let mut width = |s: &str| metrics(s).0;
    let mut edit = 0.0;
    if matches!(kind, Date | DateTime) {
        let year = n.get_attr("max").and_then(|s| s.split_once('-')).map_or("275760", |(y, _)| y);
        edit += width("mm").max(width("12")) + width("dd").max(width("31"))
            + width("yyyy").max(width(year)) + 2.0 * width("/") + 6.0;
    }
    if kind == DateTime {
        edit += width(", ");
    }
    if matches!(kind, Time | DateTime) {
        edit += 2.0 * width("00").max(width("--")) + width(":") + width(" ")
            + width("AM").max(width("PM")) + 6.0;
    }
    // The time indicator has an 8px margin and a 1.05em icon with 3px padding.
    let icon = if kind == Time { 1.05 * fs + 14.0 } else { fs + 4.0 };
    Some((edit.ceil() + icon, line + 2.0))
}
