import { describe, expect, it } from 'vitest';
import { elementRefIssues, markupIssues, parseSync } from '../src/index.ts';

const UNSENT = {
  onContextMenu: 'onPointerDown with event.button === 2',
  onGotPointerCapture: 'setPointerCapture()',
  onLostPointerCapture: 'onPointerUp',
  onAnimationStart: 'onAnimationEnd',
  onAnimationIteration: 'onAnimationEnd',
  onTransitionRun: 'onTransitionEnd',
  onTransitionStart: 'onTransitionEnd',
  onTransitionCancel: 'onTransitionEnd',
  onToggle: 'onPress',
};

function issues(component: string, prop: string, value: string, target: string) {
  const code = `
    const View = defineUniversalComponent('native', function BakeNativeContainerNative(p) { return p; });
    const Pressable = defineUniversalComponent('native', function Pressable(p) { return p; });
    function App() { render('native', ${component}, props([['set', '${prop}', ${value}]])); }
  `;
  return markupIssues(parseSync('bundle.ts', code).program, target, { code }).issues;
}

describe('a handler of an Octane component whose event no native host sends', () => {
  for (const component of ['View', 'Pressable'])
    it(`is reported on <${component}> with what works`, () => {
      for (const target of ['ios', 'android', 'mac', 'windows'])
        for (const [handler, instead] of Object.entries(UNSENT)) {
          const found = issues(component, handler, '() => {}', target);
          expect(found.map((i) => [i.id, i.subject])).toEqual([['event-target', handler]]);
          expect(found[0].message).toContain(instead);
        }
    });

  it('is no error when the target leaves it out, and the end events are no error at all', () => {
    for (const absent of ['void 0', 'null', 'undefined as any', '(undefined)'])
      for (const component of ['View', 'Pressable'])
        for (const handler of ['onAnimationStart', 'onToggle'])
          expect(issues(component, handler, absent, 'ios'), `${component} ${handler} ${absent}`).toEqual([]);
    expect(issues('View', 'onToggle', '(() => {}) as any', 'ios').map((i) => i.id)).toEqual(['event-target']);
    expect(issues('View', 'onAnimationEnd', '() => {}', 'ios')).toEqual([]);
    expect(issues('View', 'onTransitionEnd', '() => {}', 'windows')).toEqual([]);
  });

  it('gets the same answer from addEventListener', () => {
    const { program } = parseSync(
      'app.js',
      "globalThis.__bakeActiveElement().addEventListener('transitionstart', () => {});",
    );
    const [issue] = elementRefIssues(program, new Set(), []);
    expect(issue.id).toBe('element-ref-event');
    expect(issue.message).toContain('no native host sends this event');
    expect(issue.message).toContain('onTransitionEnd');
  });
});
