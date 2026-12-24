import { Image, Pressable, Text, View, transform } from '@bake-native/octane';
import { useEffect, useRef, useState } from 'octane';
import { CONDITIONS } from '../../shared/conditions';
import photo from './images/photo.png';
import tint from './images/tint.png';
import './styles.css';

// Images in a turned card, one condition at a time, for #995 (tests/e2e/scenarios/tilted-images, every platform).
// ../../shared/conditions.ts says what each condition is. A red photo fills the print, and a green image or
// view covers the left half of it through the veil. The small photo at the right is the control: it has no
// clip, no turn and no veil. The same page in React is ../../react.

const VEILS = { clip: 'veil-clip', 'clip-group': 'veil-clip-group', group: 'veil-group' };

function Tile({ condition }) @{
  const { alpha, inside, moving, rounded, skewed, turned, veil } = condition;
  const tile = useRef(null);
  const glint = useRef(null);
  useEffect(() => {
    if (!moving) return;
    let count = 0;
    let frame = requestAnimationFrame(function step() {
      const by = 2 * Math.sin(count++ / 20);
      const pose = transform().translate(by, 0);
      tile.current?.setTransform(skewed ? pose.rotate(20).scale(1.04, 0.96).rotate(-12) : pose);
      glint.current?.setTransform(by, by);
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [moving, skewed]);

  const radius = rounded ? 14 : 0;
  <View class={skewed ? 'tile-skewed' : 'tile'} ref={tile}>
    <View class={turned ? 'clip-turned' : 'clip-straight'}>
      <View class={turned ? 'content-turned' : 'content-straight'}>
        <View class="print" style={{ borderRadius: radius }}>
          <Image class="photo" source={photo} alt="" style={{ borderRadius: radius }} />
          @if (veil === 'none') {
            <Image class="tint" source={tint} alt="" style={{ opacity: alpha }} />
          } @else {
            <View class={VEILS[veil]} style={{ borderRadius: radius, opacity: alpha }}>
              @if (inside === 'image') {
                <Image class="tint" source={tint} alt="" />
              } @else {
                <View class="tint-view" />
              }
              <View class="glint" ref={glint} />
            </View>
          }
        </View>
      </View>
    </View>
  </View>
}

function Bench({ condition }) @{
  const tiles = Array.from({ length: condition.copies }, (_, i) => i);
  <View class="bench" testID="bench">
    <View class={condition.small ? 'stage-small' : 'stage'}>
      @for (const i of tiles; key i) {
        <Tile condition={condition} />
      }
    </View>
    <View class="control">
      <Image class="control-photo" source={photo} alt="" />
    </View>
  </View>
}

export function App() @{
  const [index, setIndex] = useState(0);
  const condition = CONDITIONS[index];
  <View class="page">
    <Pressable class="button" onPress={() => setIndex((value) => (value + 1) % CONDITIONS.length)}>
      <Text>Next</Text>
    </Pressable>
    <Text>{`condition: ${condition.id}`}</Text>
    @for (const shown of [condition]; key shown.id) {
      <Bench condition={shown} />
    }
  </View>
}
