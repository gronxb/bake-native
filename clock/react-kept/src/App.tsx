import { Text, View } from '@bake-native/react';
import { nowId, dateId, randomId } from 'clock-lib';

const nowAppKept = Date.now();
const dateAppKept = +new Date();
const randomAppKept = Math.random();

export default function App() {
  return (
  <View onClick={() => console.log(nowAppKept, nowId(), dateAppKept, dateId(), randomAppKept, randomId())}>
    <Text>Hi</Text>
  </View>
  );
}
