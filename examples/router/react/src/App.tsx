import { useState } from 'react';
import { Header } from '@bake-native/react/ui';
import {
  createRouter,
  tab,
  tabs,
  group,
  route,
  RouterProvider,
  useRouter,
  useRouterState,
  useIsFocused,
  setScreenGroup,
  type RouteProps,
  type ScreenTransition,
} from '@bake-native/react-router';
import '../../src/styles.css';

interface TransitionPresetItem {
  readonly id: string;
  readonly label: string;
  readonly bg: string;
  readonly detail: string;
  readonly transition: ScreenTransition;
}

const TRANSITION_PRESETS: readonly TransitionPresetItem[] = [
  { id: 'default', label: 'default', bg: '#0d5c63', detail: 'Platform default push', transition: { template: 'default' } },
  { id: 'none', label: 'none', bg: '#334155', detail: 'Instant swap without motion', transition: { template: 'none' } },
  { id: 'fade', label: 'fade', bg: '#4f46e5', detail: 'Cross-fade · 360ms easeInOut', transition: { template: 'fade', context: { duration: 360, easing: 'easeInOut' } } },
  { id: 'fadeFromBottom', label: 'fadeFromBottom', bg: '#c84b31', detail: '16% rise + fade · 500ms', transition: { template: 'fadeFromBottom', context: { duration: 500, easing: 'emphasizedDecelerate', distance: '16%' } } },
  { id: 'fadeFromTop', label: 'fadeFromTop', bg: '#b45309', detail: '56dp drop + fade · 500ms', transition: { template: 'fadeFromTop', context: { duration: 500, distance: 56 } } },
  { id: 'slideFromRight', label: 'slideFromRight', bg: '#1d6f42', detail: 'Conveyor slide right · 450ms', transition: { template: 'slideFromRight', context: { duration: 450, easing: 'standard' } } },
  { id: 'slideFromLeft', label: 'slideFromLeft', bg: '#0f766e', detail: 'Conveyor slide left · 450ms', transition: { template: 'slideFromLeft', context: { duration: 450, easing: [0.2, 0, 0, 1] } } },
  { id: 'slideFromBottom', label: 'slideFromBottom', bg: '#7c2d12', detail: 'Bottom sheet slide · 450ms', transition: { template: 'slideFromBottom', context: { duration: 450 } } },
  { id: 'slideFromTop', label: 'slideFromTop', bg: '#6b21a8', detail: 'Top drop slide · 450ms', transition: { template: 'slideFromTop', context: { duration: 450 } } },
  { id: 'iosFromRight', label: 'iosFromRight', bg: '#1e3a8a', detail: '30% parallax right · 450ms', transition: { template: 'iosFromRight', context: { duration: 450 } } },
  { id: 'iosFromLeft', label: 'iosFromLeft', bg: '#9d174d', detail: '30% parallax left · 450ms', transition: { template: 'iosFromLeft', context: { duration: 450 } } },
];

const STAGE_BG: Record<string, string> = {
  ...Object.fromEntries(TRANSITION_PRESETS.map((p) => [p.id, p.bg])),
  'replaced-push': '#047857',
  'replaced-pop': '#be123c',
};

const REPLACE_DETAIL: Record<string, string> = {
  'replaced-push': 'Replaced with push motion',
  'replaced-pop': 'Replaced with pop motion',
};

function Trips() {
  const router = useRouter<typeof appRouter>();
  const [visits, setVisits] = useState(0);
  const [backResult, setBackResult] = useState('');
  function back() {
    setBackResult(router.canGoBack() ? 'Going back' : 'Already at start');
    router.back();
  }
  function open() {
    setVisits(visits + 1);
    router.push('/city/$id', { params: { id: 'Kyoto' }, search: { tab: 'map' } });
  }
  return (
    <main>
      <Header title="Itinerary" rightItems={[{ id: 'action', title: 'Explore' }]} onItemPress={open} />
      <h1>My trips</h1>
      <p>{'Trips opened ' + visits}</p>
      <button onClick={open}>Open Kyoto</button>
      <button onClick={back}>Try back</button>
      <p>{backResult}</p>
      <button onClick={() => setScreenGroup('library')}>Browse tabs</button>
      <button onClick={() => router.push('/transitions')}>Transitions</button>
    </main>
  );
}

function TransitionsLab() {
  const router = useRouter<typeof appRouter>();
  const [runs, setRuns] = useState(0);
  function openPreset(item: TransitionPresetItem) {
    setRuns((n) => n + 1);
    router.push('/transition/$preset', {
      params: { preset: item.id },
      transition: item.transition,
    });
  }
  return (
    <main className="lab">
      <Header title="Transitions" />
      <div className="lab-header">
        <h1>Transition templates</h1>
        <p className="lab-subtitle">{'Built-in stack motion · ' + runs + ' played'}</p>
      </div>
      <div className="lab-grid">
        {TRANSITION_PRESETS.map((item) => (
          <button key={item.id} onClick={() => openPreset(item)}>
            {item.label}
          </button>
        ))}
      </div>
      <button className="lab-back" onClick={() => router.back()}>Back to trips</button>
    </main>
  );
}

function TransitionStage({ route }: RouteProps<'/transition/$preset'>) {
  const router = useRouter<typeof appRouter>();
  const preset = route.params.preset;
  const info = TRANSITION_PRESETS.find((item) => item.id === preset);
  const bg = STAGE_BG[preset] ?? '#0d5c63';
  const detail = info ? info.detail : (REPLACE_DETAIL[preset] ?? 'Atomic replace target');
  return (
    <main className="stage" style={{ background: bg }}>
      <Header title={preset} />
      <div className="stage-card">
        <p className="stage-eyebrow">{info ? 'Built-in template' : 'Atomic replace'}</p>
        <h1>{preset}</h1>
        <p className="stage-detail">{detail}</p>
      </div>
      <button
        onClick={() =>
          router.replace('/transition/$preset', {
            params: { preset: 'replaced-push' },
            transition: { template: 'slideFromRight', replaceAnimation: 'push', context: { duration: 450 } },
          })
        }
      >
        Replace push
      </button>
      <button
        onClick={() =>
          router.replace('/transition/$preset', {
            params: { preset: 'replaced-pop' },
            transition: { template: 'fadeFromBottom', replaceAnimation: 'pop', context: { duration: 450 } },
          })
        }
      >
        Replace pop
      </button>
      <button onClick={() => router.back()}>Done</button>
    </main>
  );
}

function City({ route }: RouteProps<'/city/$id', { tab: string }>) {
  const router = useRouter<typeof appRouter>();
  const focused = useIsFocused();
  const canGoBack = useRouterState((state) => state.canGoBack);
  const [stars, setStars] = useState(0);
  return (
    <main>
      <Header
        title={route.params.id + ' · ' + stars}
        rightItems={[{ id: 'action', title: 'Save' }]}
        onItemPress={() => setStars(stars + 1)}
      />
      <h1>{route.params.id + ' ' + route.search.tab}</h1>
      <p>{focused ? (canGoBack ? 'Previous stop available' : 'Start of trip') : 'Trip paused'}</p>
      <button onClick={() => setStars(stars + 1)}>{'Stars ' + stars}</button>
      <button onClick={() => router.push('/city/$id', { params: route.params })}>Open guide</button>
      <button onClick={() => router.replace('/city/$id', { params: { id: 'Osaka' } })}>Replace with Osaka</button>
      <button onClick={() => router.back()}>Previous stop</button>
      <button onClick={() => router.pop(2)}>Back two stops</button>
      <button onClick={() => router.popToTop()}>All trips</button>
      <button onClick={() => router.reset('/')}>Start over</button>
      <button onClick={() => setScreenGroup('guest')}>Sign out</button>
    </main>
  );
}

function Login() {
  return (
    <main>
      <h1>Signed out</h1>
      <button onClick={() => setScreenGroup('traveler')}>Sign in</button>
    </main>
  );
}

function Missing() {
  return (
    <main>
      <h1>Trip not found</h1>
    </main>
  );
}

function Places() {
  const router = useRouter<typeof appRouter>();
  return (
    <main>
      <Header title="Places" />
      <button onClick={() => router.push('/museum')}>Open museum</button>
      <button onClick={() => router.push('/about')}>Go About</button>
      <button onClick={() => setScreenGroup('traveler')}>Exit tabs</button>
    </main>
  );
}

function Notes() {
  const router = useRouter<typeof appRouter>();
  return (
    <main>
      <Header title="Notes" />
      <button onClick={() => router.push('/note')}>Read note</button>
      <button onClick={() => setScreenGroup('traveler')}>Exit tabs</button>
    </main>
  );
}

function About() {
  const router = useRouter<typeof appRouter>();
  return (
    <main>
      <Header title="About" />
      <button onClick={() => router.back()}>Back to places</button>
    </main>
  );
}

function Museum() {
  const router = useRouter<typeof appRouter>();
  const [count, setCount] = useState(0);
  return (
    <main>
      <Header title="Museum" />
      <button onClick={() => setCount(count + 1)}>{'Tickets ' + count}</button>
      <button onClick={() => router.back()}>Leave museum</button>
      <button onClick={() => setScreenGroup('traveler')}>Exit tabs</button>
    </main>
  );
}

function Note() {
  const router = useRouter<typeof appRouter>();
  return (
    <main>
      <Header title="Note" />
      <button onClick={() => router.back()}>Close note</button>
      <button onClick={() => setScreenGroup('traveler')}>Exit tabs</button>
    </main>
  );
}

const appRouter = createRouter(
  [
    group('traveler', [
      route('/', { component: Trips }),
      route('/city/$id', { component: City, defaultParams: { id: 'Kyoto' }, defaultSearch: { tab: 'guide' } }),
      route('/transitions', { component: TransitionsLab }),
      route('/transition/$preset', { component: TransitionStage, defaultParams: { preset: 'default' } }),
    ]),
    group('library', [tabs([
      tab('places', {title:'Places',icon:'home',hideTabBarOn:['/about'],routes:[
        route('/places', {component: Places}), route('/museum', {component: Museum}), route('/about', {component: About}),
      ]}),
      tab('notes', {title:'Notes',icon:'inbox',routes:[
        route('/notes', {component: Notes}), route('/note', {component: Note}),
      ]}),
    ])]),
    group('guest', [route('/login', { component: Login })]),
  ],
  { notFound: Missing },
);

export function App() {
  return <RouterProvider router={appRouter} />;
}
