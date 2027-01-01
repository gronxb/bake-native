import subprocess,os,re,time
H='head/native/rust/'; S=H+'crates/bake-core/src/'; L=os.environ['L']
N='n.text_outside_children()'; O='n.text.as_deref()'
SN=S+'a11y/snapshot.rs'
MUT=[('name-collect',S+'a11y/name.rs',N,O,0),('snap-host-label',SN,N,O,0),('snap-tree-label',SN,N,O,1),('snap-tree-value',SN,N,O,2),('snap-tree-text',SN,N,O,3),('inline-collect',S+'doc/inline_text.rs',N,O,0),
('fn-always-none',S+'doc/pseudo.rs','!self.children.iter().any(anonymous)','false',0),('fn-any-child',S+'doc/pseudo.rs','!self.children.iter().any(anonymous)','self.children.is_empty()',0),('fn-any-generated',S+'doc/pseudo.rs','(*c).generated == Some(GeneratedKind::AnonymousText);\n        self','(*c).generated.is_some();\n        self',0),('fn-not',S+'doc/pseudo.rs','!self.children.iter().any(anonymous)','self.children.iter().any(anonymous)',0),('fn-first-only',S+'doc/pseudo.rs','self.children.iter().any(anonymous)','self.children.first().is_some_and(anonymous)',0),('fn-last-only',S+'doc/pseudo.rs','self.children.iter().any(anonymous)','self.children.last().is_some_and(anonymous)',0)]
def t(name,args):
    with open(f'{L}/mut-{name}.log','a') as f: r=subprocess.run(['cargo','test','-q','--manifest-path',H+'Cargo.toml','-p','bake-core','--features','bake-core/url-ffi',*args],stdout=f,stderr=subprocess.STDOUT).returncode
    log=open(f'{L}/mut-{name}.log').read(); return r,log
for name,f,a,b,k in MUT:
    s=open(f).read(); at=-1
    for _ in range(k+1): at=s.index(a,at+1)
    open(f,'w').write(s[:at]+b+s[at+len(a):]); t0=time.time()
    try:
        r,log=t(name,['--test','pseudo_elements']); by='pseudo_elements'
        if r==0: r,log=t(name,['--no-fail-fast']); by='all tests of bake-core'
        bad='COMPILE ERROR' if 'could not compile' in log else ','.join(sorted(set(re.findall(r'^    ([\w:]+)$',log,re.M))))[:300]
        print(f"MUTANT {name}: {'NOT NOTICED' if r==0 else 'killed by '+by+': '+bad} {time.time()-t0:.0f}s",flush=True)
    finally: open(f,'w').write(s)
