import { useState } from 'octane';

// A long box on Android. A host may leave out what is far from the screen; this box holds what must
// never be left undrawn: a block flying in from 4,000 px below (a transition of transform), a nested scroller with its own 60 rows (the last one
// lime), and rows in two colors with no gaps between them (a blank band shows as background
// between them). The colors make a gap easy to see.
export function App() @{
  const [fly, setFly] = useState(false);
  const before = Array.from({ length: 30 }, (_, i) => i);
  const after = Array.from({ length: 50 }, (_, i) => 30 + i);
  const inner = Array.from({ length: 60 }, (_, i) => i);

  <>
    <style>
      .cull { display: flex; flex-direction: column; font-family: system-ui; }
      .go { margin: 8px; padding: 8px 12px; background: #ffcc00; }
      .big { display: flex; flex-direction: column; }
      .fly { height: 60px; background: #ff00ff; transition: transform 400ms linear; }
      .crow { height: 40px; }
      .c0 { background: #3366cc; }
      .c1 { background: #cc6633; }
      .inner { height: 300px; overflow-y: auto; display: flex; flex-direction: column; }
      .irow { height: 30px; flex-shrink: 0; background: #888888; }
      .ilast { height: 30px; flex-shrink: 0; background: #00ff00; }
    </style>
    <view accessibilityRole="main" class="cull">
      <pressable accessibilityRole="button" class="go" onPress={() => setFly(true)}>fly in</pressable>
      <view class="big">
        <view class="fly" style={{ transform: fly ? 'translateY(0px)' : 'translateY(4000px)' }} />
        @for (const i of before; key i) {
          <view class={'crow c' + (i % 2)} />
        }
        <scroll-view class="inner">
          @for (const i of inner; key i) {
            <view class={i === inner.length - 1 ? 'ilast' : 'irow'} />
          }
        </scroll-view>
        @for (const i of after; key i) {
          <view class={'crow c' + (i % 2)} />
        }
      </view>
    </view>
  </>
}
