# A `.baked` file that loses the word which waits must be seen by the probe.
import os,subprocess,collections
H=os.environ['HEADDIR']+'/native/rust/'; f=H+'crates/bake-core/src/baked/encode.rs'; s=open(f).read()
a='for e in &(*node).style.entries {'; assert s.count(a)==1
open(f,'w').write(s.replace(a,a+' if (*node).late_style && e.key == crate::style_keys::StyleKey::TextAlign as u16 { continue; }'))
out=os.environ['L']+'/calib.tsv'
try:
    r=subprocess.run(['cargo','test','-q','-p','bake-core','--test','probe1729','readers'],cwd=H,env={**os.environ,'READ':out,'NUM':'new'},capture_output=True,text=True)
finally: open(f,'w').write(s)
if r.returncode: print(r.stdout[-3000:],r.stderr[-3000:]); raise SystemExit('the calibration did not run')
n=collections.Counter()
for l in open(out):
    c=l.rstrip('\n').split('\t'); last=c[-1]
    if last not in ('baked same','word later'): n[(c[1],c[3],last.split(':')[0])]+=1
print('a file without the waiting word is seen in',sum(n.values()),'rows:',dict(n)); raise SystemExit(0 if n else 1)
