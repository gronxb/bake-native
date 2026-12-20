import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';

// An app's tests load @bake-native/react from node_modules, where Vitest hands it to Node without
// a Vite transform: no CSS loader and no import.meta.env. Vitest runs workspace packages through
// Vite, so this renders in a plain `node` process, as the starters' <Header /> does in an app.
const script = `
import { createElement as h } from 'react';
import { View } from '@bake-native/react';
import { cleanup, render, screen } from '@bake-native/testing-react';
import { Header, Slider, TabBar, Text } from '@bake-native/react/ui';
const tabs = [{ id: 'home', title: 'Home', icon: 'home' }];
render(h(View, null, h(Header, { title: 'Home' }), h(Text, null, 'Hello'), h(Slider, { value: 0.5 }),
  h(TabBar, { tabs, selected: 'home' })), { platform: 'ios' });
screen.getByText('Hello');
console.log(screen.toJSON());
cleanup();
`;

test('@bake-native/react/ui renders under testing-react in plain Node', () => {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: dirname(fileURLToPath(import.meta.url)),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  // Without a build-time target, the Universal (non-SwiftUI, non-web) components render.
  for (const tag of ['<bake-header', '<bake-slider', '<bake-tabbar']) assert.ok(out.includes(tag), out);
  assert.doesNotMatch(out, /swiftui-/);
});
