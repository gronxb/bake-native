import { judge } from './look.mjs';
const W=100,H=200;const fr=(bg,logo)=>{const d=Buffer.alloc(W*H*3);for(let y=0;y<H;y++)for(let x=0;x<W;x++)d.set(logo&&x>35&&x<65&&y>85&&y<115?logo:bg,(y*W+x)*3);return{width:W,height:H,stride:W*3,data:d}};
const home=fr([60,60,90]),D=[32,16,72],L=[255,224,138],ld=[200,0,120],ll=[0,60,200],pd=fr([28,25,23]),pl=fr([255,252,248]);
const t=(n,f,s)=>console.log(n,judge(f,s).faults);
t('dark ok',[home,fr(D,ld),pd],'dark');t('light ok',[home,fr(L,ll),pl],'light');
t('no dark entry',[home,fr(L,ll),pd],'dark');t('white flash',[home,fr(D,ld),fr([255,255,255]),pd],'dark');t('dark logo missing',[home,fr(D,ll),pd],'dark');t('light shows dark',[home,fr(D,ld),pl],'light');
