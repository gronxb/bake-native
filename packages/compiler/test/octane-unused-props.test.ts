import { expect, it } from 'vitest';
import { markupIssues, parseSync } from '../src/index.ts';

const issues = (prop: string) => {
  const code = `
    const Switch = defineUniversalComponent('native', function Switch(p) { return p; });
    function App() { render('native', Switch, props([['set', 'value', true], ['set', '${prop}', color]])); }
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
