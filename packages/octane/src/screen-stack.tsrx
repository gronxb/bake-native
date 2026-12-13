import { useLayoutEffect, useState } from 'octane';
import { createScreenHost } from '@bake-native/screens';

export function ScreenStack({ screens, renderScreen, onDismiss, stackId, active = true }) @{
  const [host] = useState(() => createScreenHost(screens, stackId));
  const [pages, setPages] = useState(host.initial);
  useLayoutEffect(() => host.connect(setPages), [host]);
  useLayoutEffect(() => { if (stackId) host.activate(active); }, [host, stackId, active]);
  useLayoutEffect(() => host.update(screens, onDismiss), [host, screens, onDismiss]);
  <div id={host.containerId} style={!active ? { display: 'none' } : { position: 'relative', width: '100%', height: '100vh' }}>
    @for (const slot of host.slots(pages, screens); key slot.id) {
      <div id={slot.id} style={slot.hidden ? { display: 'none' } : { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', overflow: 'auto' }}>
        @for (const screen of slot.screen ? [slot.screen] : []; key screen.key) {
          <>{renderScreen(screen)}</>
        }
      </div>
    }
  </div>
}
