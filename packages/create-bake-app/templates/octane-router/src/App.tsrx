import { useState } from 'octane';
import { Pressable, Text, View } from '@bake-native/octane';
import { Linking } from '../native/linking/Linking.native';
import { Header } from '@bake-native/octane/ui';
import { createRouter, route, tab, tabs, RouterProvider, useRouter, type RouteProps } from '@bake-native/octane-router';

const APP = '__TITLE__';

function Home() @{
  const router = useRouter<typeof appRouter>();
  const [fallback, setFallback] = useState('');

  function open(url: string) {
    setFallback('');
    Linking.openURL(url).catch(() => setFallback(url));
  }

  <>
    <style>
      .logo { color: light-dark(#c64d21, #ff8956); animation: hop 480ms ease-in-out; }
      @keyframes hop {
        0%, 100% { transform: translateY(0) rotate(0deg); }
        45% { transform: translateY(-6px) rotate(-8deg); }
      }
      @media (prefers-reduced-motion: reduce) {
        .logo { animation: none; }
      }
    </style>
    <Header title="Home" />
    <View class="starter-page" style={screen}>
      <View class="starter-row starter-brand">
        <svg width="32" height="32" viewBox="0 0 64 64" aria-hidden="true" class="logo">
          <path fill="currentColor" transform="translate(32 30) scale(1.1319) translate(-25.62 -23.32)"
            d="M4.4 46.64L32.56 46.64Q36.96 46.64 38.06 42.24L43.1 22C48.6 19.36 51.24 14.08 50.68 9.24C49.91 1.76 41.55 0 30.11 0C18.67 0 9.43 1.76 4.92 9.24C1.96 14.08 1.96 19.36 6.14 22L1.1 42.24Q0 46.64 4.4 46.64Z" />
        </svg>
        <Text class="starter-name">BakeNative</Text>
      </View>
      <View>
        <Text accessibilityRole="heading" aria-level={1} class="starter-title">Hello World</Text>
        <Text class="starter-hint">Edit __APP_ENTRY__ and save.</Text>
      </View>
      <Pressable accessibilityRole="button" class="starter-button starter-primary" onPress={() => router.push('/about/$name', { params: { name: APP } })}>
        Go About
      </Pressable>
      <View>
        <View class="starter-row">
          <Pressable accessibilityRole="button" class="starter-button starter-link" onPress={() => open('https://bake-native.com/docs/quick-start')}>
            Read docs ↗
          </Pressable>
          <Pressable accessibilityRole="button" class="starter-button starter-link" onPress={() => open('https://bake-native.com/demo/')}>
            Examples ↗
          </Pressable>
        </View>
        @if (fallback) {
          <Text class="starter-hint">Open in your browser: {fallback}</Text>
        }
        <Text class="starter-hint starter-agent">AI agents can start with AGENTS.md.</Text>
      </View>
    </View>
  </>
}

function About({ route }: RouteProps<'/about/$name'>) @{
  const router = useRouter<typeof appRouter>();
  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }

  <>
    <Header title="About" />
    <View class="starter-page" style={screen}>
      <Text accessibilityRole="heading" aria-level={1} class="starter-title">{route.params.name}</Text>
      <Text class="starter-hint">This app was built with BakeNative.</Text>
      <Pressable accessibilityRole="button" class="starter-button starter-primary" onPress={goBack}>Back</Pressable>
    </View>
  </>
}

function Inbox() @{
  const router = useRouter<typeof appRouter>();
  <>
    <Header title="Inbox" />
    <View class="starter-page" style={screen}>
      <Text accessibilityRole="heading" aria-level={1} class="starter-title">Inbox</Text>
      <Pressable accessibilityRole="button" class="starter-button starter-primary" onPress={() => router.push('/message')}>Read</Pressable>
    </View>
  </>
}

function Message() @{
  const router = useRouter<typeof appRouter>();
  <>
    <Header title="Message" />
    <View class="starter-page" style={screen}>
      <Text accessibilityRole="heading" aria-level={1} class="starter-title">Welcome to BakeNative</Text>
      <Pressable accessibilityRole="button" class="starter-button starter-primary" onPress={() => router.canGoBack() ? router.back() : router.replace('/inbox')}>Inbox</Pressable>
    </View>
  </>
}

function Settings() @{
  <>
    <Header title="Settings" />
    <View class="starter-page" style={screen}>
      <Text accessibilityRole="heading" aria-level={1} class="starter-title">Settings</Text>
      <Text class="starter-hint">Choose a tab to resume where you left off.</Text>
    </View>
  </>
}

const appRouter = createRouter([
  tabs([
    tab('home', { title: 'Home', icon: 'home', hideTabBarOn: ['/about/$name'], routes: [
      route('/', { component: Home }),
      route('/about/$name', { component: About, defaultParams: { name: APP } }),
    ] }),
    tab('inbox', { title: 'Inbox', icon: 'inbox', hideTabBarOn: ['/message'], routes: [
      route('/inbox', { component: Inbox }),
      route('/message', { component: Message }),
    ] }),
    tab('settings', { title: 'Settings', icon: 'settings', routes: [
      route('/settings', { component: Settings }),
    ] }),
  ]),
]);

export function App() @{
  <RouterProvider router={appRouter} />
}

const screen = { position: 'absolute', top: 0, left: 0, width: '100%', paddingVertical: 112 } as const;
