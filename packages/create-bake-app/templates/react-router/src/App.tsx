import { useEffect, useState } from 'react';
import { Linking } from '../native/linking/Linking.native';
import { Header } from '@bake-native/react/ui';
import { createRouter, route, tab, tabs, RouterProvider, useRouter, type RouteProps } from '@bake-native/react-router';

const APP = '__TITLE__';

function Home() {
  const router = useRouter<typeof appRouter>();
  const [lifted, setLifted] = useState(false);
  const [fallback, setFallback] = useState('');

  useEffect(() => {
    const frame = requestAnimationFrame(() => setLifted(true));
    const timer = setTimeout(() => setLifted(false), 240);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, []);

  function open(url: string) {
    setFallback('');
    Linking.openURL(url).catch(() => setFallback(url));
  }

  return (
    <>
      <Header title="Home" />
      <view className="starter-page" style={screen}>
        <view className="starter-row starter-brand">
          <view
            style={{
              transform: lifted ? 'var(--motion-transform, translateY(-6px) rotate(-8deg))' : 'none',
              transition: 'transform 240ms ease-in-out',
            }}
          >
            <svg
              width="32"
              height="32"
              viewBox="0 0 64 64"
              aria-hidden="true"
              style={{ color: 'light-dark(#c64d21, #ff8956)' }}
            >
              <path
                fill="currentColor"
                transform="translate(32 30) scale(1.1319) translate(-25.62 -23.32)"
                d="M4.4 46.64L32.56 46.64Q36.96 46.64 38.06 42.24L43.1 22C48.6 19.36 51.24 14.08 50.68 9.24C49.91 1.76 41.55 0 30.11 0C18.67 0 9.43 1.76 4.92 9.24C1.96 14.08 1.96 19.36 6.14 22L1.1 42.24Q0 46.64 4.4 46.64Z"
              />
            </svg>
          </view>
          <text className="starter-name">BakeNative</text>
        </view>
        <view>
          <text accessibilityRole="heading" aria-level={1} className="starter-title">
            Hello World
          </text>
          <text className="starter-hint">Edit __APP_ENTRY__ and save.</text>
        </view>
        <pressable
          accessibilityRole="button"
          className="starter-button starter-primary"
          onPress={() => router.push('/about/$name', { params: { name: APP } })}
        >
          Go About
        </pressable>
        <view>
          <view className="starter-row">
            <pressable
              accessibilityRole="button"
              className="starter-button starter-link"
              onPress={() => open('https://bake-native.com/docs/quick-start')}
            >
              Read docs ↗
            </pressable>
            <pressable
              accessibilityRole="button"
              className="starter-button starter-link"
              onPress={() => open('https://bake-native.com/demo/')}
            >
              Examples ↗
            </pressable>
          </view>
          {fallback && <text className="starter-hint">Open in your browser: {fallback}</text>}
          <text className="starter-hint starter-agent">AI agents can start with AGENTS.md.</text>
        </view>
      </view>
    </>
  );
}

function About({ route }: RouteProps<'/about/$name'>) {
  const router = useRouter<typeof appRouter>();
  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }

  return (
    <>
      <Header title="About" />
      <view className="starter-page" style={screen}>
        <text accessibilityRole="heading" aria-level={1} className="starter-title">
          {route.params.name}
        </text>
        <text className="starter-hint">This app was built with BakeNative.</text>
        <pressable accessibilityRole="button" className="starter-button starter-primary" onPress={goBack}>
          Back
        </pressable>
      </view>
    </>
  );
}

function Inbox() {
  const router = useRouter<typeof appRouter>();
  return (
    <>
      <Header title="Inbox" />
      <view className="starter-page" style={screen}>
        <text accessibilityRole="heading" aria-level={1} className="starter-title">
          Inbox
        </text>
        <pressable
          accessibilityRole="button"
          className="starter-button starter-primary"
          onPress={() => router.push('/message')}
        >
          Read
        </pressable>
      </view>
    </>
  );
}

function Message() {
  const router = useRouter<typeof appRouter>();
  return (
    <>
      <Header title="Message" />
      <view className="starter-page" style={screen}>
        <text accessibilityRole="heading" aria-level={1} className="starter-title">
          Welcome to BakeNative
        </text>
        <pressable
          accessibilityRole="button"
          className="starter-button starter-primary"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/inbox'))}
        >
          Inbox
        </pressable>
      </view>
    </>
  );
}

function Settings() {
  return (
    <>
      <Header title="Settings" />
      <view className="starter-page" style={screen}>
        <text accessibilityRole="heading" aria-level={1} className="starter-title">
          Settings
        </text>
        <text className="starter-hint">Choose a tab to resume where you left off.</text>
      </view>
    </>
  );
}

const appRouter = createRouter([
  tabs([
    tab('home', {
      title: 'Home',
      icon: 'home',
      hideTabBarOn: ['/about/$name'],
      routes: [
        route('/', { component: Home }),
        route('/about/$name', { component: About, defaultParams: { name: APP } }),
      ],
    }),
    tab('inbox', {
      title: 'Inbox',
      icon: 'inbox',
      hideTabBarOn: ['/message'],
      routes: [route('/inbox', { component: Inbox }), route('/message', { component: Message })],
    }),
    tab('settings', { title: 'Settings', icon: 'settings', routes: [route('/settings', { component: Settings })] }),
  ]),
]);

export default function App() {
  return <RouterProvider router={appRouter} />;
}

const screen = { position: 'absolute', top: 0, left: 0, width: '100%', paddingVertical: 112 } as const;
