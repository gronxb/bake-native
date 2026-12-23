import { nowId, nowShown, dateId, dateShown, randomId, randomShown } from 'clock-lib';

const nowAppKept = Date.now();
const nowAppShown = Date.now();
const dateAppKept = +new Date();
const dateAppShown = +new Date();
const randomAppKept = Math.random();
const randomAppShown = Math.random();

export function App() @{
  const nowRender = Date.now();
  const dateRender = +new Date();
  const randomRender = Math.random();
  <view onClick={() => console.log(nowAppKept, nowId(), dateAppKept, dateId(), randomAppKept, randomId())}>
    <text>Hi</text>
    <text>{'nowAppShown=' + String(nowAppShown)}</text>
    <text>{'nowShown=' + String(nowShown)}</text>
    <text>{'nowRender=' + String(nowRender)}</text>
    <text>{'dateAppShown=' + String(dateAppShown)}</text>
    <text>{'dateShown=' + String(dateShown)}</text>
    <text>{'dateRender=' + String(dateRender)}</text>
    <text>{'randomAppShown=' + String(randomAppShown)}</text>
    <text>{'randomShown=' + String(randomShown)}</text>
    <text>{'randomRender=' + String(randomRender)}</text>
  </view>
}
