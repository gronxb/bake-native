import sys,subprocess,os
T=sys.argv[1]; V=['main','new','main0','new0']
PAGES=[5040072,5055161,5092598,5110339,5136293,5140377,5194576,5215006,5221630,5259697]
def run(exe,seeds,mode,out=None,**env):
    e={**os.environ,'RV_MODE':mode,**env}
    return e
def serve(v,asks,**env):
    p=subprocess.run([f'{T}/rv_mine-{v}','--exact','rv_mine','--nocapture'],input=''.join(f'{s} {o}\n' for s,o in asks),capture_output=True,text=True,env={**os.environ,'RV_MODE':'serve',**env})
    return [l[l.find('ANSWER ')+7:] for l in p.stdout.split('\n') if 'ANSWER ' in l]
def steps(a): return [(f[0],f[1],{w.rsplit(':',1)[0]:int(w.rsplit(':',1)[1])&63 for w in f[5].split()}) for f in (s.split(',',5) for s in a.split('|'))]
A={v:serve(v,[(s,'-') for s in PAGES]) for v in V}
print('TABLE page step | wrong texts on main | on new | wrong only on new | the same with each width noticed: main, new')
for i,s in enumerate(PAGES):
    S={v:steps(A[v][i]) for v in V}
    for k in range(len(S['main'])):
        w={v:S[v][k][2] for v in V}
        if any(w[v] for v in V): print('ROW',s,k-1,'|',' '.join(f'{p}:{b}' for p,b in w['main'].items()) or 'right','|',' '.join(f'{p}:{b}' for p,b in w['new'].items()) or 'right','|',len([p for p in w['new'] if not w['main'].get(p)]),'|',len(w['main0']),len(w['new0']))
    f=f'{T}/one.txt'; open(f,'w').write(f'{s} -\n')
    t=subprocess.run([f'{T}/rv_mine-main','--exact','rv_mine','--nocapture'],capture_output=True,text=True,env={**os.environ,'RV_MODE':'list','RV_IN':f}).stdout
    print('  STEPS',s,' / '.join(l.strip()[:70] for l in t.split('\n') if 'Width(' in l and '-> sent' in l))
for e in ({},{'RV_EMPTY':'1'}):
    for v in ('main','new'): print('EMPTY TEXT SET' if e else 'EMPTY TEXT NOT SET',5250042,v,[x[2] for x in steps(serve(v,[(5250042,'-')],**e)[0])])
