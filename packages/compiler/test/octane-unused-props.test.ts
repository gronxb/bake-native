import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { UI_SCOPE, markupIssues, parseSync, uiIssues } from '../src/index.ts';

const issues = (prop: string, name = 'Switch') => {
  const code = `
    const Unit = defineUniversalComponent('native', function ${name}(p) { return p; });
    function App() { render('native', Unit, props([['set', 'value', true], ['set', '${prop}', color]])); }
  `;
  return markupIssues(parseSync('bundle.ts', code).program, 'ios', { code }).issues;
};

it('a color prop on an Octane Switch is refused with what to do', () => {
  for (const prop of ['trackColor', 'thumbColor', 'ios_backgroundColor']) {
    const found = issues(prop);
    expect(found.map((i) => [i.id, i.subject])).toEqual([['prop-unused', prop]]);
    expect(found[0].message).toContain(`each platform draws the switch in its own colors. Instead: remove ${prop}`);
  }
  expect(issues('disabled')).toEqual([]);
});

it('hidesWhenStopped on an Octane ActivityIndicator is refused with what to do', () => {
  const [found, ...more] = issues('hidesWhenStopped', 'ActivityIndicator');
  expect(more).toEqual([]);
  expect(found.id).toBe('prop-unused');
  expect(found.message).toContain('a stopped indicator renders nothing. Instead: remove hidesWhenStopped');
  expect(issues('animating', 'ActivityIndicator')).toEqual([]);
});

// The renderers have the two props before every host has them. No app may use them before that.
it('pull to refresh on an Octane ScrollView is refused until every platform has it', () => {
  for (const prop of ['refreshing', 'onRefresh']) {
    const found = issues(prop, 'ScrollView');
    expect(found.map((i) => [i.id, i.subject])).toEqual([['prop-unused', prop]]);
    expect(found[0].message).toContain(`not every platform has pull to refresh yet. Instead: remove ${prop}`);
  }
  expect(issues('onScroll', 'ScrollView')).toEqual([]);
});

it('pull to refresh on Octane is refused on all five targets, on a ScrollView and on a List', () => {
  const attrs = (prop: string) => `props([['set', 'data', rows], ['set', '${prop}', value]])`;
  for (const prop of ['refreshing', 'onRefresh'])
    for (const tag of ['ScrollView', 'List']) {
      // A native bundle has the definition of the primitive, a web module imports it.
      const native = `
        const Unit = defineUniversalComponent('native', function ${tag === 'List' ? 'BakeList' : tag}(p) { return 'bake-list'; });
        function App() { render('native', Unit, ${attrs(prop)}); }`;
      const web = `
        import { ${tag} } from '@bake-native/octane';
        function App() { render('native', ${tag}, ${attrs(prop)}); }`;
      for (const target of ['ios', 'android', 'mac', 'windows', 'web']) {
        const code = target === 'web' ? web : native;
        const found = markupIssues(parseSync('App.tsrx.ts', code).program, target, { code }).issues;
        const id = tag === 'List' && target !== 'web' ? 'list-prop-unknown' : 'prop-unused';
        expect(
          found.filter((i) => i.subject === prop).map((i) => i.id),
          `${prop} on ${tag}, ${target}`,
        ).toEqual([id]);
      }
    }
});

it('a web build, which reads each module alone, refuses the same props on an imported primitive', () => {
  const code = `
    import { Switch as Toggle, ActivityIndicator } from '@bake-native/octane';
    import { Switch } from './switch';
    function App() {
      render('native', Toggle, props([['set', 'value', true], ['set', 'trackColor', color]]));
      render('native', ActivityIndicator, props([['set', 'hidesWhenStopped', true]]));
      render('native', Switch, props([['set', 'trackColor', color]]));
    }
  `;
  const found = markupIssues(parseSync('App.tsrx.ts', code).program, 'web', { code }).issues;
  expect(found.map((i) => [i.id, i.subject])).toEqual([
    ['prop-unused', 'trackColor'],
    ['prop-unused', 'hidesWhenStopped'],
  ]);
});

// `tag` with `hidden` as a native bundle has it (with the definition) and as a web module does (an import).
const hiddenOn = (tag: string, value: string, target: string) => {
  const attrs = `props([['set', 'hidden', ${value}]])`;
  const code =
    target === 'web'
      ? `import { ${tag} } from '@bake-native/octane';\nfunction App() { render('native', ${tag}, ${attrs}); }`
      : `const Unit = defineUniversalComponent('native', function ${NATIVE_NAMES[tag] ?? tag}(p) { return p; });
         function App() { render('native', Unit, ${attrs}); }`;
  return markupIssues(parseSync('App.tsrx.ts', code).program, target, { code }).issues.filter(
    (i) => i.subject === 'hidden',
  );
};
const NATIVE_NAMES: Record<string, string> = {
  View: 'BakeNativeContainer',
  SafeAreaView: 'BakeNativeSafeAreaView',
  Text: 'BakeNativeText',
  Image: 'BakeNativeImage',
};
const TARGETS = ['ios', 'android', 'mac', 'windows', 'web'];

it('hidden is taken by the primitives of Octane, and until-found is refused, on all five targets', () => {
  for (const target of TARGETS)
    for (const tag of [
      'View',
      'SafeAreaView',
      'Text',
      'Image',
      'Pressable',
      'ScrollView',
      'TextInput',
      'Switch',
      'CustomView',
    ]) {
      for (const value of ['true', 'false', `''`, `'hidden'`, 'undefined', 'off'])
        expect(hiddenOn(tag, value, target), `${tag} hidden={${value}}, ${target}`).toEqual([]);
      const found = hiddenOn(tag, `'until-found'`, target);
      expect(
        found.map((i) => i.id),
        `${tag}, ${target}`,
      ).toEqual(['hidden-value']);
      expect(found[0].message).toContain('Use hidden={true}');
    }
});

it('hidden is refused where Octane does not take it, on all five targets', () => {
  for (const target of TARGETS)
    for (const [tag, instead] of [
      ['Modal', 'visible'],
      ['Overlay', 'visible'],
      ['Chart', '<View hidden>'],
      ['WebView', '<View hidden>'],
      ['KeyboardAwareScrollView', '<View hidden>'],
      ['KeyboardToolbar', '<View hidden>'],
      ['List', '<View hidden>'],
    ]) {
      const found = hiddenOn(tag, 'true', target);
      expect(
        found.map((i) => i.id),
        `${tag}, ${target}`,
      ).toEqual(['prop-unused']);
      expect(found[0].message).toContain(instead);
    }
});

// The check of the source and the check of the bundle, as one build runs them. In a native bundle the Slider has
// the name of the function that draws it, which is not `Slider` on every target.
it('hidden on an Octane Slider is refused exactly once, however the app names it', () => {
  const source = readFileSync(new URL('../../octane/src/ui/slider.tsrx', import.meta.url), 'utf8');
  const drawnBy = [...source.matchAll(/^function (\w+)\(props\)/gm)].map((m) => m[1]);
  expect(drawnBy).toEqual(['RangeSlider', 'TrackSlider']);
  const attrs = `props([['set', 'hidden', true]])`;
  const refusals: Record<string, string[]> = {};
  for (const [line, tag] of [
    [`import { Slider } from '@bake-native/octane';`, 'Slider'],
    [`import { Slider as Range } from '@bake-native/octane';`, 'Range'],
    [`import * as Bake from '@bake-native/octane';`, 'Bake.Slider'],
  ])
    for (const target of TARGETS)
      for (const name of target === 'web' ? [tag] : ['Slider', ...drawnBy]) {
        const code =
          target === 'web'
            ? `${line}\nfunction App() { render('native', ${tag}, ${attrs}); }`
            : `const Unit = defineUniversalComponent('native', function ${name}(props) { return props; });
               function App() { render('native', Unit, ${attrs}); }`;
        const found = [
          ...uiIssues(`${line} const s = <${tag} value={1} hidden />;`, UI_SCOPE, target),
          ...markupIssues(parseSync('App.tsrx.ts', code).program, target, { code }).issues,
        ];
        refusals[`<${tag}>, drawn by ${name}, ${target}`] = found.map((i) => i.id);
      }
  expect(Object.keys(refusals)).toHaveLength(39);
  expect(Object.entries(refusals).filter(([, ids]) => ids.join() !== 'ui-prop')).toEqual([]);
});

it('checks web Octane props at the same entry for named, renamed and namespace imports', () => {
  for (const [name, refused, supported] of [
    ['Modal', 'hidden', 'visible'],
    ['Switch', 'trackColor', 'disabled'],
  ]) {
    for (const [binding, tag, local] of [
      ['* as Bake', `Bake.${name}`, 'Bake'],
      ['* as Bake', `Bake['${name}']`, 'Bake'],
      [`{ ${name} }`, name, name],
      [`{ ${name} as Unit }`, 'Unit', 'Unit'],
    ]) {
      const code = `import ${binding} from '@bake-native/octane';
        function App() {render('native', ${tag}, props([['set', '${supported}', true], ['set', '${refused}', true]]));}
        function Local(${local}) {render('native', ${tag}, props([['set', '${refused}', true]]));}`;
      const found = markupIssues(parseSync('App.tsrx.ts', code).program, 'web', { code }).issues;
      expect(found.map((i) => [i.id, i.subject, i.start])).toEqual([
        ['prop-unused', refused, code.indexOf(`['set', '${refused}'`)],
      ]);
    }
  }
  const code = "import * as Bake from './controls'; render('native', Bake.Modal, props([['set', 'hidden', true]]));";
  expect(markupIssues(parseSync('App.tsrx.ts', code).program, 'web', { code }).issues).toEqual([]);
});
