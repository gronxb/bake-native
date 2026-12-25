// Chromium: when a row with the fields 88.667 and 62.667px and a gap of 6px wraps, at the width of its content and one
// unit of 1/64 device px below. Command: PW=<path of playwright> node one-unit.cjs. Prints the units and whether it wraps.
const { chromium } = require(process.env.PW);
const X={1:10068,1.5:15104,2:20138,2.625:26432,3:30208,4:40276};
Promise.all(Object.keys(X).map(async s=>{const b=await chromium.launch({args:['--force-device-scale-factor='+s]});
const p=await(await b.newContext({viewport:null})).newPage();
await p.setContent(`<!doctype html><body style="margin:0"><div id=r style="position:absolute;left:0;top:0;display:flex;flex-wrap:wrap;gap:6px"><div style="height:10px;width:88.667px"></div><div style="height:10px;width:62.667px"></div></div>`);
const o=await p.evaluate(x=>[x+.5,x-.5].map(n=>{const s=devicePixelRatio,r=document.getElementById('r');r.style.width=n/64/s+'px';return [r.getBoundingClientRect().width*s*64,r.children[0].getBoundingClientRect().top!==r.children[1].getBoundingClientRect().top]}),X[s]);
const t=JSON.stringify([s,o]);await b.close();return t})).then(r=>console.log(r.join('\n')));
