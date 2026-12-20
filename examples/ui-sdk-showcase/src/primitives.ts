// The dashboard's behaviors as UI SDK primitives (`definePrimitive` from @ui-sdk/core): state,
// the functions that change it, and each part's ARIA attributes and press. They are written
// here, not imported from @ui-sdk/core/switch, /tabs, /segmented-control, /toggle, /checkbox or
// /meter. Those run without elements (state, ARIA, presses, keyed items), but their modules
// reference DOM globals (document, window, navigator, HTMLButtonElement, MouseEvent,
// MutationObserver, getComputedStyle, CSS) inside functions, on element-only paths or after a
// `typeof document === "undefined"` early return, and `bake build` rejects every such reference
// for iOS (global-*). definePrimitive's modules have none.
import { definePrimitive } from '@ui-sdk/core';

/** One value out of several (a segmented control, a tab list). Items are keyed by `value`. */
export const choice = definePrimitive({
  name: 'choice',
  options: { defaultValue: 'string' },
  state: (options: { defaultValue?: string }) => ({ value: options.defaultValue ?? '' }),
  api: (context) => ({
    select: (value: string) => context.store.set({ value }),
  }),
  slots: (slot) => ({
    item: slot<{ value: string }>({
      props: { value: 'string' },
      attrs: (state, part) => ({
        'aria-checked': String(state.value === part.key),
        'aria-selected': String(state.value === part.key),
        'data-selected': state.value === part.key ? '' : undefined,
      }),
      press: ({ api, key }) => api.select(String(key)),
    }),
  }),
});

/** On or off (a switch, a toggle button). */
export const onOff = definePrimitive({
  name: 'on-off',
  options: { defaultOn: 'boolean' },
  state: (options: { defaultOn?: boolean }) => ({ on: options.defaultOn ?? false }),
  api: (context) => ({
    toggle: () => context.store.set({ on: !context.store.get().on }),
  }),
  slots: (slot) => ({
    root: slot({
      attrs: (state) => ({
        'aria-checked': String(state.on),
        'aria-pressed': String(state.on),
        'data-on': state.on ? '' : undefined,
      }),
      press: ({ api }) => api.toggle(),
    }),
  }),
});

/** A checklist: each item checked on its own, plus how many are done. */
export const checklist = definePrimitive({
  name: 'checklist',
  options: { defaultDone: 'list' },
  state: (options: { defaultDone?: string[] }) => ({ done: options.defaultDone ?? [] }),
  api: (context) => ({
    toggle: (key: string) => {
      const done = context.store.get().done;
      context.store.set({ done: done.includes(key) ? done.filter((k) => k !== key) : [...done, key] });
    },
  }),
  slots: (slot) => ({
    item: slot<{ value: string }>({
      props: { value: 'string' },
      attrs: (state, part) => ({
        'aria-checked': String(state.done.includes(String(part.key))),
      }),
      press: ({ api, key }) => api.toggle(String(key)),
    }),
  }),
});

/** A measured amount in a known range, as the ARIA meter role describes it. The text shows a whole percentage. */
export const gauge = definePrimitive({
  name: 'gauge',
  options: { value: 'number', max: 'number' },
  state: (options: { value?: number; max?: number }) => ({ value: options.value ?? 0, max: options.max ?? 100 }),
  api: (context) => ({
    set: (value: number) => context.store.set({ value }),
  }),
  slots: (slot) => ({
    root: slot({
      attrs: (state) => ({
        'aria-valuemin': '0',
        'aria-valuemax': String(state.max),
        'aria-valuenow': String(state.value),
        'aria-valuetext': `${Math.round((state.value / state.max) * 100)}%`,
      }),
    }),
  }),
});

/** Which modal surface is open (a dialog, an alert dialog, a sheet, the command palette), and for
 *  what (`key`: the service a sheet shows, the deploy an alert is about). One at a time, as modal
 *  layers are. The content slot carries the dialog's ARIA; the scrim and close slots dismiss. */
export const overlay = definePrimitive({
  name: 'overlay',
  state: () => ({ open: '', key: '' }),
  api: (context) => ({
    show: (open: string, key = '') => context.store.set({ open, key }),
    dismiss: () => context.store.set({ open: '', key: '' }),
  }),
  slots: (slot) => ({
    content: slot<{ value: string }>({
      props: { value: 'string' },
      present: (state, part) => state.open === part.key,
      attrs: (state, part) => ({ 'aria-modal': 'true', 'data-state': state.open === part.key ? 'open' : 'closed' }),
    }),
    scrim: slot({ press: ({ api }) => api.dismiss() }),
    close: slot({ attrs: () => ({ 'aria-label': 'Close' }), press: ({ api }) => api.dismiss() }),
  }),
});

/** An anchored menu: which trigger opened it (`key`). The menu is a popover anchored to its
 *  trigger with CSS (anchor.tsrx), so no geometry is kept. The trigger slot reports
 *  aria-expanded; a press outside the menu (the scrim slot) closes it. */
export const menu = definePrimitive({
  name: 'menu',
  state: () => ({ key: '' }),
  api: (context) => ({
    open: (key: string) => context.store.set({ key }),
    close: () => context.store.set({ key: '' }),
  }),
  slots: (slot) => ({
    trigger: slot<{ value: string }>({
      props: { value: 'string' },
      attrs: (state, part) => ({ 'aria-expanded': String(state.key === part.key) }),
    }),
    scrim: slot({ press: ({ api }) => api.close() }),
  }),
});

/** Toasts: a queue of at most three, each dismissed by id (the screen schedules the timeout). */
export const toaster = definePrimitive({
  name: 'toaster',
  state: () => ({
    toasts: [] as { id: number; title: string; body?: string; tone?: string; action?: string }[],
    next: 1,
  }),
  api: (context) => ({
    push: (t: { title: string; body?: string; tone?: string; action?: string }) => {
      const s = context.store.get();
      context.store.set({ toasts: [...s.toasts.slice(-2), { ...t, id: s.next }], next: s.next + 1 });
      return s.next;
    },
    dismiss: (id: number) => context.store.set({ toasts: context.store.get().toasts.filter((t) => t.id !== id) }),
  }),
  slots: (slot) => ({
    region: slot({ attrs: () => ({ role: 'status', 'aria-live': 'polite' }) }),
  }),
});

/** At most one open item out of several (an accordion), or none. */
export const disclosureGroup = definePrimitive({
  name: 'disclosure-group',
  options: { defaultOpen: 'string' },
  state: (options: { defaultOpen?: string }) => ({ open: options.defaultOpen ?? '' }),
  api: (context) => ({
    toggle: (key: string) => context.store.set({ open: context.store.get().open === key ? '' : key }),
  }),
  slots: (slot) => ({
    trigger: slot<{ value: string }>({
      props: { value: 'string' },
      attrs: (state, part) => ({ 'aria-expanded': String(state.open === part.key) }),
      press: ({ api, key }) => api.toggle(String(key)),
    }),
    panel: slot<{ value: string }>({
      props: { value: 'string' },
      present: (state, part) => state.open === part.key,
    }),
  }),
});

/** A number in [min, max] in steps (a slider). `set` snaps; the thumb slot carries the ARIA. */
export const range = definePrimitive({
  name: 'range',
  options: { value: 'number', min: 'number', max: 'number', step: 'number' },
  state: (options: { value?: number; min?: number; max?: number; step?: number }) => ({
    value: options.value ?? 0,
    min: options.min ?? 0,
    max: options.max ?? 100,
    step: options.step ?? 1,
  }),
  api: (context) => ({
    set: (v: number) => {
      const s = context.store.get();
      const snapped = Math.min(s.max, Math.max(s.min, s.min + Math.round((v - s.min) / s.step) * s.step));
      if (snapped !== s.value) context.store.set({ value: snapped });
    },
  }),
  slots: (slot) => ({
    thumb: slot({
      attrs: (state) => ({
        'aria-valuemin': String(state.min),
        'aria-valuemax': String(state.max),
        'aria-valuenow': String(state.value),
        'aria-valuetext': `${state.value}%`,
      }),
    }),
  }),
});

/** Pages of a list: the current page, its items' aria-current, and disabled ends. */
export const pager = definePrimitive({
  name: 'pager',
  options: { pages: 'number' },
  state: (options: { pages: number }) => ({ page: 1, pages: options.pages }),
  api: (context) => ({
    go: (page: number) => context.store.set({ page: Math.min(context.store.get().pages, Math.max(1, page)) }),
    /** A new page count (the list was filtered): back to page 1. */
    setPages: (pages: number) => context.store.set({ pages: Math.max(1, pages), page: 1 }),
  }),
  slots: (slot) => ({
    page: slot<{ value: string }>({
      props: { value: 'string' },
      attrs: (state, part) => ({ 'aria-current': String(state.page) === part.key ? 'page' : undefined }),
      press: ({ api, key }) => api.go(Number(key)),
    }),
    prev: slot({
      attrs: (state) => ({ 'aria-disabled': String(state.page <= 1) }),
      press: ({ api, store }) => api.go(store.get().page - 1),
    }),
    next: slot({
      attrs: (state) => ({ 'aria-disabled': String(state.page >= state.pages) }),
      press: ({ api, store }) => api.go(store.get().page + 1),
    }),
  }),
});

/** Loading or not (the table's skeleton while a page "loads"). */
export const busy = definePrimitive({
  name: 'busy',
  state: () => ({ busy: false }),
  api: (context) => ({
    start: () => context.store.set({ busy: true }),
    finish: () => context.store.set({ busy: false }),
  }),
  slots: (slot) => ({
    root: slot({ attrs: (state) => ({ 'data-busy': state.busy ? '' : undefined }) }),
  }),
});
