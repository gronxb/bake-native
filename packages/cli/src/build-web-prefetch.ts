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
import type { BakePrefetchTokenRefreshConfig } from './config.ts';
import { previewCommit } from './build-preview.ts';

export interface WebPrefetchManifest {
  hasScreens: boolean;
  defaultScreen?: string;
  single?: PrefetchSpec[];
  screens?: Record<string, PrefetchSpec[]>;
  tokenRefresh?: BakePrefetchTokenRefreshConfig;
}

function webOutputHasFetch(outDir: string): boolean {
  const assetsDir = join(outDir, 'assets');
  if (!existsSync(assetsDir)) return false;
  for (const name of readdirSync(assetsDir)) {
    if (!name.endsWith('.js')) continue;
    const text = readFileSync(join(assetsDir, name), 'utf8');
    if (/\bfetch(?:\s*\?\.|\s*\(|\s*[=,;)])/.test(text)) return true;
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
  const payload = JSON.stringify(manifest)
    .replaceAll('<', '\\u003c')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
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
    `var bestStatic=-1;` +
    `for(var pat in M.screens){` +
    `if(!Object.prototype.hasOwnProperty.call(M.screens,pat))continue;` +
    `var pSegs=pat.replace(/^\\/+|\\/+$/g,"").split("/").filter(Boolean);` +
    `if(pSegs.length!==rSegs.length)continue;` +
    `var ok=true,sc=0,cap=Object.create(null);` +
    `for(var i=0;i<pSegs.length;i++){` +
    `if(pSegs[i].charAt(0)==="$"){cap[pSegs[i].slice(1)]=rSegs[i];}` +
    `else if(pSegs[i]===rSegs[i]){sc++;}` +
    `else{ok=false;break;}}` +
    `if(ok&&sc>bestStatic){bestStatic=sc;specs=M.screens[pat];pathParams=cap;}}}}` +
    `else{specs=M.single||null;}` +
    `if(!specs||!specs.length)return;` +
    `var props=globalThis.__bakeInitialProps||{};` +
    `function readProp(path){var c=props,parts=path.split(".");for(var i=0;i<parts.length;i++){if(c==null||typeof c!=="object")return "";c=c[parts[i]];}return c==null?"":String(c);}` +
    `function readSlot(kind,key,def){` +
    `var v="";` +
    `if(kind==="prop")v=readProp(key);` +
    `else if(kind==="param")v=allowParams?(pathParams[key]||""):"";` +
    `else if(kind==="search")v=allowParams?(sp.get(key)||""):"";` +
    `else if(kind==="storage"){try{if(key.indexOf("kv:")===0){v=localStorage.getItem("bakenative.kv."+key.slice(3))||"";}else if(key.indexOf("secure:")===0){v="";}else{v=localStorage.getItem(key)||"";}}catch(e){v="";}}` +
    `return v||def||"";}` +
    `var OPEN="$"+"{";` +
    `var STORAGE_RE=/\\$\\{(?:(?:enc|json):)?storage:/;` +
    `var AUTH_HDRS={authorization:1,cookie:1,"proxy-authorization":1,auth:1,"x-api-key":1,"x-auth-token":1};` +
    `var LOOPBACK={localhost:1,"127.0.0.1":1,"[::1]":1,"::1":1,"10.0.2.2":1};` +
    `function hasDynAuthHdr(h){if(!h)return false;for(var k in h){if(!Object.prototype.hasOwnProperty.call(h,k))continue;if(AUTH_HDRS[k.trim().toLowerCase()]&&String(h[k]||"").indexOf(OPEN)>=0)return true;}return false;}` +
    `function writeStorage(key,val){try{if(key.indexOf("kv:")===0){localStorage.setItem("bakenative.kv."+key.slice(3),val);}else if(key.indexOf("secure:")!==0){localStorage.setItem(key,val);}}catch(e){}}` +
    `function extractDotPath(obj,path){var c=obj,parts=path.split(".");for(var i=0;i<parts.length;i++){if(c==null||typeof c!=="object"||!Object.prototype.hasOwnProperty.call(c,parts[i]))return "";c=c[parts[i]];}if(c==null||typeof c==="object")return "";return String(c);}` +
    `function hasDynOrigin(t){if(t.indexOf(OPEN)===0)return true;if(t.charAt(0)==="/")return false;var s=t.indexOf("://");if(s<0)return t.indexOf(OPEN)>=0;if(t.slice(0,s).indexOf(OPEN)>=0)return true;var a=t.slice(s+3);var e=a.search(/[/?#]/);return (e<0?a:a.slice(0,e)).indexOf(OPEN)>=0;}` +
    `function isInAuth(p){var s=p.indexOf("://");if(s<0)return p.charAt(0)!=="/";var a=p.slice(s+3);return a.search(/[/?#]/)<0;}` +
    `function isInPath(p){if(p.charAt(0)==="/")return p.indexOf("?")<0&&p.indexOf("#")<0;var s=p.indexOf("://");if(s<0)return false;var a=p.slice(s+3);return a.indexOf("/")>=0&&a.indexOf("?")<0&&a.indexOf("#")<0;}` +
    `function hasDotSeg(u){var q=u.search(/[?#]/);var p=q<0?u:u.slice(0,q);var s=p.indexOf("://");if(s>=0){var i=p.indexOf("/",s+3);if(i<0)return false;p=p.slice(i+1);}var parts=p.split("/");for(var k=0;k<parts.length;k++){if(parts[k]==="."||parts[k]==="..")return true;}return false;}` +
    `function interp(tpl,mode){` +
    `if(mode==="body"){if(tpl.indexOf("\\0")>=0)return null;}else if(/[\\r\\n\\0]/.test(tpl))return null;` +
    `var out="",rest=tpl,pathSlot=false;` +
    `while(true){var i=rest.indexOf(OPEN);if(i<0){out+=rest;if(pathSlot&&hasDotSeg(out))return null;return out;}out+=rest.slice(0,i);var a=rest.slice(i+2);var j=a.indexOf("}");if(j<0)return null;var tok=a.slice(0,j);` +
    `var enc="raw";if(tok.indexOf("enc:")===0){enc="enc";tok=tok.slice(4);}else if(tok.indexOf("json:")===0){enc="json";tok=tok.slice(5);}` +
    `var ci=tok.indexOf(":");if(ci<0)return null;var kind=tok.slice(0,ci);var r=tok.slice(ci+1);` +
    `var ei=r.indexOf("=");var key=ei<0?r:r.slice(0,ei);var def=ei<0?"":r.slice(ei+1);var v=readSlot(kind,key,def);` +
    `if(!v)return null;if(mode==="body"){if(v.indexOf("\\0")>=0)return null;}else if(/[\\r\\n\\0]/.test(v))return null;` +
    `if(mode==="url"&&out===""&&enc==="raw"){if(/[\\x00-\\x20\\x7f?#@]/.test(v))return null;out+=v.replace(/\\/+$/,"");}` +
    `else if(mode==="url"&&isInAuth(out)){if(enc==="json"||/[\\x00-\\x20\\x7f\\/\\\\?#@%]/.test(v))return null;out+=enc==="enc"?encodeURIComponent(v):v;}` +
    `else{var inP=mode==="url"&&isInPath(out);if(inP)pathSlot=true;` +
    `if(enc==="enc"){if(inP&&(v==="."||v===".."))return null;out+=encodeURIComponent(v);}` +
    `else if(enc==="json"){if(mode==="url")return null;out+=JSON.stringify(v).slice(1,-1);}` +
    `else{if(mode==="url"){if(/[\\x00-\\x20\\x7f]/.test(v))return null;if(inP&&(v==="."||v===".."||/[\\/\\\\?#%]/.test(v)||v.indexOf("..")>=0))return null;}out+=v;}}` +
    `rest=a.slice(j+1);}}` +
    `function canon(u,enforceHttps){try{var x=new URL(u,location.href);if(x.protocol!=="https:"&&x.protocol!=="http:")return null;if(x.username||x.password)return null;if(enforceHttps&&x.protocol==="http:"&&location.protocol==="https:"&&!LOOPBACK[x.hostname.toLowerCase()])return null;return x.href;}catch(e){return null;}}` +
    `function addHdr(o,k,v){if(k==null||v===undefined)return;var lk=String(k).trim().toLowerCase();if(!lk)return;var sv=String(v).trim();o[lk]=lk in o?o[lk]+", "+sv:sv;}` +
    `function normHdrs(h){var o=Object.create(null);if(!h)return o;` +
    `if(Array.isArray(h)){for(var i=0;i<h.length;i++){if(h[i]&&h[i].length>=2)addHdr(o,h[i][0],h[i][1]);}}` +
    `else if(typeof h.forEach==="function"&&typeof h.get==="function"){h.forEach(function(v,k){addHdr(o,k,v);});}` +
    `else if(typeof h==="object"){var ks=Object.keys(h);for(var i=0;i<ks.length;i++){if(h[ks[i]]!=null)addHdr(o,ks[i],h[ks[i]]);}}return o;}` +
    `function hdrsEq(a,b,refreshed){var ka=Object.keys(a),kb=Object.keys(b);var fa={},fb={};for(var i=0;i<ka.length;i++){if(!refreshed||!(ka[i] in refreshed))fa[ka[i]]=a[ka[i]];}for(var j=0;j<kb.length;j++){if(!refreshed||!(kb[j] in refreshed))fb[kb[j]]=b[kb[j]];}var fka=Object.keys(fa).sort(),fkb=Object.keys(fb).sort();if(fka.length!==fkb.length)return false;for(var k=0;k<fka.length;k++){if(fka[k]!==fkb[k]||fa[fka[k]]!==fb[fkb[k]])return false;}return true;}` +
    `function abortErr(sig){if(sig&&sig.reason!==undefined)return sig.reason;try{return new DOMException("The operation was aborted.","AbortError");}catch(e){var err=new Error("The operation was aborted.");err.name="AbortError";return err;}}` +
    `function resolveRefreshSpec(tr){if(!tr||typeof tr!=="object"||typeof tr.url!=="string"||hasDynOrigin(tr.url))return null;var rm=String(tr.method||"POST").toUpperCase();if(rm!=="GET"&&rm!=="POST")return null;if(Array.isArray(tr.require)){for(var r=0;r<tr.require.length;r++){var rp=String(tr.require[r]||"").split(":");if(rp.length<2||!readSlot(rp[0],rp.slice(1).join(":"),""))return null;}}var ru=interp(tr.url,"url");if(!ru)return null;var rcu=canon(ru,true);if(!rcu)return null;var rh=Object.create(null);if(tr.headers){for(var hk in tr.headers){if(!Object.prototype.hasOwnProperty.call(tr.headers,hk))continue;var hv=interp(tr.headers[hk],"header");if(!hv)return null;rh[hk.trim().toLowerCase()]=hv.trim();}}var rb=null;if(typeof tr.body==="string"&&tr.body.length>0){if(rm!=="POST")return null;rb=interp(tr.body,"body");if(rb===null||rb.length>65536)return null;}if(!Array.isArray(tr.mappings)||!tr.mappings.length)return null;return {m:rm,cu:rcu,hdrs:rh,body:rb,when:tr.when==="always"?"always":"on401",onFailure:tr.onFailure==="skip"?"skip":"useStoredHeaders",map:tr.mappings};}` +
    `var resolvedTr=resolveRefreshSpec(M.tokenRefresh);` +
    `function runRefresh(tr,sig){var rInit={method:tr.m,headers:tr.hdrs,signal:sig};if(tr.body!==null)rInit.body=tr.body;return orig(tr.cu,rInit).then(function(resp){if(!resp||!resp.ok)return null;return resp.json().then(function(data){if(!data||typeof data!=="object")return null;var out=Object.create(null);for(var i=0;i<tr.map.length;i++){var mp=tr.map[i];var val=extractDotPath(data,mp.jsonPath);if(!val)return null;var tpl=mp.valueTemplate||"{{value}}";out[String(mp.header).trim().toLowerCase()]=tpl.split("{{value}}").join(val).trim();if(mp.storageKey)writeStorage(mp.storageKey,val);}return out;});}).catch(function(){return null;});}` +
    `var store=[];var maxTtl=0;` +
    `for(var idx=0;idx<specs.length&&store.length<4;idx++){` +
    `var s=specs[idx];var m=String(s.method||"GET").toUpperCase();if(m!=="GET"&&m!=="HEAD"&&m!=="POST")continue;` +
    `if(m!=="POST"&&s.body)continue;` +
    `var creds=s.credentials==="include"||s.credentials==="omit"?s.credentials:"same-origin";` +
    `var dynOrigin=hasDynOrigin(s.url);` +
    `var usesSt=STORAGE_RE.test(s.url)||STORAGE_RE.test(JSON.stringify(s.headers||{}))||(typeof s.body==="string"&&STORAGE_RE.test(s.body))||(Array.isArray(s.require)&&s.require.some(function(rq){return String(rq).indexOf("storage:")===0;}));` +
    `if(dynOrigin&&(creds==="include"||usesSt||hasDynAuthHdr(s.headers)))continue;` +
    `var okReq=true;if(Array.isArray(s.require)){for(var r=0;r<s.require.length;r++){var rp=s.require[r].split(":");if(rp.length<2||!readSlot(rp[0],rp.slice(1).join(":"),"")){okReq=false;break;}}}if(!okReq)continue;` +
    `var u=interp(s.url,"url");if(!u)continue;var cu=canon(u,true);if(!cu)continue;` +
    `var hdrs=Object.create(null);var okH=true;if(s.headers){for(var hk in s.headers){if(!Object.prototype.hasOwnProperty.call(s.headers,hk))continue;var hv=interp(s.headers[hk],"header");if(!hv){okH=false;break;}hdrs[hk.trim().toLowerCase()]=hv.trim();}}if(!okH)continue;` +
    `var bodyVal=null;if(typeof s.body==="string"&&s.body.length>0){bodyVal=interp(s.body,"body");if(bodyVal===null||bodyVal.length>65536)continue;if(bodyVal==="")bodyVal=null;}` +
    `var ttl=Math.max(1000,Math.min(60000,Number(s.ttlMs)||15000));if(ttl>maxTtl)maxTtl=ttl;` +
    `var ac=typeof AbortController==="function"?new AbortController():null;` +
    `var entryTr=!dynOrigin?resolvedTr:null;` +
    `var entry={m:m,cu:cu,creds:creds,hdrs:hdrs,refreshed:null,body:bodyVal,exp:Date.now()+ttl,ac:ac,p:null};` +
    `(function(en,tr){` +
    `function fire(hObj){var initObj={method:en.m,headers:hObj,credentials:en.creds,signal:en.ac?en.ac.signal:undefined};if(en.body!==null)initObj.body=en.body;return orig(en.cu,initObj);}` +
    `if(tr&&tr.when==="always"){en.p=runRefresh(tr,en.ac?en.ac.signal:undefined).then(function(mapped){if(mapped){en.refreshed=mapped;var merged=Object.assign(Object.create(null),en.hdrs,mapped);return fire(merged);}if(tr.onFailure==="skip")return null;return fire(en.hdrs);});}` +
    `else if(tr&&tr.when==="on401"){en.p=fire(en.hdrs).then(function(resp){if(resp&&resp.status===401){return runRefresh(tr,en.ac?en.ac.signal:undefined).then(function(mapped){if(!mapped)return resp;en.refreshed=mapped;var merged=Object.assign(Object.create(null),en.hdrs,mapped);return fire(merged);});}return resp;});}` +
    `else{en.p=fire(en.hdrs);}` +
    `en.p.catch(function(){});` +
    `})(entry,entryTr);` +
    `store.push(entry);}` +
    `if(!store.length)return;` +
    `var sweepTimer=typeof setTimeout==="function"?setTimeout(function(){var now=Date.now();for(var i=store.length-1;i>=0;i--){if(store[i].exp<=now){try{if(store[i].ac)store[i].ac.abort();}catch(e){}store.splice(i,1);}}},maxTtl+250):null;` +
    `globalThis.fetch=function(input,init){` +
    `init=init||{};var isReq=input&&typeof input==="object"&&typeof input.url==="string"&&!(input instanceof URL);` +
    `var sig=init.signal!==undefined?init.signal:isReq?input.signal:undefined;` +
    `if(sig&&sig.aborted)return Promise.reject(abortErr(sig));` +
    `var u=isReq?input.url:input instanceof URL?input.href:String(input);` +
    `var m=String(init.method!==undefined?init.method:isReq?input.method:"GET").toUpperCase();` +
    `var creds=init.credentials!==undefined?init.credentials:isReq?input.credentials:"same-origin";` +
    `if(creds!=="include"&&creds!=="omit")creds="same-origin";` +
    `var cu=canon(u,false);var h=normHdrs(init.headers!==undefined?init.headers:isReq?input.headers:undefined);` +
    `var rawB=init.body!==undefined?init.body:undefined;var reqBody=null;var claimable=true;` +
    `if(rawB!=null){if(typeof rawB==="string"){reqBody=rawB||null;if(!("content-type" in h))h["content-type"]="text/plain;charset=UTF-8";}` +
    `else if(typeof URLSearchParams==="function"&&rawB instanceof URLSearchParams){reqBody=rawB.toString()||null;if(!("content-type" in h))h["content-type"]="application/x-www-form-urlencoded;charset=UTF-8";}` +
    `else{claimable=false;}}` +
    `else if(isReq&&m==="POST"){claimable=false;}` +
    `if(!claimable)return orig(input,init);` +
    `var now=Date.now();` +
    `for(var i=0;i<store.length;i++){var e=store[i];if(e.exp<now){try{if(e.ac)e.ac.abort();}catch(ex){}store.splice(i,1);i--;continue;}` +
    `if(e.m===m&&e.cu===cu&&e.creds===creds&&e.body===reqBody&&hdrsEq(e.hdrs,h,e.refreshed)){` +
    `store.splice(i,1);if(!store.length&&sweepTimer!=null&&typeof clearTimeout==="function")clearTimeout(sweepTimer);` +
    `return new Promise(function(res,rej){var done=false;function onAb(){if(done)return;done=true;try{if(e.ac)e.ac.abort();}catch(ex){}rej(abortErr(sig));}` +
    `if(sig&&typeof sig.addEventListener==="function")sig.addEventListener("abort",onAb,{once:true});` +
    `e.p.then(function(r){if(done)return;if(sig&&typeof sig.removeEventListener==="function")sig.removeEventListener("abort",onAb);done=true;` +
    `if(r&&r.ok){var st=(globalThis.__bakePrefetchStats=globalThis.__bakePrefetchStats||{claimed:0});st.claimed=(Number(st.claimed)||0)+1;res(r);}` +
    `else{orig(input,init).then(res,rej);}},function(){if(done)return;if(sig&&typeof sig.removeEventListener==="function")sig.removeEventListener("abort",onAb);done=true;orig(input,init).then(res,rej);});});}}` +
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
  if (opts.checkOnly || opts.prefetch === false || opts.unbaked || !webOutputHasFetch(outDir)) {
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
      ...(opts.prefetchTokenRefresh ? { tokenRefresh: opts.prefetchTokenRefresh } : {}),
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
        if (res.warnings.length > 0) warnings.push(...res.warnings);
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
      } else {
        if (res.warnings.length > 0) warnings.push(...res.warnings);
        if (res.specs.length > 0) manifest.single = res.specs;
      }
    }

    const scriptTag = buildWebPrefetchHeadScript(manifest);
    if (scriptTag) {
      const html = readFileSync(indexHtmlPath, 'utf8');
      const injected = html.includes('</head>')
        ? html.replace('</head>', () => `${scriptTag}</head>`)
        : `${scriptTag}${html}`;
      writeFileSync(indexHtmlPath, injected, 'utf8');
    }
  } catch (e: any) {
    warnings.push(`web prefetch probe skipped: ${String(e?.message || e).split('\n')[0]}`);
  }
  return { warnings };
}
