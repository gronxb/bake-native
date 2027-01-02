import sys
f=sys.argv[1]+'/native/rust/crates/bake-core/src/doc/text_breaks.rs'; s=open(f).read(); a='    let ws = node.computed.inherited.white_space;\n    let transformed'; assert s.count(a)==1
open(f,'w').write(s.replace(a,"""    let ws = node.computed.inherited.white_space;
    let is_item = unsafe { node.parent.as_ref() }.is_some_and(|parent| super::restyle::has_items(parent.computed.display));
    if text_transform == 0 && ws <= 1 && node.computed.inherited.word_break != 1 && !is_item {
        return Cow::Borrowed(raw);
    }
    let transformed"""))
