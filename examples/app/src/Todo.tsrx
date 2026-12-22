import { Pressable, Text, TextInput, View } from '@bake-native/octane';
import { useState } from 'octane';

// Fixed starting tasks and ids: the first frame is baked at build time.
const INITIAL = [
  { id: 1, title: 'Bake the first frame at build time', done: true },
  { id: 2, title: 'Adopt the baked views in Hermes', done: true },
  { id: 3, title: 'Keep web and native within 2 px', done: false },
  { id: 4, title: 'Write the release notes', done: false },
];

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'done', label: 'Done' },
];

const EMPTY = {
  all: { title: 'No tasks yet', body: 'Type a task above and press Enter or Add.' },
  active: { title: 'All caught up', body: 'Every task is done. Add another, or switch to Done to review.' },
  done: { title: 'Nothing finished yet', body: 'Click a task to mark it done. It shows up here.' },
};

function TodoRow(props) @{
  <View accessibilityRole="listitem" class={props.first ? 'row row-first' : 'row'}>
    <Pressable class="todo-hit" accessibilityRole="button" onPress={() => props.toggle(props.task.id)}>
      <View class={props.task.done ? 'check check-on' : 'check'}>
        <svg class={props.task.done ? 'check-icon check-visible' : 'check-icon'} viewBox="0 0 16 16" fill="none">
          <polyline points="3.5 8.5 6.5 11.5 12.5 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </View>
      <Text class={props.task.done ? 'label label-done' : 'label'}>{props.task.title as string}</Text>
    </Pressable>
    <Pressable class="remove" accessibilityRole="button" accessibilityLabel="Delete task" onPress={() => props.remove(props.task.id)}>
      <svg class="remove-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
        <line x1="4" y1="4" x2="12" y2="12" />
        <line x1="12" y1="4" x2="4" y2="12" />
      </svg>
    </Pressable>
  </View>
}

export function Todo() @{
  const [todos, setTodos, getTodos] = useState(INITIAL);
  const [draft, setDraft, getDraft] = useState('');
  const [filter, setFilter] = useState('all');
  const [nextId, setNextId, getNextId] = useState(5);

  // Enter (native change) and the Add button both land here. Reading through the getters
  // keeps a blur-then-click from adding the same task twice.
  const add = () => {
    const title = getDraft().trim();
    if (!title) return;
    const id = getNextId();
    setNextId(id + 1);
    setTodos([...getTodos(), { id, title, done: false }]);
    setDraft('');
  };
  const toggle = (id) => setTodos(getTodos().map((t) => (t.id === id ? { ...t, done: !t.done } : t)));
  const remove = (id) => setTodos(getTodos().filter((t) => t.id !== id));
  const clearDone = () => setTodos(getTodos().filter((t) => !t.done));

  const remaining = todos.filter((t) => !t.done).length;
  const doneCount = todos.length - remaining;
  const visible = todos.filter((t) => (filter === 'active' ? !t.done : filter === 'done' ? t.done : true));
  const empty = EMPTY[filter];
  const summary =
    todos.length === 0
      ? 'No tasks'
      : remaining === 0
        ? 'All done'
        : remaining + (remaining === 1 ? ' task left' : ' tasks left');

  <>
    <View accessibilityRole="main" class="demo">
      <View class="demo-heading">
        <Text accessibilityRole="heading" class="demo-title">Tasks</Text>
        <Text class="demo-sub">A list you can add to, check off and filter. Click a task to toggle it.</Text>
      </View>

      <View class="composer">
        <TextInput
          class="field"
          value={draft}
          placeholder="What needs doing?"
          accessibilityLabel="New task"
          onChangeText={setDraft}
          onSubmitEditing={add}
        />
        <Pressable class="btn btn-primary" disabled={draft.trim() === ''} onPress={add}>Add task</Pressable>
      </View>

      <View class="toolbar">
        <View class="segmented seg-3 filters">
          @for (const f of FILTERS; key f.id) {
            <Pressable class={f.id === filter ? 'segment segment-on' : 'segment'} onPress={() => setFilter(f.id)}>
              {f.label as string}
            </Pressable>
          }
        </View>
        <Text class="todo-count">{summary as string}</Text>
      </View>

      @if (visible.length === 0) {
        <View class="card empty">
          <svg class="empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <rect x="4" y="4" width="16" height="16" rx="4" />
            <polyline points="8.5 12 11 14.5 15.5 9.5" />
          </svg>
          <Text class="empty-title">{empty.title as string}</Text>
          <Text class="empty-body">{empty.body as string}</Text>
        </View>
      } @else {
        <View accessibilityRole="list" class="card todo-list">
          @for (const t of visible; key t.id) {
            <TodoRow task={t} first={t.id === visible[0].id} toggle={toggle} remove={remove} />
          }
        </View>
      }

      <View class="footer">
        <Text class="todo-count">{doneCount + ' completed'}</Text>
        <Pressable class="btn-quiet" disabled={doneCount === 0} onPress={clearDone}>Clear done</Pressable>
      </View>
    </View>
  </>
}
