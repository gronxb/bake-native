import { useRef, useState } from 'octane';
import { Header } from '@bake-native/octane/ui';
import { SafeAreaView } from '@bake-native/octane';

// env(safe-area-inset-*) on a screen drawn edge to edge (the host's `edgeToEdge` option on iOS,
// a transparent title bar with automatic insets off on macOS). The header's color reaches under
// the status bar or title bar and its title sits `env(safe-area-inset-top)` below the top; rows
// clear a landscape notch on either side; the composer ends above the home indicator and its
// field must stay above the keyboard. Fixed px sizes, so the e2e checks read the insets back from
// the layout: header height = 56 + top, composer padding-bottom = max(bottom, 12).
// "Read insets" reads them in JS (tests/e2e/platform/safe-area/insets.e2e.ts): the `--safe-*` custom
// properties set on :root with env(), through getComputedStyle(ref).getPropertyValue, next to
// the padding CSS gives the out-of-flow probe from the same env() values.
const ROWS = Array.from({ length: 8 }, (_, i) => i + 1);
const SIDES = ['top', 'right', 'bottom', 'left'] as const;
const PADDING = { top: 'paddingTop', right: 'paddingRight', bottom: 'paddingBottom', left: 'paddingLeft' } as const;

export function App() @{
  const reader = useRef<HTMLElement | null>(null);
  const probe = useRef<HTMLElement | null>(null);
  const [insets, setInsets] = useState('insets not read');
  const read = () => {
    const js = getComputedStyle(reader.current!);
    const css = getComputedStyle(probe.current!);
    const fromJs = SIDES.map((s) => parseFloat(js.getPropertyValue('--safe-' + s)));
    const fromCss = SIDES.map((s) => parseFloat(css[PADDING[s]]));
    setInsets(`js ${fromJs.join(' ')} css ${fromCss.join(' ')} ${fromJs.join() === fromCss.join() ? 'same' : 'different'}`);
  };

  <main class="page">
    <Header title="Safe area" hidden />
    <SafeAreaView edges={['top']} class="bar" testID="bar">
      <h1 class="title">Safe area</h1>
    </SafeAreaView>
    <section class="rows">
      <button class="read" ref={reader} data-testid="read" onClick={read}>Read insets</button>
      <p class="insets" data-testid="insets">{insets}</p>
      <div class="probe" ref={probe} aria-hidden="true" />
      @for (const r of ROWS; key r) {
        <div class="row" data-testid={'row-' + r}>{'Row ' + r}</div>
      }
    </section>
    <form class="composer" data-testid="composer">
      <input class="field" data-testid="field" placeholder="Message" />
    </form>
  </main>
}
