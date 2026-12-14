import { useState } from 'react';
import { Image, Pressable, Text, View, screens } from '@bake-native/react';
import { createRouter, group, route, RouterProvider, setScreenGroup, type RouteProps } from '@bake-native/react-router';

const DEFAULT_PHOTO_SVG =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='640' height='360' viewBox='0 0 640 360'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0%25' stop-color='%231d4ed8'/%3E%3Cstop offset='100%25' stop-color='%230ea5e9'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='640' height='360' fill='url(%23g)'/%3E%3Ccircle cx='500' cy='96' r='44' fill='%23fde047'/%3E%3Cpath d='M0 280 L190 150 L360 250 L490 175 L640 270 L640 360 L0 360 Z' fill='%230f172a'/%3E%3C/svg%3E";

const DEMO_EMAIL = 'alex@bakenative.dev';

function LoginScreen({ route: r }: RouteProps<'/login'>) {
  return (
    <View className="auth-page" testID="login-screen">
      <View className="auth-card">
        <View className="auth-badge">
          <Text className="auth-badge-text">{`route: ${r.path}`}</Text>
        </View>
        <Text className="auth-title">Sign in to BakeNative</Text>
        <Text className="auth-subtitle">
          Baked into frames/login.baked (group: guest). Signing in calls setScreenGroup('auth') so the UI switches
          immediately and the next cold launch opens frames/main.baked on frame 0.
        </Text>
        <View className="auth-meta">
          <Text className="auth-meta-label">Demo account</Text>
          <Text className="auth-meta-value">{DEMO_EMAIL}</Text>
        </View>
        <Pressable className="auth-btn-primary" testID="sign-in-btn" onPress={() => setScreenGroup('auth')}>
          <Text className="auth-btn-text">Sign In</Text>
        </Pressable>
      </View>
    </View>
  );
}

function MainScreen({ route: r }: RouteProps<'/main'>) {
  return (
    <View className="auth-page" testID="main-screen">
      <View className="auth-card">
        <View className="auth-badge">
          <Text className="auth-badge-text">{`route: ${r.path}`}</Text>
        </View>
        <Text className="auth-title">Welcome back</Text>
        <Text className="auth-subtitle">
          Launched directly into frames/main.baked (group: auth) on frame 0 without flashing the login screen.
        </Text>
        <View className="stats-row">
          <View className="stat-tile">
            <Text className="stat-number">0 ms</Text>
            <Text className="stat-label">Login flash</Text>
          </View>
          <View className="stat-tile">
            <Text className="stat-number">{String(screens().length)}</Text>
            <Text className="stat-label">Registered routes</Text>
          </View>
        </View>
        <View className="auth-meta">
          <Text className="auth-meta-label">Signed in account</Text>
          <Text className="auth-meta-value">{DEMO_EMAIL}</Text>
        </View>
        <Pressable className="auth-btn-secondary" testID="sign-out-btn" onPress={() => setScreenGroup('guest')}>
          <Text className="auth-btn-secondary-text">Sign Out</Text>
        </Pressable>
      </View>
    </View>
  );
}

function PhotoScreen({ title, caption, imageUrl }: { title: string; caption: string; imageUrl: string }) {
  return (
    <View className="auth-page" testID="photo-screen">
      <View className="auth-card">
        <View className="auth-badge">
          <Text className="auth-badge-text">route: /photo</Text>
        </View>
        <Image
          className="photo-hero"
          testID="photo-hero"
          alt="Photo hero"
          source={{ uri: imageUrl }}
          resizeMode="cover"
        />
        <Text className="auth-title" testID="photo-title">
          {title}
        </Text>
        <Text className="auth-subtitle" testID="photo-caption">
          {caption}
        </Text>
      </View>
    </View>
  );
}

function ThreadScreen({ id, tab }: { id: string; tab: string }) {
  return (
    <View className="auth-page" testID="thread-screen">
      <View className="auth-card">
        <View className="auth-badge">
          <Text className="auth-badge-text">route: /thread/$id</Text>
        </View>
        <Text className="auth-title" testID="thread-title">
          {`Thread #${id}`}
        </Text>
        <Text className="auth-subtitle" testID="thread-tab">
          {`tab: ${tab}`}
        </Text>
        <View className="auth-meta">
          <Text className="auth-meta-label">Frame-0 separation</Text>
          <Text className="auth-meta-value">{`params.id=${id} · search.tab=${tab}`}</Text>
        </View>
      </View>
    </View>
  );
}

function LiveScreen({ route: r }: RouteProps<'/live'>) {
  const [count, setCount] = useState(0);
  return (
    <View className="auth-page" testID="live-screen">
      <View className="auth-card">
        <View className="auth-badge">
          <Text className="auth-badge-text">{`route: ${r.path}`}</Text>
        </View>
        <Text className="auth-title">Live dynamic screen</Text>
        <Text className="auth-subtitle">
          Opted out with bake: false — no .baked snapshot is emitted and Hermes boots directly on this screen.
        </Text>
        <View className="auth-meta">
          <Text className="auth-meta-label">Live taps</Text>
          <Text className="auth-meta-value" testID="live-count">
            {`count: ${count}`}
          </Text>
        </View>
        <Pressable className="auth-btn-primary" testID="live-inc-btn" onPress={() => setCount((c) => c + 1)}>
          <Text className="auth-btn-text">Increment</Text>
        </Pressable>
      </View>
    </View>
  );
}

function NotFoundScreen() {
  return (
    <View className="auth-page" testID="not-found-screen">
      <View className="auth-card">
        <View className="auth-badge">
          <Text className="auth-badge-text">route: not-found</Text>
        </View>
        <Text className="auth-title">404 — Screen unavailable</Text>
        <Text className="auth-subtitle">
          The requested route does not exist or belongs to an inactive group. Baked into frames/__notFound.baked for 0
          ms frame-0 fallback without JS.
        </Text>
      </View>
    </View>
  );
}

const appRouter = createRouter(
  [
    // Public query-parameterized route (`route.search.*` from `defaultSearch`).
    route('/photo', {
      defaultSearch: {
        title: 'Featured Photo',
        caption: 'Image and caption bound on frame 0 before Hermes starts.',
        imageUrl: DEFAULT_PHOTO_SVG,
      },
      component: ({ route: r }) => (
        <PhotoScreen title={r.search.title} caption={r.search.caption} imageUrl={r.search.imageUrl} />
      ),
    }),

    // Dynamic path segment (`route.params.id` from `$id`) cleanly separated from query (`route.search.tab`).
    route('/thread/$id', {
      defaultParams: { id: 'demo' },
      defaultSearch: { tab: 'messages' },
      component: ({ route: r }) => <ThreadScreen id={r.params.id} tab={r.search.tab} />,
    }),

    // Per-route `bake: false` opt-out: skips static .baked generation and boots Hermes directly.
    route('/live', {
      bake: false,
      component: ({ route: r }) => <LiveScreen route={r} />,
    }),

    // Mutually-exclusive launch groups persisted via `setScreenGroup(...)`.
    group('guest', [
      route('/login', {
        component: ({ route: r }) => <LoginScreen route={r} />,
      }),
    ]),

    group('auth', [
      route('/main', {
        component: ({ route: r }) => <MainScreen route={r} />,
      }),
    ]),
  ],
  { notFound: NotFoundScreen },
);

export default function App() {
  return <RouterProvider router={appRouter} />;
}
