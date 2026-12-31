import { useState, useEffect } from 'react';
import { ScrollView, Text, View } from '@bake-native/react';
import { createRotation, offers } from '../../src/rotation.js';
import '../../src/offers.css';

export default function App() {
  const [tick, setTick] = useState(0);
  const [phase, setPhase] = useState('Playing');
  const [controller] = useState(() => createRotation(setPhase, () => setTick((n) => n + 1)));
  useEffect(() => controller.start(), [controller]);

  return (
    <View className="offers">
      <Text className="title">{'Today’s offers'}</Text>
      <Text testID="offer-clock" className="subtitle">
        {'Rotation ' + tick}
      </Text>
      <ScrollView
        testID="offer-strip"
        horizontal
        pagingEnabled
        style={{ width: 240, height: 144, flexGrow: 0 }}
        onScroll={(event) => controller.move(event.target.scrollLeft)}
        onScrollBeginDrag={controller.begin}
        onScrollEndDrag={controller.lift}
        onMomentumScrollEnd={(event) => controller.rest(event.nativeEvent.contentOffset.x)}
      >
        <View testID="offer-0" className="offer" style={{ backgroundColor: '#225665' }}>
          <Text testID="offer-first-title" className="product">{offers[(tick + 0) % offers.length]}</Text>
        </View>
        <View testID="offer-1" className="offer" style={{ backgroundColor: '#804333' }}>
          <Text className="product">{offers[(tick + 1) % offers.length]}</Text>
        </View>
        <View testID="offer-2" className="offer" style={{ backgroundColor: '#384877' }}>
          <Text className="product">{offers[(tick + 2) % offers.length]}</Text>
        </View>
        <View testID="offer-3" className="offer" style={{ backgroundColor: '#416141' }}>
          <Text className="product">{offers[(tick + 3) % offers.length]}</Text>
        </View>
        <View testID="offer-4" className="offer" style={{ backgroundColor: '#673e65' }}>
          <Text className="product">{offers[(tick + 4) % offers.length]}</Text>
        </View>
        <View testID="offer-5" className="offer" style={{ backgroundColor: '#135161' }}>
          <Text className="product">{offers[(tick + 5) % offers.length]}</Text>
        </View>
      </ScrollView>
      <Text testID="offer-phase" className="subtitle">
        {phase}
      </Text>
    </View>
  );
}
