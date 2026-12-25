import { useRef, useState } from 'octane';
import { Swatch } from '../native/views/generated/Swatch.tsrx';

const buttonStyle = {
  backgroundColor: 'rgba(127, 127, 127, 0.16)', borderWidth: 1, borderStyle: 'solid', borderColor: 'rgba(127, 127, 127, 0.32)', borderRadius: 6,
  paddingHorizontal: 12, paddingVertical: 4, alignItems: 'center', justifyContent: 'center',
};

// A native view the app declares itself (native/views/Swatch.view.json): the web custom element
// (native/views/Swatch.web.js) or the AppKit / UIKit view (native/views/apple/SwatchView.swift),
// registered by the generated code. "painted: …" is the view's own event (what it drew), the
// size its reported natural size; "flashed" the command's answer.
export function App() @{
  const [color, setColor] = useState('#3b82f6');
  const [side, setSide] = useState(64);
  const [painted, setPainted] = useState('none');
  const [flashed, setFlashed] = useState('no');
  const swatch = useRef(null);

  <view accessibilityRole="main" style={{ display: 'flex', flexDirection: 'column', gap: '12px', padding: '16px', fontFamily: 'system-ui' }}>
    <text accessibilityRole="heading" style={{ fontWeight: 700, fontSize: '20px', margin: 0 }}>{'Native view'}</text>
    <Swatch ref={swatch} testID="swatch" color={color} side={side} style={{ alignSelf: 'flex-start' }} aria-label="Swatch" onPaint={(p) => setPainted(p.color + ' ' + p.side)} />
    <text style={{ marginVertical: 16 }} testID="painted">{'painted: ' + painted}</text>
    <text style={{ marginVertical: 16 }} testID="flashed">{'flashed: ' + flashed}</text>
    <view style={{ display: 'flex', flexDirection: 'row', gap: '8px' }}>
      <pressable accessibilityRole="button" style={buttonStyle} testID="green" onPress={() => setColor('#16a34a')}><text style={{ fontSize: 14 }}>Green</text></pressable>
      <pressable accessibilityRole="button" style={buttonStyle} testID="bigger" onPress={() => setSide(96)}><text style={{ fontSize: 14 }}>Bigger</text></pressable>
      <pressable accessibilityRole="button" style={buttonStyle} testID="flash" onPress={() => swatch.current?.flash().then(() => setFlashed('yes'))}><text style={{ fontSize: 14 }}>Flash</text></pressable>
    </view>
  </view>
}
