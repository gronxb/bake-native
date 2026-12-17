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
    <div className="readings" data-testid="font-scale-readings">
      {`dims=${fmt(dimsScale)} pr=${fmt(prScale)} hook=${fmt(win.fontScale)}`}
    </div>
  );
}

export default function App() {
  // First render stays free of Dimensions/PixelRatio reads so frame.baked builds cleanly.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  return (
    <View testID="font-scale-stage" className="stage">
      <div data-testid="px-ref" className="px-ref" />
      <div data-testid="rem-box" className="rem-box" />
      <Text testID="rn-rem-text" style={{ fontSize: 16, lineHeight: 24, color: '#0f172a' }}>
        RN numeric rem
      </Text>
      <div data-testid="css-rem-text" className="css-rem-text">
        CSS rem heading
      </div>
      <div data-testid="fixed-px-text" className="fixed-px-text">
        Fixed px label
      </div>
      {hydrated ? (
        <FontScaleReadings />
      ) : (
        <div className="readings" data-testid="font-scale-readings">
          baked-first-frame
        </div>
      )}
    </View>
  );
}
