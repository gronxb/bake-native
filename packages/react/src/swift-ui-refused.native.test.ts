import { createElement as h, Fragment, useState } from 'react';
import { refusedValueCases, type PageProps } from '../../core/test/swift-ui-refused-cases.ts';
import { Host, Picker, Tab, TabView, Text, TextField, Toggle, tag } from '@bake-native/react/ui/swift-ui';
import { reactRenderer } from './native-reconciler.js';

// The page of `swift-ui-refused-cases.ts` in core.
function App({ first, ready }: PageProps) {
  const [{ isOn, onIsOnChange, selection, onSelectionChange, tab, onTabChange, note, gone, away }, set] =
    useState(first);
  ready(set);
  return h(
    Fragment,
    null,
    away
      ? null
      : h(
          Host,
          null,
          gone ? null : h(Toggle, { label: 'Name', isOn, onIsOnChange }),
          h(
            Picker<string>,
            { label: 'Sort', selection, onSelectionChange },
            h(Text, { modifiers: [tag('name')] }, 'Name'),
            h(Text, { modifiers: [tag('date')] }, 'Date'),
          ),
          h(TextField, { label: 'Filter', text: 'app' } as object),
          h(Text, null, note ?? ''),
        ),
    h(
      Host,
      null,
      h(Toggle, { label: 'Second', isOn: true }),
      h(
        TabView<string>,
        { selection: tab, onSelectionChange: onTabChange },
        h(Tab, { value: 'one', title: 'One' }),
        h(Tab, { value: 'two', title: 'Two' }),
      ),
    ),
  );
}
refusedValueCases(reactRenderer, App);
