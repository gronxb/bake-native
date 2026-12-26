import { expect, it } from 'vitest';
import { markupIssues, parseSync } from '../src/index.ts';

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
