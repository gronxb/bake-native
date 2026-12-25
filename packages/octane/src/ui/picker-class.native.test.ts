import assert from 'node:assert/strict';
import { onTestFinished, test } from 'vitest';
import { createTestRoot } from '../../test/host-commands.js';
import { loadPrimitives } from '../../test/native-templates.ts';

// The React version: packages/react/src/ui/picker-class.native.test.ts.
function draw(component, props = {}) {
  const { root, commands } = createTestRoot();
  onTestFinished(() => root.unmount());
  root.render(component, props);
  return { root, commands, created: (type) => commands.filter((c) => c.op === 'create' && c.type === type) };
}

test('on iOS a Picker inside a Host refuses a class when it is drawn, and names the ways out', async () => {
  const { PickerInHost, PickerAlone } = await loadPrimitives('ios', '../test/picker-in-host');
  for (const name of ['class', 'className'])
    assert.throws(
      () => draw(PickerInHost, { [name]: 'wide' }),
      new RegExp(
        `\`${name}\` on \`<Picker>\` inside a Host does nothing on ios.* Instead: .*take the .* outside the Host`,
      ),
    );
  for (const props of [{}, { class: '' }, { class: undefined }, { className: null }])
    assert.equal(draw(PickerInHost, props).created('swiftui-picker').length, 1, JSON.stringify(props));
  const alone = draw(PickerAlone, { class: 'wide' });
  assert.equal(alone.created('swiftui-picker').length, 0);
  assert.ok(alone.commands.some((c) => c.op === 'create' && /\bbake-ui-picker\b.*\bwide\b/.test(c.props.class)));
});

test('the Picker of tests/inbox keeps its class on iOS, because it is in no Host', async () => {
  const { App } = await loadPrimitives('ios', '../../../tests/inbox/src/App');
  const { root, commands } = draw(App);
  // The second button of the switch between Mail and Settings.
  const press = commands.filter((c) => c.op === 'event' && c.type === 'onClick');
  const picker = () => commands.find((c) => c.op === 'create' && /\bbake-ui-picker\b/.test(c.props.class));
  assert.equal(picker(), undefined);
  for (const { listener } of press.slice(0, 2)) root.dispatchEvent(listener.id, {});
  assert.match(picker().props.class, /\bselect\b/);
});
