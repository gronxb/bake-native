// gen.mjs <checkout> <base commit> <out>: the text code of <base>, twice (A, B), under other names.
import fs from 'fs';import cp from 'child_process';
const [,,repo,base,out]=process.argv;const K='native/android/bakenative/src/main/kotlin/com/bakenative/';
const show=(f,alt)=>{for(const p of [f,alt])if(p)try{return cp.execFileSync('git',['show',`${base}:${K}${p}`],{cwd:repo,encoding:'utf8',stdio:['ignore','pipe','ignore']})}catch{}throw Error('no '+f)};
const must=(s,re,to)=>{if(!re.test(s))throw Error(String(re));return s.replace(re,to)};
const typed=/directLine: .*MeasuredText/.test(show('BakeTextView.kt'));
fs.mkdirSync(out,{recursive:true});
for(const X of ['A','B']){
  fs.writeFileSync(`${out}/OldLines${X}.kt`,must(show('BakeTextLines.kt'),/\bclass BakeTextLines\b/,`class OldLines${X}`)+`\ninternal var oldLines${X} = OldLines${X}()\n`);
  let m=must(show('BakeTextMeasurer.kt'),/\bclass BakeTextMeasurer\b/,`class OldMeasurer${X}`);
  fs.writeFileSync(`${out}/OldMeasurer${X}.kt`,must(m,/BakeTextLines\(\)/g,`OldLines${X}()`));
  let d=must(show('BakeTextDrawing.kt'),/\bensureLayout\(/g,`ensureLayoutOld${X}(`);
  d=must(d,/\bdrawBakeText\(/g,`drawBakeTextOld${X}(`);
  d=must(d,/measuredLines\?\.line\(/g,`oldLines${X}.line(`);
  // The view's field is Any now; it had the exact type then. One cast more for the old code.
  if(typed)d=must(d,/val line = directLine\n/,'val line = directLine as android.graphics.text.MeasuredText?\n');
  fs.writeFileSync(`${out}/OldDrawing${X}.kt`,d);
}
console.log('base',base,'typed line field:',typed);
