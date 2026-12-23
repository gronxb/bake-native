// Test only (#726): not for merging. The Octane twin of ../stack/src/App.tsx.
import { useEffect, useState } from 'octane';
import { View } from '@bake-native/octane';
import { BottomSheet, Host } from '@bake-native/octane/ui';

export function App({ show = 'closed' }) @{
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (show !== 'open') return;
    const timer = setTimeout(() => setOpen(true), 1000);
    return () => clearTimeout(timer);
  }, [show]);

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
}
