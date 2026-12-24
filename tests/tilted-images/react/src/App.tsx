import { Image, Pressable, Text, View, type ViewRef, transform } from '@bake-native/react';
import { useEffect, useRef, useState } from 'react';
import { CONDITIONS, type Condition } from '../../shared/conditions';
import photo from './images/photo.png';
import tint from './images/tint.png';
import './styles.css';

// Images in a turned card, one condition at a time, for #995 (tests/e2e/scenarios/tilted-images, every platform).
// ../../shared/conditions.ts says what each condition is. A red photo fills the print, and a green image or
// view covers the left half of it through the veil. The small photo at the right is the control: it has no
// clip, no turn and no veil. The same page in Octane is ../../octane.

const VEILS = { clip: 'veil-clip', 'clip-group': 'veil-clip-group', group: 'veil-group' };

function Tile({ condition }: { condition: Condition }) {
  const { alpha, inside, moving, rounded, skewed, turned, veil } = condition;
  const tile = useRef<ViewRef>(null);
  const glint = useRef<ViewRef>(null);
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
  return (
    <View className={skewed ? 'tile-skewed' : 'tile'} ref={tile}>
      <View className={turned ? 'clip-turned' : 'clip-straight'}>
        <View className={turned ? 'content-turned' : 'content-straight'}>
          <View className="print" style={{ borderRadius: radius }}>
            <Image className="photo" source={photo} alt="" style={{ borderRadius: radius }} />
            {veil === 'none' ? (
              <Image className="tint" source={tint} alt="" style={{ opacity: alpha }} />
            ) : (
              <View className={VEILS[veil]} style={{ borderRadius: radius, opacity: alpha }}>
                {inside === 'image' ? (
                  <Image className="tint" source={tint} alt="" />
                ) : (
                  <View className="tint-view" />
                )}
                <View className="glint" ref={glint} />
              </View>
            )}
          </View>
        </View>
      </View>
    </View>
  );
}

function Bench({ condition }: { condition: Condition }) {
  const tiles = Array.from({ length: condition.copies }, (_, i) => i);
  return (
    <View className="bench" testID="bench">
      <View className={condition.small ? 'stage-small' : 'stage'}>
        {tiles.map((i) => (
          <Tile key={i} condition={condition} />
        ))}
      </View>
      <View className="control">
        <Image className="control-photo" source={photo} alt="" />
      </View>
    </View>
  );
}

export default function App() {
  const [index, setIndex] = useState(0);
  const condition = CONDITIONS[index];
  return (
    <View className="page">
      <Pressable className="button" onPress={() => setIndex((value) => (value + 1) % CONDITIONS.length)}>
        <Text>Next</Text>
      </Pressable>
      <Text>{`condition: ${condition.id}`}</Text>
      <Bench key={condition.id} condition={condition} />
    </View>
  );
}
