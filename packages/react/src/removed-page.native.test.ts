import { createElement as h, useState } from 'react';
import { removedPageCases, ROWS } from '../../core/test/removed-page-cases.ts';
import { Pressable, Text, View } from './index.js';
import { reactRenderer } from './native-reconciler.js';

// The app of `removed-page-cases.ts` in core.
function App() {
  const [open, setOpen] = useState(false);
  return h(
    View,
    null,
    h(Pressable, { accessibilityLabel: 'open', onPress: () => setOpen(true) }, h(Text, null, 'Open')),
    open &&
      h(
        View,
        null,
        h(Pressable, { accessibilityLabel: 'close', onPress: () => setOpen(false) }, h(Text, null, 'Close')),
        Array.from({ length: ROWS }, (_, row) => h(View, { key: row }, h(Text, null, 'Row ' + row))),
      ),
  );
}
removedPageCases(reactRenderer, App);
