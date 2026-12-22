// focus() and blur() of an element ref go through the session, which commits each move once
// (core/src/signal/focus-commit.test.ts).
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { compile } from 'octane/compiler';
import { fireEvent, render, screen } from './index.js';

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test('ref.focus() and ref.blur() are each followed by exactly one commit', async () => {
  const { code } = compile(
    `import { useState } from 'octane';
     export function App(props) @{
       const [count, setCount] = useState(0);
       const onClick = () => { if (props.also.on) props.field.current.focus(); setCount(count + 1); };
       <bake-container>
         <bake-textinput ref={props.field} />
         <bake-container role="button" onClick={onClick}><bake-text>{'Pressed ' + count}</bake-text></bake-container>
       </bake-container>
     }`,
    'App.tsrx',
    {
      mode: 'client',
      hmr: false,
      renderer: {
        id: 'native',
        target: 'universal',
        text: 'host',
        module: 'bake:renderer',
        capabilities: ['visibility'],
      },
    },
  );
  const native = JSON.stringify(import.meta.resolve('octane/universal/native'));
  const linked = code.replace(/'(bake:renderer|octane)'/g, native);
  const { App } = await import('data:text/javascript,' + encodeURIComponent(linked));
  const field = { current: null };
  const also = { on: false };
  const { host } = render(App, { props: { field, also }, platform: 'ios' });
  const commits = async (run) => {
    await settle();
    const before = host._stats.commits;
    run();
    await settle();
    return host._stats.commits - before;
  };
  const press = () => fireEvent.press(screen.getByRole('button'));

  assert.equal(await commits(() => field.current.focus()), 1);
  assert.equal(await commits(() => field.current.focus()), 0);
  assert.equal(await commits(() => field.current.blur()), 1);
  assert.equal(await commits(() => field.current.blur()), 0);
  const plain = await commits(press);
  also.on = true;
  assert.equal(await commits(press), plain, 'the update of the handler carries the focus');
});
