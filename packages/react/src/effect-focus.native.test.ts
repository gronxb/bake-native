import { createElement as h, useEffect, useLayoutEffect, useState } from 'react';
import { effectFocusCases, type PageProps } from '../../core/test/effect-focus-cases.ts';
import { Pressable, Text, View } from './index.js';
import { reactRenderer } from './native-reconciler.js';

// The page of `effect-focus-cases.ts` in core.
function App({ kind, hook, quiet, call, log, live, api }: PageProps) {
  const [n, setN] = useState(0);
  const [f, setF] = useState(0);
  log('render');
  api.bump = () => setN((v) => v + 1);
  const heard = (type: string) => () => {
    log(`${type}(n${n} f${f})`);
    setF((v) => v + 1);
  };
  useLayoutEffect(() => {
    if (hook === 'layout' && live()) call();
  }, [n]);
  useEffect(() => {
    if (hook === 'effect' && live()) call();
  }, [n]);
  const box = {
    accessibilityLabel: 'box',
    onFocus: heard('focus'),
    onBlur: quiet ? undefined : heard('blur'),
  };
  return h(
    View,
    null,
    h(Pressable, { accessibilityLabel: 'go', onPress: () => setN((v) => v + 1) }, h(Text, null, 'Go')),
    kind === 'view' ? h(View, { tabIndex: 0, ...box }) : h(Pressable, box, h(Text, null, 'Box')),
    h(Text, null, `N ${n} F ${f}`),
  );
}
effectFocusCases(reactRenderer, App);
