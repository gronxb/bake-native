pub struct Case { id: String, par: usize, nodes: Vec<(i64, char, String, String)>, steps: Vec<Vec<(usize, String)>> }
fn cases() -> Vec<Case> {
    let (mut all, mut step): (Vec<Case>, Vec<(usize, String)>) = (vec![], vec![]);
    for l in std::fs::read_to_string(std::env::var("ACC_CASES").unwrap()).unwrap().lines() {
        let f: Vec<&str> = l.split('\t').collect();
        match f[0] {
            "C" => all.push(Case { id: f[1].into(), par: f[2].parse().unwrap(), nodes: vec![], steps: vec![] }),
            "N" => all.last_mut().unwrap().nodes.push((f[1].parse().unwrap(), f[2].chars().next().unwrap(), f[3].into(), f[4].into())),
            "S" => step.push((f[1].parse().unwrap(), f[2].into())),
            "G" => all.last_mut().unwrap().steps.push(std::mem::take(&mut step)),
            _ => {}
        }
    }
    assert_eq!(all.len(), 3000);
    all
}
macro_rules! grow { ($doc:expr, $root:expr, $c:expr) => {{
    let mut made = vec![];
    for (p, k, st, t) in &$c.nodes {
        let n = (*$doc).create_node(if *k == 'V' { Tag::View } else { Tag::Text });
        if *k == 'R' { (*$doc).set_attr(n, "data-bake-text", Some("")); } else { (*$doc).set_attr(n, "style", Some(st)); }
        if !t.is_empty() {
            if *k == 'V' { panic!("text in a box"); }
            (*$doc).set_text(n, t);
        }
        (*$doc).insert_node(if *p < 0 { $root } else { made[*p as usize] }, n, std::ptr::null_mut());
        made.push(n);
    }
    made
}} }
fn save(rows: String, calls: usize) { let mut f = std::env::var("ACC_OUT").unwrap(); f.push('/'); f.push_str(NAME); std::fs::write(f, rows).unwrap(); println!("ACC {NAME} calls {calls}"); }
