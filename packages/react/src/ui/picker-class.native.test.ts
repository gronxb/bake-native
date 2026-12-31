import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createElement as h } from 'react';
import { reactRenderer } from '../native-reconciler.js';
import { DirectHost } from '../host-target.js';
import * as swift from './swift-host.js';

const events = { classify: (name) => (/^on[A-Z]/.test(name) ? { type: name, priority: 'discrete' } : null) };

// The Octane version: packages/octane/src/ui/picker-class.native.test.ts.
function draw(host: boolean, props: Record<string, unknown>) {
  const root = reactRenderer.createRoot({ id: 'native', events });
  const picker = h(swift.Picker, props, h(swift.PickerItem, { value: 'a', label: 'A' }));
  const page = host ? h(swift.Host, null, h(swift.Column, null, picker)) : picker;
  try {
    return root.prepare(() => h(DirectHost.Provider, { value: true }, page), {}).batch.commands;
  } finally {
    root.dispose();
  }
}

test('on iOS a Picker inside a Host refuses a class when it is drawn, and names the ways out', () => {
  for (const name of ['class', 'className'])
    assert.throws(
      () => draw(true, { [name]: 'wide' }),
      new RegExp(
        `\`${name}\` on \`<Picker>\` inside a Host does nothing on ios.* Instead: .*take the .* outside the Host`,
      ),
    );
  for (const props of [{}, { class: '' }, { class: undefined }, { className: null }])
    assert.equal(draw(true, props).filter((c) => c.type === 'swiftui-picker').length, 1, JSON.stringify(props));
  const alone = draw(false, { class: 'wide' });
  assert.ok(!alone.some((c) => c.type === 'swiftui-picker'));
  assert.ok(alone.some((c) => /\bbake-ui-picker\b.*\bwide\b/.test(c.props?.className ?? c.props?.class ?? '')));
});
