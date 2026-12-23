// Test only (#726): not for merging. The real BottomSheet, taller than the window, opened from a
// card that is offset and smaller than the window. See probes/726-sheet/run.ts.
import { View } from '@bake-native/react';
import { BottomSheet, Host } from '@bake-native/react/ui';
import { useEffect, useState } from 'react';

export default function App({ show = 'closed' }: { show?: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (show !== 'open') return;
    const timer = setTimeout(() => setOpen(true), 1000);
    return () => clearTimeout(timer);
  }, [show]);
  return (
    <View style={{ backgroundColor: '#ffffff' }}>
      <View style={{ height: 400, backgroundColor: '#2563eb' }} />
      <Host>
        <BottomSheet isPresented={open} onIsPresentedChange={setOpen} accessibilityLabel="Tall sheet">
          <View style={{ height: 2400 }}>
            <View style={{ height: 240, backgroundColor: '#e11d8f' }} />
          </View>
        </BottomSheet>
      </Host>
    </View>
  );
}
