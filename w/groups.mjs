// node groups.mjs <rows json>: cause of each right -> wrong row from the structure of the page alone. All window modes.
import{readFileSync as r,writeFileSync as w}from'fs';const J=f=>JSON.parse(r(f)),P={};
for(const f of 'author dir rnd page span mini aim'.split(' ')){try{for(const c of J(f+'.json'))P[c.id]=c}catch{}}
const pos=x=>/position:(\w+)/.exec(x.s)?.[1]??'static',cont=x=>/display:contents/.test(x.s),out=x=>/absolute|fixed/.test(pos(x)),G={},rows=J(process.argv[2]);
for(const b of rows){const by=new Map(P[b.id].nodes.map(n=>[n.n,n])),n=by.get(b.n),ch=[];for(let q=n.p;q!=='root'&&q!==b.q;q=by.get(q).p)ch.push(by.get(q));
 const para=out(n)&&ch.find(c=>!cont(c))?.tag==='text',mid=ch.find(out),pc=ch.find(c=>cont(c)&&(pos(c)!=='static'||/transform|filter|perspective/.test(c.s)));
 b.k=para?(mid?'C paragraph placed it, a box out of the flow on the way':b.q==='-'?'A paragraph placed it, offsetParent null':'A2 paragraph placed it, offsetParent not null'):out(n)&&pc?'B placed from a positioned contents':mid?'D in the flow, a positioned contents out of the flow on the way':out(n)?'other out of the flow':'other in the flow';
 const g=(G[b.k]??={all:0,noWindow:0,window:0,clean:0,ownOnly:0,elsewhere:0,el:new Set,eg:[]});g.all++;g[/\|window/.test(b.g)?'window':'noWindow']++;g[b.s]++;g.el.add(b.id+' '+b.n)}
for(const[k,g]of Object.entries(G).sort())console.log(k,'| all',g.all,'(no window',g.noWindow+', window',g.window+') elements',g.el.size,'| clean',g.clean,'ownOnly',g.ownOnly,'elsewhere',g.elsewhere,'|',[...g.el].slice(0,30).join('; '));
w(process.argv[2].replace('.json','-k.json'),JSON.stringify(rows,null,1));
