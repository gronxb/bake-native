import { nowId, nowShown, dateId, dateShown, randomId, randomShown } from 'clock-lib';

const nowAppKept = Date.now();
const nowAppShown = Date.now();
const dateAppKept = +new Date();
const dateAppShown = +new Date();
const randomAppKept = Math.random();
const randomAppShown = Math.random();

export function App() @{
  <view onClick={() => console.log(nowAppKept, nowId(), dateAppKept, dateId(), randomAppKept, randomId())}>
    <text>Hi</text>
    <text>{'nowAppShown=' + String(nowAppShown)}</text>
    <text>{'nowShown=' + String(nowShown)}</text>
    <text>{'dateAppShown=' + String(dateAppShown)}</text>
    <text>{'dateShown=' + String(dateShown)}</text>
    <text>{'randomAppShown=' + String(randomAppShown)}</text>
    <text>{'randomShown=' + String(randomShown)}</text>
  </view>
}
