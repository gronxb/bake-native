import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createTestRoot } from '../../test/host-commands.js';
import { loadPrimitives } from '../../test/native-templates.ts';

// The React version: packages/react/src/ui/slider-hidden.native.test.ts.
function hidden(component: unknown, props: Record<string, unknown>): boolean | undefined {
  const { root, commands } = createTestRoot();
  try {
    root.render(component, { value: 0.5, ...props });
    const slider = commands.find((c: any) => c.op === 'create' && c.type === 'swiftui-slider');
    return slider.props.modifiers.find((m: any) => m.$type === 'accessibilityHidden')?.value;
  } finally {
    root.unmount();
  }
}

test('on iOS a Slider inside a Host is hidden from VoiceOver by aria-hidden', async () => {
  const { SliderInHost } = await loadPrimitives('ios', '../test/slider-in-host');
  for (const [props, value] of [
    [{ 'aria-hidden': true }, true],
    [{ 'aria-hidden': 'true' }, true],
    [{ 'aria-hidden': false }, false],
    [{ 'aria-hidden': 'false' }, false],
    // The modifier stays while the prop is there: SwiftUI builds the slider anew when one comes or goes.
    [{ 'aria-hidden': undefined }, false],
    [{}, undefined],
  ] as const)
    assert.equal(hidden(SliderInHost, props), value, JSON.stringify(props));
});
