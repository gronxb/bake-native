// Next version of rgen.mjs: about 60 of 100 apps have no error. React apps from a seed: folders with names near the ones the check leaves out, native views, barrels, lazy parts, linked packages, ids with a query, two files that differ in case
export function app(seed, twins) {
  let x = Math.imul(seed + 1, 2654435761) >>> 0 || 1; const rnd = () => ((x ^= x << 13), (x >>>= 0), (x ^= x >>> 17), (x ^= x << 5), (x >>>= 0), x / 2 ** 32); for (let i = 0; i < 5; i++) rnd();
  const int = (n) => Math.floor(rnd() * n), pick = (a) => a[int(a.length)], chance = (p) => rnd() < p;
  let view = chance(0.45) ? (chance(0.5) ? 'web' : 'native') : null; const n = 2 + int(5), linked = chance(0.35), good = chance(0.62);
  // An app without errors: no component that only native targets have; with a view it is built for the web only, as the view has no Swift or Kotlin side here.
  if (good && view) view = 'web';
  const DIRS = ['src', 'src', 'src/ui', 'src/react', 'src/react-dom', 'src/node_modules-react', 'lib/@bake-native/react/src', 'lib/@bake-native/react/src/ui', 'lib/scheduler', ...(linked ? ['packages/linked/src', 'packages/linked/src/ui'] : [])];
  const OK = ['<Text>fine</Text>', '<view className="a"><text>x</text></view>', '<View style={{ top: 1 }} />', '<Pressable><Text>Go</Text></Pressable>', '<Switch />', '<TextInput />'];
  const BAD = ["{createElement('view', null)}", '<View wrongProp="x" />', '<typo />', '<div><text>가😀</text></div>', "{createElement('typo', null)}", '<Text\n        wrongProp="1"\n      >a</Text>', '<view {...props} />', '<View style={{ float: "left" }} />', '<Image source={3.5} />', '<iframe />', '<view onFoo={() => {}} />', '<table><tr /></table>', '<Pressable accessibilityState={{ bogus: true }} />'];
  const CLIPOK = ['<Clip source="a.mp4" />', '<Clip source="a.mp4" muted />', '<Clip source="a.mp4" contentFit="cover" />'], CLIPBAD = ['<Clip source={4} />', '<Clip source="a.mp4" wrongProp={1} />', '<Clip source="a.mp4" contentFit="nope" />', '<Clip source="a.mp4" muted="yes" />'];
  const comps = Array.from({ length: n }, (_, i) => ({ name: 'C' + i, dir: i ? pick(DIRS) : 'src', file: i ? pick(['C' + i, 'Part' + i, 'primitives' + i]) : 'App', ext: i ? pick(['tsx', 'tsx', 'jsx']) : 'tsx' }));
  if (twins && n > 2 && comps[1].name && chance(0.5)) Object.assign(comps[2], { dir: comps[1].dir, file: comps[1].file === comps[1].file.toLowerCase() ? comps[1].file[0].toUpperCase() + comps[1].file.slice(1) : comps[1].file.toLowerCase(), ext: comps[1].ext });
  const files = {}, rel = (from, to) => { const a = from.split('/'), b = to.split('/'); while (a.length && a[0] === b[0]) a.shift(), b.shift(); return (a.length ? '../'.repeat(a.length) : './') + b.join('/'); };
  const kids = comps.map(() => []); for (let i = 1; i < n; i++) { kids[int(i)].push([i, chance(0.35)]); if (chance(0.3)) { const p = int(i); if (!kids[p].some(([k]) => k === i)) kids[p].push([i, chance(0.3)]); } }
  const barrel = view && chance(0.5); if (barrel) files['src/barrel.ts'] = "export { Clip } from '../native/views/generated/Clip.js';\nexport * from './more.ts';\n", files['src/more.ts'] = 'export const more = 1;\n';
  comps.forEach((c, i) => {
    const el = Array.from({ length: 1 + int(4) }, () => pick(good || chance(0.6) ? OK : BAD)); let clip = false; if (view && (chance(0.5) || i === 0)) { clip = true; el.push(pick(good || chance(0.6) ? CLIPOK : CLIPBAD)); }
    const imp = ["import { createElement, lazy, Suspense } from 'react';", "import { Image, Pressable, Switch, Text, TextInput, View } from '@bake-native/react';", 'void [createElement, lazy, Suspense, Image, Pressable, Switch, Text, TextInput, View];']; if (i === 0) imp.unshift("import './styles.css';");
    if (clip) imp.push(barrel && chance(0.6) ? `import { Clip } from '${rel(c.dir, 'src/barrel.ts')}';` : `import { Clip } from '${rel(c.dir, 'native/views/generated/Clip.js')}';`);
    for (const [k, l] of kids[i]) { const d = comps[k], inLinked = d.dir.startsWith('packages/linked'), spec = inLinked && !c.dir.startsWith('packages/linked') ? '@w/linked/' + d.dir.slice(16) + `/${d.file}.${d.ext}` : rel(c.dir, `${d.dir}/${d.file}.${d.ext}`), q = chance(0.12) ? '?v=' + int(9) : ''; if (l) imp.push(`const ${d.name} = lazy(() => import('${spec}${q}'));`), el.push(`<Suspense fallback={null}><${d.name} /></Suspense>`); else imp.push(`import { ${d.name} } from '${spec}${q}';`), el.push(`<${d.name} />`); }
    const body = `export function ${i ? c.name : 'App'}(${chance(0.5) || el.some((e) => e.includes('...props')) ? 'props = {}' : ''}) {\n  return (\n    <view>\n      ${el.join('\n      ')}\n    </view>\n  );\n}\n${i ? `export default ${c.name};\n` : ''}`;
    files[`${c.dir}/${c.file}.${c.ext}`] = [...imp.filter((l) => l.startsWith('import')), ...imp.filter((l) => !l.startsWith('import')), body].join('\n'); });
  files['src/styles.css'] = '.a { color: red }\n'; if (linked) files['packages/linked/package.json'] = '{"name":"@w/linked","version":"1.0.0","type":"module"}';
  return { name: 'n' + seed, files, view, linked, good, webOnly: good && !!view };
}
