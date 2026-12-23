import { expect, test, vi } from 'vitest';
import { createElementMethods } from './element-methods.js';

function elementRefs() {
  const session = { scrollTo: vi.fn(), capturedPointers: new Map() };
  const requests = [];
  const proto = createElementMethods(session, new Map(), (request) => requests.push(request));
  const ref = (id) => Object.assign(Object.create(proto), { id });
  return { ref, session, requests };
}

test('scrollTo forwards offsets and smooth behavior for options and numeric calls', () => {
  const { ref, session } = elementRefs();
  const el = ref(3);
  el.scrollTo({ left: 12, top: 88, behavior: 'smooth' });
  el.scrollTo({ top: 22 });
  el.scrollTo(7, 11);
  expect(session.scrollTo.mock.calls).toEqual([
    [3, 12, 88, true],
    [3, 0, 22, false],
    [3, 7, 11, false],
  ]);
});

test('pointer capture follows the owning ref in both JS and the session', () => {
  const { ref, session, requests } = elementRefs();
  const a = ref(2);
  const b = ref(3);
  a.setPointerCapture(5);
  expect(a.hasPointerCapture(5)).toBe(true);
  expect(session.capturedPointers.get(5)).toBe(2);
  b.setPointerCapture(5);
  a.releasePointerCapture(5);
  expect(a.hasPointerCapture(5)).toBe(false);
  expect(b.hasPointerCapture(5)).toBe(true);
  expect(session.capturedPointers.get(5)).toBe(3);
  b.releasePointerCapture(5);
  expect(b.hasPointerCapture(5)).toBe(false);
  expect(session.capturedPointers.has(5)).toBe(false);
  expect(requests).toEqual([
    [2, 5, 1],
    [3, 5, 1],
    [2, 5, 0],
    [3, 5, 0],
  ]);
});
