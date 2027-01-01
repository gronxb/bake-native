import sys
p=sys.argv[1]; s=open(p).read(); a="        let (bits, why) = compare(&now, &new);\n        let mut h"
assert s.count(a)==1
s=s.replace(a,'''        let (bits, why) = compare(&now, &new);
        if let Ok(p) = std::env::var("RV_NEW") { use std::io::Write; let mut f = std::fs::OpenOptions::new().create(true).append(true).open(p).unwrap();
            let opt = |o: Option<usize>| o.map_or("null".to_owned(), |i| i.to_string());
            let items = s.order.iter().filter(|&&i| s.on_page(i)).map(|&i| { let t = &s.items[i]; format!("{{\\"i\\":{i},\\"kind\\":\\"{:?}\\",\\"parent\\":{},\\"c\\":{:?},\\"style\\":{:?},\\"text\\":{:?}}}", t.kind, t.parent as isize, t.classes, t.style.as_deref().unwrap_or(""), t.text) }).collect::<Vec<_>>().join(",");
            let css: Vec<&str> = s.sheets.iter().map(|x| x.1.as_str()).collect();
            writeln!(f, "{seed}.{step}\\t{}\\t{{\\"css\\":{:?},\\"size\\":[{},{}],\\"dark\\":{},\\"rtl\\":{},\\"locale\\":{:?},\\"scale\\":{},\\"inset\\":{},\\"hover\\":{},\\"active\\":{},\\"items\\":[{items}]}}", new.iter().map(|t| t.join(" ~ ").replace('\\n', " ")).collect::<Vec<_>>().join(" @@ "), css.join("\\n"), s.size.0, s.size.1, s.dark, s.rtl, s.locale, s.scale, s.insets[0], opt(s.hover), opt(s.active)).unwrap(); }
        let mut h''')
open(p,'w').write(s)
