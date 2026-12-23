import { Text, View } from '@bake-native/react';
import { nowId, nowShown, dateId, dateShown, randomId, randomShown } from 'clock-lib';

const nowAppKept = Date.now();
const nowAppShown = Date.now();
const dateAppKept = +new Date();
const dateAppShown = +new Date();
const randomAppKept = Math.random();
const randomAppShown = Math.random();

export default function App() {
  const nowRender = Date.now();
  const dateRender = +new Date();
  const randomRender = Math.random();
  return (
  <View onClick={() => console.log(nowAppKept, nowId(), dateAppKept, dateId(), randomAppKept, randomId())}>
    <Text>Hi</Text>
    <Text>{'nowAppShown=' + String(nowAppShown)}</Text>
    <Text>{'nowShown=' + String(nowShown)}</Text>
    <Text>{'nowRender=' + String(nowRender)}</Text>
    <Text>{'dateAppShown=' + String(dateAppShown)}</Text>
    <Text>{'dateShown=' + String(dateShown)}</Text>
    <Text>{'dateRender=' + String(dateRender)}</Text>
    <Text>{'randomAppShown=' + String(randomAppShown)}</Text>
    <Text>{'randomShown=' + String(randomShown)}</Text>
    <Text>{'randomRender=' + String(randomRender)}</Text>
  </View>
  );
}
