import { Text, View, defineCustomView, type ViewProps } from '@bake-native/react';
import { useState } from 'react';
import './styles.css';

type ProbeProps = ViewProps & { imageInLayer: boolean; onCapture: () => void };
const ComposeBlurProbe = defineCustomView<ProbeProps>({
  name: 'ComposeBlurProbe',
  props: ['imageInLayer'],
  events: ['capture'],
});

const Counter = defineCustomView<ViewProps>({ name: 'ComposeBlurProbeCounter', props: [], events: [] });

// The probe asks for a capture; each new count is a commit, which draws the page into the blur once.
function Case({ name, imageInLayer }: { name: string; imageInLayer: boolean }) {
  const [captures, setCaptures] = useState(0);
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={{ fontSize: 14 }}>{`${name}, captures asked for: ${captures}`}</Text>
      <View style={{ position: 'relative', height: 290 }}>
        <ComposeBlurProbe
          imageInLayer={imageInLayer}
          onCapture={() => setCaptures((n) => n + 1)}
          style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 290 }}
        />
        <Counter style={{ position: 'absolute', left: 210, top: 0, width: 20, height: 20 }} />
        {captures > 0 ? (
          <View className="glass" />
        ) : null}
      </View>
    </View>
  );
}

export default function App() {
  return (
    <View style={{ flex: 1, padding: 12, paddingTop: 48, backgroundColor: '#ffffff' }}>
      <Case name="image in a graphicsLayer" imageInLayer />
      <Case name="image in the view itself" imageInLayer={false} />
    </View>
  );
}
