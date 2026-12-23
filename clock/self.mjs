import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url'; import { readFileSync } from 'node:fs';
const P='CHECKOUT/';const { parseAst, build } = await import(pathToFileURL(createRequire(P+'package.json').resolve('vite')).href);
const { globalIssues } = await import(pathToFileURL(P+'packages/compiler/dist/index.js').href);
const umd=(tail)=>`(function (global, factory) {
  typeof exports === 'object' && typeof module !== 'undefined' ? module.exports = factory() :
  typeof define === 'function' && define.amd ? define(factory) :
  ${tail};
})(this, (function () { 'use strict'; return { a: 1 }; }));`;
const S={
 'Rollup 3+/dayjs (globalThis, else self)':umd("(global = typeof globalThis !== 'undefined' ? globalThis : global || self, global.X = factory())"),
 'Rollup 2 (global || self)':umd("(global = global || self, global.X = factory())"),
 'webpack umd, target web ( })(self, … )':"(function webpackUniversalModuleDefinition(root, factory) { if (typeof exports === 'object' && typeof module === 'object') module.exports = factory(); else if (typeof define === 'function' && define.amd) define([], factory); else root['X'] = factory(); })(self, () => ({ a: 1 }));",
 'webpack umd, typeof self ? self : this':"(function (root, factory) { if (typeof exports === 'object' && typeof module === 'object') module.exports = factory(); else root['X'] = factory(); })(typeof self !== 'undefined' ? self : this, () => ({ a: 1 }));",
 'webpack runtime global':"var g = (function () { if (typeof globalThis === 'object') return globalThis; try { return this || new Function('return this')(); } catch (e) { if (typeof window === 'object') return window; } })(); module.exports = g;",
 'webpack chunk list (self.webpackChunk)':"(self.webpackChunkx = self.webpackChunkx || []).push([[1], {}]); module.exports = 1;",
 'esbuild iife':"var X = (() => { var a = 1; return { a }; })(); module.exports = X;",
 'TypeScript umd':"(function (factory) { if (typeof module === 'object' && typeof module.exports === 'object') { var v = factory(require, exports); if (v !== undefined) module.exports = v; } else if (typeof define === 'function' && define.amd) { define(['require', 'exports'], factory); } })(function (require, exports) { exports.a = 1; });",
 'lodash root':"var freeSelf = typeof self == 'object' && self && self.Object === Object && self; var root = freeSelf || Function('return this')(); module.exports = root;",
 'core-js global':"var check = function (it) { return it && it.Math === Math && it; }; module.exports = check(typeof globalThis == 'object' && globalThis) || check(typeof window == 'object' && window) || check(typeof self == 'object' && self);",
 'globalThis tested by if / else':"var r; if (typeof globalThis !== 'undefined') r = globalThis; else if (typeof window !== 'undefined') r = window; else r = self; module.exports = r;",
 'typeof self only':"module.exports = typeof self;",
 'real use: self.name':"module.exports = self.name;",
 'real use: globalThis tested the wrong way':"module.exports = typeof globalThis !== 'undefined' ? self : 1;",
 'real use: after a test of something else':"module.exports = typeof window !== 'undefined' ? 1 : self;",
};
for (const [n,code] of Object.entries(S)) {
  const r = await build({ configFile:false, logLevel:'silent', plugins:[{name:'m',resolveId:i=>i==='main'||i==='\0x.cjs'||i==='x'?(i==='x'?'\0x.cjs':i):null,load:i=>i==='main'?"import x from 'x'; console.log(x)":i==='\0x.cjs'?code:null}], build:{write:false,minify:false,rollupOptions:{input:'main'}} }).catch(e=>({err:e.message}));
  const c = r.err?null:r.output[0].code;
  let run='?'; if(c){ // does it work in an engine without self and window?
    const { runInNewContext } = await import('node:vm'); try { runInNewContext(c.replace(/^export .*$/m,''),{console:{log(){}}}); run='runs'; } catch(e){ run='fails: '+e.message; } }
  const ids = c?globalIssues(parseAst(c)).map(e=>e.id):['build: '+r.err.slice(0,80)];
  console.log(`${n} | ${ids.length?'refused '+[...new Set(ids)].join(', '):'passes'} | ${run}`);
}
