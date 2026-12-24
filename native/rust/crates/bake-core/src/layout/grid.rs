//! Pure CSS Grid track, template, line-name, and placement conversion to Taffy styles.

use bake_css::{ComputedStyle as CssComputed, CssGridLine, GridTrack, Length};
use taffy::prelude::{
    GridAutoFlow, GridPlacement, GridTemplateComponent, Line, MaxTrackSizingFunction,
    MinTrackSizingFunction, RepetitionCount, Style, TaffyAuto, TaffyMaxContent, TaffyMinContent,
    TrackSizingFunction,
};
use taffy::style::{GridTemplateArea, GridTemplateAreas, GridTemplateRepetition};

use super::device_grid::DeviceGrid;
use crate::style::StyleComputed;
use crate::tags::DISPLAY_GRID;

fn fr_track(f: f32) -> GridTemplateComponent<String> {
    GridTemplateComponent::Single(TrackSizingFunction {
        min: MinTrackSizingFunction::auto(),
        max: MaxTrackSizingFunction::fr(f),
    })
}

fn css_len_to_min_track(l: Length, grid: DeviceGrid) -> MinTrackSizingFunction {
    match l {
        Length::Px(v) => MinTrackSizingFunction::length(grid.cut(v as f32)),
        Length::Percent(p) => MinTrackSizingFunction::percent((p / 100.0) as f32),
        Length::Calc { px, percent } => {
            if percent == 0.0 {
                MinTrackSizingFunction::length(grid.cut(px as f32))
            } else {
                MinTrackSizingFunction::calc(taffy::length_percentage_calc(
                    grid.device(px as f32),
                    (percent / 100.0) as f32,
                ))
            }
        }
        Length::Math(id) => MinTrackSizingFunction::calc(super::style_map::math_calc_handle(id)),
        Length::Auto | Length::None => MinTrackSizingFunction::auto(),
    }
}

fn css_len_to_max_track(l: Length, grid: DeviceGrid) -> MaxTrackSizingFunction {
    match l {
        Length::Px(v) => MaxTrackSizingFunction::length(grid.cut(v as f32)),
        Length::Percent(p) => MaxTrackSizingFunction::percent((p / 100.0) as f32),
        Length::Calc { px, percent } => {
            if percent == 0.0 {
                MaxTrackSizingFunction::length(grid.cut(px as f32))
            } else {
                MaxTrackSizingFunction::calc(taffy::length_percentage_calc(
                    grid.device(px as f32),
                    (percent / 100.0) as f32,
                ))
            }
        }
        Length::Math(id) => MaxTrackSizingFunction::calc(super::style_map::math_calc_handle(id)),
        Length::Auto | Length::None => MaxTrackSizingFunction::auto(),
    }
}

fn css_track_to_min(t: &GridTrack, grid: DeviceGrid) -> MinTrackSizingFunction {
    match *t {
        GridTrack::Length(l) => css_len_to_min_track(l, grid),
        GridTrack::MinContent => MinTrackSizingFunction::min_content(),
        GridTrack::MaxContent => MinTrackSizingFunction::max_content(),
        _ => MinTrackSizingFunction::auto(),
    }
}

fn css_track_to_max(t: &GridTrack, grid: DeviceGrid) -> MaxTrackSizingFunction {
    match *t {
        GridTrack::Length(l) => css_len_to_max_track(l, grid),
        GridTrack::Fr(f) => MaxTrackSizingFunction::fr(f as f32),
        GridTrack::MinContent => MaxTrackSizingFunction::min_content(),
        GridTrack::MaxContent => MaxTrackSizingFunction::max_content(),
        GridTrack::FitContent(l) => match l {
            Length::Px(v) => MaxTrackSizingFunction::fit_content_px(grid.cut(v as f32)),
            Length::Percent(p) => MaxTrackSizingFunction::fit_content_percent((p / 100.0) as f32),
            Length::Calc { px, percent } => {
                if percent == 0.0 {
                    MaxTrackSizingFunction::fit_content_px(grid.cut(px as f32))
                } else {
                    MaxTrackSizingFunction::fit_content_calc(taffy::length_percentage_calc(
                        grid.device(px as f32),
                        (percent / 100.0) as f32,
                    ))
                }
            }
            Length::Math(id) => MaxTrackSizingFunction::fit_content_calc(super::style_map::math_calc_handle(id)),
            Length::Auto | Length::None => MaxTrackSizingFunction::auto(),
        },
        _ => MaxTrackSizingFunction::auto(),
    }
}

fn css_track_to_tsf(t: &GridTrack, grid: DeviceGrid) -> Option<TrackSizingFunction> {
    match t {
        GridTrack::Length(l) => Some(TrackSizingFunction {
            min: css_len_to_min_track(*l, grid),
            max: css_len_to_max_track(*l, grid),
        }),
        GridTrack::Fr(f) => Some(TrackSizingFunction {
            min: MinTrackSizingFunction::auto(),
            max: MaxTrackSizingFunction::fr(*f as f32),
        }),
        GridTrack::Auto => Some(TrackSizingFunction::AUTO),
        GridTrack::MinContent => Some(TrackSizingFunction::MIN_CONTENT),
        GridTrack::MaxContent => Some(TrackSizingFunction::MAX_CONTENT),
        GridTrack::Minmax(a, b) => Some(TrackSizingFunction {
            min: css_track_to_min(a, grid),
            max: css_track_to_max(b, grid),
        }),
        GridTrack::FitContent(_) => Some(TrackSizingFunction {
            min: MinTrackSizingFunction::auto(),
            max: css_track_to_max(t, grid),
        }),
        GridTrack::LineNames(_)
        | GridTrack::RepeatCount(_, _)
        | GridTrack::RepeatAutoFill(_)
        | GridTrack::RepeatAutoFit(_) => None,
    }
}

// Taffy associates names with the lines between tracks. Preserve unnamed
// positions, including the edges of repeat(), so later names keep their index.
fn grid_line_names(tracks: &[GridTrack]) -> Vec<Vec<String>> {
    let mut names = Vec::new();
    let mut line = 0;
    for track in tracks {
        match track {
            GridTrack::LineNames(set) => {
                names.resize_with(line + 1, Vec::new);
                names[line].extend_from_slice(set);
            }
            GridTrack::RepeatCount(_, inner)
            | GridTrack::RepeatAutoFill(inner)
            | GridTrack::RepeatAutoFit(inner) => {
                if inner.iter().any(|t| matches!(t, GridTrack::LineNames(_))) {
                    names.resize_with(line + 1, Vec::new);
                }
                line += 1;
            }
            _ => line += 1,
        }
    }
    if !names.is_empty() {
        names.resize_with(line + 1, Vec::new);
    }
    names
}

fn css_tracks_to_template_components(tracks: &[GridTrack], grid: DeviceGrid) -> Vec<GridTemplateComponent<String>> {
    let mut out = Vec::new();
    for t in tracks {
        match t {
            GridTrack::LineNames(_) => {}
            GridTrack::RepeatCount(n, inner) => {
                let count = (*n).clamp(0, u16::MAX as i64) as u16;
                let inner_tsf: Vec<TrackSizingFunction> =
                    inner.iter().filter_map(|t| css_track_to_tsf(t, grid)).collect();
                if count > 0 && !inner_tsf.is_empty() {
                    out.push(GridTemplateComponent::Repeat(GridTemplateRepetition {
                        count: RepetitionCount::Count(count),
                        tracks: inner_tsf,
                        line_names: grid_line_names(inner),
                    }));
                }
            }
            GridTrack::RepeatAutoFill(inner) => {
                let inner_tsf: Vec<TrackSizingFunction> =
                    inner.iter().filter_map(|t| css_track_to_tsf(t, grid)).collect();
                if !inner_tsf.is_empty() {
                    out.push(GridTemplateComponent::Repeat(GridTemplateRepetition {
                        count: RepetitionCount::AutoFill,
                        tracks: inner_tsf,
                        line_names: grid_line_names(inner),
                    }));
                }
            }
            GridTrack::RepeatAutoFit(inner) => {
                let inner_tsf: Vec<TrackSizingFunction> =
                    inner.iter().filter_map(|t| css_track_to_tsf(t, grid)).collect();
                if !inner_tsf.is_empty() {
                    out.push(GridTemplateComponent::Repeat(GridTemplateRepetition {
                        count: RepetitionCount::AutoFit,
                        tracks: inner_tsf,
                        line_names: grid_line_names(inner),
                    }));
                }
            }
            other => {
                if let Some(tsf) = css_track_to_tsf(other, grid) {
                    out.push(GridTemplateComponent::Single(tsf));
                }
            }
        }
    }
    out
}

fn css_grid_line_to_taffy(line: &CssGridLine) -> GridPlacement<String> {
    match line {
        CssGridLine::Auto => GridPlacement::Auto,
        CssGridLine::Line(n) => {
            taffy::style_helpers::line((*n).clamp(i16::MIN as i64, i16::MAX as i64) as i16)
        }
        CssGridLine::Span(n) => taffy::style_helpers::span((*n).clamp(1, u16::MAX as i64) as u16),
        CssGridLine::Named(name, n) => GridPlacement::NamedLine(
            name.clone(),
            (*n).clamp(i16::MIN as i64, i16::MAX as i64) as i16,
        ),
        CssGridLine::NamedSpan(name, n) => {
            GridPlacement::NamedSpan(name.clone(), (*n).clamp(1, u16::MAX as i64) as u16)
        }
    }
}

/// Applies CSS Grid container template/auto-track/flow and item placement fields onto `ts`.
pub(super) fn apply_grid_style(
    ts: &mut Style,
    s: &StyleComputed,
    css: Option<&CssComputed>,
    grid: DeviceGrid,
) {
    if s.display == DISPLAY_GRID {
        let css_cols = css
            .map(|c| css_tracks_to_template_components(&c.grid.grid_template_columns, grid))
            .unwrap_or_default();
        if !css_cols.is_empty() {
            ts.grid_template_columns = css_cols;
        } else if s.grid_columns > 0 {
            ts.grid_template_columns = (0..s.grid_columns).map(|_| fr_track(1.0)).collect();
        }
        let css_rows = css
            .map(|c| css_tracks_to_template_components(&c.grid.grid_template_rows, grid))
            .unwrap_or_default();
        if !css_rows.is_empty() {
            ts.grid_template_rows = css_rows;
        } else if s.grid_rows > 0 {
            ts.grid_template_rows = (0..s.grid_rows).map(|_| fr_track(1.0)).collect();
        }
        if let Some(c) = css {
            ts.grid_template_column_names = grid_line_names(&c.grid.grid_template_columns);
            ts.grid_template_row_names = grid_line_names(&c.grid.grid_template_rows);
            ts.grid_template_areas =
                c.grid.grid_template_areas.as_ref().map(|template| GridTemplateAreas {
                    row_count: template.rows,
                    column_count: template.columns,
                    areas: template
                        .areas
                        .iter()
                        .map(|area| GridTemplateArea {
                            name: area.name.clone(),
                            row_start: area.row_start,
                            row_end: area.row_end,
                            column_start: area.column_start,
                            column_end: area.column_end,
                        })
                        .collect(),
                });
            if !c.grid.grid_auto_columns.is_empty() {
                ts.grid_auto_columns =
                    c.grid.grid_auto_columns.iter().filter_map(|t| css_track_to_tsf(t, grid)).collect();
            }
            if !c.grid.grid_auto_rows.is_empty() {
                ts.grid_auto_rows =
                    c.grid.grid_auto_rows.iter().filter_map(|t| css_track_to_tsf(t, grid)).collect();
            }
        }
        ts.grid_auto_flow = match s.grid_auto_flow {
            1 => GridAutoFlow::Column,
            2 => GridAutoFlow::RowDense,
            3 => GridAutoFlow::ColumnDense,
            _ => GridAutoFlow::Row,
        };
    }

    if s.grid_col_start != 0 || s.grid_col_end != 0 {
        ts.grid_column = Line {
            start: if s.grid_col_start != 0 {
                taffy::style_helpers::line(s.grid_col_start)
            } else {
                GridPlacement::Auto
            },
            end: if s.grid_col_end != 0 {
                taffy::style_helpers::line(s.grid_col_end)
            } else {
                GridPlacement::Auto
            },
        };
    } else if let Some(c) = css {
        if c.grid.grid_column.start != CssGridLine::Auto
            || c.grid.grid_column.end != CssGridLine::Auto
        {
            ts.grid_column = Line {
                start: css_grid_line_to_taffy(&c.grid.grid_column.start),
                end: css_grid_line_to_taffy(&c.grid.grid_column.end),
            };
        }
    }
    if s.grid_row_start != 0 || s.grid_row_end != 0 {
        ts.grid_row = Line {
            start: if s.grid_row_start != 0 {
                taffy::style_helpers::line(s.grid_row_start)
            } else {
                GridPlacement::Auto
            },
            end: if s.grid_row_end != 0 {
                taffy::style_helpers::line(s.grid_row_end)
            } else {
                GridPlacement::Auto
            },
        };
    } else if let Some(c) = css {
        if c.grid.grid_row.start != CssGridLine::Auto || c.grid.grid_row.end != CssGridLine::Auto {
            ts.grid_row = Line {
                start: css_grid_line_to_taffy(&c.grid.grid_row.start),
                end: css_grid_line_to_taffy(&c.grid.grid_row.end),
            };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grid_line_names_preserves_unnamed_positions_around_tracks() {
        let tracks = vec![
            GridTrack::LineNames(vec!["start".into()]),
            GridTrack::Fr(1.0),
            GridTrack::Length(Length::Px(100.0)),
            GridTrack::LineNames(vec!["end".into()]),
        ];
        assert_eq!(
            grid_line_names(&tracks),
            vec![vec!["start".to_string()], Vec::new(), vec!["end".to_string()]]
        );
        assert!(grid_line_names(&[GridTrack::Fr(1.0)]).is_empty());
    }

    #[test]
    fn css_tracks_to_template_components_handles_repeats_and_skips_zero_count() {
        let tracks = vec![
            GridTrack::RepeatCount(0, vec![GridTrack::Fr(1.0)]),
            GridTrack::RepeatCount(3, vec![GridTrack::Length(Length::Px(50.0))]),
            GridTrack::RepeatAutoFill(vec![GridTrack::Minmax(
                Box::new(GridTrack::Length(Length::Px(120.0))),
                Box::new(GridTrack::Fr(1.0)),
            )]),
            GridTrack::RepeatAutoFit(vec![GridTrack::Auto]),
        ];
        let comps = css_tracks_to_template_components(&tracks, DeviceGrid::ONE);
        assert_eq!(comps.len(), 3);
        match &comps[0] {
            GridTemplateComponent::Repeat(r) => {
                assert_eq!(r.count, RepetitionCount::Count(3));
                assert_eq!(r.tracks.len(), 1);
            }
            _ => panic!("expected Repeat Count"),
        }
        match &comps[1] {
            GridTemplateComponent::Repeat(r) => assert_eq!(r.count, RepetitionCount::AutoFill),
            _ => panic!("expected Repeat AutoFill"),
        }
        match &comps[2] {
            GridTemplateComponent::Repeat(r) => assert_eq!(r.count, RepetitionCount::AutoFit),
            _ => panic!("expected Repeat AutoFit"),
        }
    }

    #[test]
    fn css_grid_line_to_taffy_clamps_and_maps_all_variants() {
        assert_eq!(css_grid_line_to_taffy(&CssGridLine::Auto), GridPlacement::Auto);
        assert_eq!(css_grid_line_to_taffy(&CssGridLine::Line(2)), taffy::style_helpers::line(2));
        assert_eq!(css_grid_line_to_taffy(&CssGridLine::Span(0)), taffy::style_helpers::span(1));
        assert_eq!(
            css_grid_line_to_taffy(&CssGridLine::Named("main".into(), -1)),
            GridPlacement::NamedLine("main".into(), -1)
        );
        assert_eq!(
            css_grid_line_to_taffy(&CssGridLine::NamedSpan("col".into(), 2)),
            GridPlacement::NamedSpan("col".into(), 2)
        );
    }
}
