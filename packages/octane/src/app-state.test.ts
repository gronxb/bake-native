import { expect, test } from 'vitest';
import { defineUniversalComponent } from 'octane/universal/native';
import { AppState, type AppStateStatic } from '@bake-native/core';
import { useAppState } from './node.js';
import { createTestRoot } from '../test/host-commands.js';

test('two universal roots provide independent lifetimes to descendants', () => {
  const states: AppStateStatic[] = [];
  const Probe = defineUniversalComponent('native', () => {
    states.push(useAppState());
    return null;
  });
  const { root: a } = createTestRoot();
  const { root: b } = createTestRoot();
  try {
    a.render(Probe, {});
    b.render(Probe, {});
    expect(states[0]).toBe(a.lifetime.appState);
    expect(states[1]).toBe(b.lifetime.appState);
    expect(() => AppState.addEventListener('change', () => {})).toThrow(
      /E_ROOT_CONTEXT.*useAppState\(\) in embedded screens.*standalone app, set rootView\.isAppRoot = true before loading the bundle/,
    );
    a.lifetime.dispatch('hidden');
    expect(states.map((state) => state.currentState)).toEqual(['background', 'active']);
    b.unmount();
    expect(AppState.currentState).toBe('background');
  } finally {
    b.unmount();
    a.unmount();
  }
});
