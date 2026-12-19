import './styles.css';
import { useEffect, useState } from 'react';
import { Dimensions, PixelRatio, Text, View, useWindowDimensions } from '@bake-native/react';

function FontScaleReadings() {
  const win = useWindowDimensions();
  const [dimsScale, setDimsScale] = useState(() => Dimensions.get('window').fontScale);
  const [prScale, setPrScale] = useState(() => PixelRatio.getFontScale());

  useEffect(() => {
    const sync = () => {
      setDimsScale(Dimensions.get('window').fontScale);
      setPrScale(PixelRatio.getFontScale());
    };
    sync();
    const sub = Dimensions.addEventListener('change', sync);
    return () => sub.remove();
  }, []);

  const fmt = (n: number) => Number(n.toFixed(3));
  return (
    <Text className="readings" testID="font-scale-readings">
      {`dims=${fmt(dimsScale)} pr=${fmt(prScale)} hook=${fmt(win.fontScale)}`}
    </Text>
  );
}

export default function App() {
  // First render stays free of Dimensions/PixelRatio reads so frame.baked builds cleanly.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  return (
    <View testID="font-scale-stage" className="stage">
      <View testID="px-ref" className="px-ref" />
      <View testID="rem-box" className="rem-box" />
      <Text testID="rn-rem-text" style={{ fontSize: 16, lineHeight: 24, color: '#0f172a' }}>
        RN numeric rem
      </Text>
      <Text testID="css-rem-text" className="css-rem-text">
        CSS rem heading
      </Text>
      <Text testID="fixed-px-text" className="fixed-px-text">
        Fixed px label
      </Text>
      {hydrated ? (
        <FontScaleReadings />
      ) : (
        <Text className="readings" testID="font-scale-readings">
          baked-first-frame
        </Text>
      )}
    </View>
  );
}
