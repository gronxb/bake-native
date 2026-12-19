// The native type definitions declare what native has, and nothing else.
import type { SafeAreaViewProps as ReactSafeAreaViewProps } from '@bake-native/react';
import type { SafeAreaViewProps as OctaneSafeAreaViewProps } from '@bake-native/octane';

const reactInsets: ReactSafeAreaViewProps = { edges: ['top', 'bottom'] };
const octaneInsets: OctaneSafeAreaViewProps = { edges: ['right', 'left'] };
const invalidReactInsets: ReactSafeAreaViewProps = { edges: ['start'] }; // expect-error
const invalidOctaneInsets: OctaneSafeAreaViewProps = { edges: ['start'] }; // expect-error

setTimeout(() => console.log('tick'), 10);
requestAnimationFrame((t) => console.warn(t));
const n: number = performance.now();
const bytes: Uint8Array = new TextEncoder().encode(btoa('x'));
queueMicrotask(() => console.error(n, bytes, import.meta.env.BAKE_TARGET));
if ('document' in globalThis) console.info('web');
// Fetch and friends.
const signal: AbortSignal = AbortSignal.timeout(100);
fetch(new URL('https://example.com/x?y=1'), { signal, body: new URLSearchParams({ a: '1' }), method: 'POST' })
  .then((r: Response) => (r.ok ? r.json() : r.headers.get('x')))
  .catch((e: unknown) => console.log(e instanceof DOMException && e.name === 'AbortError'));
// Element handles.
declare const el: BakeElement;
const r = el.getBoundingClientRect();
el.focus();
console.log(
  r.bottom + el.offsetHeight,
  getComputedStyle(el).animationName,
  document.activeElement === el,
  el.contains(el.offsetParent),
);
// Random values from the OS.
const id: string = crypto.randomUUID();
const filled: Uint32Array = crypto.getRandomValues(new Uint32Array(4));
console.log(id, filled);
// Dialogs and visualViewport.
const prompted: Promise<string | null> = prompt('Name?', 'Guest');
const vvHeight: number = visualViewport.height;
visualViewport.addEventListener('resize', (e) => console.log(e.type, vvHeight, prompted));

const socket = new WebSocket('wss://example.com', ['chat']);
socket.onopen = () => socket.send(new Uint8Array([255]));
socket.addEventListener('close', (event) => console.log(event.code));

// Newly supported standard Web APIs.
const fd = new FormData();
fd.append('k', 'v');
fetch('https://example.com').then((r) => r.formData());
console.table([1]);
console.time('t');
console.timeLog('t', 'step');
console.timeEnd('t');
const et = new EventTarget();
et.addEventListener('custom', (evt) => console.debug(evt.type));
et.dispatchEvent(new CustomEvent('custom', { detail: structuredClone({ a: 1 }) }));
const idle = requestIdleCallback((deadline) => console.log(deadline.didTimeout, deadline.timeRemaining()));
cancelIdleCallback(idle);
const mark = performance.mark('start', { detail: { step: 1 } });
const measure = performance.measure('dur', 'start');
const perfEntries: PerformanceEntry[] = performance.getEntriesByType('mark');
const observer = new PerformanceObserver((list) => console.log(list.getEntries()));
observer.observe({ entryTypes: ['mark', 'measure'] });
const blobWithEndings = new Blob(['a\nb'], { type: 'text/plain', endings: 'native' });
const fileWithRel = new File([blobWithEndings], 'a.txt');
console.log(
  mark.startTime,
  measure.duration,
  perfEntries.length,
  fileWithRel.webkitRelativePath,
  DOMException.DATA_CLONE_ERR,
);

// Each line below must be a type error (tests/fail-closed/fail-closed.test.ts counts them).
declare const htmlDiv: HTMLDivElement; // expect-error
document.title = 'x'; // expect-error
window.scrollTo(0, 0); // expect-error
new EventSource('https://example.com'); // expect-error
localStorage.getItem('x'); // expect-error
new FormData(el); // expect-error
console.timeStamp('x'); // expect-error
performance.memory; // expect-error
getComputedStyle(el).color; // expect-error
crypto.subtle; // expect-error
crypto.getRandomValues(new Float32Array(4)); // expect-error
