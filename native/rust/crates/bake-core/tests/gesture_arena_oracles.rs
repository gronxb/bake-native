//! DocCore gesture dispatch owns press deadlines, exclusive recognition and capture.
//! Each pointer sample reports the recipient and any newly recognized gesture.
//!
//!     down(7, 10, 20) → the top hit
//!     tick(7, 500)    → long press when registered and still eligible
//!     up(7, 10, 20)   → tap only while pending
//!     move(7, 90, 20) → no delivery after the capture owner unmounts
//!
//! Why can a short move back home never restore a press? The press budget
//! covers the whole path, while the winner lasts until the last finger leaves.
//! P4a2 interaction contract (2026-12-21):
//! H3. For every eligible single press, lift taps once unless a registered
//! long press already won at or after the deadline.
//! H4. For every contest the first eligible pinch, scroll or pan excludes
//! every other winner and cancels presses. Exceeding radial slop loses tap.
//! H5. For every capture the live owner receives events until release, up,
//! cancel or removal. Removal discards the rest of that pointer's stream.
//!
//! Replay every prefix from a fresh document. The expected trace comes from
//! time intervals, known distances and constructed routes between two boxes.
//! Host timer scheduling and platform event synthesis are outside this boundary.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, style::Frame, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

use Gesture::*;
use bake_core::gesture::{Gesture, Phase, Recognizers};
#[derive(Clone, Copy, Debug)]
enum Action {
    Down,
    Move,
    Up,
    Cancel,
    Tick,
    Capture,
    Release,
    Remove,
}
use Action::*;

#[derive(Clone, Copy, Debug)]
struct Step {
    action: Action,
    id: u32,
    at: u64,
    point: (f32, f32),
    target: u8,
    win: Option<Gesture>,
}
fn sample(action: Action, at: u64, target: u8, win: Option<Gesture>) -> Step {
    Step {
        action,
        id: 7,
        at,
        point: (30., 40.),
        target,
        win,
    }
}
fn down() -> Step {
    sample(Down, 100, 1, None)
}
fn moved(x: f32, y: f32, win: Option<Gesture>) -> Step {
    Step {
        point: (30. + x, 40. + y),
        ..sample(Move, 101, 1, win)
    }
}
#[derive(Clone, Copy, Debug, Default)]
struct Setup {
    hold: Option<u64>,
    pan: bool,
    pinch: bool,
    scroll_x: bool,
    scroll_y: bool,
    touch: u8,
}
unsafe fn add(doc: &mut MockDoc, parent: *mut Node, x: f32) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.insert_node(parent, node, null_mut());
    (*node).applied.frame = Some(Frame {
        x,
        y: 0.,
        w: 100.,
        h: 100.,
    });
    node
}

type Trace = Vec<(u8, Option<Gesture>)>;
unsafe fn run(setup: Setup, steps: &[Step]) -> Trace {
    let mut doc = mock_doc();
    let root = doc.root;
    let list = doc.create_node(Tag::List);
    doc.insert_node(root, list, null_mut());
    (*list).applied.frame = Some(Frame {
        x: 0.,
        y: 0.,
        w: 100.,
        h: 100.,
    });
    doc.set_list_content_size(
        list,
        if setup.scroll_x { 200. } else { 100. },
        if setup.scroll_y { 200. } else { 100. },
    );
    let a = add(&mut doc, list, 0.);
    let b = add(&mut doc, root, 100.);
    (*a).computed.touch_action = setup.touch;
    let mut trace = vec![];
    for &Step {
        action,
        id,
        at,
        point: (x, y),
        ..
    } in steps
    {
        let (target, win) = match action {
            Down => doc.gesture_down(
                id,
                (x, y),
                at,
                Recognizers {
                    slop: 5.,
                    long_press_ms: setup.hold,
                    pan: setup.pan,
                    pinch: setup.pinch,
                },
            ),
            Capture => {
                doc.set_pointer_capture(id, b);
                continue;
            }
            Release => {
                doc.release_pointer_capture(id);
                continue;
            }
            Remove => {
                doc.remove_node(root, b);
                continue;
            }
            Move => doc.gesture_event(id, Phase::Move, (x, y), at),
            Up => doc.gesture_event(id, Phase::Up, (x, y), at),
            Cancel => doc.gesture_event(id, Phase::Cancel, (x, y), at),
            Tick => doc.gesture_event(id, Phase::Tick, (x, y), at),
        }
        .unwrap_or((null_mut(), None));
        let tag = if target.is_null() {
            0
        } else if target == a {
            1
        } else if target == b {
            2
        } else {
            3
        };
        trace.push((tag, win));
    }
    trace
}
fn expected(steps: &[Step]) -> Trace {
    steps
        .iter()
        .filter(|s| !matches!(s.action, Capture | Release | Remove))
        .map(|s| (s.target, s.win))
        .collect()
}
fn replay(setup: Setup, steps: &[Step]) {
    for len in 1..=steps.len() {
        let prefix = &steps[..len];
        assert_eq!(
            unsafe { run(setup, prefix) },
            expected(prefix),
            "{setup:?} {prefix:?}"
        );
    }
}

#[test]
fn h3_deadline_with_and_without_listener() {
    for hold in [Some(500), None, Some(1), Some(37)] {
        for elapsed in [0, 1, 36, 37, 38, 499, 500, 501, 10_000] {
            let due = hold.is_some_and(|delay| elapsed >= delay);
            let setup = Setup {
                hold,
                ..Default::default()
            };
            let up = sample(
                Up,
                100 + elapsed,
                1,
                Some(if due { LongPress } else { Tap }),
            );
            replay(setup, &[down(), up]);
            let tick = sample(Tick, 100 + elapsed, 1, due.then_some(LongPress));
            replay(
                setup,
                &[
                    down(),
                    tick,
                    Step { win: None, ..tick },
                    Step {
                        win: (!due).then_some(Tap),
                        ..up
                    },
                ],
            );
        }
    }
}

#[test]
fn h4_axis_and_winner_survive_direction_changes() {
    for (touch, allow_x, allow_y) in [
        (0, true, true),
        (1, false, false),
        (2, true, false),
        (3, false, true),
        (4, true, true),
        (5, true, true),
    ] {
        for (scroll_x, scroll_y) in [(true, true), (false, true), (true, false), (false, false)] {
            let setup = Setup {
                touch,
                scroll_x,
                scroll_y,
                pan: true,
                pinch: true,
                hold: Some(500),
            };
            for (x, y, scroll) in [(6., 1., scroll_x && allow_x), (1., 6., scroll_y && allow_y)] {
                for sign in [-1., 1.] {
                    let first = moved(sign * x, sign * y, Some(if scroll { Scroll } else { Pan }));
                    replay(
                        setup,
                        &[
                            down(),
                            first,
                            moved(y, x, None),
                            Step {
                                id: 9,
                                ..sample(Down, 102, 1, None)
                            },
                            sample(Tick, 600, 1, None),
                            sample(Up, 601, 1, None),
                            Step {
                                id: 9,
                                ..sample(Up, 602, 1, None)
                            },
                        ],
                    );
                }
            }
        }
    }
}
#[test]
fn h4_excursion_never_resets() {
    for (x, y, eligible) in [
        (3., 4., true),
        (4., 4., false),
        (5., 0., true),
        (0., 5.25, false),
        (0., -5., true),
        (-3., -4.25, false),
    ] {
        replay(
            Setup::default(),
            &[
                down(),
                moved(x, y, None),
                moved(0., 0., None),
                sample(Up, 900, 1, eligible.then_some(Tap)),
            ],
        );
    }
}
#[test]
fn h5_no_fallback_hit_after_owner_removal() {
    replay(
        Setup::default(),
        &[
            down(),
            sample(Capture, 101, 0, None),
            sample(Move, 102, 2, None),
            sample(Remove, 103, 0, None),
            sample(Move, 104, 0, None),
            sample(Up, 105, 0, None),
            sample(Down, 106, 1, None),
            sample(Up, 107, 1, Some(Tap)),
        ],
    );
}

fn options(slop: f32) -> Recognizers {
    Recognizers {
        slop,
        long_press_ms: Some(50),
        pan: true,
        pinch: true,
    }
}

#[test]
fn h1_h2_every_prefix_hits_half_open_boxes_and_rechecks_blocker_identity() {
    unsafe {
        for end in 1..=5 {
            let mut doc = mock_doc();
            let root = doc.root;
            let left = add(&mut doc, root, 0.);
            let right = add(&mut doc, root, 100.);
            let dialog = doc.create_node(Tag::Modal);
            doc.insert_node(root, dialog, null_mut());
            doc.set_attr(dialog, "data-bake-level", Some("1"));
            let point = (100., 10.);
            let results = [
                Some((right, None)),
                Some((left, None)),
                Some((dialog, None)),
                Some((dialog, None)),
                Some((dialog, Some(Tap))),
            ];
            for (i, expected) in results.into_iter().take(end).enumerate() {
                let got = match i {
                    0 => doc.gesture_down(1, point, 1, options(5.)),
                    1 => doc.gesture_event(1, Phase::Up, (99.75, 10.), 2),
                    2 => {
                        doc.show_modal(dialog);
                        doc.gesture_down(1, point, 3, options(5.))
                    }
                    3 => {
                        doc.hide_overlay(dialog);
                        doc.show_modal(dialog);
                        doc.gesture_event(1, Phase::Up, point, 4)
                    }
                    _ => {
                        doc.gesture_down(1, point, 5, options(5.));
                        doc.gesture_event(1, Phase::Up, point, 6)
                    }
                };
                assert_eq!(got, expected, "prefix {end}, checkpoint {i}");
            }
        }
    }
}

#[test]
fn h3_long_press_wins_once_even_with_later_motion_and_another_finger() {
    let setup = Setup {
        hold: Some(500),
        pan: true,
        pinch: true,
        ..Default::default()
    };
    replay(
        setup,
        &[
            down(),
            sample(Tick, 599, 1, None),
            sample(Tick, 600, 1, Some(LongPress)),
            Step {
                at: 601,
                ..moved(12., 0., None)
            },
            Step {
                id: 8,
                ..sample(Down, 602, 1, None)
            },
            Step {
                id: 8,
                ..sample(Up, 603, 1, None)
            },
            sample(Up, 604, 1, None),
            sample(Up, 605, 0, None),
        ],
    );
    replay(
        setup,
        &[
            down(),
            sample(Cancel, 200, 1, None),
            sample(Tick, 600, 0, None),
            sample(Up, 601, 0, None),
        ],
    );
    replay(
        Setup {
            hold: Some(0),
            ..setup
        },
        &[
            down(),
            sample(Tick, 100, 1, Some(LongPress)),
            sample(Up, 100, 1, None),
        ],
    );
}

#[test]
fn h4_pinch_requires_two_eligible_contacts_and_excludes_later_drags() {
    for (touch, allowed) in [
        (0, true),
        (1, false),
        (2, false),
        (3, false),
        (4, false),
        (5, true),
    ] {
        for pinch in [false, true] {
            let setup = Setup {
                touch,
                pinch,
                pan: true,
                hold: Some(20),
                ..Default::default()
            };
            let wins = pinch && allowed;
            replay(
                setup,
                &[
                    down(),
                    Step {
                        id: 9,
                        ..sample(Down, 101, 1, wins.then_some(Pinch))
                    },
                    sample(Tick, 120, 1, None),
                    sample(Up, 121, 1, None),
                    Step {
                        id: 9,
                        at: 122,
                        ..moved(8., 2., (!wins).then_some(Pan))
                    },
                    Step {
                        id: 9,
                        ..sample(Up, 123, 1, None)
                    },
                    sample(Down, 124, 1, None),
                    sample(Up, 125, 1, Some(Tap)),
                ],
            );
        }
    }
}

#[test]
fn h4_host_slop_applies_to_move_and_lift_and_ticks_ignore_coordinates() {
    unsafe {
        for slop in [0., 0.5, 5., 10.] {
            for phase in [Phase::Move, Phase::Up] {
                for dx in [0., slop, -slop, slop + 0.25, -slop - 0.25] {
                    let mut doc = mock_doc();
                    let root = doc.root;
                    let hit = add(&mut doc, root, 0.);
                    doc.gesture_down(4, (50., 50.), u64::MAX - 49, options(slop));
                    let inside = dx.abs() <= slop;
                    let win = match phase {
                        Phase::Up => inside.then_some(Tap),
                        _ => (!inside).then_some(Pan),
                    };
                    assert_eq!(
                        doc.gesture_event(4, phase, (50. + dx, 50.), u64::MAX),
                        Some((hit, win))
                    );
                }
            }
        }
        let mut doc = mock_doc();
        let root = doc.root;
        let hit = add(&mut doc, root, 0.);
        let outside = (500., -500.);
        assert_eq!(doc.gesture_down(2, outside, 1, options(4.)), None);
        doc.gesture_down(2, (10., 10.), 2, options(4.));
        assert_eq!(
            doc.gesture_event(2, Phase::Tick, outside, 52),
            Some((hit, Some(LongPress)))
        );
        doc.gesture_event(2, Phase::Up, outside, 53);
        doc.gesture_down(2, (10., 10.), 54, options(4.));
        assert_eq!(
            doc.gesture_event(2, Phase::Move, outside, 55),
            Some((hit, Some(Pan)))
        );
    }
}

#[test]
fn h4_ineligible_direction_loses_press_but_can_later_scroll() {
    let setup = Setup {
        scroll_y: true,
        hold: Some(10),
        ..Default::default()
    };
    replay(
        setup,
        &[
            down(),
            moved(9., 1., None),
            sample(Tick, 111, 1, None),
            Step {
                at: 112,
                ..moved(4., -4., Some(Scroll))
            },
            sample(Up, 113, 1, None),
        ],
    );
}

#[test]
fn h5_release_resumes_hit_testing_and_end_clears_only_its_pointer() {
    for end in [Up, Cancel] {
        replay(
            Setup::default(),
            &[
                down(),
                sample(Capture, 101, 0, None),
                sample(Move, 102, 2, None),
                sample(Release, 103, 0, None),
                sample(Move, 104, 1, None),
                sample(Capture, 105, 0, None),
                sample(end, 106, 2, None),
                sample(Move, 107, 0, None),
                sample(Down, 108, 1, None),
            ],
        );
        unsafe {
            let mut doc = mock_doc();
            let root = doc.root;
            let a = add(&mut doc, root, 0.);
            let b = add(&mut doc, root, 100.);
            let point = (25., 35.);
            let detached = doc.create_node(Tag::View);
            doc.set_pointer_capture(5, b);
            assert_eq!(doc.pointer_capture(5), None);
            for (id, owner) in [(1, b), (2, a)] {
                doc.gesture_down(id, point, 10, options(5.));
                doc.set_pointer_capture(id, owner);
                doc.set_pointer_capture(id, detached);
                assert_eq!(doc.pointer_capture(id), Some(owner));
            }
            let phase = if matches!(end, Up) {
                Phase::Up
            } else {
                Phase::Cancel
            };
            assert_eq!(
                doc.gesture_event(2, phase, (120., 40.), 11),
                Some((a, None))
            );
            assert_eq!(doc.pointer_capture(2), None);
            assert_eq!(doc.pointer_capture(1), Some(b));
            doc.remove_node(root, a);
            assert_eq!(
                doc.gesture_event(1, Phase::Move, point, 12),
                Some((b, None))
            );
            doc.clear_children(root);
            assert_eq!(doc.pointer_capture(1), None);
            for phase in [Phase::Tick, Phase::Move, Phase::Up, Phase::Cancel] {
                assert_eq!(doc.gesture_event(1, phase, point, 60), None);
            }
        }
    }
}

#[test]
fn calibration_rejects_duplicate_activation_dual_winners_and_stale_routes() {
    // Corrupt a single checkpoint in a real trace. Tap is the host's click signal.
    let corrupt = |setup: Setup, steps: &[Step], bad: (u8, Option<Gesture>)| {
        let mut observed = unsafe { run(setup, steps) };
        assert_eq!(observed, expected(steps));
        *observed.last_mut().unwrap() = bad;
        assert_ne!(observed, expected(steps));
    };
    let press = Setup {
        hold: Some(10),
        ..Default::default()
    };
    corrupt(
        press,
        &[
            down(),
            sample(Tick, 110, 1, Some(LongPress)),
            sample(Up, 111, 1, None),
        ],
        (1, Some(Tap)),
    );
    corrupt(
        Setup::default(),
        &[down(), sample(Up, 1000, 1, Some(Tap))],
        (1, None),
    );
    corrupt(
        Setup {
            pan: true,
            scroll_y: true,
            ..Default::default()
        },
        &[down(), moved(10., 0., Some(Pan)), moved(0., 10., None)],
        (1, Some(Scroll)),
    );
    for (dx, inside) in [(3., true), (4., false)] {
        corrupt(
            Setup::default(),
            &[
                down(),
                moved(dx, 4., None),
                sample(Up, 103, 1, inside.then_some(Tap)),
            ],
            (1, (!inside).then_some(Tap)),
        );
    }
    for wrong in [1, 2] {
        corrupt(
            press,
            &[
                down(),
                sample(Capture, 101, 0, None),
                sample(Remove, 102, 0, None),
                sample(Move, 103, 0, None),
            ],
            (wrong, None),
        );
    }
}
