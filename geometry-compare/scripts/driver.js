(function(){var b=__bn,t=TREE;
b.stylesheet("body{"+t.body+"} #root{display:flex;flex-direction:column;box-sizing:border-box} .t{box-sizing:border-box;font-size:10px;line-height:12px;white-space:pre-wrap} .tt{box-sizing:initial} .n{box-sizing:border-box;margin:0;padding:0;border:none}","page");
var root={id:-1,handle:b.root(),parent:null},nodes=new Map([[-1,root]]),byKey=new Map([[b.key(root.handle),root]]),shows=[],scrolls=[],recs=[];
var K={v:0,t:1,i:2,l:4,n:5,m:9,r:0};
function mount(n,parent,inText){var h=b.create(n.k==='#'?1:K[n.k]);
 if(n.k==='#'){b.attr(h,'data-bake-text','1');b.text(h,n.text);b.insert(parent.handle,h);return}
 var rec={id:n.id,handle:h,parent:parent};recs[n.id]=rec;nodes.set(n.id,rec);byKey.set(b.key(h),rec);
 if(n.k==='t')b.className(h,inText?'tt':'t');
 if(n.k==='n')b.className(h,'n');
 if(n.k==='l'){b.style(h,110,n.rows,0);b.style(h,111,40,0)}
 b.attr(h,'style',n.s);
 if(n.k==='m')shows.push(h);if(n.scroll)scrolls.push([h,n.scroll]);
 b.insert(parent.handle,h);n.c.forEach(function(c){mount(c,rec,inText||n.k==='t')});}
t.c.forEach(function(c){mount(c,root,false)});
// Parents are in the list before their children.
shows.forEach(function(h){b.showModal(h)});b.commit();
scrolls.forEach(function(s){b.scrollTo(s[0],s[1][0],s[1][1],false)});b.commit();
t.removed.forEach(function(id){var r=nodes.get(id);b.remove(r.parent.handle,r.handle)});b.commit();
function all(bn){var g=readerOf({bn:bn,nodes:nodes,byKey:byKey,rootRec:root});
 return recs.map(function(r){var v=g.readElementGeometry(r.id);
  return {m:v.slice(4,12).map(Math.round).concat(isNaN(v[16])?'-':v[16]<0?'root':v[16]),raw:v.slice(0,4).concat(v.slice(12,16)),exact:v.slice(4,12)}})}
var old={};Object.keys(b).forEach(function(k){if(k!=='elementGeometry')old[k]=b[k]});
console.log(JSON.stringify({old:all(old),now:b.elementGeometry?all(b):null}));})();
