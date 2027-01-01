import sys
p=sys.argv[1]; s=open(p).read(); a="        let (bits, why) = compare(&now, &new);\n        let mut h"
assert s.count(a)==1
s=s.replace(a,'''        let (bits, why) = compare(&now, &new);
        if let Ok(all) = std::env::var("RV_PLAIN") && let Some(line) = all.lines().find(|l| l.starts_with(&format!("{seed}.{step}\\t"))) {
            let part: Vec<&str> = line.split('\\t').collect();
            let mut plain = s.clone();
            plain.sheets = vec![(Some("app.css".into()), part[1].to_owned())];
            for one in part[2].split(';').filter(|x| !x.is_empty()) { let (i, q) = one.split_once(':').unwrap(); for k in q.split(',') { plain.items[i.parse::<usize>().unwrap()].classes += &format!(" q{k}"); } }
            let want = shown(&build(&plain, false).doc);
            let (bits, why) = compare(&new, &want);
            println!("PLAIN {seed}.{step} {} {bits} {}", want.iter().fold(0u32, |h, t| t.iter().flat_map(|x| x.bytes()).fold(h, |h, b| h.wrapping_mul(31).wrapping_add(b.into()))), why.chars().take(1800).collect::<String>());
        }
        let mut h''')
s+='''
#[test]
fn rv_after() { unsafe {
    for text_in_a_child in [false, true] {
        let mut s = State::new(".t::after { content: \\"!\\" }");
        let t = s.add(Kind::Plain, TOP, "t", if text_in_a_child { "" } else { "word" });
        if text_in_a_child { s.add(Kind::Run, t, "", "word"); }
        println!("AFTER text in a child {text_in_a_child}: {:?}", shown(&build(&s, false).doc)[0][0]);
    }
} }
'''
open(p,'w').write(s)
