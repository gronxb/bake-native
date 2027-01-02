import sys
for f,a in [('host_content.rs','    pub(super) unsafe fn send_text('),('text_breaks.rs','pub(crate) unsafe fn format_host_display_text<')]:
    p=sys.argv[1]+'/native/rust/crates/bake-core/src/doc/'+f; s=open(p).read(); assert s.count(a)==1; open(p,'w').write(s.replace(a,a[:len(a)-len(a.lstrip())]+'#[inline(always)]\n'+a))
