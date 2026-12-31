// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { toast, Toaster } from './src/controls/messages';

let root: Root;
let container: HTMLElement;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  act(() => root.render(<Toaster>Page</Toaster>));
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const status = () => container.querySelector('[role="status"]')?.textContent ?? null;
const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));

test('the native toast closes by itself after 5 seconds', () => {
  act(() => toast.add({ title: 'Brief saved' }));
  pass(4999);
  expect(status()).toContain('Brief saved');
  pass(1);
  expect(status()).toBeNull();
});

test('a new toast starts the time again, also with the same content', () => {
  const notice = { title: 'Brief saved' };
  act(() => toast.add(notice));
  pass(3000);
  act(() => toast.add(notice));
  pass(4999);
  expect(status()).toContain('Brief saved');
  pass(1);
  expect(status()).toBeNull();
});

test('Dismiss and leaving the page both end the timer', () => {
  act(() => toast.add({ title: 'Brief saved' }));
  act(() => container.querySelector<HTMLElement>('[role="status"] button, [role="status"] [role="button"]')!.click());
  expect(status()).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
  act(() => toast.add({ title: 'Brief saved' }));
  expect(vi.getTimerCount()).toBe(1);
  act(() => root.unmount());
  expect(vi.getTimerCount()).toBe(0);
});
