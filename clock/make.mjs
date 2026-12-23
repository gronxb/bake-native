import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
const B='NOTES/clock/', P='CHECKOUT';
const E={now:'Date.now()',date:'+new Date()',random:'Math.random()'};
// The library: read while it loads; one value is only kept, one is exported for the screen.
mkdirSync(B+'node_modules/clock-lib',{recursive:true});
writeFileSync(B+'node_modules/clock-lib/package.json',JSON.stringify({name:'clock-lib',version:'1.0.0',type:'module',main:'index.js'}));
writeFileSync(B+'node_modules/clock-lib/index.js',Object.entries(E).map(([k,e])=>`const ${k}Kept = ${e};\nexport const ${k}Shown = ${e};\nexport function ${k}Id() { return 'id' + ${k}Kept; }\n`).join(''));
const lib=(kept,shown)=>`import { ${Object.keys(E).flatMap(k=>[...(kept?[k+'Id']:[]),...(shown?[k+'Shown']:[])]).join(', ')} } from 'clock-lib';`;
const top=(kept,shown)=>Object.entries(E).map(([k,e])=>(kept?`const ${k}AppKept = ${e};\n`:'')+(shown?`const ${k}AppShown = ${e};\n`:'')).join('');
const inRender=()=>Object.entries(E).map(([k,e])=>`  const ${k}Render = ${e};\n`).join('');
function src(r,{kept,shown,render}){
 const vals=Object.keys(E).flatMap(k=>[...(shown?[[k+'AppShown'],[k+'Shown']]:[]),...(render?[[k+'Render']]:[])]).flat();
 const click=kept?` onClick={() => console.log(${Object.keys(E).flatMap(k=>[k+'AppKept',k+'Id()']).join(', ')})}`:'';
 const [V,T]=r==='react'?['View','Text']:['view','text'];
 const body=`    <${T}>Hi</${T}>\n`+vals.map(v=>`    <${T}>{'${v}=' + String(${v})}</${T}>\n`).join('');
 const head=(r==='react'?"import { Text, View } from '@bake-native/react';\n":'')+(kept||shown?lib(kept,shown)+'\n':'')+'\n'+top(kept,shown);
 return r==='react'?`${head}\nexport default function App() {\n${render?inRender():''}  return (\n  <View${click}>\n${body}  </View>\n  );\n}\n`:`${head}\nexport function App() @{\n${render?inRender():''}  <view${click}>\n${body}  </view>\n}\n`;
}
const all={kept:1,shown:1,render:1};
const A=[['react-all','react',all],['octane-all','octane',all],['octane-top','octane',{kept:1,shown:1}],['react-unbaked','react',all,'bake: false'],['octane-unbaked','octane',all,'bake: false'],['react-kept','react',{kept:1}]];
for(const [n,r,w,cfg] of A){const d=B+n;mkdirSync(d+'/src',{recursive:true});if(!existsSync(d+'/node_modules'))symlinkSync(P+'/node_modules',d+'/node_modules','junction');
 writeFileSync(d+'/package.json',JSON.stringify({name:'app',private:true,type:'module',dependencies:{['@bake-native/'+r]:'*',[r]:'*',vite:'*'}}));writeFileSync(d+'/bake.config.ts',`export default { targets: ['android']${cfg?', '+cfg:''} };\n`);writeFileSync(`${d}/src/App.${r==='react'?'tsx':'tsrx'}`,src(r,w));}
// Plain JavaScript, no framework.
const d=B+'plain-js';mkdirSync(d+'/src',{recursive:true});if(!existsSync(d+'/node_modules'))symlinkSync(P+'/node_modules',d+'/node_modules','junction');
writeFileSync(d+'/package.json',JSON.stringify({name:'app',private:true,type:'module',dependencies:{'@bake-native/core':'*',vite:'*'}}));writeFileSync(d+'/bake.config.ts',"export default { targets: ['android'] };\n");writeFileSync(d+'/src/main.js',"const v = document.createElement('view');\ndocument.body.append(v);\n");
