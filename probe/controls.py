# controls.py NAME ROOT: makes one wrong change in a copy of the new commit, to see whether each comparison finds it
import sys
name,root=sys.argv[1:]; b=root+'/native/rust/crates/'
C={'flip':[('bake-css/src/media.rs','"min-width" | "min-inline-size" => Some(length(val, env).is_some_and(|v| w >= v)),','"min-width" | "min-inline-size" => Some(length(val, env).is_some_and(|v| w < v)),')],
'edge':[('bake-core/src/css_bridge/element.rs','(w as f64, h as f64, ct','(w as f64 + 16., h as f64, ct')],
'line':[('bake-core/src/doc/text_measure.rs','let nowrap = ws == 1;','let nowrap = true;'),('bake-core/src/doc/inline_text.rs','MeasureWidth::Definite(w) => shaped.layout(Some(w as f64), &metrics),','MeasureWidth::Definite(_) => shaped.layout(None, &metrics),')],
'keep':[('bake-core/src/doc/restyle.rs','                self.follow_box(node);','                {}')]}
for f,x,y in C[name]:
    s=open(b+f).read(); assert s.count(x)==1,(f,x,s.count(x)); open(b+f,'w').write(s.replace(x,y))
