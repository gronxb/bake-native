// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ OS: 'web' }));
vi.mock('@bake-native/core', () => ({ Platform: host, dir: () => 'ltr' }));
vi.mock('@bake-native/react', () => {
  const View = ({ children, style, testID }: { children?: ReactNode; style?: object | object[]; testID?: string }) => (
    <div data-testid={testID} data-style={JSON.stringify([style].flat().filter(Boolean))}>
      {children}
    </div>
  );
  return { View, defineCustomView: () => View };
});

import { ArrangementView, Primary, Secondary, SystemLayoutObserver } from '../../../native/arrangement-view';

/** Every box with its depth, and its place in the box around it if it is out of the flow. */
function boxes(OS: string, element: ReactNode): string[] {
  host.OS = OS;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(element));
  const list = (at: Element, depth: number): string[] =>
    [...at.children].flatMap((child) => {
      const { position, left, top, width, height } = Object.assign(
        {},
        ...JSON.parse(child.getAttribute('data-style')!),
      );
      const place = position === 'absolute' ? `at ${left} ${top}, ${width} x ${height}` : 'in flow';
      return [`${depth} ${place}`, ...list(child, depth + 1)];
    });
  const found = list(container, 0);
  act(() => root.unmount());
  return found;
}

const TARGETS = ['ios', 'android', 'web', 'macos', 'windows'];

it('the panes are in the same boxes on every target, also with padding on the container', () => {
  for (const style of [undefined, { padding: 20 }]) {
    const panes = (
      <ArrangementView style={style}>
        <Primary>one</Primary>
        <Secondary>two</Secondary>
      </ArrangementView>
    );
    for (const OS of TARGETS)
      expect(boxes(OS, panes), `${OS} ${JSON.stringify(style)}`).toEqual([
        '0 in flow',
        '1 at 0 0, 100% x 100%',
        '2 at 0 0, 100% x 100%',
        '2 at 0 0, 0 x 0',
      ]);
  }
});

it('SystemLayoutObserver leaves its content in the flow', () => {
  const observer = <SystemLayoutObserver style={{ flexDirection: 'row' }}>{'content'}</SystemLayoutObserver>;
  for (const OS of TARGETS)
    expect(boxes(OS, observer), OS).toEqual(
      OS === 'ios' || OS === 'android' ? ['0 in flow', '1 in flow'] : ['0 in flow'],
    );
});
