import { useLayoutEffect, useRef, useState } from 'octane';
import { observeWebScreenStackHeight } from '@bake-native/core/host';
import { createScreenHost } from '@bake-native/screens';

const WEB = import.meta.env.BAKE_TARGET === 'web';
function ScreenBox(p) @{
  @if (WEB) {
    <div ref={p.ref} id={p.id} style={p.style}>{p.children}</div>
  } @else {
    <bake-container id={p.id} style={p.style}>{p.children}</bake-container>
  }
}

export function ScreenStack({ screens, renderScreen, onDismiss, onDismissPrevented, stackId, active = true }) @{
  const containerRef = useRef(null);
  const [webHeight, setWebHeight] = useState('100%');
  const [host] = useState(() => createScreenHost(screens, stackId));
  const [pages, setPages] = useState(host.initial);
  useLayoutEffect(() => host.connect(setPages), [host]);
  useLayoutEffect(() => { if (stackId) host.activate(active); }, [host, stackId, active]);
  useLayoutEffect(() => host.update(screens, onDismiss, onDismissPrevented), [host, screens, onDismiss, onDismissPrevented]);
  useLayoutEffect(() => {
    if (!WEB || !active) return;
    return observeWebScreenStackHeight(containerRef.current, setWebHeight);
  }, [active]);
  <ScreenBox ref={WEB ? containerRef : undefined} id={host.containerId} style={!active ? { display: 'none' } : { position: 'relative', width: '100%', height: WEB ? webHeight : '100vh' }}>
    @for (const slot of host.slots(pages, screens); key slot.id) {
      <ScreenBox id={slot.id} style={slot.hidden ? { display: 'none' } : { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', overflow: 'auto' }}>
        @for (const screen of slot.screen ? [slot.screen] : []; key screen.key) {
          <>{renderScreen(screen)}</>
        }
      </ScreenBox>
    }
  </ScreenBox>
}
