import { afterEach, describe, expect, it, vi } from 'vitest';
import { Alert, AppState, Dimensions, Linking } from './platform.js';
import { syncDimensions } from './platform.js';

type GlobalShim = typeof globalThis & {
  __bnViewport?: { width: number; height: number; scale?: number };
  __bnPlatform?: string;
  __bakeHostListeners?: Map<string, Set<(payload: unknown) => void>>;
  native?: {
    BakeDialogs?: {
      showAlert?: (payload: string) => Promise<number>;
      alert?: (msg: string) => Promise<void>;
      confirm?: (msg: string) => Promise<boolean>;
    };
  };
};

const g = globalThis as GlobalShim;

function emitHostEvent(name: string, payload: unknown) {
  const set = g.__bakeHostListeners?.get(name);
  if (!set) return;
  for (const fn of [...set]) fn(payload);
}

afterEach(() => {
  delete g.__bnViewport;
  delete g.__bnPlatform;
  delete g.native;
});

describe('Dimensions production sync', () => {
  it('notifies listeners when host updates __bnViewport and emits __bakeVisualViewport', () => {
    g.__bnPlatform = 'ios';
    g.__bnViewport = { width: 390, height: 844, scale: 3 };
    const received: Array<{ w: number; h: number; scale: number }> = [];
    const sub = Dimensions.addEventListener('change', ({ window: w }) => {
      received.push({ w: w.width, h: w.height, scale: w.scale });
    });

    // Duplicate size emits nothing
    emitHostEvent('__bakeVisualViewport', { width: 390, height: 844 });
    expect(received).toEqual([]);

    // Rotation / unfold updates __bnViewport
    g.__bnViewport = { width: 844, height: 390, scale: 3 };
    emitHostEvent('__bakeVisualViewport', { width: 844, height: 390 });
    expect(received).toEqual([{ w: 844, h: 390, scale: 3 }]);

    // syncDimensions() from root resize event deduplicates unchanged values and notifies on change
    syncDimensions();
    expect(received).toHaveLength(1);

    g.__bnViewport = { width: 1024, height: 768, scale: 2 };
    syncDimensions();
    expect(received).toEqual([
      { w: 844, h: 390, scale: 3 },
      { w: 1024, h: 768, scale: 2 },
    ]);

    sub.remove();
  });
});

describe('Alert.alert', () => {
  it('passes title, message, custom buttons, styles, and cancelable to native.BakeDialogs.showAlert', async () => {
    let capturedPayload = '';
    const calls: string[] = [];
    g.native = {
      BakeDialogs: {
        showAlert: async (payload: string) => {
          capturedPayload = payload;
          return 2;
        },
      },
    };

    Alert.alert(
      'Disconnect?',
      'Choose an action',
      [
        { text: 'Cancel', style: 'cancel', onPress: () => calls.push('cancel') },
        { text: 'Keep', onPress: () => calls.push('keep') },
        { text: 'Delete', style: 'destructive', onPress: () => calls.push('delete') },
      ],
      { cancelable: true, onDismiss: () => calls.push('dismiss') },
    );

    await Promise.resolve();
    expect(JSON.parse(capturedPayload)).toEqual({
      title: 'Disconnect?',
      message: 'Choose an action',
      buttons: [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Keep', style: 'default' },
        { text: 'Delete', style: 'destructive' },
      ],
      cancelable: true,
    });
    expect(calls).toEqual(['delete']);
  });

  it('invokes options.onDismiss when native dialog resolves -1', async () => {
    const onDismiss = vi.fn();
    g.native = {
      BakeDialogs: {
        showAlert: async () => -1,
      },
    };
    Alert.alert('Info', 'Tap outside', [{ text: 'OK' }], { cancelable: true, onDismiss });
    await Promise.resolve();
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('awaits single-button BakeDialogs.alert before firing onPress', async () => {
    let resolveAlert!: () => void;
    const onPress = vi.fn();
    g.native = {
      BakeDialogs: {
        alert: () =>
          new Promise<void>((r) => {
            resolveAlert = r;
          }),
      },
    };

    Alert.alert('Notice', 'Wait for OK', [{ text: 'OK', onPress }]);
    expect(onPress).not.toHaveBeenCalled();

    resolveAlert();
    await Promise.resolve();
    await Promise.resolve();
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('AppState', () => {
  it('tracks __bakeVisibility transitions and notifies change listeners', () => {
    g.__bnPlatform = 'ios';
    const seen: string[] = [];
    const sub = AppState.addEventListener('change', (state) => seen.push(state));

    emitHostEvent('__bakeVisibility', 'hidden');
    expect(AppState.currentState).toBe('background');
    // Duplicate hidden is ignored
    emitHostEvent('__bakeVisibility', 'hidden');
    emitHostEvent('__bakeVisibility', 'visible');
    expect(AppState.currentState).toBe('active');
    expect(seen).toEqual(['background', 'active']);

    sub.remove();
    emitHostEvent('__bakeVisibility', 'hidden');
    expect(seen).toEqual(['background', 'active']);
    // Restore active for subsequent tests
    emitHostEvent('__bakeVisibility', 'visible');
  });
});

describe('Linking.addEventListener', () => {
  it('delivers incoming url host events and supports removal', () => {
    const urls: string[] = [];
    const sub = Linking.addEventListener('url', (event) => urls.push(event.url));

    emitHostEvent('url', 'example://pair?token=abc');
    expect(urls).toEqual(['example://pair?token=abc']);

    sub.remove();
    emitHostEvent('url', 'example://pair?token=def');
    expect(urls).toEqual(['example://pair?token=abc']);
  });
});
