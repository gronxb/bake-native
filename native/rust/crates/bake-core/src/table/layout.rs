//! Taffy inline hook and layout execution for CSS tables and flex-row tables.

use taffy::prelude::{AvailableSpace, Dimension, Line, NodeId, Rect, Size};
use taffy::{
    BoxSizing, InlineHost, Layout, LayoutInput, LayoutOutput, MaybeResolve, OofPositioningArea,
    Point, RequestedAxis, ResolveOrZero, RunMode, SizingMode,
};

use super::borders::Lines;
use super::model::{is_flex_rows_table, Table};
use super::sizing::{
    cell_valign_offset, column_offsets, distribute, resolve_columns, validate_colspan_fit,
    CellSizing,
};
use crate::node::Node;
use crate::tags::Tag;

fn calc(h: taffy::CalcHandle, basis: f32) -> f32 {
    taffy::resolve_length_percentage_calc(h, basis)
}

/// A fixed length (not a percentage, calc or keyword).
fn fixed(d: Dimension) -> Option<f32> {
    let raw = d.into_raw();
    (raw.tag() == taffy::CompactLength::LENGTH_TAG).then(|| raw.value())
}

fn size_input(width: AvailableSpace, known_width: Option<f32>, run_mode: RunMode) -> LayoutInput {
    LayoutInput {
        run_mode,
        sizing_mode: SizingMode::InherentSize,
        axis: if known_width.is_some() {
            RequestedAxis::Vertical
        } else {
            RequestedAxis::Horizontal
        },
        known_dimensions: Size { width: known_width, height: None },
        known_dimensions_are_definite: Size { width: true, height: true },
        parent_size: Size { width: known_width, height: None },
        available_space: Size { width, height: AvailableSpace::MaxContent },
        vertical_margins_are_collapsible: Line::FALSE,
    }
}

fn place(
    host: &mut dyn InlineHost<*mut Node>,
    id: NodeId,
    order: u32,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    border: Rect<f32>,
    padding: Rect<f32>,
    margin: Rect<f32>,
) {
    let layout = Layout {
        order,
        location: Point { x, y },
        size: Size { width: w, height: h },
        border,
        padding,
        margin,
        ..Layout::new()
    };
    host.set_child_layout(id, &layout);
}

/// `vertical-align` of a cell: 0 top (and baseline, which fails closed), 1 middle, 2 bottom.
unsafe fn valign(cell: *const Node) -> u8 {
    match (*cell).css_computed.as_deref().map(|c| c.vertical_align) {
        Some(bake_css::CssVerticalAlign::Middle) => 1,
        Some(bake_css::CssVerticalAlign::Bottom) => 2,
        _ => 0,
    }
}

/// The inline hook (vendored taffy patch 4): lays out a `<table>`, None for any other box.
pub fn hook(
    host: &mut dyn InlineHost<*mut Node>,
    id: NodeId,
    inputs: LayoutInput,
) -> Option<LayoutOutput> {
    let ptr = *host.node_context(id)?;
    // SAFETY: a layout node's context is its live document node (or null).
    if ptr.is_null() || unsafe { (*ptr).kind } != Tag::Table {
        return None;
    }
    Some(unsafe { layout(host, id, ptr, inputs) })
}

unsafe fn layout_flex_rows(
    host: &mut dyn InlineHost<*mut Node>,
    id: NodeId,
    t: &Table,
    inputs: LayoutInput,
) -> LayoutOutput {
    let style = host.node_style(id).clone();
    let pw = inputs.parent_size.width;
    let perform = inputs.run_mode == RunMode::PerformLayout;
    let tb = style.border.resolve_or_zero(pw, calc);
    let tp = style.padding.resolve_or_zero(pw, calc);
    let inset = Rect {
        top: tb.top + tp.top,
        right: tb.right + tp.right,
        bottom: tb.bottom + tp.bottom,
        left: tb.left + tp.left,
    };

    // Determine table outer width: explicit/known width if resolvable, else max intrinsic width
    // across all flex rows (e.g. `<table class="w-full">` inside `<div class="w-fit">`).
    let mut max_row_w = 0.0f32;
    for g in &t.groups {
        for row in &g.rows {
            let rlid = (*row.node).layout_id;
            let rstyle = host.node_style(rlid).clone();
            let rm = rstyle.margin.map(|m| m.maybe_resolve(pw, calc).unwrap_or(0.0));
            let avail_w = match inputs.known_dimensions.width {
                Some(w) => AvailableSpace::Definite(
                    (w - inset.left - inset.right - rm.left - rm.right).max(0.0),
                ),
                None => match inputs.available_space.width {
                    AvailableSpace::Definite(w) => AvailableSpace::Definite(
                        (w - inset.left - inset.right - rm.left - rm.right).max(0.0),
                    ),
                    other => other,
                },
            };
            let mut probe = size_input(avail_w, None, RunMode::ComputeSize);
            probe.sizing_mode = inputs.sizing_mode;
            let rw = host.layout_child(rlid, probe).size.width + rm.left + rm.right;
            if rw > max_row_w {
                max_row_w = rw;
            }
        }
    }
    let specified_w =
        inputs.known_dimensions.width.or_else(|| style.size.width.maybe_resolve(pw, calc));
    let width = match specified_w {
        Some(w) => w.max(max_row_w + inset.left + inset.right),
        None => {
            let natural = max_row_w + inset.left + inset.right;
            match inputs.available_space.width {
                AvailableSpace::Definite(aw) => {
                    natural.min(aw).max(max_row_w + inset.left + inset.right)
                }
                _ => natural,
            }
        }
    };
    let content_w = (width - inset.left - inset.right).max(0.0);

    let mut y = inset.top;
    let mut oof = taffy::OofCandidates::new();
    for (gi, g) in t.groups.iter().enumerate() {
        let group_y = y;
        let mut gy = 0.0f32;
        for (ri, row) in g.rows.iter().enumerate() {
            let rlid = (*row.node).layout_id;
            let rstyle = host.node_style(rlid).clone();
            let rm = rstyle.margin.map(|m| m.maybe_resolve(Some(content_w), calc).unwrap_or(0.0));
            let rborder = rstyle.border.resolve_or_zero(Some(content_w), calc);
            let rpad = rstyle.padding.resolve_or_zero(Some(content_w), calc);
            let row_w = (content_w - rm.left - rm.right).max(0.0);
            let mut r_in = size_input(
                AvailableSpace::Definite(row_w),
                Some(row_w),
                if perform { RunMode::PerformLayout } else { RunMode::ComputeSize },
            );
            r_in.parent_size.width = Some(content_w);
            r_in.axis = RequestedAxis::Both;
            let mut r_out = host.layout_child(rlid, r_in);
            let row_h = r_out.size.height;
            gy += rm.top;
            if perform {
                place(
                    host,
                    rlid,
                    ri as u32,
                    rm.left,
                    gy,
                    r_out.size.width,
                    row_h,
                    rborder,
                    rpad,
                    rm,
                );
                if !r_out.oof_candidates.is_empty() {
                    r_out.oof_candidates.translate(Point {
                        x: inset.left + rm.left,
                        y: group_y + gy,
                    });
                    oof.append(&mut r_out.oof_candidates);
                }
            }
            gy += row_h + rm.bottom;
        }
        if perform && !g.node.is_null() {
            place(
                host,
                (*g.node).layout_id,
                gi as u32,
                inset.left,
                group_y,
                content_w,
                gy,
                Rect::zero(),
                Rect::zero(),
                Rect::zero(),
            );
        }
        y += gy;
    }
    let height = y + inset.bottom;

    if perform {
        for &n in &t.hidden {
            host.hide_child((*n).layout_id);
            place(
                host,
                (*n).layout_id,
                0,
                0.0,
                0.0,
                0.0,
                0.0,
                Rect::zero(),
                Rect::zero(),
                Rect::zero(),
            );
        }
    }

    let mut out = LayoutOutput::from_outer_size(Size { width, height });
    if perform {
        out.oof_candidates = oof;
        out.oof_positioning_area = Some(OofPositioningArea {
            size: Size {
                width: width - tb.left - tb.right,
                height: height - tb.top - tb.bottom,
            },
            offset: Point { x: tb.left, y: tb.top },
        });
    }
    out
}

unsafe fn layout(
    host: &mut dyn InlineHost<*mut Node>,
    id: NodeId,
    table: *mut Node,
    inputs: LayoutInput,
) -> LayoutOutput {
    let t = Table::of(table);
    if is_flex_rows_table(&t) {
        return layout_flex_rows(host, id, &t, inputs);
    }
    let lines = t.collapse.then(|| Lines::of(&t));
    let style = host.node_style(id).clone();
    let pw = inputs.parent_size.width;
    let perform = inputs.run_mode == RunMode::PerformLayout;
    let (tb, tp) = match &lines {
        Some(l) => (l.table(), Rect::zero()),
        None => (
            style.border.resolve_or_zero(pw, calc),
            style.padding.resolve_or_zero(pw, calc),
        ),
    };
    let inset = Rect {
        top: tb.top + tp.top,
        right: tb.right + tp.right,
        bottom: tb.bottom + tp.bottom,
        left: tb.left + tp.left,
    };

    // Cells: their layout borders and intrinsic widths.
    struct CellBox {
        lid: NodeId,
        content: NodeId,
        border: Rect<f32>,
        sizing: CellSizing,
        node: *mut Node,
    }
    let mut rows: Vec<Vec<CellBox>> = Vec::new();
    let mut all_sizing: Vec<CellSizing> = Vec::new();
    let mut r = 0;
    for g in &t.groups {
        for row in &g.rows {
            let mut boxes = Vec::with_capacity(row.cells.len());
            for cell in &row.cells {
                let lid = (*cell.node).layout_id;
                let cstyle = host.node_style(lid).clone();
                let border = match &lines {
                    Some(l) => l.cell(r, cell),
                    None => cstyle.border.resolve_or_zero(pw, calc),
                };
                let bh = border.left + border.right;
                let content = host.child_id(lid, 0);
                let min = host
                    .layout_child(
                        content,
                        size_input(AvailableSpace::MinContent, None, RunMode::ComputeSize),
                    )
                    .size
                    .width
                    + bh;
                let max = host
                    .layout_child(
                        content,
                        size_input(AvailableSpace::MaxContent, None, RunMode::ComputeSize),
                    )
                    .size
                    .width
                    + bh;
                let padding = cstyle.padding.resolve_or_zero(pw, calc);
                let fixed = fixed(cstyle.size.width).map(|w| match cstyle.box_sizing {
                    BoxSizing::BorderBox => w,
                    BoxSizing::ContentBox => w + padding.left + padding.right + bh,
                });
                let sizing = CellSizing {
                    col: cell.col,
                    span: cell.span,
                    min,
                    max: max.max(min),
                    fixed,
                };
                all_sizing.push(sizing);
                boxes.push(CellBox { lid, content, border, sizing, node: cell.node });
            }
            rows.push(boxes);
            r += 1;
        }
    }

    let cols = resolve_columns(t.cols, &all_sizing);
    (*table).table_layout_reason = validate_colspan_fit(&cols, &all_sizing);

    let grid_min: f32 = cols.iter().map(|c| c.min).sum::<f32>() + inset.left + inset.right;
    let grid_max: f32 = cols.iter().map(|c| c.max).sum::<f32>() + inset.left + inset.right;
    let mut caption_min = 0.0f32;
    for &cap in &t.captions {
        let lid = (*cap).layout_id;
        let m = host.node_style(lid).margin.map(|m| m.maybe_resolve(pw, calc).unwrap_or(0.0));
        let w = host
            .layout_child(lid, size_input(AvailableSpace::MinContent, None, RunMode::ComputeSize))
            .size
            .width;
        caption_min = caption_min.max(w + m.left + m.right);
    }
    let min_w = grid_min.max(caption_min);
    let max_w = grid_max.max(caption_min);
    let width = if let Some(w) = inputs.known_dimensions.width {
        w.max(min_w)
    } else if let Some(w) = style.size.width.maybe_resolve(pw, calc) {
        let w = match style.box_sizing {
            BoxSizing::BorderBox => w,
            BoxSizing::ContentBox => w + inset.left + inset.right,
        };
        w.max(min_w)
    } else {
        match inputs.available_space.width {
            AvailableSpace::Definite(a) => max_w.min(a).max(min_w),
            AvailableSpace::MinContent => min_w,
            AvailableSpace::MaxContent => max_w,
        }
    };
    if inputs.run_mode == RunMode::ComputeSize && inputs.axis == RequestedAxis::Horizontal {
        return LayoutOutput::from_outer_size(Size { width, height: 0.0 });
    }

    let grid_w = (width - inset.left - inset.right).max(0.0);
    let widths = distribute(&cols, grid_w);
    let col_x = column_offsets(&widths);

    // Captions.
    let mut y = 0.0f32;
    let mut caption_place: Vec<(NodeId, f32, f32, f32, f32, Rect<f32>)> = Vec::new();
    let side_of = |cap: *mut Node| {
        (*cap)
            .css_computed
            .as_deref()
            .is_some_and(|c| c.c1.caption_side == bake_css::CssCaptionSide::Bottom)
    };
    let mut lay_caption = |host: &mut dyn InlineHost<*mut Node>, cap: *mut Node, y: &mut f32| {
        let lid = (*cap).layout_id;
        let m =
            host.node_style(lid).margin.map(|m| m.maybe_resolve(Some(width), calc).unwrap_or(0.0));
        let w = (width - m.left - m.right).max(0.0);
        let h = host
            .layout_child(
                lid,
                size_input(AvailableSpace::Definite(w), Some(w), RunMode::ComputeSize),
            )
            .size
            .height;
        *y += m.top;
        caption_place.push((lid, m.left, *y, w, h, m));
        *y += h + m.bottom;
    };
    for &cap in t.captions.iter().filter(|&&c| !side_of(c)) {
        lay_caption(host, cap, &mut y);
    }
    let grid_top = y;

    // Rows: heights from the cells laid out at their columns' widths.
    let mut y_grid = inset.top;
    let mut oof = taffy::OofCandidates::new();
    let mut r = 0;
    for (gi, g) in t.groups.iter().enumerate() {
        let group_y = y_grid;
        let mut y_row = 0.0f32;
        for (ri, row) in g.rows.iter().enumerate() {
            let boxes = &rows[r];
            let rstyle = host.node_style((*row.node).layout_id).clone();
            let mut row_h = fixed(rstyle.size.height).unwrap_or(0.0).max(0.0);
            let mut sized: Vec<(f32, f32, f32)> = Vec::with_capacity(boxes.len());
            for b in boxes {
                let w = col_x[b.sizing.col + b.sizing.span] - col_x[b.sizing.col];
                let cw = (w - b.border.left - b.border.right).max(0.0);
                let ch = host
                    .layout_child(
                        b.content,
                        size_input(AvailableSpace::Definite(cw), Some(cw), RunMode::ComputeSize),
                    )
                    .size
                    .height;
                let intrinsic = ch + b.border.top + b.border.bottom;
                let cstyle = host.node_style(b.lid);
                let specified = fixed(cstyle.size.height).map_or(0.0, |h| match cstyle.box_sizing {
                    BoxSizing::BorderBox => h,
                    BoxSizing::ContentBox => {
                        let p = cstyle.padding.resolve_or_zero(Some(w), calc);
                        h + p.top + p.bottom + b.border.top + b.border.bottom
                    }
                });
                row_h = row_h.max(intrinsic).max(specified);
                sized.push((cw, ch, intrinsic));
            }
            if perform {
                for (i, (b, &(cw, ch, intrinsic))) in boxes.iter().zip(&sized).enumerate() {
                    let w = col_x[b.sizing.col + b.sizing.span] - col_x[b.sizing.col];
                    let offset = cell_valign_offset(valign(b.node), row_h, intrinsic);
                    let mut input =
                        size_input(AvailableSpace::Definite(cw), Some(cw), RunMode::PerformLayout);
                    input.known_dimensions.height = Some(ch);
                    input.axis = RequestedAxis::Both;
                    let mut out = host.layout_child(b.content, input);
                    let content_style = host.node_style(b.content);
                    let padding = content_style.padding.resolve_or_zero(Some(cw), calc);
                    let cx = b.border.left;
                    let cy = b.border.top + offset;
                    place(host, b.content, 0, cx, cy, cw, ch, Rect::zero(), padding, Rect::zero());
                    place(
                        host,
                        b.lid,
                        i as u32,
                        col_x[b.sizing.col],
                        0.0,
                        w,
                        row_h,
                        b.border,
                        Rect::zero(),
                        Rect::zero(),
                    );
                    if !out.oof_candidates.is_empty() {
                        out.oof_candidates.translate(Point {
                            x: inset.left + col_x[b.sizing.col] + cx,
                            y: grid_top + group_y + y_row + cy,
                        });
                        oof.append(&mut out.oof_candidates);
                    }
                }
                if g.node.is_null() {
                    place(
                        host,
                        (*row.node).layout_id,
                        (gi + ri) as u32,
                        inset.left,
                        grid_top + group_y + y_row,
                        grid_w,
                        row_h,
                        Rect::zero(),
                        Rect::zero(),
                        Rect::zero(),
                    );
                } else {
                    place(
                        host,
                        (*row.node).layout_id,
                        ri as u32,
                        0.0,
                        y_row,
                        grid_w,
                        row_h,
                        Rect::zero(),
                        Rect::zero(),
                        Rect::zero(),
                    );
                }
            }
            y_row += row_h;
            r += 1;
        }
        if perform && !g.node.is_null() {
            place(
                host,
                (*g.node).layout_id,
                gi as u32,
                inset.left,
                grid_top + group_y,
                grid_w,
                y_row,
                Rect::zero(),
                Rect::zero(),
                Rect::zero(),
            );
        }
        y_grid += y_row;
    }
    let mut y = grid_top + y_grid + inset.bottom;
    for &cap in t.captions.iter().filter(|&&c| side_of(c)) {
        lay_caption(host, cap, &mut y);
    }
    let height = y;

    if perform {
        for (i, &(lid, x, cy, w, h, m)) in caption_place.iter().enumerate() {
            let mut input =
                size_input(AvailableSpace::Definite(w), Some(w), RunMode::PerformLayout);
            input.known_dimensions.height = Some(h);
            input.axis = RequestedAxis::Both;
            let mut out = host.layout_child(lid, input);
            let cstyle = host.node_style(lid);
            let border = cstyle.border.resolve_or_zero(Some(w), calc);
            let padding = cstyle.padding.resolve_or_zero(Some(w), calc);
            place(host, lid, i as u32, x, cy, w, h, border, padding, m);
            if !out.oof_candidates.is_empty() {
                out.oof_candidates.translate(Point { x, y: cy });
                oof.append(&mut out.oof_candidates);
            }
        }
        for &n in &t.hidden {
            host.hide_child((*n).layout_id);
            place(
                host,
                (*n).layout_id,
                0,
                0.0,
                0.0,
                0.0,
                0.0,
                Rect::zero(),
                Rect::zero(),
                Rect::zero(),
            );
        }
    }

    let mut out = LayoutOutput::from_outer_size(Size { width, height });
    if perform {
        out.oof_candidates = oof;
        out.oof_positioning_area = Some(OofPositioningArea {
            size: Size {
                width: width - tb.left - tb.right,
                height: height - tb.top - tb.bottom,
            },
            offset: Point { x: tb.left, y: tb.top },
        });
    }
    out
}
