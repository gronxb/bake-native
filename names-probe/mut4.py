import sys
W='native/rust/crates/bake-core/src/doc/references.rs'; N='native/rust/crates/bake-core/src/node.rs'
D='native/rust/crates/bake-core/src/doc/references/nodes.rs'; A='native/rust/crates/bake-core/src/doc/names.rs'
M={'always-layout':('native/rust/crates/bake-core/src/doc/properties.rs','let keeps_layout = surely_fits || self.text_keeps_layout(node, old.as_deref());','let keeps_layout = (surely_fits || self.text_keeps_layout(node, old.as_deref())) && false;'),
'label-no-layout':('native/rust/crates/bake-core/src/doc/properties.rs','let keeps_layout = surely_fits ||','let keeps_layout = surely_fits || (*node).get_attr("for").is_some() ||'),
'many-stays':(D,'Self::Many(nodes) => _ = nodes.remove(&node),','Self::Many(_) => {}'),
'found-stays':(W,'            if moved {\n                named.elements = Found::Unknown;','            if moved {'),
'renames-stay':(A,'self.renamed.drain(..).for_each(|node| (*node).renamed = 0);',''),
'waiting-label':(W,'        self.listed(label);\n        self.relabelled','        self.relabelled'),
'generated':(W,'            if (*node).is_generated() {\n                self.listed(node);\n            }\n',''),
'no-forget-target':(W,'            if (*node).is_generated() {\n                self.forget_target(node);\n            }\n',''),
'always-flagged':(N,'in_references: false','in_references: true')}
p,a,b=M[sys.argv[1]]; s=open(p).read(); assert s.count(a)==1,(a,s.count(a)); open(p,'w').write(s.replace(a,b))
