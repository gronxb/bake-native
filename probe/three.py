# three.py DIR view|items|newitems: one wrong change
import sys
d,v=sys.argv[1:]
M={'view':('doc/inline_text/placement.rs','            (*child).applied.text_applied = false;\n',''),
'items':('doc/restyle.rs','                        restyle_items(node);','                        {}'),
'newitems':('doc/restyle.rs','if has_items(new_computed.display) != has_items(old_computed.display) {','if has_items(new_computed.display) && !has_items(old_computed.display) {')}
f,a,b=M[v]; p=f'{d}/native/rust/crates/bake-core/src/{f}'; s=open(p).read(); assert s.count(a)==1; open(p,'w').write(s.replace(a,b))
