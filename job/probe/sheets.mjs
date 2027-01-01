// sheets.mjs <folder>: stylesheets of 100, 1,000 and 10,000 rules of five kinds.
import fs from 'node:fs'; const D = process.argv[2];
for (const N of [100, 1000, 10000]) { const w = (k, f) => fs.writeFileSync(`${D}/${k}-${N}.css`, Array.from({ length: N }, (_, i) => f(i)).join('\n'));
w('plain', i => `.c${i}{color:#123;padding:${i % 9}px}`);
w('mixed', i => [`.c${i}{color:#123;padding:${i % 9}px}`, `.c${i}:hover{background:#456}`, `.a${i % 97} .c${i}{margin:2px}`, `.c${i}{opacity:.${i % 9 + 1}}`, `.c${i}{--v${i}:1px;width:var(--v${i})}`, `.g${i}:hover .c${i}{opacity:.5}`, `.c${i}{display:flex;position:relative}`, `.c${i}:active{transform:scale(.9)}`][i % 8]);
w('hover', i => `.c${i}:hover{opacity:.5}`);
w('layers', i => `.c${i}{opacity:.5;display:flex}`);
w('vars', i => i % 2 ? `.c${i}:hover{--v:${i}}` : `.c${i}{opacity:var(--v)}`); }
