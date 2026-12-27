import { createElement as h } from 'react';
import { firstMountCases } from '../../core/test/first-mount-cases.ts';

// The pages of `first-mount-cases.ts` in core.
const page = (name: string) =>
  function Page({ who = 'app' }: { who?: string }) {
    return h('bake-container', null, h('bake-text', null, `${name} ${who}`));
  };
firstMountCases(() => import('./renderer.js'), page('First'), page('Second'));
