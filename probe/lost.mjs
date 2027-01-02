// node lost.mjs <case filter>: all lines of check / build / dev --once, text and json, for three trees
import { spawn } from 'node:child_process'; import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'; import { dirname, join } from 'node:path';
const RB = process.env.RB ?? '/w1744', only = process.argv[2] ? new RegExp(process.argv[2]) : /./, O = (b, pre = '') => `${pre}export function App() @{\n  ${b}\n}\n`, R = "import { useRef } from 'octane';\n";
const C = {
  tags: { 'src/App.tsrx': O('<view><div /><div /></view>') },
  refs3: { 'src/App.tsrx': `${R}export function App() @{\n  const box = useRef(null);\n  <view ref={box} onClick={() => { box.current?.scrollTo(0); box.current?.closest('a'); box.current?.focus(); }} />\n}\n` },
  refsTag: { 'src/App.tsrx': `${R}export function App() @{\n  const box = useRef(null);\n  <view ref={box} onClick={() => { box.current?.scrollTo(0); box.current?.closest('a'); }}><div /></view>\n}\n` },
  syntax: { 'src/App.tsrx': O('<view>') },
  tagSecondSyntax: { 'src/App.tsrx': "import { Second } from './Second.tsrx';\n" + O('<view><div /><Second /></view>'), 'src/Second.tsrx': 'export function Second() @{\n  <view>\n}\n' },
  secondFirst: { 'src/App.tsrx': "import { Second } from './Second.tsrx';\n" + O('<view><Second /><div /></view>'), 'src/Second.tsrx': 'export function Second() @{\n  <view><iframe /></view>\n}\n' },
  gone: { 'src/App.tsrx': "import { Second } from './gone.tsrx';\n" + O('<view><div /></view>') },
  sameName: { 'src/App.tsrx': "import { Second } from './x/App.tsrx';\n" + O('<view><div /><Second /></view>'), 'src/x/App.tsrx': 'export function Second() @{\n  <view>\n}\n' },
  compileErr: { 'src/App.tsrx': O('<view>{await 1}</view>') },
  compileErr2: { 'src/App.tsrx': O('<view><text>{x}</text></view>\n  <view />\n  const x = 1;') },
  compileTag: { 'src/App.tsrx': O('<view><div /><div /><text>{await 1}</text></view>') },
  compileStyle: { 'src/App.tsrx': O('<><view class="a" /><style>.a { color: red }</style><style>.b { color: </style></>') },
  styleTwo: { 'src/App.tsrx': O('<><view class="a" /><style>.a { float: left }</style><div /></>') },
  inlineTag: { 'src/App.tsrx': O("<view style={{ float: 'left' }}><div /></view>") },
  inlineOnly: { 'src/App.tsrx': O("<view style={{ float: 'left' }} />") },
  propTag: { 'src/App.tsrx': "import { View } from '@bake-native/octane';\n" + O('<View src="a"><div /></View>') },
  samePlace: { 'src/App.tsrx': O('<view><div style={{ float: \'left\' }} /></view>') },
  twoLines: { 'src/App.tsrx': O('<view>\n  <div />\n  <div /></view>') },
  dupExport: { 'src/App.tsrx': O('<view><div /></view>') + 'export function App() @{\n  <view />\n}\n' },
  forKey: { 'src/App.tsrx': O('@for (const a of [1]) { <view>{a}</view><div /> }') },
  zWebVariant: { 'src/App.tsrx': O('<view><div /></view>'), 'src/App.web.tsrx': "import { Second } from './x/App.tsrx';\n" + O('<view><Second /></view>'), 'src/x/App.tsrx': 'export function Second() @{\n  <view>\n}\n' },
  zPublic: { 'src/App.tsrx': O('<view><div /></view>'), 'public/index.html': 'a' },
  swiftui: { 'src/App.tsrx': O('<swiftui-host />') },
  styleSyntax: { 'src/App.tsrx': O('<><view class="a" /><style>.a { color: red</style></>') },
  styleSyntaxTag: { 'src/App.tsrx': O('<><view class="a" /><div /><style>.a { color: red</style></>') },
  noExport: { 'src/App.tsrx': 'const a = 1;\n' },
  emptyFile: { 'src/App.tsrx': '' },
  dupImport: { 'src/App.tsrx': "import { useRef } from 'octane';\nimport { useRef } from 'octane';\n" + O('<view />') },
  badTs: { 'src/App.tsrx': 'const a: = 1;\n' + O('<view />') },
  dupAttr: { 'src/App.tsrx': O('<view id="a" id="b" />') },
  crlf: { 'src/App.tsrx': O('<view>\n  <div /></view>').replaceAll('\n', '\r\n') },
  uni: { 'src/App.tsrx': O('<view><text>가😀</text><div /></view>') },
  uniSyntax: { 'src/App.tsrx': O('<view><text>가😀</text>{await 1}</view>') },
  twoCompile: { 'src/App.tsrx': O('<view>{await 1}{await 2}</view>') },
  react: { 'src/App.tsx': 'export function App() {\n  return <view><div /><div /></view>;\n}\n' },
};
const run = (tree, root, a) => new Promise((ok) => { let o = ''; const p = spawn(process.execPath, [`${RB}/${tree}/packages/cli/dist/bake.js`, ...a, '--root', root], { timeout: 90000 }); p.stdout.on('data', (d) => (o += d)); p.stderr.on('data', (d) => (o += d)); p.on('close', (c) => ok({ c, o: o.replaceAll(root, '$R').replace(/\x1b\[[0-9;]*m/g, '') })); });
const Q = []; for (const k of Object.keys(C).filter((k) => only.test(k))) for (const a of [['check', '-t', 'web'], ['check', '-t', 'web,ios'], ['dev', '-t', 'web', '--once', '--port', '0'], ...(process.env.NATIVE ? [['dev', '-t', 'web,mac', '--once', '--port', '0'], ['dev', '-t', 'mac', '--once', '--port', '0']] : [])]) Q.push([k, a]);
const out = {}; await Promise.all([0, 1, 2, 3].map(async (w) => { while (Q.length) { const [k, a] = Q.shift(), got = []; for (const t of (process.env.TREES ?? 'parent,old,b3,head').split(',')) { const root = `${RB}/apps/lost-${process.pid}-${w}`; rmSync(root, { recursive: true, force: true }); for (const [f, x] of Object.entries(C[k])) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), x); } symlinkSync(`${RB}/${t}/node_modules`, join(root, 'node_modules')); const r = await run(t, root, a); got.push(`  ${t} exit ${r.c}\n` + r.o.split('\n').filter((l) => /error/i.test(l) && !/summary:|strict AOT/.test(l)).map((l) => '    ' + l.trim().slice(0, 125)).join('\n')); } out[`${k} | ${a.slice(0, 3).join(' ')}`] = got.join('\n');console.log(`## ${k} | ${a.slice(0, 3).join(" ")}\n${got.join("\n")}`); } }));
