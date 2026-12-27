import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createElement as h } from 'react';
import { reactRenderer } from '../native-reconciler.js';
import { DirectHost } from '../host-target.js';
import * as swift from './swift-host.js';

const events = { classify: (name: string) => (/^on[A-Z]/.test(name) ? { type: name, priority: 'discrete' } : null) };

// The Octane version: packages/octane/src/ui/slider-hidden.native.test.ts.
function hidden(props: Record<string, unknown>): boolean | undefined {
  const root = reactRenderer.createRoot({ id: 'native', events });
  const page = h(swift.Host, null, h(swift.Column, null, h(swift.Slider, { value: 0.5, ...props })));
  try {
    const { commands } = root.prepare(() => h(DirectHost.Provider, { value: true }, page), {}).batch;
    const slider = commands.find((c: any) => c.type === 'swiftui-slider');
    return slider.props.modifiers.find((m: any) => m.$type === 'accessibilityHidden')?.value;
  } finally {
    root.dispose();
  }
}

test('on iOS a Slider inside a Host is hidden from VoiceOver by aria-hidden', () => {
  for (const [props, value] of [
    [{ 'aria-hidden': true }, true],
    [{ 'aria-hidden': 'true' }, true],
    [{ 'aria-hidden': false }, false],
    [{ 'aria-hidden': 'false' }, false],
    // The modifier stays while the prop is there: SwiftUI builds the slider anew when one comes or goes.
    [{ 'aria-hidden': undefined }, false],
    [{}, undefined],
  ] as const)
    assert.equal(hidden(props), value, JSON.stringify(props));
});
