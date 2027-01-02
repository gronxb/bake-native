"""cqfix.py <restyle.rs>: an experiment. When an element starts or stops to be a container, everything inside it is resolved again."""
import sys
p = sys.argv[1]; s = open(p).read()
a = "            let old_child_clamp = line_clamp::node_child_clamp_context(&*node, &old_computed, parent_clamp);\n"
assert s.count(a) == 1, s.count(a)
s = s.replace(a, """            let container = |css: Option<&CssComputed>| css.map_or(bake_css::CssContainerType::Normal, |css| css.c1.container_type);
            if container(prev_css.as_deref()) != container((*node).css_computed.as_deref()) {
                let mut inside: Vec<*mut Node> = (*node).children.clone();
                while let Some(one) = inside.pop() {
                    mark_dirty(one, DIRTY_STYLE);
                    inside.extend((*one).children.iter().copied());
                }
            }
""" + a)
open(p, "w").write(s)
