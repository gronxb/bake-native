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
    <style>
      .composer {
        display: flex;
        flex-direction: row;
        gap: var(--space-1);
      }
      .field {
        flex: 1;
        min-width: 0;
        padding: 8px 12px;
        border: 1px solid var(--border-strong);
        border-radius: var(--radius-md);
        background-color: var(--surface-subtle);
        color: var(--text);
        font-size: var(--text-md);
        line-height: 20px;
      }
      .toolbar {
        display: flex;
        flex-direction: row;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-2);
      }
      .filters {
        width: 15rem;
      }
      .list {
        overflow: hidden;
        margin: 0;
        padding: 0;
      }
      @supports not (-bake-native: true) {
        .list {
          list-style: none;
        }
        .hit,
        .remove {
          cursor: pointer;
        }
      }
      .row {
        display: flex;
        flex-direction: row;
        align-items: center;
        gap: var(--space-1);
        padding: 6px var(--space-1) 6px 0;
        border-top: 1px solid var(--border);
      }
      .row-first {
        border-top-color: transparent;
      }
      .hit {
        display: flex;
        flex-direction: row;
        flex: 1;
        min-width: 0;
        align-items: center;
        gap: 12px;
        padding: 8px 0 8px var(--space-2);
      }
      .check {
        display: flex;
        flex-shrink: 0;
        width: 20px;
        height: 20px;
        align-items: center;
        justify-content: center;
        border: 1.5px solid var(--border-strong);
        border-radius: 50%;
        color: var(--on-accent);
      }
      .check-on {
        border-color: var(--accent);
        background-color: var(--accent);
      }
      .check-icon {
        display: none;
        width: 14px;
        height: 14px;
      }
      .check-visible {
        display: flex;
      }
      .label {
        flex: 1;
        min-width: 0;
        margin: 0;
        font-size: var(--text-md);
        line-height: 24px;
      }
      .label-done {
        color: var(--text-tertiary);
      }
      .remove {
        display: flex;
        flex-shrink: 0;
        width: 32px;
        height: 32px;
        align-items: center;
        justify-content: center;
        border-radius: var(--radius-sm);
        color: var(--text-tertiary);
      }
      .remove-icon {
        width: 16px;
        height: 16px;
      }
      .footer {
        display: flex;
        flex-direction: row;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-2);
      }
      .count {
        margin: 0;
        color: var(--text-secondary);
        font-size: var(--text-sm);
        line-height: 20px;
      }
    </style>
    <main class="demo">
      <div class="demo-heading">
        <h2 class="demo-title">Tasks</h2>
        <p class="demo-sub">A list you can add to, check off and filter. Click a task to toggle it.</p>
      </div>

      <div class="composer">
        <input
          class="field"
          value={draft}
          placeholder="What needs doing?"
          aria-label="New task"
          onInput={(e) => setDraft(e.target.value)}
          onChange={add}
          suppressNativeChangeWarning
        />
        <button class="btn btn-primary" disabled={draft.trim() === ''} onClick={add}>Add task</button>
      </div>

      <div class="toolbar">
        <div class="segmented filters">
          @for (const f of FILTERS; key f.id) {
            <button class={f.id === filter ? 'segment segment-on' : 'segment'} onClick={() => setFilter(f.id)}>
              {f.label as string}
            </button>
          }
        </div>
        <p class="count">{summary as string}</p>
      </div>

      @if (visible.length === 0) {
        <div class="card empty">
          <svg class="empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <rect x="4" y="4" width="16" height="16" rx="4" />
            <polyline points="8.5 12 11 14.5 15.5 9.5" />
          </svg>
          <p class="empty-title">{empty.title as string}</p>
          <p class="empty-body">{empty.body as string}</p>
        </div>
      } @else {
        <ul class="card list">
          @for (const t of visible; key t.id) {
            <li class={t.id === visible[0].id ? 'row row-first' : 'row'}>
              <div class="hit" role="button" onClick={() => toggle(t.id)}>
                <div class={t.done ? 'check check-on' : 'check'}>
                  <svg class={t.done ? 'check-icon check-visible' : 'check-icon'} viewBox="0 0 16 16" fill="none">
                    <polyline points="3.5 8.5 6.5 11.5 12.5 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                  </svg>
                </div>
                <p class={t.done ? 'label label-done' : 'label'}>{t.title as string}</p>
              </div>
              <div class="remove" role="button" aria-label="Delete task" onClick={() => remove(t.id)}>
                <svg class="remove-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
                  <line x1="4" y1="4" x2="12" y2="12" />
                  <line x1="12" y1="4" x2="4" y2="12" />
                </svg>
              </div>
            </li>
          }
        </ul>
      }

      <div class="footer">
        <p class="count">{doneCount + ' completed'}</p>
        <button class="btn-quiet" disabled={doneCount === 0} onClick={clearDone}>Clear done</button>
      </div>
    </main>
  </>
}
