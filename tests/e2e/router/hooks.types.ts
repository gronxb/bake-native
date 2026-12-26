import {
  createRouter,
  route,
  usePreventDismiss,
  useRouter as useReactRouter,
  useRouterState,
  useIsFocused,
} from '@bake-native/react-router';
import {
  useRouter as useOctaneRouter,
  usePreventDismiss as useOctanePreventDismiss,
  useRouterState as useOctaneState,
} from '@bake-native/octane-router';

const appRouter = createRouter([
  route('/', { component: () => null }),
  route('/lazy/$id', { lazy: async () => ({ default: ({ route }) => route.params.id }) }),
  route('/thread/$id', { component: () => null, defaultSearch: { tab: 'messages' } }),
]);

function useCheckedNavigation() {
  const react = useReactRouter<typeof appRouter>();
  const octane = useOctaneRouter<typeof appRouter>();
  react.push('/thread/$id', { params: { id: '42' }, search: { tab: 'files' } });
  octane.replace('/thread/$id', { params: { id: '42' } });
  // @ts-expect-error Unknown route.
  react.push('/missing');
  // @ts-expect-error Both bindings retain the required path parameter.
  octane.push('/thread/$id');
  // @ts-expect-error Only the declared search fields are accepted.
  react.replace('/thread/$id', { params: { id: '42' }, search: { filter: 'open' } });
  // @ts-expect-error Native path parameters are strings.
  octane.reset('/thread/$id', { params: { id: 42 } });
  useReactRouter().push('/thread/$id', { params: { id: '42' } });
  useOctaneRouter().back();
}

function useSelectedState() {
  const path: string = useRouterState((state) => state.current.path);
  const depth: number = useOctaneState((state) => state.routes.length);
  const focused: boolean = useIsFocused();
  const state = useRouterState();
  // @ts-expect-error Navigation state is read-only.
  state.routes.pop();
  // @ts-expect-error Internal screen components must never leak into the state.
  useOctaneState((state) => state.current.entry);
  return { path, depth, focused };
}

export function useHeldScreen(unsaved: boolean) {
  usePreventDismiss(unsaved, () => {});
  useOctanePreventDismiss(unsaved, () => {});
  // @ts-expect-error The app has to hear of a try.
  usePreventDismiss(unsaved);
}
