// sheets.mjs <folder>: stylesheets of 10,000 rules of four kinds.
import fs from 'node:fs'; const D = process.argv[2], N = 10000, j = f => Array.from({ length: N }, (_, i) => f(i)).join('\n');
fs.writeFileSync(D + '/plain.css', j(i => `.c${i}{color:#123;padding:${i % 9}px}`));
fs.writeFileSync(D + '/mixed.css', j(i => [`.c${i}{color:#123;padding:${i % 9}px}`, `.c${i}:hover{background:#456}`, `.a${i % 97} .c${i}{margin:2px}`, `.c${i}{opacity:.${i % 9 + 1}}`, `.c${i}{--v${i}:1px;width:var(--v${i})}`, `.g${i}:hover .c${i}{opacity:.5}`, `.c${i}{display:flex;position:relative}`, `.c${i}:active{transform:scale(.9)}`][i % 8]));
fs.writeFileSync(D + '/hover.css', j(i => `.c${i}:hover{opacity:.5}`));
fs.writeFileSync(D + '/layers.css', j(i => `.c${i}{opacity:.5;display:flex}`));
fs.writeFileSync(D + '/vars.css', j(i => i % 2 ? `.c${i}:hover{--v:${i}}` : `.c${i}{opacity:var(--v)}`));
