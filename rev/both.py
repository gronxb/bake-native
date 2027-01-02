# A wrong change that the check of the whole page must see: a restyle keeps the old side of a text.
import os,subprocess,re
H=os.environ['HEADDIR']+'/native/rust/'; C=H+'crates/bake-core/src/'
edits=[(C+'doc/restyle.rs','            let inherited_changed = new_computed.inherited != old_inherited;','            if prev_css.is_some() { new_computed.inherited.text_align = old_inherited.text_align; }\n            let inherited_changed = new_computed.inherited != old_inherited;')]
old=[]
for f,a,b in edits:
    s=open(f).read(); assert s.count(a)==1,(f,s.count(a)); old.append((f,s)); open(f,'w').write(s.replace(a,b))
try:
    for args in (['--test','text_align_direction'],['--test','probe1729','whole','--','--nocapture']):
        r=subprocess.run(['cargo','test','-q','-p','bake-core',*args],cwd=H,capture_output=True,text=True); o=r.stdout+r.stderr
        print('old-side-kept',args[1],'exit',r.returncode,'COMPILE ERROR' if 'could not compile' in o else '',re.findall(r'^    (\w+)$',o,re.M),flush=True)
        if 'could not compile' in o: print(o[-3000:]); raise SystemExit('no result')
        for l in o.split('\n'):
            if l.startswith('WHOLE'): print('  wrong change:',l[:260])
            m=re.match(r'WHOLE total (\d+) wrong (\d+)',l)
            if m and m[2]=='0': raise SystemExit('the wrong change is not seen')
finally:
    for f,s in old: open(f,'w').write(s)
