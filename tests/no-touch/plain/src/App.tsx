// Plain JavaScript on @bake-native/core, without a framework: the app brings its own adapter
// (packages/react/src/renderer.js on this branch).
type Command = Record<string, unknown>;
type Layout = { nativeEvent: { layout: { width: number } } };

const state = { layout: '-', timer: '-', fetch: '-' };
let send: (commands: Command[]) => void = () => {};
const value = () => `NOTOUCH layout ${state.layout} timer ${state.timer} fetch ${state.fetch}`;
function set(name: keyof typeof state, next: string) {
  console.log('NOTOUCH plain called ' + name);
  state[name] = next;
  send([{ op: 'update', id: 3, props: { value: value() } }]);
}
const first = (): Command[] => [
  { op: 'create', id: 1, type: 'View', props: { style: { padding: 24 } } },
  { op: 'insert', id: 1, parent: null },
  { op: 'create', id: 2, type: 'Text', props: {} },
  { op: 'insert', id: 2, parent: 1 },
  { op: 'create', id: 3, type: '#text', props: { value: value() } },
  { op: 'insert', id: 3, parent: 2 },
  { op: 'event', id: 1, type: 'layout', listener: { id: 1 } },
];
function start() {
  setTimeout(() => set('timer', 'yes'), 3000);
  setTimeout(() => {
    fetch('https://example.com/').then(
      (response) => set('fetch', String(response.status)),
      () => set('fetch', 'failed'),
    );
  }, 1500);
}

export default function App() {}

App.adapter = {
  createRoot(driver: { prepareBatch(container: null, batch: object): { apply(): void } }) {
    let mounted = false;
    send = (commands) => driver.prepareBatch(null, { commands }).apply();
    return {
      prepare: () => ({ status: 'prepared', batch: { commands: first() } }),
      render() {
        if (mounted) return;
        mounted = true;
        send(first());
        start();
      },
      dispatchEvent: (_: number, event: Layout) => set('layout', String(Math.round(event.nativeEvent.layout.width))),
      eventScope: (_: string, run: () => void) => run(),
    };
  },
};
