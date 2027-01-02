# ns: the parts of gz and mz in new combinations. Needs both.
import json,os,random,sys
SEED=int(os.environ.get('SEED') or 88117); D=os.environ.get('OUT','sets')+'/'
R=random.Random(SEED)
src=json.load(open(D+'gz.json')); o=[]
for n in range(6000):
    a,b,c=R.choice(src),R.choice(src),R.choice(src); p1=[x for x in a['kids'][1][1].split(';') if x and not x.startswith('grid-')]; p2=[x for x in b['kids'][1][1].split(';') if x.startswith('grid-')]
    o.append({'id':f'w{n}','css':'body{margin:0}','kids':[c['kids'][0],[0,';'.join(p1+p2)+';',{}]]+c['kids'][2:],'dpr':a['dpr'],'steps':[]})
src=json.load(open(D+'mz.json'))
def sub(p): return p['kids']
for n in range(6000):
    a=R.choice(src); k=[[x[0],x[1],{}] for x in a['kids']]; b=R.choice(src)['kids']
    for i in range(1,len(k)-2):
        if R.random()<.5: k[i][1]=R.choice(b[1:-2])[1] if len(b)>3 else k[i][1]
    o.append({'id':f'v{n}','css':'body{margin:0}','kids':k,'dpr':a['dpr'],'steps':[]})
json.dump(o,open(D+'ns.json','w'))
