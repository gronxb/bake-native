import { useEffect, useState } from 'react';
import { Pressable, Text, View, host, useWindowDimensions, type LayoutChangeEvent } from '@bake-native/react';
import { Header } from '@bake-native/react/ui';
import './styles.css';

type HeaderMode = 'large' | 'inline' | 'transparent' | 'hidden';

function Metrics({ mode, pageHeight, scrollY }: { mode: HeaderMode; pageHeight: number; scrollY: number }) {
  const { height: winHeight } = useWindowDimensions();
  const roundedWinH = Math.round(winHeight);
  const roundedPageH = Math.round(pageHeight);
  const dimsMatch = roundedPageH > 0 && Math.abs(roundedPageH - roundedWinH) <= 2;

  return (
    <View className="metrics">
      <Text className="metric" testID="hv-mode">{`mode: ${mode}`}</Text>
      <Text className="metric" testID="hv-win-h">{`winH: ${roundedWinH}`}</Text>
      <Text className="metric" testID="hv-page-h">{`pageH: ${roundedPageH}`}</Text>
      <Text className="metric" testID="hv-match">{`match: ${dimsMatch ? 'yes' : 'no'}`}</Text>
      <Text className="metric" testID="hv-scroll">{`scrollY: ${Math.round(scrollY)}`}</Text>
    </View>
  );
}

/**
 * `whole`: a test's color of a box around the header and the page, "light" or "dark". The box comes after the first
 * commit, because a baked first screen has no props of the host.
 */
export default function App({ whole = '' }: { whole?: string } = {}) {
  const [mode, setMode] = useState<HeaderMode>('large');
  const [mounted, setMounted] = useState(false);
  const [pageHeight, setPageHeight] = useState(0);
  const [scrollY, setScrollY] = useState(0);

  useEffect(() => {
    setMounted(true);
    const off = host.on('scroll', (ev: unknown) => {
      const y = typeof ev === 'object' && ev !== null && 'y' in ev ? Number((ev as { y: number }).y) : 0;
      if (Number.isFinite(y)) setScrollY(y);
    });
    return () => {
      if (typeof off === 'function') off();
    };
  }, []);

  const onPageLayout = (e: LayoutChangeEvent) => {
    setPageHeight(e.nativeEvent.layout.height);
  };

  const modes: { id: HeaderMode; label: string }[] = [
    { id: 'large', label: 'Opaque Large' },
    { id: 'inline', label: 'Opaque Inline' },
    { id: 'transparent', label: 'Transparent' },
    { id: 'hidden', label: 'Hidden' },
  ];

  const screen = (
    <>
      <Header
        title="Viewport"
        largeTitle={mode === 'large'}
        transparent={mode === 'transparent'}
        hidden={mode === 'hidden'}
        titleColor={mode === 'transparent' ? '#0f172a' : undefined}
        tintColor="#0f766e"
      />
      <View className="page" testID="hv-page" onLayout={onPageLayout}>
        <View className="controls">
          {modes.map((m) => (
            <Pressable key={m.id} className={mode === m.id ? 'btn btn-active' : 'btn'} onPress={() => setMode(m.id)}>
              <Text className={mode === m.id ? 'btn-text btn-text-active' : 'btn-text'}>{m.label}</Text>
            </Pressable>
          ))}
        </View>
        {mounted && <Metrics mode={mode} pageHeight={pageHeight} scrollY={scrollY} />}
        <View className="footer" testID="hv-footer">
          <Text className="footer-text">Fixed Footer</Text>
        </View>
      </View>
    </>
  );
  return mounted && whole ? <View className={`whole whole-${whole}`}>{screen}</View> : screen;
}
