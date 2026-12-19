import { View } from '@bake-native/react';

// Keep the browser reference samples on real CSS masks, inline colors and background tiles.
export function MaskIcons({ maskRose }: { maskRose: boolean }) {
  if (import.meta.env.BAKE_TARGET === 'web') {
    const maskImage =
      "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Ccircle cx='12' cy='12' r='10'/%3E%3C/svg%3E\")";
    const mask = {
      width: 48,
      height: 48,
      maskImage,
      maskSize: 'contain',
      maskPosition: 'center',
      maskRepeat: 'no-repeat',
    };
    return (
      <>
        <div className="mask-stage">
          <div data-testid="mask-icon" style={{ ...mask, backgroundColor: maskRose ? '#e11d48' : '#2563eb' }} />
        </div>
        <div className="mask-stage">
          <span
            data-testid="mask-span-icon"
            style={{ ...mask, display: 'block', backgroundColor: maskRose ? '#9333ea' : '#0d9488' }}
          />
        </div>
      </>
    );
  }
  return (
    <>
      <View className="mask-stage">
        <View
          testID="mask-icon"
          style={{
            width: 48,
            height: 48,
            backgroundColor: maskRose ? '#e11d48' : '#2563eb',
            borderRadius: 24,
          }}
        />
      </View>
      <View className="mask-stage">
        <View
          className="mask-span-icon"
          testID="mask-span-icon"
          style={{ backgroundColor: maskRose ? '#9333ea' : '#0d9488' }}
        />
      </View>
    </>
  );
}

export function CurrentColorSwatches() {
  if (import.meta.env.BAKE_TARGET === 'web') {
    return (
      <>
        <div data-testid="cc-inherited-bg" className="swatch" style={{ backgroundColor: 'currentColor' }} />
        <div
          data-testid="cc-own-inline-bg"
          className="swatch"
          style={{ color: '#2563eb', backgroundColor: 'currentColor' }}
        />
        <div
          data-testid="cc-border-box"
          className="swatch"
          style={{
            boxSizing: 'border-box',
            borderWidth: 8,
            borderStyle: 'solid',
            borderColor: 'currentColor',
            backgroundColor: 'white',
          }}
        />
        <div
          data-testid="cc-override-bg"
          className="swatch cc-bg-override"
          style={{ backgroundColor: 'currentColor' }}
        />
      </>
    );
  }
  return (
    <>
      <View testID="cc-inherited-bg" className="swatch fill" />
      <View testID="cc-own-inline-bg" className="swatch fill blue" />
      <View testID="cc-border-box" className="swatch outline" />
      <View testID="cc-override-bg" className="swatch cc-bg-override fill" />
    </>
  );
}

export function GradientTiles({ gradBottom }: { gradBottom: boolean }) {
  if (import.meta.env.BAKE_TARGET === 'web') {
    const stripe = {
      backgroundImage: 'linear-gradient(90deg, #ef4444, #2563eb)',
      backgroundSize: '100% 4px',
      backgroundRepeat: 'no-repeat',
    };
    return (
      <>
        <div className="grad-box" data-testid="grad-size-top" style={{ ...stripe, backgroundPosition: 'top' }} />
        <div
          className="grad-box bottom"
          data-testid="grad-size-bottom"
          style={{ ...stripe, backgroundPosition: 'bottom' }}
        />
        <div
          className="grad-box"
          data-testid="grad-size-center-tile"
          style={{
            backgroundImage: 'linear-gradient(90deg, #16a34a, #16a34a)',
            backgroundSize: '26px 16px',
            backgroundPosition: 'center',
            backgroundRepeat: 'no-repeat',
          }}
        />
        <div
          className="grad-box"
          data-testid="grad-size-dynamic"
          style={{ ...stripe, backgroundPosition: gradBottom ? 'bottom' : 'top' }}
        />
      </>
    );
  }
  return (
    <>
      <View className="grad-box" testID="grad-size-top">
        <View className="stripe" />
      </View>
      <View className="grad-box bottom" testID="grad-size-bottom">
        <View className="stripe" />
      </View>
      <View className="grad-box center" testID="grad-size-center-tile">
        <View className="tile" />
      </View>
      <View className={gradBottom ? 'grad-box bottom' : 'grad-box'} testID="grad-size-dynamic">
        <View className="stripe" />
      </View>
    </>
  );
}
