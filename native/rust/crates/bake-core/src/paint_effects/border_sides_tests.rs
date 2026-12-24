//! The expected numbers are worked out by hand from the rule; the rule itself was compared with
//! Chromium 159 (#883).
use super::*;

const SOLID: [u8; 4] = [0; 4];

fn sides(size: [f32; 2], widths: [f32; 4], radius: f32) -> BorderSides {
    BorderSides::resolve(size[0], size[1], widths, SOLID, [[radius; 2]; 4])
        .expect("a rounded border")
}

/// Even-odd: the outlines may be concave.
fn holds(polygon: &[[f32; 2]], [x, y]: [f32; 2]) -> bool {
    let mut inside = false;
    for i in 0..polygon.len() {
        let ([ax, ay], [bx, by]) = (polygon[i], polygon[(i + 1) % polygon.len()]);
        if (ay > y) != (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax {
            inside = !inside;
        }
    }
    inside
}

fn owners(border: &BorderSides, point: [f32; 2]) -> Vec<usize> {
    (0..4)
        .filter(|&i| holds(&border.part(i, 0.), point))
        .collect()
}

fn assert_polygon(actual: &[[f32; 2]], expected: &[[f32; 2]]) {
    let near =
        |a: &[f32; 2], b: &[f32; 2]| (a[0] - b[0]).abs() < 0.01 && (a[1] - b[1]).abs() < 0.01;
    let same = expected.iter().all(|e| actual.iter().any(|a| near(a, e)))
        && actual.iter().all(|a| expected.iter().any(|e| near(a, e)));
    assert!(same, "got {actual:?}, want {expected:?}");
}

#[test]
fn equal_widths_join_on_the_diagonal_across_the_whole_border() {
    let border = sides([100., 60.], [10.; 4], 30.);
    assert_polygon(
        &border.part(0, 0.),
        &[
            [0., 0.],
            [10., 10.],
            [15.858, 15.858],
            [50., 30.],
            [84.142, 15.858],
            [90., 10.],
            [100., 0.],
        ],
    );
    assert_polygon(
        &border.part(3, 0.),
        &[
            [0., 0.],
            [10., 10.],
            [15.858, 15.858],
            [50., 30.],
            [15.858, 44.142],
            [10., 50.],
            [0., 60.],
        ],
    );
    // The ring at the top left corner is thicker along the diagonal than up to the padding corner
    // (10, 10): both sides still own the ring beyond it.
    assert!(holds(&border.part(0, 0.), [12., 11.]));
    assert!(holds(&border.part(3, 0.), [11., 12.]));
}

#[test]
fn unequal_widths_tilt_the_join_through_the_padding_corner() {
    let border = sides([180., 120.], [4., 16., 8., 24.], 40.);
    // Slope 4 / 24 on the left and 4 / 16 on the right.
    assert_polygon(
        &border.part(0, 0.),
        &[
            [0., 0.],
            [24., 4.],
            [34.967, 5.828],
            [94., 58.],
            [150.239, 7.440],
            [164., 4.],
            [180., 0.],
        ],
    );
    for (point, side) in [
        ([24., 3.], 0),
        ([24., 5.], 3),
        ([164., 3.], 0),
        ([164., 5.], 1),
    ] {
        assert_eq!(owners(&border, point), [side], "{point:?}");
    }
}

#[test]
fn a_thick_side_stays_out_of_the_corners_across_from_it() {
    let border = sides([180., 120.], [60., 2., 2., 2.], 40.);
    // In the middle of the thin border at the bottom left, on both sides of its join. Calibration:
    // with "smallest distance / width of all four sides" both would belong to the top.
    assert_eq!(owners(&border, [11., 106.]), [3]);
    assert_eq!(owners(&border, [14., 109.]), [2]);
}

#[test]
fn a_side_of_width_zero_leaves_the_corner_to_its_neighbor() {
    let border = sides([180., 120.], [10., 10., 10., 0.], 40.);
    assert_polygon(
        &border.part(0, 0.),
        &[
            [0., 0.],
            [0., 60.],
            [85., 60.],
            [161.213, 18.787],
            [170., 10.],
            [180., 0.],
        ],
    );
    assert!(border.part(3, 0.).is_empty());
    let InnerCurve::Rounded(inner) = border.inner else {
        panic!("the curves fit")
    };
    // The border thins out to nothing: the inner curve ends where the outer one does.
    assert_eq!(inner[0], [40., 30.]);

    let top_only = sides([180., 120.], [10., 0., 0., 0.], 40.);
    assert_polygon(
        &top_only.part(0, 0.),
        &[[0., 0.], [0., 60.], [90., 65.], [180., 60.], [180., 0.]],
    );
}

/// A host cuts a side out with four points: two corners of the border box and the ends of the joins.
/// At every point of the border it must give the same side as the exact outline.
#[test]
fn four_points_a_side_give_the_border_to_the_same_side_as_the_outline() {
    for (size, widths, radii) in [
        ([100., 60.], [10.; 4], [30.; 4]),
        ([180., 120.], [4., 16., 8., 24.], [40.; 4]),
        ([60., 24.], [1., 4., 3., 2.], [6.; 4]),
        // The first, a middle and the last piece of a broken line.
        ([100., 60.], [10., 0., 10., 10.], [30., 0., 0., 30.]),
        ([100., 60.], [10., 0., 6., 0.], [0.; 4]),
        ([100., 60.], [4., 12., 10., 0.], [0., 30., 30., 0.]),
        ([180., 120.], [10., 0., 0., 0.], [40.; 4]),
    ] {
        let corners = radii.map(|r| [r; 2]);
        let Some(border) = BorderSides::resolve(size[0], size[1], widths, SOLID, corners) else {
            assert_eq!(radii, [0.; 4], "only a square box has no joins");
            continue;
        };
        let joins = border.joins();
        let ends: [[f32; 2]; 4] = std::array::from_fn(|corner| {
            let start = border.corner_widths(corner);
            border.from_corner(
                corner,
                [start[0] + joins[corner][0], start[1] + joins[corner][1]],
            )
        });
        let outer: [[f32; 2]; 4] =
            std::array::from_fn(|corner| border.from_corner(corner, [0.; 2]));
        let InnerCurve::Rounded(inner) = border.inner else {
            panic!("the curves fit")
        };
        let in_border = |[x, y]: [f32; 2]| {
            let p = border.padding;
            let inside = |[x, y]: [f32; 2], w: f32, h: f32, radii: [[f32; 2]; 4]| {
                if x < 0. || y < 0. || x > w || y > h {
                    return false;
                }
                (0..4).all(|i| {
                    let [rx, ry] = radii[i];
                    let dx = rx - if INWARD[i][0] > 0. { x } else { w - x };
                    let dy = ry - if INWARD[i][1] > 0. { y } else { h - y };
                    dx <= 0. || dy <= 0. || (dx / rx).powi(2) + (dy / ry).powi(2) <= 1.
                })
            };
            inside([x, y], size[0], size[1], border.outer)
                && !inside([x - p.x, y - p.y], p.w, p.h, inner)
        };
        let (mut seen, mut beyond) = (0, 0);
        for i in 0..(size[0] * size[1]) as usize * 4 {
            // Off the round numbers, so that no point is on a join.
            let step = (size[0] * 2.) as usize;
            let point = [(i % step) as f32 / 2. + 0.23, (i / step) as f32 / 2. + 0.19];
            if !in_border(point) {
                continue;
            }
            seen += 1;
            let four: Vec<usize> = (0..4)
                .filter(|&side| {
                    let next = (side + 1) % 4;
                    widths[side] > 0.
                        && holds(&[outer[side], outer[next], ends[next], ends[side]], point)
                })
                .collect();
            assert_eq!(
                four,
                owners(&border, point),
                "{widths:?}, {radii:?} at {point:?}"
            );
            let p = border.padding;
            beyond += usize::from(
                point[0] > p.x && point[1] > p.y && point[0] < p.x + p.w && point[1] < p.y + p.h,
            );
        }
        // Calibration: these are the points that a side which ends at the padding box leaves out.
        assert!(seen > 0 && beyond > 0, "{widths:?}: {beyond} of {seen}");
    }
}

#[test]
fn a_side_without_a_style_counts_as_width_zero() {
    let corners = [[40.; 2]; 4];
    let cut = BorderSides::resolve(180., 120., [10.; 4], [0, 0, 0, 3], corners);
    assert_eq!(
        cut,
        BorderSides::resolve(180., 120., [10., 10., 10., 0.], SOLID, corners)
    );
    assert!(cut.is_some());
}

/// The border by the spec's own words, without the code under test.
fn on_border(
    [x, y]: [f32; 2],
    [w, h]: [f32; 2],
    [t, r, b, l]: [f32; 4],
    radii: [[f32; 2]; 4],
) -> bool {
    let within = |[x0, y0, x1, y1]: [f32; 4], radii: [[f32; 2]; 4]| {
        let from_corner = [
            [x - x0, y - y0],
            [x1 - x, y - y0],
            [x1 - x, y1 - y],
            [x - x0, y1 - y],
        ];
        x > x0
            && x < x1
            && y > y0
            && y < y1
            && (0..4).all(|i| {
                let ([dx, dy], [rx, ry]) = (from_corner[i], radii[i]);
                dx >= rx || dy >= ry || (1. - dx / rx).hypot(1. - dy / ry) <= 1.
            })
    };
    let edges = [[l, t], [r, t], [r, b], [l, b]];
    let inner = std::array::from_fn(|i| [radii[i][0] - edges[i][0], radii[i][1] - edges[i][1]])
        .map(|[x, y]: [f32; 2]| if x > 0. && y > 0. { [x, y] } else { [0.; 2] });
    within([0., 0., w, h], radii) && !within([l, t, w - r, h - b], inner)
}

#[test]
fn every_point_of_the_border_belongs_to_one_side() {
    let same = |r: f32| [[r; 2]; 4];
    let two = |r: f32| [[0.; 2], [r; 2], [0.; 2], [r; 2]];
    let one = [[0.; 2], [90.; 2], [0.; 2], [0.; 2]];
    let four = [[90.; 2], [20.; 2], [60.; 2], [5.; 2]];
    for widths in [
        [10.; 4],
        [4., 16., 8., 24.],
        [2., 24., 2., 24.],
        [60., 2., 2., 2.],
        [1., 1., 40., 3.],
        [10., 0., 10., 0.],
        [0., 6., 0., 0.],
        [12., 0., 0., 5.],
        [30.; 4],
        [50., 3., 9., 20.],
        [0., 0., 30., 30.],
        [2., 0., 2., 2.],
        [0., 30., 20., 0.],
        [0., 0., 0., 40.],
    ] {
        for size in [[180., 120.], [60., 200.], [90., 90.]] {
            for corners in [same(40.), same(6.), two(90.), two(45.), one, four] {
                let border = BorderSides::resolve(size[0], size[1], widths, SOLID, corners)
                    .expect("a rounded border");
                let parts: Vec<_> = (0..4).map(|i| border.part(i, 0.)).collect();
                let mut seen = 0;
                for x in 0..size[0] as i32 {
                    for y in 0..size[1] as i32 {
                        let point = [x as f32 + 0.37, y as f32 + 0.61];
                        if !on_border(point, size, widths, border.outer) {
                            continue;
                        }
                        seen += 1;
                        let owners = parts.iter().filter(|part| holds(part, point)).count();
                        assert_eq!(owners, 1, "{point:?} of {size:?}, {widths:?}, {corners:?}");
                    }
                }
                assert!(seen > 50, "setup failed: only {seen} points on the border");
            }
        }
    }
}

#[test]
fn growing_a_part_moves_the_outer_edge_and_not_the_joins() {
    let border = sides([100., 60.], [10.; 4], 30.);
    assert_polygon(
        &border.part(0, 2.),
        &[
            [-2., -2.],
            [10., 10.],
            [15.858, 15.858],
            [50., 30.],
            [84.142, 15.858],
            [90., 10.],
            [102., -2.],
        ],
    );
    // The thicker neighbor's join leaves through the side edge: this side holds the outer corner.
    let border = sides([100., 60.], [5., 10., 5., 10.], 30.);
    assert_polygon(
        &border.part(0, 2.),
        &[
            [-2., -2.],
            [-2., -1.],
            [10., 5.],
            [18.717, 9.358],
            [50., 30.],
            [81.283, 9.358],
            [90., 5.],
            [102., -1.],
            [102., -2.],
        ],
    );
}

#[test]
fn the_inner_radius_loses_the_width_on_each_axis() {
    let border = sides([180., 120.], [4., 16., 8., 24.], 40.);
    assert_eq!(
        border.padding,
        Frame {
            x: 24.,
            y: 4.,
            w: 140.,
            h: 108.
        }
    );
    assert_eq!(
        border.inner,
        InnerCurve::Rounded([[16., 36.], [24., 36.], [24., 32.], [16., 32.]])
    );
    // A border thicker than the radius on one axis: the inner corner is square.
    let thick = sides([180., 120.], [4., 16., 8., 24.], 20.);
    assert_eq!(
        thick.inner,
        InnerCurve::Rounded([[0.; 2], [4., 16.], [4., 12.], [0.; 2]])
    );
}

#[test]
fn outer_radii_are_scaled_to_the_box_before_the_width_is_taken_off() {
    let pill = sides([180., 120.], [10.; 4], 600.);
    assert_eq!(pill.outer, [[60.; 2]; 4]);
    assert_eq!(pill.inner, InnerCurve::Rounded([[50.; 2]; 4]));
}

#[test]
fn an_inner_curve_larger_than_the_padding_box_is_cut_off_and_not_shrunk() {
    let corners = [[0.; 2], [130.; 2], [0.; 2], [0.; 2]];
    let border =
        BorderSides::resolve(130., 130., [30.; 4], SOLID, corners).expect("a rounded border");
    let InnerCurve::Cut { outline: curve, .. } = &border.inner else {
        panic!("a radius of 100 in 70 px does not fit")
    };
    // The curve is a circle of radius 100 around (0, 130). It enters the padding box
    // (30..100) at y = 130 - sqrt(100² - 30²) = 34.6 and leaves it at x = 95.4.
    let reach = |p: &[f32; 2]| p[0].hypot(p[1] - 130.);
    assert!(curve.iter().all(|p| reach(p) < 100.05), "{curve:?}");
    assert!(
        curve
            .iter()
            .all(|p| (29.99..=100.01).contains(&p[0]) && (29.99..=100.01).contains(&p[1]))
    );
    assert!(holds(curve, [30.2, 35.0]) && !holds(curve, [30.2, 34.2]));
    assert!(
        holds(curve, [70.4, 59.6]),
        "just inside the circle on the diagonal"
    );
    // Calibration: shrunk to a radius of 70 the curve would also hold this point.
    assert!(!holds(curve, [75., 55.]), "outside the circle");
    // The rest of the thick curve beside the square inner corners belongs to its own two sides.
    assert_eq!(owners(&border, [31., 33.]), [0]);
    assert_eq!(owners(&border, [97., 99.]), [1]);
}

#[test]
fn boxes_a_host_draws_on_its_own_are_refused() {
    let round = [[40.; 2]; 4];
    let resolve =
        |widths, styles, corners| BorderSides::resolve(180., 120., widths, styles, corners);
    assert_eq!(
        resolve([10.; 4], SOLID, [[0.; 2]; 4]),
        None,
        "square corners"
    );
    assert_eq!(
        resolve([10.; 4], SOLID, [[40., 0.]; 4]),
        None,
        "a radius on one axis only is square"
    );
    assert_eq!(resolve([0.; 4], SOLID, round), None, "no border");
    assert_eq!(resolve([10.; 4], [3; 4], round), None, "no style");
    for style in [1, 2] {
        assert_eq!(
            resolve([10.; 4], [style; 4], round),
            None,
            "dashed or dotted"
        );
        assert_eq!(
            resolve([10.; 4], [0, style, 0, 0], round),
            None,
            "one dashed or dotted side"
        );
        assert_eq!(
            resolve([10., 10., 10., 0.], [style, style, style, 3], round),
            None,
            "a cut dashed box"
        );
        assert!(
            resolve([10., 10., 10., 0.], [0, 0, 0, style], round).is_some(),
            "it has no width"
        );
    }
}
