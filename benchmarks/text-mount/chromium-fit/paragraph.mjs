// Texts whose lines differ between the core's rule for its own paragraphs (step 1/64 CSS px) and Chromium's (1/64 device px).
// By the font's own widths (font size x100). One piece: the text is one text node. Two: the name of the row and its space are a node of their own.
import {createRequire} from 'node:module';import {readFileSync} from 'node:fs';import {updatedText} from './rows.ts';
const {chromium}=createRequire(import.meta.url)(process.env.PW);const font=readFileSync(process.argv[2]).toString('base64');
const texts=Array.from({length:60},(_,u)=>Array.from({length:100},(_,r)=>updatedText(u+1,r))).flat();
const b=await chromium.launch({headless:true});const p=await b.newPage();
await p.setContent(`<style>@font-face{font-family:R;src:url(data:font/ttf;base64,${font})}#s{font:1500px R;white-space:pre}</style><span id=s></span>`);
await p.evaluate(()=>document.fonts.load('15px R'));
// Every candidate line of every text, by its first word: the widths of [i, k) for lines up to 300 px.
const W=await p.evaluate(texts=>{const m=new Map(),w=x=>{let v=m.get(x);if(v===undefined){s.textContent=x;v=s.getBoundingClientRect().width/100;m.set(x,v)}return v};
return texts.map(t=>{const q=t.split(' '),o={};for(let i=0;i<q.length;i++)for(let k=i+1;k<=q.length;k++){const v=w(q.slice(i,k).join(' '));o[i+','+k]=[v,i===0&&k>1?[w(q[0]+' '),w(q.slice(1,k).join(' '))]:[v]];if(v>300)break}return [q.length,o]})},texts);
await b.close();
const lines=([n,o],two,unit)=>{const ends=[];const fits=(i,k)=>{const x=o[i+','+k];if(!x)return false;const steps=(two?x[1]:[x[0]]).reduce((a,v)=>a+Math.ceil(v/unit-1e-6),0);return steps<=Math.floor(280/unit+1e-6)+1};
 for(let i=0;i<n;){let k=i+1;while(k<n&&fits(i,k+1))k++;ends.push(k);i=k}return ends};
for(const two of [false,true])for(const scale of [1,2,2.625,3]){const c=W.map(x=>lines(x,two,1/64)),d=W.map(x=>lines(x,two,1/64/scale));
 const bad=c.flatMap((x,i)=>x.join()===d[i].join()?[]:[`R${i+100} ${x.length}/${d[i].length}`]);
 console.log(two?'two pieces':'one piece',`scale ${scale}: ${bad.length} of 6000 differ; lines core ${c.flat().length}, Chromium's rule ${d.flat().length}`,bad.join(', '))}
