// hand.mjs <out>: the smallest page of each cause, in the format of gen.mjs
import fs from 'node:fs'; import { execSync } from 'node:child_process';
const D = process.argv[2]; fs.mkdirSync(D + '/x', { recursive: true }); execSync(`node ${import.meta.dirname}/job/probe/gen.mjs 1 1 ${D}/x/b.json`); const { base } = JSON.parse(fs.readFileSync(D + '/x/b.json'));
const box = 'width:100px;height:60px', later = 'width:100px;height:60px;margin-top:-50px'; let id = 0; const pages = [], names = [];
const P = (name, nodes, steps = []) => { names.push(name); pages.push({ id: id++, zs: false, css: nodes.map((n, i) => `.n${i}{${n[2]}}`).join(''), nodes: nodes.map(([p, c, , b = 1, s = ''], i) => ({ p, c: `n ${c} n${i}`.replace('  ', ' '), s, b })), steps: [...steps, { k: 'calm' }] }); };
P('Z1 negative z-index on a static translucent block child of a wrapper with a background', [[-1, '', 'width:140px'], [0, 'p9 zm', box]]);
P('Z2 z-index 2 on a static translucent block child, later sibling relative z-index 1', [[-1, '', 'width:140px', 0], [0, 'p9 z2', box], [-1, 'rel z1', later]]);
P('Z3 as Z1 without z-index', [[-1, '', 'width:140px'], [0, 'p9', box]]);
P('F flex item with z-index, then a transformed item, in one flex wrapper', [[-1, 'f', 'width:140px', 0], [0, 'z2', box], [0, 'tr', later]]);
P('S two wrappers with a translucent box, the later has a hovered look', [[-1, '', 'width:140px', 0], [0, 'p9', box], [-1, 'ho', later], [2, 'p9', box]]);
P('S2 the same with a transition', [[-1, '', 'width:140px', 0], [0, 'p9', box], [-1, 't', later], [2, 'p9', box]]);
P('C the later wrapper clips', [[-1, '', 'width:140px', 0], [0, 'p9', box], [-1, 'hid', later], [2, 'p9', box]]);
P('D1 no wrapper: a box at opacity .98 gets direct opacity 1, then a later sibling', [[-1, 'p9', box], [-1, '', later]], [{ k: 'dop', n: 0, v: 1 }]);
P('D2 in a wrapper', [[-1, '', 'width:140px', 0], [0, 'p9', box], [-1, '', later]], [{ k: 'dop', n: 1, v: 1 }]);
P('D3 the later sibling gets a direct transform', [[-1, '', 'width:140px', 0], [0, 'p9', box], [-1, '', later]], [{ k: 'dtr', n: 2, v: 3 }]);
P('P no wrapper: a hovered look ends the layer', [[-1, 'p9 hu', box], [-1, '', later]], [{ k: 'hover', n: 0 }, { k: 'hover', n: -1 }]);
fs.writeFileSync(D + '/hand.json', JSON.stringify({ base, names, pages }));
