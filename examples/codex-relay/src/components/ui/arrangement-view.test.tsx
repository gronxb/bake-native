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

/** Every box with its depth, and its style if it is out of the flow. */
function boxes(OS: string, element: ReactNode): string[] {
  host.OS = OS;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(element));
  const list = (at: Element, depth: number): string[] =>
    [...at.children].flatMap((child) => {
      const style = Object.assign({}, ...JSON.parse(child.getAttribute('data-style')!));
      return [`${depth} ${style.position === 'absolute' ? 'absolute' : 'in flow'}`, ...list(child, depth + 1)];
    });
  const found = list(container, 0);
  act(() => root.unmount());
  return found;
}

it('the panes are equally deep on every target', () => {
  const panes = (
    <ArrangementView>
      <Primary>one</Primary>
      <Secondary>two</Secondary>
    </ArrangementView>
  );
  const container = '0 in flow';
  const both = ['2 absolute', '2 absolute'];
  for (const OS of ['ios', 'android']) expect(boxes(OS, panes), OS).toEqual([container, '1 in flow', ...both]);
  // Out of the flow: a style of the container that arranges children or pads them does not reach the panes.
  for (const OS of ['web', 'macos', 'windows']) expect(boxes(OS, panes), OS).toEqual([container, '1 absolute', ...both]);
});

it('SystemLayoutObserver arranges its children itself on the web and desktop', () => {
  const observer = <SystemLayoutObserver style={{ flexDirection: 'row' }}>{'content'}</SystemLayoutObserver>;
  for (const OS of ['web', 'macos', 'windows']) expect(boxes(OS, observer), OS).toEqual(['0 in flow']);
});
