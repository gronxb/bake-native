import { Pressable, Text, View } from '@bake-native/octane';
import { useState } from 'octane';
import { Header } from '@bake-native/octane/ui';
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
} from '@bake-native/octane-router';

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

function Trips() @{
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
  <View accessibilityRole="main" class="screen">
    <Header title="Itinerary" tintColor="#be123c" rightItems={[{ id: 'action', title: 'Explore' }]} onItemPress={open} />
    <Text accessibilityRole="heading" class="heading">My trips</Text>
    <Text>{'Trips opened ' + visits}</Text>
    <Pressable class="action" onPress={open}>Open Kyoto</Pressable>
    <Pressable class="action" onPress={back}>Try back</Pressable>
    <Text>{backResult}</Text>
    <Pressable class="action" onPress={() => setScreenGroup('library')}>Browse tabs</Pressable>
    <Pressable class="action" onPress={() => router.push('/transitions')}>Transitions</Pressable>
  </View>
}

function TransitionsLab() @{
  const router = useRouter<typeof appRouter>();
  const [runs, setRuns] = useState(0);
  function openPreset(item: TransitionPresetItem) {
    setRuns(runs + 1);
    router.push('/transition/$preset', {
      params: { preset: item.id },
      transition: item.transition,
    });
  }
  <View accessibilityRole="main" class="screen lab">
    <Header title="Transitions" />
    <View class="lab-header">
      <Text accessibilityRole="heading" class="heading">Transition templates</Text>
      <Text class="lab-subtitle">{'Built-in stack motion · ' + runs + ' played'}</Text>
    </View>
    <View class="lab-grid">
      @for (const item of TRANSITION_PRESETS; key item.id) {
        <Pressable class="action" onPress={() => openPreset(item)}>{item.label}</Pressable>
      }
    </View>
    <Pressable class="action lab-back" onPress={() => router.back()}>Back to trips</Pressable>
  </View>
}

function TransitionStage({ route }: RouteProps<'/transition/$preset'>) @{
  const router = useRouter<typeof appRouter>();
  const preset = route.params.preset;
  const info = TRANSITION_PRESETS.find((item) => item.id === preset);
  const bg = STAGE_BG[preset] ?? '#0d5c63';
  const detail = info ? info.detail : (REPLACE_DETAIL[preset] ?? 'Atomic replace target');
  <View accessibilityRole="main" class="screen stage" style={{ backgroundColor: bg }}>
    <Header title={preset} />
    <View class="stage-card">
      <Text class="stage-eyebrow">{info ? 'Built-in template' : 'Atomic replace'}</Text>
      <Text accessibilityRole="heading" class="heading">{preset}</Text>
      <Text class="stage-detail">{detail}</Text>
    </View>
    <Pressable class="action"
      onPress={() =>
        router.replace('/transition/$preset', {
          params: { preset: 'replaced-push' },
          transition: { template: 'slideFromRight', replaceAnimation: 'push', context: { duration: 450 } },
        })
      }
    >
      Replace push
    </Pressable>
    <Pressable class="action"
      onPress={() =>
        router.replace('/transition/$preset', {
          params: { preset: 'replaced-pop' },
          transition: { template: 'fadeFromBottom', replaceAnimation: 'pop', context: { duration: 450 } },
        })
      }
    >
      Replace pop
    </Pressable>
    <Pressable class="action" onPress={() => router.back()}>Done</Pressable>
  </View>
}

function City({ route }: RouteProps<'/city/$id', { tab: string }>) @{
  const router = useRouter<typeof appRouter>();
  const focused = useIsFocused();
  const canGoBack = useRouterState((state) => state.canGoBack);
  const [stars, setStars] = useState(0);
  <View accessibilityRole="main" class="screen">
    <Header
      title={route.params.id + ' · ' + stars}
      rightItems={[{ id: 'action', title: 'Save' }]}
      onItemPress={() => setStars(stars + 1)}
    />
    <Text accessibilityRole="heading" class="heading">{route.params.id + ' ' + route.search.tab}</Text>
    <Text>{focused ? (canGoBack ? 'Previous stop available' : 'Start of trip') : 'Trip paused'}</Text>
    <Pressable class="action" onPress={() => setStars(stars + 1)}>{'Stars ' + stars}</Pressable>
    <Pressable class="action" onPress={() => router.push('/city/$id', { params: route.params })}>Open guide</Pressable>
    <Pressable class="action" onPress={() => router.replace('/city/$id', { params: { id: 'Osaka' } })}>Replace with Osaka</Pressable>
    <Pressable class="action" onPress={() => router.back()}>Previous stop</Pressable>
    <Pressable class="action" onPress={() => router.pop(2)}>Back two stops</Pressable>
    <Pressable class="action" onPress={() => router.popToTop()}>All trips</Pressable>
    <Pressable class="action" onPress={() => router.reset('/')}>Start over</Pressable>
    <Pressable class="action" onPress={() => setScreenGroup('guest')}>Sign out</Pressable>
  </View>
}

function Login() @{
  <View accessibilityRole="main" class="screen signed-out">
    <Text accessibilityRole="heading" class="heading">Signed out</Text>
    <Pressable class="action" onPress={() => setScreenGroup('traveler')} testID="sign-in">Sign in</Pressable>
  </View>
}

function Missing() @{
  <View accessibilityRole="main" class="screen"><Text accessibilityRole="heading" class="heading">Trip not found</Text></View>
}

function Places() @{
  const router = useRouter<typeof appRouter>();
  <View accessibilityRole="main" class="screen">
    <Header title="Places" />
    <Pressable class="action" onPress={() => router.push('/museum')}>Open museum</Pressable>
    <Pressable class="action" onPress={() => router.push('/about')}>Go About</Pressable>
    <Pressable class="action" onPress={() => setScreenGroup('traveler')}>Exit tabs</Pressable>
  </View>
}

function Notes() @{
  const router = useRouter<typeof appRouter>();
  <View accessibilityRole="main" class="screen">
    <Header title="Notes" />
    <Pressable class="action" onPress={() => router.push('/note')}>Read note</Pressable>
    <Pressable class="action" onPress={() => setScreenGroup('traveler')}>Exit tabs</Pressable>
  </View>
}

function About() @{
  const router = useRouter<typeof appRouter>();
  <View accessibilityRole="main" class="screen">
    <Header title="About" />
    <Pressable class="action" onPress={() => router.back()}>Back to places</Pressable>
  </View>
}

function Museum() @{
  const router = useRouter<typeof appRouter>();
  const [count, setCount] = useState(0);
  <View accessibilityRole="main" class="screen">
    <Header title="Museum" />
    <Pressable class="action" onPress={() => setCount(count + 1)}>{'Tickets ' + count}</Pressable>
    <Pressable class="action" onPress={() => router.back()}>Leave museum</Pressable>
    <Pressable class="action" onPress={() => setScreenGroup('traveler')}>Exit tabs</Pressable>
  </View>
}

function Note() @{
  const router = useRouter<typeof appRouter>();
  <View accessibilityRole="main" class="screen">
    <Header title="Note" />
    <Pressable class="action" onPress={() => router.back()}>Close note</Pressable>
    <Pressable class="action" onPress={() => setScreenGroup('traveler')}>Exit tabs</Pressable>
  </View>
}

const appRouter = createRouter([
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
], { notFound: Missing });

export function App() @{
  <RouterProvider router={appRouter} />
}
