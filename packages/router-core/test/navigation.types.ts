import { createRouter, group, route, tab, tabs } from '@bake-native/router-core';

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
router.replace('/photo/$id/edit', { params: { id: '42' }, search: { tab: 'colors' } });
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
