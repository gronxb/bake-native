import { useState } from 'octane';
import { Header } from '@bake-native/octane/ui';
import { Pressable, SafeAreaView, Text, TextInput, View } from '@bake-native/octane';

// env(safe-area-inset-*) on a screen drawn edge to edge (the host's `edgeToEdge` option on iOS,
// a transparent title bar with automatic insets off on macOS). The header's color reaches under
// the status bar or title bar and its title sits `env(safe-area-inset-top)` below the top; rows
// clear a landscape notch on either side; the composer ends above the home indicator and its
// field must stay above the keyboard. Fixed px sizes, so the e2e checks read the insets back from
// the layout: header height = 56 + top, composer padding-bottom = max(bottom, 12).
// "Read insets" reads them in JS (tests/e2e/platform/safe-area/insets.e2e.ts): the `--safe-*` custom
// properties set on :root with env(), through getComputedStyle(event.currentTarget).getPropertyValue, next to
// the padding CSS gives the button from the same env() values.
const ROWS = Array.from({ length: 8 }, (_, i) => i + 1);
const SIDES = ['top', 'right', 'bottom', 'left'] as const;
const PADDING = { top: 'paddingTop', right: 'paddingRight', bottom: 'paddingBottom', left: 'paddingLeft' } as const;

export function App() @{
  const [insets, setInsets] = useState('insets not read');
  const read = (event) => {
    const css = getComputedStyle(event.currentTarget);
    const fromJs = SIDES.map((s) => parseFloat(css.getPropertyValue('--safe-' + s)));
    const fromCss = SIDES.map((s) => parseFloat(css[PADDING[s]]));
    setInsets(`js ${fromJs.join(' ')} css ${fromCss.join(' ')} ${fromJs.join() === fromCss.join() ? 'same' : 'different'}`);
  };

  <View accessibilityRole="main" class="page">
    <Header title="Safe area" hidden />
    <SafeAreaView edges={['top']} class="bar" testID="bar">
      @if (import.meta.env.BAKE_TARGET === 'web') {
        <h1 class="title">Safe area</h1>
      } @else {
        <Text accessibilityRole="heading" class="title">Safe area</Text>
      }
    </SafeAreaView>
    <View class="rows">
      <Pressable class="read" testID="read" onClick={read}>Read insets</Pressable>
      <Text class="insets" testID="insets">{insets}</Text>
      @for (const r of ROWS; key r) {
        <View class="row" testID={'row-' + r}>{'Row ' + r}</View>
      }
    </View>
    <View accessibilityRole="form" class="composer" testID="composer">
      <TextInput class="field" testID="field" placeholder="Message" />
    </View>
  </View>
}
