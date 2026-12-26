//! Which rows of a `<List>` that are 0 high get a slot, for all native hosts. Without a limit a closed
//! section of 3000 rows would need 3000 slots, because all of them fit on the screen. The browser has the
//! same rule in `@bake-native/core` (`list-empty-rows.js`); `docs/design/list-place/empty-rows.json` holds both.
//!
//! A row without a slot cannot say that it grew. So a host marks it as not measured when something tells that
//! it may have changed. The height stays 0 until the row has a slot and is measured again.

/// Empty rows `from..to` that follow each other.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct EmptyRun {
    pub from: u32,
    pub to: u32,
    /// How far the run is from the viewport, 0 inside it.
    pub distance: f32,
    /// The last row is the one nearest to the viewport.
    pub from_end: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Chosen {
    /// The rows that get a slot, the most important one first.
    pub rows: Vec<u32>,
    /// A marked row is not among them: look again after the next measurement.
    pub waits: bool,
}

/// Each run has one row, also above `limit`: without it nothing tells when the run grows. It is the nearest
/// marked one, or else the nearest one. Then come the marked rows, then the others, up to `limit`.
pub fn choose_empty_rows(runs: &mut [EmptyRun], marked: impl Fn(u32) -> bool, limit: usize) -> Chosen {
    runs.sort_by(|a, b| a.distance.total_cmp(&b.distance));
    let (mut rows, mut again, mut known) = (Vec::new(), Vec::new(), Vec::new());
    for run in runs.iter().filter(|run| run.from < run.to) {
        let mut speaker = None;
        for n in 0..run.to - run.from {
            let row = if run.from_end { run.to - 1 - n } else { run.from + n };
            if !marked(row) {
                if known.len() < limit {
                    known.push(row);
                }
                continue;
            }
            speaker.get_or_insert(row);
            // One more than fits, to know that a marked row waits.
            if again.len() > limit + rows.len() {
                break;
            }
            again.push(row);
        }
        rows.push(speaker.unwrap_or(if run.from_end { run.to - 1 } else { run.from }));
    }
    for row in again.iter().chain(&known) {
        if rows.len() >= limit {
            break;
        }
        if !rows.contains(row) {
            rows.push(*row);
        }
    }
    let waits = again.iter().any(|row| !rows.contains(row));
    Chosen { rows, waits }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    #[test]
    fn the_rows_with_a_slot_are_those_of_the_table() {
        let table: Value =
            serde_json::from_str(include_str!("../../../../../docs/design/list-place/empty-rows.json")).unwrap();
        let number = |value: &Value| value.as_u64().unwrap() as u32;
        let cases = table["cases"].as_array().unwrap();
        assert!(cases.len() >= 9);
        for case in cases {
            let numbers = |name: &str| case[name].as_array().unwrap().iter().map(number).collect::<Vec<_>>();
            let mut runs: Vec<_> = case["runs"]
                .as_array()
                .unwrap()
                .iter()
                .map(|run| EmptyRun {
                    from: number(&run[0]),
                    to: number(&run[1]),
                    distance: number(&run[2]) as f32,
                    from_end: run[3] == "end",
                })
                .collect();
            let marked = numbers("marked");
            let mut got = choose_empty_rows(&mut runs, |row| marked.contains(&row), number(&case["limit"]) as usize);
            got.rows.sort();
            let want = Chosen { rows: numbers("chosen"), waits: case["waits"] == true };
            assert_eq!(got, want, "{}", case["name"]);
        }
    }
}
