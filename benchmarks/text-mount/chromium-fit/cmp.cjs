const r=JSON.parse(require('fs').readFileSync('sums.json')),t=require('fs').readFileSync('tally.txt','utf8').split('== new ');
const names=['chromium',280,279.5,279.9,279.95,279.98,280.02001,280.03,280.049,280.06,280.1,280.5,283];
const got=t.map(x=>{const o=[];for(const m of x.matchAll(/of 60 updates \(([\d ]+)\):.*?drawn (\d+)/g))for(const u of m[1].split(' '))o[u]=+m[2];return o});
got.forEach((g,s)=>{console.log(s?'NEW':'MAIN','sum',g.reduce((a,b)=>a+b));names.forEach((n,k)=>{const bad=[];for(let u=1;u<=60;u++){const c=r.slice((u-1)*100,u*100).reduce((a,x)=>a+x[k],0);if(c!==g[u])bad.push(`${u}:${g[u]}/${c}`)}console.log('  ',n,'updates that differ (device/calc):',bad.length,bad.slice(0,8).join(' '))})});
// texts whose count changes if the edge moves, per update
for(const [a,b] of [[5,1],[1,6],[4,1],[1,9],[3,1],[1,10]])console.log(names[a],'->',names[b],r.flatMap((x,i)=>x[a]!==x[b]?[`R${i+100}(${x[b]-x[a]})`]:[]).join(' '));
