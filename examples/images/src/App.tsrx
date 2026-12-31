import { useState } from 'octane';

// A grid of 100 network images from the local test server (server.ts) on every
// target. Every image has a width and an aspect ratio, so the first screen (the baked snapshot)
// reserves its box and nothing moves when the image arrives; `onLoad` / `onError` count them.
// The Android emulator reaches the machine's loopback as 10.0.2.2 (cleartext has to be
// allowed there by the app's network security config). A device over `adb reverse tcp:8788 tcp:8788`
// builds with VITE_IMAGES_SERVER=http://127.0.0.1:8788.
const SERVER = import.meta.env.VITE_IMAGES_SERVER || (import.meta.env.BAKE_TARGET === 'android' ? 'http://10.0.2.2:8788' : 'http://127.0.0.1:8788');
const COUNT = 100;
const IDS = Array.from({ length: COUNT }, (_, i) => i);

export function App() @{
  const [loaded, setLoaded] = useState(0);
  const [failed, setFailed] = useState(0);
  <view accessibilityRole="main" class="page">
    <view class="top">
      <text accessibilityRole="heading" aria-level={1} class="title">Network images</text>
      <text class="status">{loaded + ' loaded, ' + failed + ' failed of ' + COUNT}</text>
    </view>
    <view class="grid">
      @for (const i of IDS; key i) {
        <view class="cell">
          // bake-allow aot-template-program -- Image counts its load events, so a row is no plain host row
          <image class="photo" source={{ uri: SERVER + '/img/' + i + '.png' }} alt={'Photo ' + i}
               onLoad={() => setLoaded((n) => n + 1)} onError={() => setFailed((n) => n + 1)} />
          <text class="caption">{'#' + i}</text>
        </view>
      }
    </view>
  </view>
}
