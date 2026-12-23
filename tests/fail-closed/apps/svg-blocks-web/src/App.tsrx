// expect: (none)
// target: web
// Shapes in template blocks inside <svg>: each block's body is a host plan of its own, and it
// belongs to the <svg> the block stands in.
import { View } from '@bake-native/octane';
import { useState } from 'octane';

function Marks({ children }) @{ <>{children}</> }

export function App() @{
  const [bars] = useState([4, 7, 2]);
  const [kind] = useState('dot');
  <View>
    <svg viewBox="0 0 40 10" width="120" height="30">
      @for (const bar of bars; key bar) {
        <rect x={bar} width="1" height={bar} />
      } @empty {
        <path d="M0 5h40" />
      }
      @switch (kind) {
        @case 'dot': { <circle cx="30" cy="5" r="1" /> }
        @default: { <rect x="30" width="2" height="2" /> }
      }
      @if (bars.length > 2) {
        <g>@if (kind === 'dot') { <path d="M0 9h40" /> }</g>
      }
      <Marks><rect x="36" width="2" height="2" /></Marks>
    </svg>
  </View>
}
