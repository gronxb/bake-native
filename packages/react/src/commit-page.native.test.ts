import { createElement as h, useLayoutEffect, useState } from 'react';
import { commitPageCases, type PageProps } from '../../core/test/commit-page-cases.ts';
import { Image, List, Pressable, ScrollView, Text, TextInput, View } from './index.js';
import { reactRenderer } from './native-reconciler.js';

const rows = Array.from({ length: 20 }, (_, row) => ({ key: String(row) }));

// The page of `commit-page-cases.ts` in core.
function App({ report, counts }: PageProps) {
  const [mode, setMode] = useState('start');
  const [second, setSecond] = useState(0);
  const [value, setValue] = useState('old');
  const [seen, setSeen] = useState('');
  const saw = (name: string) => {
    report(name, mode);
    setSeen((s) => s + ' ' + name);
  };
  useLayoutEffect(() => {
    if (mode === 'twice') setSecond(1);
  }, [mode]);
  const field = h(TextInput, {
    accessibilityLabel: 'field',
    style: { opacity: second ? 0.5 : 1 },
    value,
    onChangeText: (text: string) => {
      setValue(text);
      saw('input');
    },
    onBlur: () => saw('blur'),
  });
  return h(
    View,
    null,
    ['once', 'twice', 'hide', 'remove'].map((to) =>
      h(Pressable, { key: to, accessibilityLabel: to, onPress: () => setMode(to) }, h(Text, null, to)),
    ),
    h(Pressable, { accessibilityLabel: 'submit', onPress: () => report('submit', value) }, h(Text, null, 'Submit')),
    h(Text, null, 'Mode ' + mode + ' ' + second),
    h(Text, null, 'Seen' + seen),
    mode !== 'remove' && h(View, { style: { display: mode === 'hide' ? 'none' : 'flex' } }, field),
    h(View, { accessibilityLabel: 'box', onLayout: () => saw('layout') }),
    h(ScrollView, { accessibilityLabel: 'scroll', onScroll: () => saw('scroll') }, h(Text, null, 'Row')),
    ['list', 'recycled'].map((name) =>
      h(List<{ key: string }>, {
        key: name,
        className: name,
        recycleItems: name === 'recycled',
        data: rows.slice(0, counts[second]),
        itemHeight: 20,
        style: { height: 40 },
        renderItem: ({ item }) => h(Text, null, 'Row ' + item.key + ' ' + mode),
      }),
    ),
    h(Image, { accessibilityLabel: 'image', source: { uri: 'https://a.test/a.png' }, onLoad: () => saw('load') }),
    h(View, {
      accessibilityLabel: 'moving',
      onTransitionEnd: () => saw('transitionend'),
      onAnimationEnd: () => saw('animationend'),
    }),
  );
}
commitPageCases(reactRenderer, App);
