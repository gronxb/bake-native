// matchMedia on the native targets (media-query.js), over an engine that knows two queries.
import { expect, test, vi } from 'vitest';
import { MEDIA_EVENT, installMatchMedia } from './media-query.js';

const DARK = '(prefers-color-scheme: dark)';
const WIDE = '(min-width: 600px)';

function engine() {
  const now: Record<string, boolean> = { [DARK]: false, [WIDE]: false };
  const bn = {
    mediaText: vi.fn((query: string) => query.trim().toLowerCase()),
    mediaMatches: vi.fn((media: string) => now[media] ?? false),
    watchMedia: vi.fn(),
  };
  const errors: unknown[] = [];
  const g: any = { console: { error: (e: unknown) => errors.push(e) }, performance: { now: () => 7 } };
  const hostListeners = new Map<string, Set<() => void>>();
  const session: any = {};
  installMatchMedia(g, bn, hostListeners, session);
  const change = (next: Record<string, boolean>) => {
    Object.assign(now, next);
    for (const fn of hostListeners.get(MEDIA_EVENT)!) fn();
  };
  return { bn, change, errors, session, matchMedia: g.matchMedia as (query?: string) => any };
}

test('matches is asked live and media is the text of the engine', () => {
  const { change, matchMedia } = engine();
  const dark = matchMedia(' (PREFERS-color-scheme: dark) ');
  expect(dark.media).toBe(DARK);
  expect(dark.matches).toBe(false);
  change({ [DARK]: true });
  expect(dark.matches).toBe(true);
  expect(matchMedia(DARK)).not.toBe(matchMedia(DARK));
  expect(() => matchMedia()).toThrow(TypeError);
});

test('one change is one event per list whose answer changed, in the order of making', () => {
  const { change, matchMedia } = engine();
  const seen: unknown[] = [];
  const first = matchMedia(DARK);
  const wide = matchMedia(WIDE);
  const second = matchMedia(DARK);
  second.addEventListener('change', (e: any) => seen.push(['second', e.matches, e.target === second]));
  wide.addEventListener('change', () => seen.push('wide'));
  first.addEventListener('change', function (this: unknown, e: any) {
    seen.push(['first', e.type, e.media, e.matches, this === first, e.timeStamp, second.matches]);
  });
  change({ [DARK]: true });
  change({});
  expect(seen).toEqual([
    ['first', 'change', DARK, true, true, 7, true],
    ['second', true, true],
  ]);
});

test('listeners: once per function, onchange in its place, handleEvent, once, removed in the event', () => {
  const { change, matchMedia } = engine();
  const dark = matchMedia(DARK);
  const order: string[] = [];
  const late = () => order.push('late');
  const a = () => {
    order.push('a');
    dark.removeEventListener('change', removed);
    dark.addEventListener('change', late);
  };
  const removed = () => order.push('removed');
  dark.addEventListener('change', a);
  dark.addEventListener('change', a);
  dark.onchange = () => order.push('old');
  dark.addListener(removed);
  dark.addEventListener('change', { handleEvent: () => order.push('object') }, { once: true });
  dark.onchange = () => order.push('on');
  dark.addEventListener('click', () => order.push('click'));
  change({ [DARK]: true });
  expect(order).toEqual(['a', 'on', 'object']);
  dark.onchange = null;
  expect(dark.onchange).toBe(null);
  change({ [DARK]: false });
  expect(order.slice(3)).toEqual(['a', 'late']);
});

test('a listener that throws stops no other, and stopImmediatePropagation does', () => {
  const { change, errors, matchMedia } = engine();
  const dark = matchMedia(DARK);
  const last = vi.fn();
  dark.addEventListener('change', () => {
    throw new Error('mine');
  });
  dark.addEventListener('change', (e: any) => e.stopImmediatePropagation());
  dark.addEventListener('change', last);
  change({ [DARK]: true });
  expect(errors.map(String)).toEqual(['Error: mine']);
  expect(last).not.toHaveBeenCalled();
});

test('the engine hears once that somebody listens, and once that nobody does', () => {
  const { bn, change, matchMedia } = engine();
  const dark = matchMedia(DARK);
  const wide = matchMedia(WIDE);
  const fn = vi.fn();
  expect(bn.watchMedia).not.toHaveBeenCalled();
  dark.addEventListener('change', fn);
  wide.addEventListener('change', fn);
  dark.onchange = fn;
  expect(bn.watchMedia.mock.calls).toEqual([[true]]);
  dark.onchange = null;
  dark.removeEventListener('change', fn);
  wide.removeEventListener('change', fn);
  wide.removeEventListener('change', fn);
  expect(bn.watchMedia.mock.calls).toEqual([[true], [false]]);
  bn.mediaMatches.mockClear();
  change({ [DARK]: true });
  expect(bn.mediaMatches).not.toHaveBeenCalled();
  expect(fn).not.toHaveBeenCalled();
});

test('a list that is heard again compares with the answer of that moment', () => {
  const { change, matchMedia } = engine();
  const dark = matchMedia(DARK);
  const fn = vi.fn();
  dark.addEventListener('change', fn);
  dark.removeEventListener('change', fn);
  change({ [DARK]: true });
  dark.addEventListener('change', fn);
  change({});
  expect(fn).not.toHaveBeenCalled();
  change({ [DARK]: false });
  expect(fn).toHaveBeenCalledTimes(1);
});

test('a session that ends hears nothing more', () => {
  const { bn, change, matchMedia, session } = engine();
  const fn = vi.fn();
  matchMedia(DARK).addEventListener('change', fn);
  session.disposeMatchMedia();
  expect(bn.watchMedia).toHaveBeenLastCalledWith(false);
  change({ [DARK]: true });
  expect(fn).not.toHaveBeenCalled();
});
