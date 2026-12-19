// expect: (none)
// Images build on Windows: bundle assets (PNG, SVG, an import, a CSS url()), data: and
// network URLs, sizing styles and load / error handlers.
import { useState } from 'octane';
import tileUrl from './tile.png';
import { View, Image } from '@bake-native/octane';
export function App() @{
  const [state, setState] = useState('loading');
  <View>
    <View class="row">
      <Image source="./tile.png" style={{ width: 16, height: 16 }} alt={state} onLoad={() => setState('loaded')} onError={() => setState('failed')} />
      <Image source="./badge.svg" alt="badge" />
      <Image source={tileUrl} alt="imported" />
      <Image source="https://example.com/photo.jpg" alt="network" />
      <Image source="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='4' height='4'/%3E" alt="data" />
    </View>
    <View class="bg"></View>
    <style>
      .row { display: flex; gap: 4px; }
      bake-image { object-fit: cover; object-position: right 2px bottom 2px; }
      .bg { width: 40px; height: 40px; background: #eee url(./tile.png) center / 8px repeat-x; }
    </style>
  </View>
}
