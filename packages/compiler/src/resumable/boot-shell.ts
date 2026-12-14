// QRL boot shell generation for single-screen and multi-screen resumable bundles.
import { chunkManifest } from './chunk-manifest.ts';
import type { ResumableQrlPlan } from './extract.ts';

export interface MultiScreenQrlBundle {
  bootJs: string;
  extraChunks: { logicalId: string; jsRel: string; hbcRel: string; code: string }[];
  handlerCount: number;
}

/**
 * Generates the ultra-lightweight Qwik-style 0-hydration boot shell (`app.js` -> `app.hbc` ~2.5 KiB)
 * with single-eval per-screen QRL dispatch, logical-to-hashed chunk manifest, and automatic escalation to `app-main`.
 */
export function buildResumableQrlBootShell(
  lazyChunkRuntime: string,
  plan: ResumableQrlPlan,
  chunkMap: Record<string, string>,
  mainLogicalId = 'app-main',
  wakeAfterFrame = true,
): string {
  return qrlBootShell(
    lazyChunkRuntime,
    chunkMap,
    mainLogicalId,
    wakeAfterFrame,
    `var id=${JSON.stringify(plan.chunk.logicalId)};`,
  );
}

function qrlBootShell(
  lazyChunkRuntime: string,
  chunkMap: Record<string, string>,
  mainLogicalId: string,
  wakeAfterFrame: boolean,
  resolveScreen: string,
): string {
  // Right after the baked frame: the next timer turn, cancelled by an earlier input. Not 0 ms: hosts
  // drain zero-delay timers with the boot script's own work (scheduler flushes) before the first commit.
  const idleDecl = wakeAfterFrame ? ',it=0' : '';
  const idleClear = wakeAfterFrame ? 'if(it){if(typeof clearTimeout==="function")clearTimeout(it);it=0;}' : '';
  const idleSchedule = wakeAfterFrame ? 'it=typeof setTimeout==="function"?setTimeout(wake,1):0;' : '';
  return (
    lazyChunkRuntime +
    chunkManifest(chunkMap) +
    `(function(){` +
    `var g=globalThis,b=g.__bn,ph=g.__bnHostEvent,awake=false,qm=null${idleDecl};` +
    resolveScreen +
    `function wake(){if(awake)return;awake=true;${idleClear}g.__bnHostEvent=ph;if(qm)g.__bnResumableState=qm.st;__bnChunk.r(${JSON.stringify(mainLogicalId)});}` +
    `g.__bnWake=wake;` +
    `g.__bnQ={` +
    `s:function(i,v){var nv=typeof v==="function"?v(qm.st[i]):v;if(Object.is(nv,qm.st[i]))return;qm.st[i]=nv;var list=qm.upd[i];if(list){for(var j=0;j<list.length;j++)list[j](qm.st);b.commit();}else{wake();}}` +
    `};` +
    `if(g.__bakeBaking||!b||typeof b.hasBakedTree!=="function"||!b.hasBakedTree()){wake();return;}` +
    `var sd=function(k,t,p,e){` +
    `if(t==="resize"||t==="visualviewport")return 0;` +
    `if(id&&!awake&&t==="press"&&typeof b.bakedNodeIndex==="function"){` +
    `var idx=b.bakedNodeIndex(k);if(idx>=0){` +
    `if(!qm){qm=__bnChunk.r(id);__bnQ.st=qm.st;}` +
    `var fn=qm.h[idx];` +
    `if(typeof fn==="function"){fn(p,e);return 1;}}` +
    `}` +
    `wake();` +
    `return typeof g.__bnDispatch==="function"&&g.__bnDispatch!==sd?g.__bnDispatch(k,t,p,e):0;` +
    `};` +
    `var sh=function(n,p){` +
    `if(n==="__bakeVisibility"||n==="__bakeVisualViewport")return;` +
    `wake();` +
    `if(typeof g.__bnHostEvent==="function")return g.__bnHostEvent(n,p);` +
    `};` +
    `g.__bnDispatch=sd;` +
    `g.__bnHostEvent=sh;` +
    idleSchedule +
    `})();\n//# sourceURL=app.js\n`
  );
}

/**
 * Builds a multi-screen boot shell with one compact lookup entry per baked route,
 * where each extractable route screen stores ONE consolidated QRL chunk
 * (`chunks/qrl-screen-<slug>-<hash8>.hbc`, ~1 KiB) containing its state, DOM updaters, and
 * extracted event handlers.
 */
export function buildMultiScreenResumableQrlBundle(
  lazyChunkRuntime: string,
  screenPlans: Map<string, ResumableQrlPlan>,
  defaultScreen: string,
  chunkMap: Record<string, string>,
  mainLogicalId = 'app-main',
  wakeAfterFrame = true,
): MultiScreenQrlBundle {
  const extraChunks: { logicalId: string; jsRel: string; hbcRel: string; code: string }[] = [];
  const screenQrlMap: Record<string, string> = {};
  let handlerCount = 0;

  const sortedScreens = [...screenPlans.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [routePath, plan] of sortedScreens) {
    const qc = plan.chunk;
    // Encode the route once. Only the selected QRL needs a logical-to-physical entry.
    screenQrlMap[routePath] = qc.hbcRel.slice('chunks/qrl-screen-'.length, -'.hbc'.length);
    extraChunks.push({ logicalId: qc.logicalId, jsRel: qc.jsRel, hbcRel: qc.hbcRel, code: qc.code });
    handlerCount += plan.handlers.length;
  }

  // The host selects the baked screen before the boot script runs. Each value is <slug>-<hash8>.
  const resolveScreen =
    `var scr=g.__bnScreen||${JSON.stringify(defaultScreen)};` +
    `var file=${JSON.stringify(screenQrlMap)}[scr];if(typeof file==="string"){` +
    `var id="qrl-screen-"+file.slice(0,-9);` +
    `__bnChunk.m[id]=file.slice(-8);}`;
  const bootJs = qrlBootShell(lazyChunkRuntime, chunkMap, mainLogicalId, wakeAfterFrame, resolveScreen);
  return { bootJs, extraChunks, handlerCount };
}
