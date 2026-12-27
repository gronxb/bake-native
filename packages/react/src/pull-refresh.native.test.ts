import { createElement as h, Fragment, useState } from 'react';
import { refreshCases, type PageProps } from '../../core/test/pull-refresh-cases.ts';
import { SHARED_LIST_PROPS } from '../../core/src/list-contract.js';
import { reactRenderer } from './native-reconciler.js';

// The two props are an error until the last target has them: a release bundle does not check a ScrollView again.
(globalThis as any).__BAKE_DEV__ = false;
SHARED_LIST_PROPS.push('refreshing', 'onRefresh');
const { List, ScrollView, View }: any = await import('./index.js');

// The page of `pull-refresh-cases.ts` in core.
function App({ scroller, first, ready }: PageProps) {
  const [{ refreshing, onRefresh, note, gone }, set] = useState(first);
  ready(set);
  const props = { refreshing, onRefresh, style: { height: 100 } };
  return h(
    Fragment,
    null,
    h(View, { accessibilityLabel: `note ${note}` }),
    gone
      ? null
      : scroller === 'List'
        ? h(List, { ...props, data: [1, 2], itemHeight: 20, renderItem: () => h(View) })
        : h(ScrollView, { ...props, horizontal: scroller === 'horizontal' }),
  );
}
refreshCases(reactRenderer, App);
