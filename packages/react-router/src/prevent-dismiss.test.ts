import { createElement as h, useState } from 'react';
import { afterEach, expect, test } from 'vitest';
import { registerWebModule } from '@bake-native/core';
import { act, cleanup, emitHostEvent, fireEvent, render, screen } from '../../testing-react/src/index.js';
import { createRouter, route, RouterProvider, usePreventDismiss, useRouter } from './index.js';

afterEach(cleanup);

test('a screen of the router is held while its text is not saved, and hears of each try with its newest state', async () => {
  const calls: unknown[][] = [];
  const log =
    (name: string) =>
    (...args: unknown[]) =>
      void calls.push([name, ...args]);
  registerWebModule('BakeNativeScreen', {
    push: (id: string) => log('push')(id),
    pop: log('pop'),
    reset: log('reset'),
    preventDismiss: log('preventDismiss'),
  });
  function Home() {
    const router = useRouter();
    return h('bake-container', { role: 'button', onClick: () => router.push('/note') }, h('bake-text', {}, 'Write'));
  }
  const button = (name: string, onClick: () => void) =>
    h('bake-container', { role: 'button', 'aria-label': name, onClick });
  function Note() {
    const [text, setText] = useState('');
    const [tries, setTries] = useState(0);
    usePreventDismiss(text !== '', () => setTries(tries + 1));
    return h(
      'bake-container',
      {},
      h('bake-text', {}, `tries ${tries}`),
      button('Type', () => setText('draft')),
      button('Save', () => setText('')),
    );
  }
  const router = createRouter([route('/', { component: Home }), route('/note', { component: Note })]);
  render(h(RouterProvider, { router }), { platform: 'ios' });
  const event = (name: string, id: unknown) => act(() => emitHostEvent(`BakeNativeScreen.${name}`, id));
  const press = (name: string) => act(() => fireEvent.press(screen.getByRole('button', { name })));

  await press('Write');
  const id = calls.find(([name]) => name === 'push')?.[1];
  await event('entered', id);
  await press('Type');
  await event('prevented', id);
  await event('prevented', id);
  expect(screen.getByText('tries 2')).toBeTruthy();
  await press('Save');
  expect(calls.filter(([name]) => name === 'preventDismiss')).toEqual([
    ['preventDismiss', id, true],
    ['preventDismiss', id, false],
  ]);
  await event('popped', id);
  expect(router.canGoBack()).toBe(false);
});

test('outside a screen the hook says what is wrong', () => {
  function Loose() {
    usePreventDismiss(true, () => {});
    return null;
  }
  expect(() => render(h(Loose))).toThrow('useRouter must be called inside a RouterProvider.');
});
