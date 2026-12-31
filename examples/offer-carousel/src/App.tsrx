import { useState, useEffect } from 'octane';
import { ScrollView, Text, View } from '@bake-native/octane';
import { createRotation, offers } from './rotation.js';
import './offers.css';

export default function App() @{
  const [tick, setTick] = useState(0);
  const [phase, setPhase] = useState('Playing');
  const [controller] = useState(() => createRotation(setPhase, () => setTick((n) => n + 1)));
  useEffect(() => controller.start(), [controller]);

  <View class="offers">
    <Text class="title">{'Today’s offers'}</Text>
    <Text testID="offer-clock" class="subtitle">{'Rotation ' + tick}</Text>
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
      <View testID="offer-0" class="offer" style={{ backgroundColor: '#225665' }}>
        <Text testID="offer-first-title" class="product">{offers[(tick + 0) % offers.length]}</Text>
      </View>
      <View testID="offer-1" class="offer" style={{ backgroundColor: '#804333' }}>
        <Text class="product">{offers[(tick + 1) % offers.length]}</Text>
      </View>
      <View testID="offer-2" class="offer" style={{ backgroundColor: '#384877' }}>
        <Text class="product">{offers[(tick + 2) % offers.length]}</Text>
      </View>
      <View testID="offer-3" class="offer" style={{ backgroundColor: '#416141' }}>
        <Text class="product">{offers[(tick + 3) % offers.length]}</Text>
      </View>
      <View testID="offer-4" class="offer" style={{ backgroundColor: '#673e65' }}>
        <Text class="product">{offers[(tick + 4) % offers.length]}</Text>
      </View>
      <View testID="offer-5" class="offer" style={{ backgroundColor: '#135161' }}>
        <Text class="product">{offers[(tick + 5) % offers.length]}</Text>
      </View>
    </ScrollView>
    <Text testID="offer-phase" class="subtitle">{phase}</Text>
  </View>
}
