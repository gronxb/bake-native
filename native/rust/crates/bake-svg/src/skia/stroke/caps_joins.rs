//! Stroke cap and join emitters (`SkStrokerPriv`).

use super::super::geometry;
use super::super::{Dir, Matrix, Pt, SkPath, NEARLY_ZERO, ROOT2_OVER2};
use super::{Cap, Join};

pub(super) fn cap(cap: Cap, sink: &mut SkPath, pivot: Pt, normal: Pt, stop: Pt, extend_last_pt: bool) {
    match cap {
        Cap::Butt => sink.line_to(stop),
        Cap::Round => {
            let parallel = normal.rotate_cw();
            let projected = pivot + parallel;
            sink.conic_to(projected + normal, projected, ROOT2_OVER2);
            sink.conic_to(projected - normal, stop, ROOT2_OVER2);
        }
        Cap::Square => {
            let parallel = normal.rotate_cw();
            if extend_last_pt {
                sink.set_last_pt(pivot + normal + parallel);
                sink.line_to(pivot - normal + parallel);
            } else {
                sink.line_to(pivot + normal + parallel);
                sink.line_to(pivot - normal + parallel);
                sink.line_to(stop);
            }
        }
    }
}

pub(super) fn is_clockwise(before: Pt, after: Pt) -> bool {
    before.x * after.y > before.y * after.x
}

#[derive(Debug, PartialEq, Eq)]
enum AngleType {
    Nearly180,
    Sharp,
    Shallow,
    NearlyLine,
}

fn dot_to_angle_type(dot: f32) -> AngleType {
    if dot >= 0.0 {
        if (1.0 - dot).abs() <= NEARLY_ZERO { AngleType::NearlyLine } else { AngleType::Shallow }
    } else if (1.0 + dot).abs() <= NEARLY_ZERO {
        AngleType::Nearly180
    } else {
        AngleType::Sharp
    }
}

fn handle_inner_join(inner: &mut SkPath, pivot: Pt, after: Pt) {
    inner.line_to(pivot);
    inner.line_to(Pt::new(pivot.x - after.x, pivot.y - after.y));
}

#[allow(clippy::too_many_arguments)]
pub(super) fn join(
    join: Join,
    outer: &mut SkPath,
    inner: &mut SkPath,
    before_unit_normal: Pt,
    pivot: Pt,
    after_unit_normal: Pt,
    radius: f32,
    inv_miter_limit: f32,
    prev_is_line: bool,
    curr_is_line: bool,
) {
    match join {
        Join::Bevel => {
            let mut after = after_unit_normal.scale(radius);
            let (o, i) = if !is_clockwise(before_unit_normal, after_unit_normal) {
                after = -after;
                (inner, outer)
            } else {
                (outer, inner)
            };
            o.line_to(Pt::new(pivot.x + after.x, pivot.y + after.y));
            handle_inner_join(i, pivot, after);
        }
        Join::Round => {
            let dot = before_unit_normal.dot(after_unit_normal);
            if dot_to_angle_type(dot) == AngleType::NearlyLine {
                return;
            }
            let mut before = before_unit_normal;
            let mut after = after_unit_normal;
            let mut dir = Dir::Cw;
            let (o, i) = if !is_clockwise(before, after) {
                before = -before;
                after = -after;
                dir = Dir::Ccw;
                (inner, outer)
            } else {
                (outer, inner)
            };
            let m = Matrix::scale_translate(radius, radius, pivot.x, pivot.y);
            let (conics, count) = geometry::build_unit_arc(before, after, dir, &m);
            if count > 0 {
                for c in &conics[..count] {
                    o.conic_to(c.pts[1], c.pts[2], c.w);
                }
                let after = after.scale(radius);
                handle_inner_join(i, pivot, after);
            }
        }
        Join::Miter => {
            let dot = before_unit_normal.dot(after_unit_normal);
            let angle = dot_to_angle_type(dot);
            let mut before = before_unit_normal;
            let mut after = after_unit_normal;
            let mut curr_is_line = curr_is_line;
            if angle == AngleType::NearlyLine {
                return;
            }
            let (o, i): (&mut SkPath, &mut SkPath);
            let mut do_miter: Option<Pt> = None;
            if angle == AngleType::Nearly180 {
                curr_is_line = false;
                o = outer;
                i = inner;
            } else {
                let ccw = !is_clockwise(before, after);
                if ccw {
                    before = -before;
                    after = -after;
                    o = inner;
                    i = outer;
                } else {
                    o = outer;
                    i = inner;
                }
                if dot == 0.0 && inv_miter_limit <= 0.707_106_781 {
                    do_miter = Some((before + after) * radius);
                } else {
                    let sin_half = ((1.0 + dot) / 2.0).sqrt();
                    if sin_half < inv_miter_limit {
                        curr_is_line = false;
                    } else {
                        let mut mid = if angle == AngleType::Sharp {
                            let m = Pt::new(after.y - before.y, before.x - after.x);
                            if ccw { -m } else { m }
                        } else {
                            before + after
                        };
                        mid.set_length(radius / sin_half);
                        do_miter = Some(mid);
                    }
                }
            }
            if let Some(mid) = do_miter {
                if prev_is_line {
                    o.set_last_pt(pivot + mid);
                } else {
                    o.line_to(pivot + mid);
                }
            }
            let after = after.scale(radius);
            if !curr_is_line {
                o.line_to(Pt::new(pivot.x + after.x, pivot.y + after.y));
            }
            handle_inner_join(i, pivot, after);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::super::Verb;
    use super::*;

    #[test]
    fn angle_classification_matches_thresholds() {
        assert_eq!(dot_to_angle_type(1.0), AngleType::NearlyLine);
        assert_eq!(dot_to_angle_type(0.5), AngleType::Shallow);
        assert_eq!(dot_to_angle_type(-0.5), AngleType::Sharp);
        assert_eq!(dot_to_angle_type(-1.0), AngleType::Nearly180);
    }

    #[test]
    fn cap_variants_emit_expected_verbs() {
        let pivot = Pt::new(10.0, 0.0);
        let normal = Pt::new(0.0, -2.0);
        let stop = Pt::new(10.0, 2.0);

        let mut butt = SkPath::new();
        butt.move_to(pivot + normal);
        cap(Cap::Butt, &mut butt, pivot, normal, stop, false);
        assert_eq!(butt.verbs, [Verb::Move, Verb::Line]);
        assert_eq!(butt.last_pt(), Some(stop));

        let mut round = SkPath::new();
        round.move_to(pivot + normal);
        cap(Cap::Round, &mut round, pivot, normal, stop, false);
        assert_eq!(round.verbs, [Verb::Move, Verb::Conic, Verb::Conic]);
        assert_eq!(round.last_pt(), Some(stop));

        let mut square = SkPath::new();
        square.move_to(pivot + normal);
        cap(Cap::Square, &mut square, pivot, normal, stop, true);
        assert_eq!(square.verbs, [Verb::Move, Verb::Line]);
        assert_eq!(square.pts[0], Pt::new(12.0, -2.0));
        assert_eq!(square.pts[1], Pt::new(12.0, 2.0));
    }

    #[test]
    fn miter_join_falls_back_to_bevel_when_exceeding_limit() {
        let pivot = Pt::new(10.0, 10.0);
        let before = Pt::new(0.0, -1.0);
        let after = Pt::new(1.0, 0.0);

        // 90-degree turn: miter limit 4.0 (inv = 0.25) keeps miter.
        let (mut outer, mut inner) = (SkPath::new(), SkPath::new());
        outer.move_to(pivot + before * 2.0);
        inner.move_to(pivot - before * 2.0);
        join(Join::Miter, &mut outer, &mut inner, before, pivot, after, 2.0, 0.25, true, true);
        assert_eq!(outer.last_pt(), Some(Pt::new(12.0, 8.0)));

        // Miter limit 1.1 (inv = 1/1.1 > sqrt(2)/2) bevels instead.
        let (mut outer2, mut inner2) = (SkPath::new(), SkPath::new());
        outer2.move_to(pivot + before * 2.0);
        inner2.move_to(pivot - before * 2.0);
        join(Join::Miter, &mut outer2, &mut inner2, before, pivot, after, 2.0, 1.0 / 1.1, true, true);
        assert_eq!(outer2.last_pt(), Some(Pt::new(12.0, 10.0)));
    }
}
