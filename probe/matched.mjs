// matched.mjs <playwright-core> <pages.jsonl> <out>: which of the rules .l0 to .l3 apply to which element in Chromium: "seed item rule"
import { readFileSync, writeFileSync } from 'node:fs';
const [pw, pages, out] = process.argv.slice(2), { chromium } = await import(`file://${pw}/index.mjs`), b = await chromium.launch({ args: ['--no-sandbox'] }), all = [];
const p = await b.newPage();
for (const line of readFileSync(pages, 'utf8').split('\n').filter(Boolean)) { const { seed, page } = JSON.parse(line); await p.setViewportSize({ width: page.w, height: page.h });
  const css = page.css.map((c) => c.replace(/font-family: (Thin|Mono|Own)(, Mono)?/g, 'font-family: "Liberation Mono", "Courier New"').replace(/(@container \([^)]*\) \{ \.l(\d) \{)/g, '$1 --m$2: 1;'));
  const marks = [0, 1, 2, 3].map((k) => `@property --m${k} { syntax: "*"; inherits: false; }`).join(' ');
  await p.setContent(`<!doctype html><meta charset=utf-8><style>${marks}</style><style>body{margin:0 8px;font:16px/1.2 "Liberation Mono","Courier New"}div{display:flex;flex-direction:column;box-sizing:border-box}span{display:inline}div>span,body>span{display:block}</style>${css.map((c) => `<style>${c}</style>`).join('')}<body>${page.html}</body>`);
  const on = await p.evaluate(() => [...document.querySelectorAll('[id^=n]')].flatMap((e) => [0, 1, 2, 3].filter((k) => getComputedStyle(e).getPropertyValue(`--m${k}`).trim() === '1').map((k) => `${e.id.slice(1)} ${k}`)));
  all.push(`${seed} seen 0`, ...on.map((x) => `${seed} ${x}`)); }
await b.close(); writeFileSync(out, all.join('\n') + '\n'); console.log(all.length, 'rules that apply');
