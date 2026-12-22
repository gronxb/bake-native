import { afterEach, describe, expect, it, vi } from 'vitest';
import { Alert, AppState, BackHandler, Dimensions, Linking } from './platform.js';
import { syncDimensions } from './dimensions.js';

type GlobalShim = typeof globalThis & {
  __bnViewport?: { width: number; height: number; scale?: number; fontScale?: number };
  __bnScreenMetrics?: { width: number; height: number; scale?: number };
  __bnPlatform?: string;
  __bakeHostListeners?: Map<string, Set<(payload: unknown) => void>>;
  __bnModules?: {
    BakeDialogs?: {
      canPresentAlert?: () => boolean;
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
  delete g.__bnScreenMetrics;
  delete g.__bnPlatform;
  delete g.__bnModules;
});

describe('Dimensions production sync', () => {
  it('notifies listeners when host updates __bnViewport and emits resize', () => {
    g.__bnPlatform = 'ios';
    g.__bnViewport = { width: 390, height: 844, scale: 3 };
    const received: Array<{ w: number; h: number; scale: number }> = [];
    const sub = Dimensions.addEventListener('change', ({ window: w }) => {
      received.push({ w: w.width, h: w.height, scale: w.scale });
    });

    // Duplicate size emits nothing
    emitHostEvent('resize', { width: 390, height: 844 });
    expect(received).toEqual([]);

    // Rotation / unfold updates __bnViewport
    g.__bnViewport = { width: 844, height: 390, scale: 3 };
    emitHostEvent('resize', { width: 844, height: 390 });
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

  it('resets last-notified cache when all listeners unsubscribe so subsequent size changes are delivered', () => {
    g.__bnPlatform = 'ios';
    g.__bnViewport = { width: 400, height: 800, scale: 3 };
    const first: number[] = [];
    const sub1 = Dimensions.addEventListener('change', ({ window: w }) => first.push(w.width));
    g.__bnViewport = { width: 800, height: 400, scale: 3 };
    syncDimensions();
    expect(first).toEqual([800]);
    sub1.remove();

    // Rotate back while no listeners are attached, then subscribe and rotate again.
    g.__bnViewport = { width: 400, height: 800, scale: 3 };
    const second: number[] = [];
    const sub2 = Dimensions.addEventListener('change', ({ window: w }) => second.push(w.width));
    g.__bnViewport = { width: 800, height: 400, scale: 3 };
    syncDimensions();
    expect(second).toEqual([800]);
    sub2.remove();
  });

  it('notifies listeners when host updates fontScale and emits __bakeFontScale', () => {
    g.__bnPlatform = 'android';
    g.__bnViewport = { width: 412, height: 915, scale: 2.625, fontScale: 1 };
    const seen: number[] = [];
    const sub = Dimensions.addEventListener('change', ({ window: w }) => seen.push(w.fontScale));

    g.__bnViewport = { width: 412, height: 915, scale: 2.625, fontScale: 1.5 };
    emitHostEvent('__bakeFontScale', { fontScale: 1.5 });
    expect(seen).toEqual([1.5]);

    // Duplicate fontScale emits nothing
    emitHostEvent('__bakeFontScale', { fontScale: 1.5 });
    expect(seen).toEqual([1.5]);
    sub.remove();
  });

  it('separates Dimensions.get("screen") from Dimensions.get("window") on native hosts and notifies on screen-only changes', () => {
    g.__bnPlatform = 'android';
    g.__bnViewport = { width: 320, height: 240, scale: 3, fontScale: 1.2 };
    g.__bnScreenMetrics = { width: 393, height: 852, scale: 3 };

    expect(Dimensions.get('window')).toEqual({ width: 320, height: 240, scale: 3, fontScale: 1.2 });
    expect(Dimensions.get('screen')).toEqual({ width: 393, height: 852, scale: 3, fontScale: 1.2 });

    const seen: Array<{ winW: number; screenW: number; screenH: number }> = [];
    const sub = Dimensions.addEventListener('change', ({ window: w, screen: s }) => {
      seen.push({ winW: w.width, screenW: s.width, screenH: s.height });
    });

    // Unchanged window + unchanged screen emits nothing
    emitHostEvent('resize', null);
    expect(seen).toEqual([]);

    // Rotate device while embedded card stays 320x240: screen changes and notifies listeners
    g.__bnScreenMetrics = { width: 852, height: 393, scale: 3 };
    emitHostEvent('resize', null);
    expect(seen).toEqual([{ winW: 320, screenW: 852, screenH: 393 }]);

    // Duplicate after screen update emits nothing
    syncDimensions();
    expect(seen).toHaveLength(1);
    sub.remove();
  });

  it('uses window.screen for Dimensions.get("screen") and window.innerWidth/innerHeight for window on web', () => {
    g.__bnPlatform = 'web';
    vi.stubGlobal('window', {
      innerWidth: 640,
      innerHeight: 480,
      devicePixelRatio: 2,
      screen: { width: 1920, height: 1080 },
      addEventListener() {},
    });
    try {
      expect(Dimensions.get('window')).toEqual({ width: 640, height: 480, scale: 2, fontScale: 1 });
      expect(Dimensions.get('screen')).toEqual({ width: 1920, height: 1080, scale: 2, fontScale: 1 });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('Alert.alert', () => {
  it('accepts null in all four positions and rejects an unavailable presenter before enqueue', async () => {
    const showAlert = vi.fn(async (_payload: string) => 0);
    let attached = false;
    g.__bnModules = { BakeDialogs: { showAlert, canPresentAlert: () => attached } };
    expect(() => Alert.alert(null, null, null, null)).toThrow(/E_UNAVAILABLE/);
    expect(showAlert).not.toHaveBeenCalled();
    attached = true;
    Alert.alert(null, null, null, null);
    await Promise.resolve();
    Alert.alert(undefined, undefined, undefined, undefined);
    await Promise.resolve();
    expect(showAlert).toHaveBeenCalledTimes(2);
    expect(showAlert.mock.calls[0]).toEqual(showAlert.mock.calls[1]);
    expect(JSON.parse(showAlert.mock.calls[0][0])).toEqual({ title: '', message: '', buttons: [], cancelable: false });
  });

  it('passes title, message, custom buttons, styles, and cancelable to native.BakeDialogs.showAlert', async () => {
    let capturedPayload = '';
    const calls: string[] = [];
    g.__bnModules = {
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
    g.__bnModules = {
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
    g.__bnModules = {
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

  it('serializes concurrent Alert.alert calls so native modals never overlap', async () => {
    const started: string[] = [];
    const resolvers: Array<(idx: number) => void> = [];
    g.__bnModules = {
      BakeDialogs: {
        showAlert: (payload: string) => {
          started.push(JSON.parse(payload).title);
          return new Promise<number>((resolve) => resolvers.push(resolve));
        },
      },
    };
    const pressed: string[] = [];
    Alert.alert('First', 'One', [{ text: 'OK', onPress: () => pressed.push('first') }]);
    Alert.alert('Second', 'Two', [{ text: 'OK', onPress: () => pressed.push('second') }]);

    await Promise.resolve();
    expect(started).toEqual(['First']);
    resolvers[0]!(0);
    await new Promise((r) => setTimeout(r, 0));
    expect(started).toEqual(['First', 'Second']);
    expect(pressed).toEqual(['first']);
    resolvers[1]!(0);
    await new Promise((r) => setTimeout(r, 0));
    expect(pressed).toEqual(['first', 'second']);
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

  it('tracks __bakeAppState inactive/active transitions without overwriting visibility', () => {
    g.__bnPlatform = 'ios';
    const seen: string[] = [];
    const sub = AppState.addEventListener('change', (state) => seen.push(state));

    emitHostEvent('__bakeAppState', 'inactive');
    expect(AppState.currentState).toBe('inactive');
    emitHostEvent('__bakeAppState', 'active');
    expect(AppState.currentState).toBe('active');
    expect(seen).toEqual(['inactive', 'active']);

    sub.remove();
  });
});

describe('Linking.addEventListener', () => {
  it('delivers incoming url host events, buffers pre-mount events, and supports removal', () => {
    emitHostEvent('url', 'example://boot?step=1');
    const urls: string[] = [];
    const sub = Linking.addEventListener('url', (event) => urls.push(event.url));
    expect(urls).toEqual(['example://boot?step=1']);

    emitHostEvent('url', 'example://pair?token=abc');
    expect(urls).toEqual(['example://boot?step=1', 'example://pair?token=abc']);

    sub.remove();
    emitHostEvent('url', 'example://pair?token=def');
    expect(urls).toEqual(['example://boot?step=1', 'example://pair?token=abc']);
  });
});

describe('BackHandler', () => {
  it('routes hardwareBackPress LIFO over CloseWatcher and stops when a handler returns true', () => {
    const watchers: Array<{
      listeners: Map<string, Set<(e: { preventDefault(): void }) => void>>;
      addEventListener(type: string, fn: (e: { preventDefault(): void }) => void): void;
      emit(type: string, e: { cancelable?: boolean; preventDefault(): void }): void;
      close(): void;
      destroy(): void;
    }> = [];
    const prevCW = (globalThis as Record<string, unknown>).CloseWatcher;
    (globalThis as Record<string, unknown>).CloseWatcher = class FakeCloseWatcher {
      listeners = new Map<string, Set<(e: { preventDefault(): void }) => void>>();
      constructor() {
        watchers.push(this);
      }
      addEventListener(type: string, fn: (e: { preventDefault(): void }) => void) {
        let set = this.listeners.get(type);
        if (!set) {
          set = new Set();
          this.listeners.set(type, set);
        }
        set.add(fn);
      }
      emit(type: string, e: { cancelable?: boolean; preventDefault(): void }) {
        for (const fn of this.listeners.get(type) ?? []) fn(e);
      }
      close() {}
      destroy() {
        const idx = watchers.indexOf(this);
        if (idx >= 0) watchers.splice(idx, 1);
      }
    };
    vi.stubGlobal('window', { CloseWatcher: globalThis.CloseWatcher, addEventListener() {} });
    try {
      const order: string[] = [];
      const sub1 = BackHandler.addEventListener('hardwareBackPress', () => {
        order.push('first');
        return true;
      });
      const sub2 = BackHandler.addEventListener('hardwareBackPress', () => {
        order.push('second');
        return false;
      });
      expect(watchers.length).toBe(1);
      let prevented = false;
      watchers[0]!.emit('cancel', {
        cancelable: true,
        preventDefault() {
          prevented = true;
        },
      });
      expect(order).toEqual(['second', 'first']);
      expect(prevented).toBe(true);

      sub1.remove();
      sub2.remove();
      expect(watchers.length).toBe(0);
    } finally {
      vi.unstubAllGlobals();
      if (prevCW === undefined) delete (globalThis as Record<string, unknown>).CloseWatcher;
      else (globalThis as Record<string, unknown>).CloseWatcher = prevCW;
    }
  });
});
