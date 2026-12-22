import { expect, test } from 'vitest';
import { Alert, AppState, useAlert, useAppState, type AlertStatic, type AppStateStatic } from './index.js';
import { reactRenderer } from './native-reconciler.js';

test('React binds each hook to its own document and keeps module subscriptions through mount', () => {
  const driver = {
    id: 'native',
    events: { classify: () => null },
    updates: { classify: () => 'update' },
    prepareBatch: () => ({ apply() {}, abort() {} }),
  };
  const globalTrace: string[] = [];
  AppState.addEventListener('change', (value) => globalTrace.push(value));
  const a = reactRenderer.createRoot(driver);
  const states: AppStateStatic[] = [];
  const alerts: AlertStatic[] = [];
  function Probe() {
    states.push(useAppState());
    alerts.push(useAlert());
    return null;
  }
  try {
    a.render(Probe, {});
    a.lifetime.dispatch('hidden');
    expect(AppState.currentState).toBe('background');
    const b = reactRenderer.createRoot(driver);
    try {
      b.render(Probe, {});
      a.render(Probe, {});
      expect(alerts[0]).toBe(alerts[2]);
      expect(alerts[0]).toBe(a.lifetime.alert);
      expect(alerts[1]).toBe(b.lifetime.alert);
      expect(alerts[0]).not.toBe(alerts[1]);
      expect(() => Alert.alert('ambiguous')).toThrow(/E_ROOT_CONTEXT.*useAlert.*rootView.isAppRoot/);
      expect(states[0]).toBe(states[2]);
      expect(states[0].currentState).toBe('background');
      expect(states[1].currentState).toBe('active');
      expect(() => AppState.currentState).toThrow(
        /E_ROOT_CONTEXT.*useAppState\(\) in embedded screens.*standalone app, set rootView\.isAppRoot = true before loading the bundle/,
      );
      b.lifetime.dispatch('inactive');
      expect(states[1].currentState).toBe('inactive');
      expect(states[0].currentState).toBe('background');
    } finally {
      b.dispose();
    }
    expect(AppState.currentState).toBe('background');
  } finally {
    a.dispose();
  }
  a.lifetime.dispatch('visible');
  expect(globalTrace).toEqual(['background']);
  expect(a.lifetime.listenerCount).toBe(0);
});
