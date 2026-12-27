import { createRouter, group, route, tab, tabs, type ScreenTransition } from '@bake-native/router-core';
import { route as octaneRoute } from '@bake-native/octane-router';
import { route as reactRoute } from '@bake-native/react-router';
import { pushScreen, replaceScreen } from '@bake-native/screens';

const router = createRouter([
  route('/', { component: () => null }),
  group('member', [
    route('/photo/$id/edit', {
      defaultSearch: { tab: 'crop' },
      component: ({ route }) => route.params.id + route.search.tab,
    }),
  ]),
]);

router.push('/');
router.push('/', { transition: { template: 'default' } });
router.push('/', { transition: { template: 'none' } });
router.push('/', { transition: { template: 'slideFromRight', context: { duration: 350, easing: 'emphasized' } } });
router.push('/', { transition: { template: 'fadeFromBottom', context: { distance: '12%', easing: [0.2, 0, 0, 1] } } });
router.push('/', { transition: { template: 'fadeFromTop', context: { distance: 48, duration: 400 } } });
router.push('/', { transition: { template: 'zoom', context: { sourceId: 'thumb', destinationId: 'hero' } } });
// Unregistered custom host templates still accept arbitrary ScreenArguments context.
router.push('/', { transition: { template: 'wholePage', context: { sourceId: 'thumb', customFlag: true } } });
// Discriminated union values pass directly to push/replace.
const dynamicTransition: ScreenTransition = {
  template: 'fadeFromBottom',
  context: { duration: 300, distance: '10%' },
};
router.push('/', { transition: dynamicTransition });
router.replace('/photo/$id/edit', {
  params: { id: '42' },
  search: { tab: 'colors' },
  transition: { template: 'iosFromRight', replaceAnimation: 'push', context: { duration: 250 } },
});
pushScreen('/detail', { template: 'fade', context: { duration: 200, easing: 'easeOut' } });
replaceScreen('/detail', { template: 'slideFromBottom', replaceAnimation: 'pop', context: { duration: 300 } });

// @ts-expect-error Untimed preset 'default' does not accept duration.
router.push('/', { transition: { template: 'default', context: { duration: 200 } } });
// @ts-expect-error Untimed preset 'none' does not accept easing.
router.push('/', { transition: { template: 'none', context: { easing: 'linear' } } });
// @ts-expect-error Timed preset 'slideFromRight' does not accept distance.
router.push('/', { transition: { template: 'slideFromRight', context: { distance: '10%' } } });
// @ts-expect-error 'zoom' requires context.sourceId.
router.push('/', { transition: { template: 'zoom' } });
// @ts-expect-error 'zoom' does not accept duration.
router.push('/', { transition: { template: 'zoom', context: { sourceId: 'thumb', duration: 300 } } });
// @ts-expect-error Unknown easing name is rejected on timed presets.
router.push('/', { transition: { template: 'fade', context: { easing: 'bounce' } } });
// @ts-expect-error Distance string must be a percentage like '12%'.
router.push('/', { transition: { template: 'fadeFromBottom', context: { distance: '12px' } } });
// @ts-expect-error pushScreen enforces per-template context too.
pushScreen('/detail', { template: 'slideFromLeft', context: { distance: '8%' } });
router.pop();
router.pop(2);
router.popToTop();
router.reset('/');
router.reset('/photo/$id/edit', { params: { id: '42' }, search: { tab: 'crop' } });
// @ts-expect-error Reset requires the same path parameters as push.
router.reset('/photo/$id/edit');
// @ts-expect-error Reset only accepts registered routes.
router.reset('/missing');
// @ts-expect-error Navigate by registered pattern, including inside groups.
router.push('/photo/42/edit');
// @ts-expect-error Every visit supplies the path parameter, even before a static suffix.
router.push('/photo/$id/edit');
// @ts-expect-error Path parameters use the same string values as cold launches.
router.push('/photo/$id/edit', { params: { id: 42 } });
// @ts-expect-error Only search keys declared by this route are available.
router.replace('/photo/$id/edit', { params: { id: '42' }, search: { filter: 'warm' } });
// @ts-expect-error The home route has no search fields.
router.push('/', { search: { tab: 'colors' } });

const tabRouter = createRouter([
  tabs([
    tab('home', { title: 'Home', icon: 'home', routes: [route('/', { component: () => null })] }),
    tab('inbox', { title: 'Inbox', icon: 'inbox', routes: [route('/message/$id', { component: () => null })] }),
  ]),
]);
tabRouter.switchTab('inbox');
tabRouter.push('/message/$id', { params: { id: 'a' } });
// @ts-expect-error A tab name is not a route.
tabRouter.push('home');
// @ts-expect-error Tab names come from the declarations.
tabRouter.switchTab('missing');
// @ts-expect-error Dynamic routes inside tabs still require params.
tabRouter.push('/message/$id');

// A route can load its component when it opens. The router is typed the same.
const About = ({ route }: { route: { path: string } }) => route.path;
const lazyRouter = createRouter([
  route('/', { lazy: async () => ({ default: About }) }),
  route('/about', { lazy: () => Promise.resolve(About) }),
  route('/loaded', { lazy: () => ({ default: About }) }),
  route('/user/$id', { defaultSearch: { tab: 'posts' }, lazy: async () => ({ default: About }) }),
]);
lazyRouter.push('/about');
lazyRouter.push('/user/$id', { params: { id: '1' }, search: { tab: 'likes' } });
// @ts-expect-error The path still names its parameters.
lazyRouter.push('/user/$id');
// @ts-expect-error A module without a default export is no screen.
route('/about', { lazy: async () => ({ About }) });
// @ts-expect-error A route needs a component or a loader.
route('/about', {});

// Both renderers give out the same `route`.
export const bothRenderers = [
  createRouter([octaneRoute('/', { component: () => null }), octaneRoute('/about', { lazy: async () => About })]),
  createRouter([reactRoute('/', { component: () => null }), reactRoute('/about', { lazy: async () => About })]),
];
