# gy: the parts of gz in new combinations. Needs gz.
import json,os,random,sys
SEED=int(os.environ.get('SEED') or 4711); D=os.environ.get('OUT','sets')+'/'
src=json.load(open(D+'gz.json')); R=random.Random(SEED); o=[]
for n in range(9000):
    a,b,c=R.choice(src),R.choice(src),R.choice(src); g1,g2=a['kids'][1][1],b['kids'][1][1]
    p1=[x for x in g1.split(';') if x and not x.startswith('grid-')]; p2=[x for x in g2.split(';') if x.startswith('grid-')]
    k=[c['kids'][0],[0,';'.join(p1+p2)+';',{}]]+[x for x in c['kids'][2:-1]]+[c['kids'][-1]]; o.append({'id':f'x{n}','css':'body{margin:0}','kids':k,'dpr':a['dpr'],'steps':[]})
json.dump(o,open(D+'gy.json','w'))
