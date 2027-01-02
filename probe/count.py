# count.py DIR: counts the paragraphs that are prepared again and the texts that are measured, for the live page alone.
import sys
d=sys.argv[1]+'/native/rust/crates/bake-core/'
def sub(f,a,b,n=1):
    s=open(d+f).read(); assert s.count(a)==n,(f,a,s.count(a)); open(d+f,'w').write(s.replace(a,b))
sub('src/node.rs','impl Node {\n','pub static PREPARED: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);\n\nimpl Node {\n',open(d+'src/node.rs').read().count('impl Node {\n')) if open(d+'src/node.rs').read().count('impl Node {\n')==1 else sys.exit('node.rs')
sub('src/doc/inline_text.rs','    let root = &*ptr;\n    let block = style(root, metrics.dpr);\n','    crate::node::PREPARED.fetch_add(1, std::sync::atomic::Ordering::Relaxed);\n    let root = &*ptr;\n    let block = style(root, metrics.dpr);\n')
T='tests/rv_seq.rs'
sub(T,'        let (count, calls) = (sent(&live.doc), live.doc.host.calls.len());\n        let new = shown(&fresh(s).doc, baked);\n','''        let (count, calls) = (sent(&live.doc), live.doc.host.calls.len());
        let measured = live.doc.host.calls.iter().filter(|c| matches!(c, HostCall::MeasureText { .. })).count();
        COUNTS.with_borrow_mut(|c| { c[0] += count as u64; c[1] += (calls - measured) as u64; c[2] += measured as u64; });
        let prepared = bake_core::node::PREPARED.load(std::sync::atomic::Ordering::Relaxed);
        let new = shown(&fresh(s).doc, baked);
        bake_core::node::PREPARED.store(prepared, std::sync::atomic::Ordering::Relaxed);
''')
sub(T,'thread_local! { /* How many layouts','thread_local! { static COUNTS: std::cell::RefCell<[u64; 3]> = const { std::cell::RefCell::new([0; 3]) }; }\nthread_local! { /* How many layouts')
sub(T,'layouts += &format!("{seed} {}\\n", LAYOUTS.get());','''layouts += &{ let c = COUNTS.take(); format!("{seed} {} {} {} {} {}\\n", LAYOUTS.get(), c[0], c[1], c[2], bake_core::node::PREPARED.swap(0, std::sync::atomic::Ordering::Relaxed)) };''')
