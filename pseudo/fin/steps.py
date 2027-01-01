# steps.py <names.rs>: adds a counter of the passed ancestors where there is none, and a test that prints the counts
import sys
p = sys.argv[1]; s = open(p).read()
if "static STEPS" not in s:
    a = "#[cfg(test)]\nthread_local! {\n"; assert s.count(a) == 1
    s = s.replace(a, a + "    static STEPS: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };\n")
    a = "        while !outer.is_null() && !(*outer).is_root {\n"; assert s.count(a) == 1
    s = s.replace(a, a + "            #[cfg(test)]\n            STEPS.set(STEPS.get() + 1);\n")
k = s.rstrip().rfind("}")
s = s[:k] + """
    #[test]
    fn rv_steps() {
        println!("STEPS depth 0, the node has {} bytes, aligned to {}", size_of::<Node>(), align_of::<Node>());
        unsafe {
            for (depth, many) in [(10, 1), (100, 1), (10, 1000), (100, 1000)] {
                let mut line = format!("STEPS depth {depth}, {many} pseudo-elements:");
                for (what, css) in [("color", "color: red"), ("margin", "margin-left: 3px"), ("words", "content: '+'"), ("empty", "content: ''")] {
                    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                    doc.set_stylesheet("app.css", &format!(".t::after {{ content: '*' }} .new .t::after {{ {css} }}"));
                    let mut last = doc.root;
                    for _ in 0..depth {
                        let next = doc.create_node(Tag::View);
                        doc.insert_node(last, next, std::ptr::null_mut());
                        last = next;
                    }
                    for _ in 0..many {
                        let text = doc.create_node(Tag::Text);
                        doc.set_text(text, "a");
                        doc.set_class_list(text, "t");
                        doc.insert_node(last, text, std::ptr::null_mut());
                    }
                    let button = (&(*doc.root).children)[0];
                    doc.set_attr(button, "role", Some("button"));
                    doc.commit(320., 480.);
                    for class in ["new", ""] {
                        doc.set_class_list(button, class);
                        WALKS.set((0, 0));
                        STEPS.set(0);
                        doc.commit(320., 480.);
                        line += &format!(" {what} `{class}` {} walks {} steps,", WALKS.get().0, STEPS.get());
                    }
                }
                println!("{line}");
            }
        }
    }
""" + s[k:]
open(p, "w").write(s)
