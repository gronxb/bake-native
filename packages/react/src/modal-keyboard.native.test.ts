import { createElement as h, useState } from 'react';
import { modalKeyboardCases, type PageProps } from '../../core/test/modal-keyboard-cases.ts';
import { Modal, Text, useKeyboardState, View } from './index.js';
import { reactRenderer } from './native-reconciler.js';

// The page of `modal-keyboard-cases.ts` in core.
function App({ log, api }: PageProps) {
  const [open, setOpen] = useState(false);
  const { height } = useKeyboardState();
  log(height);
  api.open = () => setOpen(true);
  return h(
    View,
    { style: { paddingBottom: height } },
    h(Text, null, `K ${height}`),
    h(Modal, { visible: open }, h(Text, null, 'Over the page')),
  );
}
modalKeyboardCases(reactRenderer, App);
