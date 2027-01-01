# seen.py <part> <parts>: for each wrong change that the tests let pass, which of the 12,000 pages it changes.
import subprocess,sys,re,os
src=open(os.path.join(os.path.dirname(__file__),'mut.py')).read(); B=None
ns={}; exec(src[:src.index("if sys.argv[1]=='check'")],ns); M,B=ns['M'],ns['B']
ONLY=[int(x) for x in os.environ['ONLY'].split()]
T='native/rust/crates/bake-core/tests/'
def run():
    out={}
    for s in ('pages.txt','pages-frac.txt'):
        open(T+'pages.txt','w').write(open('.github/probe/'+s).read())
        r=subprocess.run('cargo test --locked --manifest-path native/rust/Cargo.toml -p bake-core --features url-ffi --test zz_pages -- --nocapture --test-threads 1'.split(),capture_output=True,text=True)
        if r.returncode: return None
        for l in r.stdout.splitlines():
            m=re.search(r'([NER])\|(\d+)\|(.*)',l)
            if m:
                k=m[3].split('|')[0] if m[1]!='N' else ''
                out[s[5:-4],m[1],int(m[2]),k]=m[3]
    return out
first=run(); print('S|unchanged|lines',len(first),flush=True)
k,n=int(sys.argv[1]),int(sys.argv[2])
for j,i in enumerate(ONLY):
    if j%n!=k: continue
    f,a,b=M[i]; old=open(B+f).read(); assert old.count(a)==1,(i,a)
    open(B+f,'w').write(old.replace(a,b)); r=run(); open(B+f,'w').write(old)
    if r is None: print(f'S|{i}|fails',flush=True); continue
    d=[q for q in first if first[q]!=r.get(q)]
    c={t:len({(q[0],q[2]) for q in d if q[1]==t}) for t in 'NER'}
    print(f'S|{i}|{c}|{a[:60]!r}',flush=True)
    for q in [q for q in d if q[1]=='E'][:12]: print(f'D|{i}|{q[0]}|E|{q[2]}|{first[q]}|{r.get(q)}')
    for q in [q for q in d if q[1]=='N'][:6]: print(f'D|{i}|{q[0]}|N|{q[2]}|{first[q][:700]}|||{r.get(q)[:700]}')
