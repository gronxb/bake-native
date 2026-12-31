import { useEffect, useState } from 'react';
import { defineCustomView, Pressable, View, type ViewProps } from '@bake-native/react';
import { FrameSample } from '../native/frame-sample/FrameSample.native';

const Swatch = defineCustomView<ViewProps & { phase: string }>({
  name: 'SampleSwatch',
  serializePayload: ({ phase }) => ({ phase }),
});

export function FrameSamplePanel() {
  const [phase, setPhase] = useState('pending');
  useEffect(() => {
    if (FrameSample.viewName === 'SampleSwatch') setPhase('initial');
  }, []);
  if (phase === 'pending') return null;
  return (
    <View style={{ flexDirection: 'row', gap: 12 }}>
      <View style={{ width: 64, height: 64, backgroundColor: '#7733cc' }}>
        {phase !== 'removed' && <Swatch phase={phase} style={{ width: 64, height: 64 }} />}
      </View>
      <Pressable className="action" onPress={() => setPhase('advance')}>
        Advance frame
      </Pressable>
      <Pressable className="action" onPress={() => setPhase('removed')}>
        Remove frame
      </Pressable>
    </View>
  );
}
