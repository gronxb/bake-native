import { Pressable, Text, View } from '@bake-native/react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'bake-container': Pick<IntrinsicElements['button'], 'className' | 'style' | 'ref' | 'role' | 'children'>;
    }
  }
}

// A listener added with `ref.current.addEventListener` in a mount effect, as React DOM code does
// it. React runs the first render's mount effects in the same JS entry as the render, before the
// core's first commit and, on a baked first screen, before the screen is adopted: the runtime
// queues the registration behind the batch that creates the button. The button has no onClick:
// only the ref listener counts its taps. tests/e2e/scenarios/mount-listener drives the app on each host.
const THEMES = ['red', 'blue', 'fallback'] as const;
type Theme = (typeof THEMES)[number];

export default function App() {
  const button = useRef<HTMLButtonElement>(null);
  const [taps, setTaps] = useState(0);
  const [linked, setLinked] = useState(0);
  const [theme, setTheme] = useState<Theme>('red');
  const [wide, setWide] = useState(false);
  useEffect(() => {
    // Pressable renders a browser button but does not forward a DOM ref.
    const el = import.meta.env.BAKE_TARGET === 'web' ? document.getElementById('mount-tap')! : button.current!;
    const controller = new AbortController();
    const onClick = () => setTaps((n) => n + 1);
    el.addEventListener('click', onClick);
    // The second listener ends on the first click. The independent listener stays live.
    el.addEventListener(
      'click',
      () => {
        setLinked((n) => n + 1);
        controller.abort();
      },
      { signal: controller.signal },
    );
    return () => {
      controller.abort();
      el.removeEventListener('click', onClick);
    };
  }, []);
  const nextTheme = () => setTheme((cur) => THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length]);
  const hostClass = theme === 'fallback' ? 'var-host' : `var-host var-${theme}`;
  const hostStyle = { '--swatch-w': wide ? '160px' : '80px' } as CSSProperties;
  return (
    <View className="page">
      <Text role="heading" aria-level={1} className="title">Mount listener</Text>
      <Text role="paragraph" className="note">
        The button below counts taps through a listener its mount effect added with addEventListener.
      </Text>
      {/* The mount effect needs the host EventTarget. Pressable only exposes press callbacks. */}
      {import.meta.env.BAKE_TARGET === 'web' ? (
        <Pressable nativeID="mount-tap" className="tap">Count a tap</Pressable>
      ) : (
        <bake-container ref={button} role="button" className="tap">Count a tap</bake-container>
      )}
      <Text role="paragraph" className="count">{`Ref listener taps: ${taps}`}</Text>
      <Text role="paragraph" className="count">{`Signal listener taps: ${linked} of ${taps}`}</Text>
      <bake-container className={hostClass} style={hostStyle} data-testid="css-var-parent">
        <View className="var-actions">
          <Pressable className="var-btn" onPress={nextTheme}>
            Switch var theme
          </Pressable>
          <Pressable className="var-btn" onPress={() => setWide((w) => !w)}>
            Toggle var width
          </Pressable>
        </View>
        <View className="var-middle">
          <View className="var-swatch" testID="css-var-swatch" />
        </View>
        <Text role="paragraph" className="var-status">{`Theme: ${theme}, width: ${wide ? '160px' : '80px'}`}</Text>
      </bake-container>
      <View className={wide ? 'paint-strip' : 'paint-strip effects-on'} testID="paint-strip">
        <View className="split">
          <View className="dark-half" />
          <View className="glass" />
        </View>
      </View>
    </View>
  );
}
