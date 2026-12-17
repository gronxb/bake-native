// Web parity for Frame-0 baked `fetch()` prefetches:
// Scans emitted web JS for `fetch` references (0ms overhead for non-fetch apps), probes an
// in-memory Signal Engine bundle with `target: 'web'` (honoring `.web.tsx` overrides), and
// injects a compact 1-shot claim `<script>` into `dist/web/index.html` `<head>`.

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bundleNative, type BuildTools } from './build-bundle.ts';
import { fontAssets } from './build-css.ts';
import { splitNativeChunks } from './native-chunks.ts';
import { probeScreenPrefetches, type PrefetchSpec } from './build-prefetch.ts';
import { previewCommit } from './build-preview.ts';

export interface WebPrefetchManifest {
  hasScreens: boolean;
  defaultScreen?: string;
  single?: PrefetchSpec[];
  screens?: Record<string, PrefetchSpec[]>;
}

function webOutputHasFetch(outDir: string): boolean {
  const assetsDir = join(outDir, 'assets');
  if (!existsSync(assetsDir)) return false;
  for (const name of readdirSync(assetsDir)) {
    if (!name.endsWith('.js')) continue;
    const text = readFileSync(join(assetsDir, name), 'utf8');
    if (/\bfetch\s*\(/.test(text)) return true;
  }
  return false;
}

/** Generate a self-contained `<script>` tag for `<head>` that fires prefetches immediately and
 *  wraps `window.fetch` for 1-shot claim with identical semantics to native `BakePrefetchStore`. */
export function buildWebPrefetchHeadScript(manifest: WebPrefetchManifest): string | null {
  const hasAny = Boolean(
    (manifest.single && manifest.single.length > 0) ||
    (manifest.screens && Object.values(manifest.screens).some((l) => l.length > 0)),
  );
  if (!hasAny) return null;
  const payload = JSON.stringify(manifest).replaceAll('</', '<\\/');
  return (
    `<script>(function(){` +
    `var M=${payload};` +
    `var orig=globalThis.fetch;if(typeof orig!=="function")return;` +
    `var sp=new URLSearchParams(location.search||"");` +
    `var reqScreen=sp.get("screen")||"";` +
    `var allowParams=!M.hasScreens||reqScreen.length>0;` +
    `var activeKey=reqScreen||M.defaultScreen||"";` +
    `var pathParams=Object.create(null);` +
    `var specs=null;` +
    `if(M.hasScreens&&M.screens){` +
    `if(Object.prototype.hasOwnProperty.call(M.screens,activeKey)){specs=M.screens[activeKey];}` +
    `else if(reqScreen){` +
    `var rSegs=reqScreen.replace(/^\\/+|\\/+$/g,"").split("/").filter(Boolean);` +
    `for(var pat in M.screens){` +
    `var pSegs=pat.replace(/^\\/+|\\/+$/g,"").split("/").filter(Boolean);` +
    `if(pSegs.length!==rSegs.length)continue;` +
    `var ok=true,cap=Object.create(null);` +
    `for(var i=0;i<pSegs.length;i++){` +
    `if(pSegs[i].charAt(0)==="$"){cap[pSegs[i].slice(1)]=rSegs[i];}` +
    `else if(pSegs[i]!==rSegs[i]){ok=false;break;}}` +
    `if(ok){specs=M.screens[pat];pathParams=cap;break;}}}}` +
    `else{specs=M.single||null;}` +
    `if(!specs||!specs.length)return;` +
    `var props=globalThis.__bakeInitialProps||{};` +
    `function readProp(path){var c=props,parts=path.split(".");for(var i=0;i<parts.length;i++){if(c==null||typeof c!=="object")return "";c=c[parts[i]];}return c==null?"":String(c);}` +
    `function readSlot(kind,key,def){` +
    `var v="";` +
    `if(kind==="prop")v=readProp(key);` +
    `else if(kind==="param")v=allowParams?(pathParams[key]||""):"";` +
    `else if(kind==="search")v=allowParams?(sp.get(key)||""):"";` +
    `else if(kind==="storage"){try{v=localStorage.getItem(key)||"";}catch(e){v="";}}` +
    `return v||def||"";}` +
    `var OPEN="$"+"{";` +
    `function hasDynOrigin(t){if(t.indexOf(OPEN)===0)return true;var s=t.indexOf("://");if(s<0)return t.indexOf(OPEN)>=0;var a=t.slice(s+3);var e=a.search(/[/?#]/);return (e<0?a:a.slice(0,e)).indexOf(OPEN)>=0;}` +
    `function interp(tpl,isUrl){` +
    `var out="",rest=tpl;` +
    `while(true){var i=rest.indexOf(OPEN);if(i<0){out+=rest;return out;}out+=rest.slice(0,i);var a=rest.slice(i+2);var j=a.indexOf("}");if(j<0)return null;var tok=a.slice(0,j);` +
    `var enc=tok.indexOf("enc:")===0;if(enc)tok=tok.slice(4);var ci=tok.indexOf(":");if(ci<0)return null;var kind=tok.slice(0,ci);var r=tok.slice(ci+1);` +
    `var ei=r.indexOf("=");var key=ei<0?r:r.slice(0,ei);var def=ei<0?"":r.slice(ei+1);var v=readSlot(kind,key,def);if(!v||/[\\r\\n\\0]/.test(v))return null;` +
    `if(isUrl&&out===""&&!enc){out+=v.replace(/\\/+$/,"");}else if(enc){out+=encodeURIComponent(v);}else{out+=v;}rest=a.slice(j+1);}}` +
    `function canon(u){try{var x=new URL(u,location.href);if(x.protocol!=="https:"&&x.protocol!=="http:")return null;return x.href;}catch(e){return null;}}` +
    `function normHdrs(h){var o=Object.create(null);if(!h)return o;` +
    `if(typeof h.forEach==="function"){h.forEach(function(v,k){o[String(k).toLowerCase()]=String(v).trim();});}` +
    `else if(Array.isArray(h)){for(var i=0;i<h.length;i++){if(h[i]&&h[i].length>=2)o[String(h[i][0]).toLowerCase()]=String(h[i][1]).trim();}}` +
    `else if(typeof h==="object"){for(var k in h){if(h[k]!=null)o[String(k).toLowerCase()]=String(h[k]).trim();}}return o;}` +
    `function hdrsEq(a,b){var ka=Object.keys(a).sort(),kb=Object.keys(b).sort();if(ka.length!==kb.length)return false;for(var i=0;i<ka.length;i++){if(ka[i]!==kb[i]||a[ka[i]]!==b[kb[i]])return false;}return true;}` +
    `var store=[];` +
    `for(var idx=0;idx<specs.length&&store.length<4;idx++){` +
    `var s=specs[idx];var m=String(s.method||"GET").toUpperCase();if(m!=="GET"&&m!=="HEAD")continue;` +
    `var creds=s.credentials==="include"||s.credentials==="omit"?s.credentials:"same-origin";` +
    `if(hasDynOrigin(s.url)&&(creds==="include"||/\\$\\{(?:enc:)?storage:/.test(s.url+JSON.stringify(s.headers||{}))))continue;` +
    `var okReq=true;if(Array.isArray(s.require)){for(var r=0;r<s.require.length;r++){var rp=s.require[r].split(":");if(rp.length<2||!readSlot(rp[0],rp.slice(1).join(":"),"")){okReq=false;break;}}}if(!okReq)continue;` +
    `var u=interp(s.url,true);if(!u)continue;var cu=canon(u);if(!cu)continue;` +
    `var hdrs=Object.create(null);var okH=true;if(s.headers){for(var hk in s.headers){var hv=interp(s.headers[hk],false);if(!hv){okH=false;break;}hdrs[hk.toLowerCase()]=hv;}}if(!okH)continue;` +
    `var ttl=Math.max(1000,Math.min(60000,Number(s.ttlMs)||15000));` +
    `var ac=typeof AbortController==="function"?new AbortController():null;` +
    `var entry={m:m,cu:cu,creds:creds,hdrs:hdrs,exp:Date.now()+ttl,ac:ac,p:orig(cu,{method:m,headers:hdrs,credentials:creds,signal:ac?ac.signal:undefined})};` +
    `entry.p.catch(function(){});store.push(entry);}` +
    `if(!store.length)return;` +
    `globalThis.fetch=function(input,init){` +
    `init=init||{};var isReq=input&&typeof input==="object"&&typeof input.url==="string"&&!(input instanceof URL);` +
    `var u=isReq?input.url:input instanceof URL?input.href:String(input);` +
    `var m=String(init.method!==undefined?init.method:isReq?input.method:"GET").toUpperCase();` +
    `var creds=init.credentials!==undefined?init.credentials:isReq?input.credentials:"same-origin";` +
    `if(creds!=="include"&&creds!=="omit")creds="same-origin";` +
    `var cu=canon(u);var h=normHdrs(init.headers!==undefined?init.headers:isReq?input.headers:undefined);` +
    `var now=Date.now();` +
    `for(var i=0;i<store.length;i++){var e=store[i];if(e.exp<now){store.splice(i,1);i--;continue;}` +
    `if(e.m===m&&e.cu===cu&&e.creds===creds&&hdrsEq(e.hdrs,h)){` +
    `store.splice(i,1);` +
    `return e.p.then(function(res){if(res&&res.ok){var st=(globalThis.__bakePrefetchStats=globalThis.__bakePrefetchStats||{claimed:0});st.claimed=(Number(st.claimed)||0)+1;return res;}return orig(input,init);},function(){return orig(input,init);});}}` +
    `return orig(input,init);};` +
    `})();</script>`
  );
}

/** Run Pass 2 for `buildWeb` (only when emitted web JS references `fetch`) and inject `<head>` script. */
export async function injectWebPrefetch(
  opts: Record<string, any>,
  gen: string,
  tools: BuildTools,
  outDir: string,
): Promise<{ warnings: string[] }> {
  const warnings: string[] = [];
  if (opts.prefetch === false || opts.unbaked || !webOutputHasFetch(outDir)) {
    return { warnings };
  }
  const indexHtmlPath = join(outDir, 'index.html');
  if (!existsSync(indexHtmlPath)) return { warnings };

  try {
    const fonts = fontAssets(opts.root);
    const bundle = await bundleNative(opts, gen, 'web', tools, [], fonts);
    const chunks = bundle.outputs.filter((o: any) => o.type === 'chunk');
    if (!chunks.length) return { warnings };
    const split = splitNativeChunks(chunks, { resumable: false, wake: 'frame', root: opts.root });
    const js = split.js;
    const preview = previewCommit(js, 'app.js', '', 'web', false, [1280, 800], undefined, false, split.lazyChunkCode);
    const reg = preview.registeredScreens;

    const manifest: WebPrefetchManifest = {
      hasScreens: Boolean(reg && reg.names.length > 0),
      defaultScreen: reg?.defaultScreen,
    };

    if (reg && reg.names.length > 0) {
      const screens: Record<string, PrefetchSpec[]> = {};
      for (const name of reg.names) {
        if (reg.unbaked?.includes(name)) continue;
        const res = await probeScreenPrefetches({
          code: js,
          css: '',
          target: 'web',
          viewport: [1280, 800],
          screenName: name,
          lazyChunkCode: split.lazyChunkCode,
          webMode: true,
        });
        if (res.webDomSkipped) {
          warnings.push(`web prefetch skipped for screen "${name}": browser DOM API accessed during mount probe`);
          continue;
        }
        if (res.specs.length > 0) screens[name] = res.specs;
      }
      manifest.screens = screens;
    } else {
      const res = await probeScreenPrefetches({
        code: js,
        css: '',
        target: 'web',
        viewport: [1280, 800],
        lazyChunkCode: split.lazyChunkCode,
        webMode: true,
      });
      if (res.webDomSkipped) {
        warnings.push('web prefetch skipped: browser DOM API accessed during mount probe');
      } else if (res.specs.length > 0) {
        manifest.single = res.specs;
      }
    }

    const scriptTag = buildWebPrefetchHeadScript(manifest);
    if (scriptTag) {
      const html = readFileSync(indexHtmlPath, 'utf8');
      const injected = html.includes('</head>')
        ? html.replace('</head>', `${scriptTag}</head>`)
        : `${scriptTag}${html}`;
      writeFileSync(indexHtmlPath, injected, 'utf8');
    }
  } catch (e: any) {
    warnings.push(`web prefetch probe skipped: ${String(e?.message || e).split('\n')[0]}`);
  }
  return { warnings };
}
