# var.py DIR none|lay|cold: one change of the small commit, to measure it
import sys
d,v=sys.argv[1:]; D=d+'/native/rust/crates/bake-core/src/doc/'
def sub(f,a,b):
    s=open(D+f).read(); assert s.count(a)==1,(f,s.count(a)); open(D+f,'w').write(s.replace(a,b))
if v=='none': sub('layout_queries.rs','while (*text).kind.is_text_host() && paragraph_marks','while false && paragraph_marks')
if v=='lay': sub('layout_queries.rs','                (*text).dirty |= DIRTY_TEXT;\n                text =','''                (*text).dirty |= DIRTY_TEXT;
                if let Some(paragraph) = (*text).paragraph.as_mut() {
                    paragraph.refresh = true;
                }
                self.layout.mark_dirty((*text).layout_id);
                text =''')
if v=='cold':
    a='''                    let insets = self.text_insets(node);
                    let meta = self.text_meta(&*node, insets);
                    if !(*node).applied.text_applied || (*node).applied.text_meta != Some(meta) {
                        // Neither the text nor its size changes here, so its lines stay.
                        let unbroken = (*node).applied.unbroken;
                        self.send_text(node, meta, unbroken);
                    }
'''
    sub('animation.rs',a,'                    self.flush_text(node);\n')
    sub('animation.rs','''impl<H: NativeHostConfig> Doc<H> {
    /// Advance active''','''impl<H: NativeHostConfig> Doc<H> {
    #[inline(never)]
    unsafe fn flush_text(&mut self, node: *mut Node) {
        let insets = self.text_insets(node);
        let meta = self.text_meta(&*node, insets);
        if !(*node).applied.text_applied || (*node).applied.text_meta != Some(meta) {
            let unbroken = (*node).applied.unbroken;
            self.send_text(node, meta, unbroken);
        }
    }

    /// Advance active''')
