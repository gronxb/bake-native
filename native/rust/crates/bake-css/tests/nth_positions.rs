//! `:nth-child()` and its three relatives against their definition (Selectors 4 §14.3): the 1-based place among the
//! siblings that count is `a * n + b` for some n >= 0.

#[path = "support/mod.rs"]
mod support;

use support::*;

/// Two types and a class, each at the start, in the middle and at the end of a run.
const TAGS: [&str; 8] = ["li", "li", "p", "li", "p", "p", "li", "p"];
const MARKED: [bool; 8] = [true, false, true, true, false, true, false, false];

fn coloured(selector: &str) -> Vec<bool> {
    let kids = (0..TAGS.len())
        .map(|i| n(TAGS[i]).cls(if MARKED[i] { "marked" } else { "" }).key(&format!("k{i}")))
        .collect();
    let css = format!("ul > {selector} {{ color: #ff0000 }}");
    let all = Rendered::new(&[&css], env_test(), n("ul").kids(kids));
    (0..TAGS.len()).map(|i| all.key(&format!("k{i}")).color == rgb(255., 0., 0.)).collect()
}

/// `counts(i, j)`: child j has a place in the list in which child i is looked up.
fn defined(a: i64, b: i64, from_end: bool, counts: fn(usize, usize) -> bool) -> Vec<bool> {
    let all = 0..TAGS.len();
    all.clone()
        .map(|i| {
            let place = all.clone().filter(|&j| counts(i, j) && if from_end { j >= i } else { j <= i }).count() as i64;
            counts(i, i) && (0..=20).any(|n| a * n + b == place)
        })
        .collect()
}

#[test]
fn each_formula_gives_the_places_of_its_definition() {
    type Counts = fn(usize, usize) -> bool;
    let kinds: [(&str, &str, bool, Counts); 6] = [
        ("nth-child", "", false, |_, _| true),
        ("nth-last-child", "", true, |_, _| true),
        ("nth-of-type", "", false, |i, j| TAGS[i] == TAGS[j]),
        ("nth-last-of-type", "", true, |i, j| TAGS[i] == TAGS[j]),
        ("nth-child", " of .marked", false, |_, j| MARKED[j]),
        ("nth-last-child", " of .marked", true, |_, j| MARKED[j]),
    ];
    for (name, of, from_end, counts) in kinds {
        for a in -3..=3 {
            for b in -3..=9 {
                let selector = format!(":{name}({a}n{b:+}{of})");
                assert_eq!(coloured(&selector), defined(a, b, from_end, counts), "{selector}");
            }
        }
    }
}

#[test]
fn the_names_for_the_ends_are_place_one() {
    for (name, formula) in [
        ("first-child", "nth-child(1)"),
        ("last-child", "nth-last-child(1)"),
        ("first-of-type", "nth-of-type(1)"),
        ("last-of-type", "nth-last-of-type(1)"),
    ] {
        let found = coloured(&format!(":{name}"));
        assert_eq!(found.iter().filter(|&&c| c).count(), if name.ends_with("type") { 2 } else { 1 }, "{name}");
        assert_eq!(found, coloured(&format!(":{formula}")), "{name}");
    }
}
