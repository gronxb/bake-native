import { useEffect, useState } from 'react';
import { Pressable, Text, View } from '@bake-native/react';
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
      <View className="starter-page" style={screen}>
        <View className="starter-row starter-brand">
          <svg
            width="32"
            height="32"
            viewBox="0 0 64 64"
            aria-hidden="true"
            style={{
              color: 'light-dark(#c64d21, #ff8956)',
              transform: lifted ? 'var(--motion-transform, translateY(-6px) rotate(-8deg))' : 'none',
              transition: 'transform 240ms ease-in-out',
            }}
          >
            <path
              fill="currentColor"
              transform="translate(32 30) scale(1.1319) translate(-25.62 -23.32)"
              d="M4.4 46.64L32.56 46.64Q36.96 46.64 38.06 42.24L43.1 22C48.6 19.36 51.24 14.08 50.68 9.24C49.91 1.76 41.55 0 30.11 0C18.67 0 9.43 1.76 4.92 9.24C1.96 14.08 1.96 19.36 6.14 22L1.1 42.24Q0 46.64 4.4 46.64Z"
            />
          </svg>
          <Text className="starter-name">BakeNative</Text>
        </View>
        <View>
          <Text accessibilityRole="heading" aria-level={1} className="starter-title">
            Hello World
          </Text>
          <Text className="starter-hint">Edit __APP_ENTRY__ and save.</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          className="starter-button starter-primary"
          onPress={() => router.push('/about/$name', { params: { name: APP } })}
        >
          Go About
        </Pressable>
        <View>
          <View className="starter-row">
            <Pressable
              accessibilityRole="button"
              className="starter-button starter-link"
              onPress={() => open('https://bake-native.com/docs/quick-start')}
            >
              Read docs ↗
            </Pressable>
            <Pressable
              accessibilityRole="button"
              className="starter-button starter-link"
              onPress={() => open('https://bake-native.com/demo/')}
            >
              Examples ↗
            </Pressable>
          </View>
          {fallback && <Text className="starter-hint">Open in your browser: {fallback}</Text>}
          <Text className="starter-hint starter-agent">AI agents can start with AGENTS.md.</Text>
        </View>
      </View>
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
      <View className="starter-page" style={screen}>
        <Text accessibilityRole="heading" aria-level={1} className="starter-title">
          {route.params.name}
        </Text>
        <Text className="starter-hint">This app was built with BakeNative.</Text>
        <Pressable accessibilityRole="button" className="starter-button starter-primary" onPress={goBack}>
          Back
        </Pressable>
      </View>
    </>
  );
}

function Inbox() {
  const router = useRouter<typeof appRouter>();
  return (
    <>
      <Header title="Inbox" />
      <View className="starter-page" style={screen}>
        <Text accessibilityRole="heading" aria-level={1} className="starter-title">
          Inbox
        </Text>
        <Pressable
          accessibilityRole="button"
          className="starter-button starter-primary"
          onPress={() => router.push('/message')}
        >
          Read
        </Pressable>
      </View>
    </>
  );
}

function Message() {
  const router = useRouter<typeof appRouter>();
  return (
    <>
      <Header title="Message" />
      <View className="starter-page" style={screen}>
        <Text accessibilityRole="heading" aria-level={1} className="starter-title">
          Welcome to BakeNative
        </Text>
        <Pressable
          accessibilityRole="button"
          className="starter-button starter-primary"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/inbox'))}
        >
          Inbox
        </Pressable>
      </View>
    </>
  );
}

function Settings() {
  return (
    <>
      <Header title="Settings" />
      <View className="starter-page" style={screen}>
        <Text accessibilityRole="heading" aria-level={1} className="starter-title">
          Settings
        </Text>
        <Text className="starter-hint">Choose a tab to resume where you left off.</Text>
      </View>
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
