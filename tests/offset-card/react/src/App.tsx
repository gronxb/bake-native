// test/550-device-plain only, never for main: plain JavaScript on @bake-native/core, without React.
// Rows with a text field and a sideways scroller move in their box, or to the other box, by one
// `move` command. React and Octane remount a row that changes its parent, so they never send that.
type Command = Record<string, unknown> & { op: string };
type Listener = (event: { target?: { value?: string } }) => void;

const WAIT = 5000;
const INPUT = 100; // id offset of the field in a row
const listeners = new Map<number, Listener>();
const boxes: Record<number, number[]> = { 10: [1000, 2000], 20: [3000] };
const names: Record<number, string> = { 1000: 'A', 2000: 'B', 3000: 'C' };
const events: string[] = [];
let send: (commands: Command[]) => void = () => {};
let focused = 1000;
let note = 'ready';

const node = (id: number, type: string, props: object, parent: number | null): Command[] => [
  { op: 'create', id, type, props },
  { op: 'insert', id, parent },
];
const text = (id: number, value: string, style: object, parent: number, extra: object = {}) => [
  ...node(id, 'Text', { style, ...extra }, parent),
  ...node(id + 1, '#text', { value }, id),
];
const on = (id: number, type: string, listener: Listener): Command => {
  const key = listeners.size + 1;
  listeners.set(key, listener);
  return { op: 'event', id, type, listener: { id: key } };
};
const order = () =>
  Object.values(boxes)
    .map((rows) => rows.map((row) => names[row]).join(''))
    .join(' | ');
const status = () => `${order()} · ${note} · ${events.join(' ') || 'no events'}`;
const update = (commands: Command[] = []) => send([...commands, { op: 'update', id: 4, props: { value: status() } }]);

/** The row of the field focused last goes to the other end of its box, or to the end of the other box. */
function moveFocused(other: boolean) {
  const row = focused;
  const from = boxes[10].includes(row) ? 10 : 20;
  const to = other ? 30 - from : from;
  const first = !other && boxes[from][0] !== row;
  boxes[from] = boxes[from].filter((r) => r !== row);
  const before = first ? (boxes[to][0] ?? null) : null;
  if (first) boxes[to].unshift(row);
  else boxes[to].push(row);
  note = 'moved ' + names[row];
  update([{ op: 'move', id: row, parent: to, before }]);
}
function later(other: boolean) {
  events.length = 0;
  note = 'moving in 5 s';
  update();
  setTimeout(() => moveFocused(other), WAIT);
}

const field = { flex: 1, height: 34, paddingHorizontal: 6, borderWidth: 1, borderColor: '#9ca3af', borderRadius: 6 };
const button = { padding: 8, borderRadius: 6, backgroundColor: '#dbeafe' };

function row(id: number, box: number): Command[] {
  const name = names[id];
  const input = id + INPUT;
  return [
    ...node(id, 'View', { style: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 40 } }, box),
    ...text(id + 10, 'Row ' + name, { width: 48, fontSize: 14 }, id),
    ...node(input, 'TextInput', { style: field, defaultValue: 'typed ' + name, 'aria-label': 'Note ' + name }, id),
    on(input, 'focus', () => {
      focused = id;
      events.push('focus' + name);
      update();
    }),
    on(input, 'blur', () => {
      events.push('blur' + name);
      update();
    }),
    ...node(id + 200, 'ScrollView', { horizontal: true, style: { width: 70, height: 34 } }, id),
    ...text(id + 210, '1 2 3 4 5 6 7 8 9 10 11 12', { width: 260, fontSize: 14 }, id + 200),
  ];
}
function press(id: number, label: string, parent: number, action: () => void): Command[] {
  return [
    ...node(id, 'View', { style: button, role: 'button', 'aria-label': label }, parent),
    ...text(id + 1, label, { fontSize: 13 }, id),
    on(id, 'click', action),
  ];
}
const box = (id: number, color: string) => [
  ...node(id, 'View', { style: { gap: 4, padding: 6, minHeight: 52, borderRadius: 6, backgroundColor: color } }, 1),
  ...boxes[id].flatMap((r) => row(r, id)),
];
const first = (): Command[] => [
  ...node(1, 'View', { style: { gap: 6, padding: 8, backgroundColor: '#ffffff' } }, null),
  ...node(2, 'View', { style: { flexDirection: 'row', gap: 6 } }, 1),
  ...press(40, 'Reorder in 5 s', 2, () => later(false)),
  ...press(50, 'Other box in 5 s', 2, () => later(true)),
  ...node(3, 'Text', { style: { fontSize: 12, height: 32 } }, 1),
  ...node(4, '#text', { value: status() }, 3),
  ...box(10, '#f3f4f6'),
  ...box(20, '#fef3c7'),
];

export default function App() {}

App.adapter = {
  createRoot(driver: { prepareBatch(container: null, batch: object): { apply(): void } }) {
    let mounted = false;
    send = (commands) => driver.prepareBatch(null, { commands }).apply();
    return {
      prepare: () => ({ status: 'prepared', batch: { commands: first() } }),
      render() {
        if (!mounted) send(first());
        mounted = true;
      },
      dispatchEvent: (listener: number, event: Parameters<Listener>[0]) => listeners.get(listener)?.(event),
      eventScope: (_: string, run: () => void) => run(),
    };
  },
};
