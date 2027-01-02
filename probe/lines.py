# lines.py DIR: every line that went because no page seemed to need it, back again, all at once.
import sys
d=sys.argv[1]+'/native/rust/crates/bake-core/src/doc/'
def sub(f,a,b):
    s=open(d+f).read(); assert s.count(a)==1,(f,a,s.count(a)); open(d+f,'w').write(s.replace(a,b))
# A part that leaves: the kept places go.
sub('inline_text/forget.rs','                self.refresh = true;\n','                self.refresh = true;\n                self.first_pieces.take();\n')
# The font: of the nearest style that names one.
sub('text_measure.rs','''    let style = match n.css_computed.as_deref() {
        Some(style) => style,
        None => unsafe { n.parent.as_ref()? }.css_computed.as_deref()?,
    };
    Some(&style.font_family)
''','''    let mut node = n;
    loop {
        if let Some(style) = node.css_computed.as_deref() && !style.font_family.is_empty() {
            return Some(&style.font_family);
        }
        node = unsafe { node.parent.as_ref()? };
    }
''')
# The marks of every part below, until one decides.
sub('layout_pass.rs','''    let shown = (*node).children.iter().filter(|&&part| (*part).computed.display != DISPLAY_NONE);
    shown.fold((*node).dirty, |marks, &part| marks | (*part).dirty)
''','''    let mut marks = (*node).dirty;
    for &c in &(*node).children {
        if marks & OTHER_TEXT != 0 {
            break;
        }
        if (*c).computed.display != DISPLAY_NONE {
            marks |= paragraph_marks(c);
        }
    }
    marks
''')
R='restyle.rs'
# A text asks for a layout at each change of its font, and forgets since which width it is whole.
sub(R,'''        (*run).dirty |= DIRTY_TEXT;
        if other_family {
''','''        (*run).dirty |= DIRTY_TEXT;
        {
            (*run).unbroken_from.set(f32::INFINITY);
''')
# Only a text that the host has can have other ends. (The same check at the font went with the code around it: that font is kept on the text now.)
sub(R,'        && is_text_run(&*run)\n        && display','        && is_text_run(&*run)\n        && (*run).applied.text_meta.is_some()\n        && display')
# Only a text gets the mark of a part with another display.
sub(R,'''                && let Some(parent) = (*node).parent.as_mut()
            {''','''                && let Some(parent) = (*node).parent.as_mut()
                && parent.kind.is_text_host()
            {''')
