# prepare.py <head> <parent> <probe>: two versions of bake-text in one program, and fit_piece of both commits.
import sys,re
head,parent,probe=sys.argv[1:]
C='/native/rust/crates/'
for name in ('bake-text','bake-css'):
    f=parent+C+name+'/Cargo.toml'; s=open(f).read(); assert s.count('version = "0.1.0"')==1
    open(f,'w').write(s.replace('version = "0.1.0"','version = "0.1.1"'))
f=parent+C+'bake-text/src/ffi.rs'; s=open(f).read(); n=s.count('#[unsafe(no_mangle)]\n'); assert n==24,n
open(f,'w').write(s.replace('#[unsafe(no_mangle)]\n',''))
for root,side in ((head,'h'),(parent,'p')):
    s=open(root+C+'bake-core/src/doc/inline_text/ellipsis.rs').read(); a=s.index('pub fn fit_piece('); b=s.index('\n}\n',a)+3
    names=[n for n in('cluster_boundary','cluster_ends') if n+'(' in s[a:b]]; assert len(names)==1,names
    open(f'{probe}/src/fit_{side}.rs','w').write(f'use std::ops::Range;\nuse text_{side}::{names[0]};\n\n'+s[a:b])
