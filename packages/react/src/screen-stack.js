import { createElement, Fragment, useLayoutEffect, useState } from 'react';
import { createScreenHost } from '@bake-native/screens';

import { useNativeHost } from './host-target.js';

export { TabBar } from './ui/navigation.js';

export function ScreenStack({ screens, renderScreen, onDismiss, stackId, active = true }) {
  const native = useNativeHost();
  const [host] = useState(() => createScreenHost(screens, stackId));
  const [pages, setPages] = useState(host.initial);
  useLayoutEffect(() => host.connect(setPages), [host]);
  useLayoutEffect(() => {
    if (stackId) host.activate(active);
  }, [host, stackId, active]);
  useLayoutEffect(() => host.update(screens, onDismiss), [host, screens, onDismiss]);
  return createElement(
    native ? 'bake-container' : 'div',
    {
      id: host.containerId,
      style: !active ? { display: 'none' } : { position: 'relative', width: '100%', height: '100vh' },
    },
    host.slots(pages, screens).map(({ id, screen, hidden }) =>
      createElement(
        native ? 'bake-container' : 'div',
        {
          key: id,
          id,
          style: hidden
            ? { display: 'none' }
            : { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', overflow: 'auto' },
        },
        screen && createElement(Fragment, { key: screen.key }, renderScreen(screen)),
      ),
    ),
  );
}
