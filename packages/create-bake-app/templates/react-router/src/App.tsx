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
      <div style={page}>
        <div style={brand}>
          <svg width="32" height="32" viewBox="0 0 64 64" aria-hidden="true" style={{
            color: 'light-dark(#c64d21, #ff8956)',
            transform: lifted ? 'var(--motion-transform, translateY(-6px) rotate(-8deg))' : 'none',
            transition: 'transform 240ms ease-in-out',
          }}>
            <path fill="currentColor" transform="translate(32 30) scale(1.1319) translate(-25.62 -23.32)"
              d="M4.4 46.64L32.56 46.64Q36.96 46.64 38.06 42.24L43.1 22C48.6 19.36 51.24 14.08 50.68 9.24C49.91 1.76 41.55 0 30.11 0C18.67 0 9.43 1.76 4.92 9.24C1.96 14.08 1.96 19.36 6.14 22L1.1 42.24Q0 46.64 4.4 46.64Z" />
          </svg>
          <span style={{ fontSize: '20px', lineHeight: '24px', fontWeight: 700 }}>BakeNative</span>
        </div>
        <div>
          <div style={title}>Hello World</div>
          <div style={hint}>Edit __APP_ENTRY__ and save.</div>
        </div>
        <button type="button" style={primary} onClick={() => router.push('/about/$name', { params: { name: APP } })}>
          Go About
        </button>
        <div>
          <div style={row}>
            <button type="button" style={link} onClick={() => open('https://bake-native.com/docs/quick-start')}>
              Read docs ↗
            </button>
            <button type="button" style={link} onClick={() => open('https://bake-native.com/demo/')}>
              Examples ↗
            </button>
          </div>
          {fallback && <div style={hint}>Open in your browser: {fallback}</div>}
          <div style={agent}>AI agents can start with AGENTS.md.</div>
        </div>
      </div>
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
      <div style={page}>
        <div style={title}>{route.params.name}</div>
        <div style={hint}>This app was built with BakeNative.</div>
        <button type="button" style={primary} onClick={goBack}>Back</button>
      </div>
    </>
  );
}

function Inbox() {
  const router = useRouter<typeof appRouter>();
  return (
    <>
      <Header title="Inbox" />
      <div style={page}>
        <div style={title}>Inbox</div>
        <button type="button" style={primary} onClick={() => router.push('/message')}>Read</button>
      </div>
    </>
  );
}

function Message() {
  const router = useRouter<typeof appRouter>();
  return (
    <>
      <Header title="Message" />
      <div style={page}>
        <div style={title}>Welcome to BakeNative</div>
        <button type="button" style={primary} onClick={() => router.canGoBack() ? router.back() : router.replace('/inbox')}>Inbox</button>
      </div>
    </>
  );
}

function Settings() {
  return (
    <>
      <Header title="Settings" />
      <div style={page}>
        <div style={title}>Settings</div>
        <div style={hint}>Choose a tab to resume where you left off.</div>
      </div>
    </>
  );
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

export default function App() {
  return <RouterProvider router={appRouter} />;
}

const page = {
  position: 'absolute', top: 0, left: 0, width: '100%', minHeight: '100vh',
  boxSizing: 'border-box', padding: '112px 16px',
  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
  gap: '24px', textAlign: 'center', backgroundColor: 'light-dark(#fffcf8, #1c1917)',
  color: 'light-dark(#27211d, #fffaf5)',
} as const;
const row = { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '12px' };
const title = { fontSize: '40px', fontWeight: 700, lineHeight: '48px' };
const hint = { marginTop: '8px', fontSize: '17px', lineHeight: '24px', color: 'light-dark(#625953, #c9bfb6)' };
const button = {
  width: '108px', height: '48px', borderWidth: '0px', borderRadius: '12px', padding: '0px',
  fontSize: '16px', fontWeight: 600, backgroundColor: 'light-dark(#f2eae3, #39332f)',
};
const primary = { ...button, backgroundColor: 'light-dark(#b64018, #ff986c)', color: 'light-dark(white, #24170f)' };
const link = { ...button, backgroundColor: 'transparent', color: 'light-dark(#a63816, #ff986c)' };
const brand = { ...row, gap: '6px' };
const agent = { ...hint, fontSize: '14px' };
