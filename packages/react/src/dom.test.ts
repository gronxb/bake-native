import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createPortal } from './dom.js';

test('createPortal rejects any container on native targets with TypeError', () => {
  assert.throws(() => createPortal('child', {}), {
    name: 'TypeError',
    message: /createPortal into a container is not supported on native targets/,
  });
});
