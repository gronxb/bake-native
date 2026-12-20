import assert from 'node:assert/strict';
import { createContext, createElement as h, useContext, useEffect, useState } from 'react';
import { afterEach, test } from 'vitest';
import {
  Dimensions,
  hasNative,
  host,
  invoke,
  Linking,
  locale,
  NativeModuleRegistry,
  Platform,
  Pressable,
  Switch,
  Text,
  TextInput,
  View,
} from '@bake-native/react';
import { act, cleanup, emitHostEvent, fireEvent, mockNativeModule, render, screen, waitFor, within } from './index.js';

afterEach(cleanup);

test('renders React + BakeNative primitives virtually and updates state on fireEvent.press', () => {
  function Counter({ start = 0 }: { start?: number }) {
    const [count, setCount] = useState(start);
    return h(
      View,
      { testID: 'counter-card' },
      h(Text, { role: 'heading', 'aria-level': 1 }, 'Counter'),
      h(Text, { testID: 'count-value' }, `Count: ${count}`),
      h(
        Pressable,
        {
          accessibilityRole: 'button',
          accessibilityLabel: 'Increment',
          onPress: () => setCount((c) => c + 1),
        },
        h(Text, null, '+1'),
      ),
      h(
        Pressable,
        {
          accessibilityRole: 'button',
          accessibilityLabel: 'Locked',
          disabled: true,
          onPress: () => setCount(999),
        },
        h(Text, null, 'Disabled'),
      ),
    );
  }

  const view = render(h(Counter, { start: 2 }));
  assert.equal(screen.getByRole('heading', { level: 1, name: 'Counter' }).tag, 'bake-text');
  assert.equal(view.getByTestId('count-value').textContent, 'Count: 2');
  assert.equal(view.queryByText('Count: 3'), null);

  fireEvent.press(view.getByRole('button', { name: 'Increment' }));
  assert.equal(view.getByText('Count: 3').textContent, 'Count: 3');

  // Disabled button must not fire onPress.
  const locked = view.getByRole('button', { name: 'Locked', disabled: true });
  assert.equal(locked.disabled, true);
  fireEvent.press(locked);
  assert.equal(view.getByTestId('count-value').textContent, 'Count: 3');

  // `within` scopes queries to a subtree.
  const card = view.getByTestId('counter-card');
  assert.equal(within(card).getByText('Count: 3').testId, 'count-value');
});

test('simulates TextInput typing, Switch toggling, label queries, and input submission', () => {
  const submitted: { email: string; notifications: boolean }[] = [];

  function SettingsForm() {
    const [email, setEmail] = useState('');
    const [notifications, setNotifications] = useState(false);

    return h(
      View,
      null,
      h(Text, { nativeID: 'email-label' }, 'Email address'),
      h(TextInput, {
        nativeID: 'email-field',
        accessibilityLabel: 'Email address',
        placeholder: 'you@example.com',
        value: email,
        onChangeText: setEmail,
        onSubmitEditing: () => submitted.push({ email, notifications }),
      }),
      h(Switch, {
        accessibilityLabel: 'Push notifications',
        value: notifications,
        onValueChange: setNotifications,
      }),
    );
  }

  const view = render(h(SettingsForm));
  const input = view.getByLabelText('Email address');
  assert.equal(view.getByPlaceholderText('you@example.com'), input);

  fireEvent.focus(input);
  assert.equal(input.focused, true);
  fireEvent.changeText(input, 'ada@bakenative.dev');
  assert.equal(view.getByDisplayValue('ada@bakenative.dev'), input);
  fireEvent.blur(input);
  assert.equal(input.focused, false);

  const toggle = view.getByRole('switch', { name: 'Push notifications', checked: false });
  fireEvent.change(toggle, true);
  assert.equal(view.getByRole('switch', { name: 'Push notifications', checked: true }), toggle);

  fireEvent.submit(input);
  assert.deepEqual(submitted, [{ email: 'ada@bakenative.dev', notifications: true }]);
});

test('mocks native modules, unavailability, module events, and host events cleanly', async () => {
  const haptics = mockNativeModule('Haptics', {
    impact: (style: string) => `vibrated:${style}`,
  });
  const battery = mockNativeModule('Battery', {
    onChange: () => () => {},
  });
  const linking = mockNativeModule('Linking', {
    openURL: async (url: string) => url,
  });
  mockNativeModule('Biometrics', null);

  function DeviceScreen() {
    const [level, setLevel] = useState<number | null>(null);
    const [deepLink, setDeepLink] = useState('');
    const bioAvailable = hasNative('Biometrics');

    useEffect(() => {
      const mod = NativeModuleRegistry.get<{ onChange(fn: (v: { level: number }) => void): () => void }>('Battery');
      const offBattery = mod?.onChange((v) => setLevel(v.level));
      const offHost = host.on('deeplink', (url: string) => setDeepLink(url));
      return () => {
        offBattery?.();
        offHost();
      };
    }, []);

    return h(
      View,
      null,
      h(Text, { testID: 'bio' }, bioAvailable ? 'Bio Ready' : 'Bio Unavailable'),
      h(Text, { testID: 'battery' }, level === null ? 'Battery: --' : `Battery: ${Math.round(level * 100)}%`),
      h(Text, { testID: 'deeplink' }, deepLink || 'No link'),
      h(
        Pressable,
        {
          accessibilityRole: 'button',
          onPress: () => {
            invoke('Haptics', 'impact', 'medium');
            void Linking.openURL('https://bake-native.com');
          },
        },
        h(Text, null, 'Tap'),
      ),
    );
  }

  const view = render(h(DeviceScreen));
  assert.equal(view.getByTestId('bio').textContent, 'Bio Unavailable');
  assert.equal(hasNative('Haptics.impact'), true);
  assert.equal(hasNative('Biometrics'), false);

  fireEvent.press(view.getByRole('button', { name: 'Tap' }));
  assert.deepEqual(haptics.calls.impact, [['medium']]);
  assert.deepEqual(linking.calls.openURL, [['https://bake-native.com']]);

  await act(() => {
    battery.emit('onChange', { level: 0.85 });
    emitHostEvent('deeplink', 'myapp://profile/42');
  });

  assert.equal(view.getByTestId('battery').textContent, 'Battery: 85%');
  assert.equal(view.getByTestId('deeplink').textContent, 'myapp://profile/42');

  haptics.clearCalls();
  assert.deepEqual(haptics.calls.impact, []);
});

test('simulates Platform.OS, Dimensions, locale, host.props, wrapper, rerender, and async findByText', async () => {
  const ThemeContext = createContext('light');

  function AsyncBanner({ title }: { title: string }) {
    const theme = useContext(ThemeContext);
    const [loaded, setLoaded] = useState(false);
    const [clicks, setClicks] = useState(0);

    useEffect(() => {
      const timer = setTimeout(() => setLoaded(true), 15);
      return () => clearTimeout(timer);
    }, []);

    return h(
      View,
      null,
      h(
        Text,
        { testID: 'env' },
        `${Platform.OS}:${Dimensions.get('window').width}:${locale()}:${theme}:${String(host.props.userId)}`,
      ),
      h(
        Pressable,
        { accessibilityRole: 'button', onPress: () => setClicks((c) => c + 1) },
        h(Text, null, `${title} (${clicks})`),
      ),
      loaded ? h(Text, null, 'Loaded from API') : h(Text, null, 'Loading...'),
    );
  }

  const DarkProvider = ({ children }: { children?: any }) => h(ThemeContext.Provider, { value: 'dark' }, children);

  const view = render(h(AsyncBanner, { title: 'Go' }), {
    platform: 'android',
    viewport: { width: 412, height: 915, scale: 3 },
    locale: 'ko',
    hostProps: { userId: 7 },
    wrapper: DarkProvider,
  });

  assert.equal(view.getByTestId('env').textContent, 'android:412:ko:dark:7');
  fireEvent.press(view.getByRole('button', { name: 'Go (0)' }));
  assert.ok(view.getByRole('button', { name: 'Go (1)' }));

  // Rerender preserves internal component state (`clicks === 1`).
  view.rerender(h(AsyncBanner, { title: 'Submit' }));
  assert.ok(view.getByRole('button', { name: 'Submit (1)' }));

  // Async findByText waits for timer-driven state transition.
  const loadedNode = await view.findByText('Loaded from API');
  assert.equal(loadedNode.textContent, 'Loaded from API');

  await waitFor(() => {
    assert.equal(view.queryByText('Loading...'), null);
  });
});

test('throws helpful error with rendered tree when query fails and restores state on cleanup', () => {
  const view = render(h(View, null, h(Pressable, { accessibilityRole: 'button' }, h(Text, null, 'Save'))));
  assert.throws(() => view.getByRole('button', { name: 'Delete' }), /Rendered tree:[\s\S]*Save/);

  cleanup();
  assert.throws(() => screen.getByText('Save'), /called before render\(\) or after cleanup\(\)/);
});

test('provides the native requestAnimationFrame / cancelAnimationFrame globals the starter app animates with', async () => {
  const cancelled: number[] = [];
  function Logo() {
    const [lifted, setLifted] = useState(false);
    useEffect(() => {
      const frame = requestAnimationFrame((time) => setLifted(typeof time === 'number'));
      const pending = requestAnimationFrame(() => setLifted(false));
      cancelAnimationFrame(pending);
      return () => {
        cancelAnimationFrame(frame);
        cancelled.push(frame);
      };
    }, []);
    return h(Text, null, lifted ? 'lifted' : 'resting');
  }

  const view = render(h(Logo));
  assert.ok(view.getByText('resting'));
  assert.ok(await view.findByText('lifted'));
  view.unmount();
  assert.equal(cancelled.length, 1);
  assert.equal(typeof cancelled[0], 'number');
});
