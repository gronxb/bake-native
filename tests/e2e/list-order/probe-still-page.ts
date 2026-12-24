// What probe-still.ts runs in the page. No framework: no row moves, so no renderer takes part.
// `page.still` is a stand-in for the proposal, not product code.
const page = window as any;
const log: string[] = [];
const closed = new Map<Element, ShadowRoot>();
let selectionChanges = 0;
let marks = 0;

const CONTENT: Record<string, (row: number) => string> = {
  field: (row) => `<input aria-label="Row ${row}" value="text ${row}">`,
  area: (row) => `<textarea aria-label="Row ${row}">text ${row}</textarea>`,
  number: (row) => `<input type="number" aria-label="Row ${row}" value="${row}">`,
  editable: (row) => `<div contenteditable aria-label="Row ${row}">text ${row}</div>`,
  button: (row) => `<button aria-label="Row ${row}">go</button>`,
  link: (row) => `<a href="#${row}" aria-label="Row ${row}">go</a>`,
  radio: (row) =>
    `<input type="radio" name="r${row}" aria-label="Row ${row} a"><input type="radio" name="r${row}" checked aria-label="Row ${row} b">`,
  two: (row) => `<input aria-label="Row ${row} a" value="a"><input aria-label="Row ${row} b" value="b">`,
  scroller: (row) =>
    `<div aria-label="Row ${row}" style="height:40px;overflow:auto"><div style="height:200px">long</div></div>`,
  summary: (row) => `<details><summary aria-label="Row ${row}">more</summary>text</details>`,
  none: () => '',
  iframe: () => '',
  open: () => '',
  closed: () => '',
};

/** The page: a button, the list in the document order `order`, a button. */
page.mount = (order: number[], kinds: Record<number, string>, alone: boolean, rest = 'field') => {
  const root = document.getElementById('root')!;
  const list = document.createElement('div');
  list.id = 'list';
  for (const row of order) {
    const kind = kinds[row] ?? rest;
    const el = document.createElement('div');
    el.className = 'row';
    el.dataset.row = String(row);
    el.style.top = `${row * 100}px`;
    el.innerHTML = `${CONTENT[kind]!(row)}<p>Text of row ${row}</p>`;
    if (kind === 'iframe') {
      const frame = document.createElement('iframe');
      frame.setAttribute('aria-label', `Frame ${row}`);
      frame.srcdoc = '<input aria-label="first"><input aria-label="last">';
      el.prepend(frame);
    }
    if (kind === 'open' || kind === 'closed') {
      const host = document.createElement('div');
      host.setAttribute('aria-label', `Host ${row}`);
      const shadow = host.attachShadow({ mode: kind });
      shadow.innerHTML = '<input aria-label="first"><input aria-label="last">';
      if (kind === 'closed') closed.set(host, shadow);
      el.prepend(host);
    }
    list.append(el);
  }
  root.append(list);
  if (alone) for (const id of ['before', 'after']) document.getElementById(id)!.remove();
  new MutationObserver((records) => (marks += records.length)).observe(list, {
    attributes: true,
    attributeFilter: ['inert'],
    subtree: true,
  });
};

const name = (el: any): string =>
  el === document.body ? 'the page' : el?.getAttribute?.('aria-label') || el?.id || el?.localName || 'nothing';
for (const type of [
  'blur',
  'focus',
  'focusin',
  'focusout',
  'change',
  'input',
  'select',
  'compositionstart',
  'compositionend',
  'click',
  'pointercancel',
  'pointerover',
  'pointerout',
]) {
  document.addEventListener(type, (e) => log.push(`${type} ${name(e.target)}`), true);
}
window.addEventListener('scroll', () => log.includes('scroll') || log.push('scroll'), true);
document.addEventListener('selectionchange', () => selectionChanges++);

page.reset = () => {
  log.length = selectionChanges = marks = 0;
};

/** Everything a page can see after the key. The control itself is found through frames and shadow roots. */
page.seen = () => {
  let el: any = document.activeElement;
  const path = [name(el)];
  let visible = el?.matches?.(':focus-visible') ?? false;
  while (el) {
    el = (el.shadowRoot ?? closed.get(el))?.activeElement ?? el.contentDocument?.activeElement;
    if (!el) break;
    path.push(el.localName === 'body' ? 'its page' : name(el));
    visible = el.matches(':focus-visible');
    if (el.localName === 'body') break;
  }
  const active: any = document.activeElement;
  let field = '';
  try {
    if (typeof active?.selectionStart === 'number') field = `${active.selectionStart}-${active.selectionEnd}`;
  } catch {
    // A control without a text selection.
  }
  return {
    focus: path.join(' > '),
    events: log.filter((line) => line !== 'scroll').join(', '),
    'text selection of the control': field,
    'text selection of the page': getSelection()!.toString(),
    'focus-visible': visible,
    'scroll position': Math.round(scrollY),
    'scroll event': log.includes('scroll'),
    'active descendant': active?.ariaActiveDescendantElement?.dataset?.row ?? '',
    'number of selectionchange': selectionChanges,
  };
};
page.where = () => page.seen().focus as string;
page.marks = () => marks;

page.selectText = (row: string | undefined) => {
  const p = row ? document.querySelector(`[data-row="${row}"] p`)! : document.getElementById('text')!;
  getSelection()!.selectAllChildren(p);
};

/** The proposal: focus a control only between the two runs, `inert` on one run when Tab enters or leaves. */
page.still = ({ select = true } = {}) => {
  const list = document.getElementById('list')!;
  const slots = [...list.children] as HTMLElement[];
  const row = (el: HTMLElement) => Number(el.dataset.row);
  const cut = slots.findIndex((el, i) => i > 0 && row(el) < row(slots[i - 1]!));
  const [lead, tail] = [slots.slice(0, cut), slots.slice(cut)];
  let start: Node | null = null;
  let marked: HTMLElement[] = [];

  /** `tabIndex` is -1 for an editing host although Tab stops there. */
  const editingHost = (el: HTMLElement) =>
    el.isContentEditable && !el.parentElement?.isContentEditable && !el.hasAttribute('tabindex');
  const isStop = (el: HTMLElement) =>
    el.localName === 'iframe' ||
    ((el.tabIndex >= 0 || editingHost(el)) &&
      !el.closest('[inert],:disabled') &&
      el.checkVisibility({ visibilityProperty: true } as any) &&
      !((el as HTMLInputElement).type === 'radio' && !(el as HTMLInputElement).checked));
  const stopsIn = (root: ParentNode): HTMLElement[] =>
    ([...root.querySelectorAll('*')] as HTMLElement[]).flatMap((el) =>
      el.shadowRoot ? stopsIn(el.shadowRoot) : isStop(el) ? [el] : [],
    );
  const stops = (run: HTMLElement[]) => run.flatMap(stopsIn);
  /** The element of the page itself for a control in a shadow root. */
  const outer = (node: Node): Node => {
    const root = node.getRootNode();
    return root instanceof ShadowRoot ? outer(root.host) : node;
  };
  const follows = (from: Node, to: Node) => !!(from.compareDocumentPosition(to) & Node.DOCUMENT_POSITION_FOLLOWING);

  const unmark = () => {
    for (const el of marked) el.removeAttribute('inert');
    marked = [];
  };
  const mark = (run: HTMLElement[]) => {
    if (run.some((el) => el.contains(document.activeElement))) throw new Error('the focus is in the hidden run');
    marked = run.filter((el) => !el.hasAttribute('inert'));
    for (const el of marked) el.setAttribute('inert', '');
    setTimeout(unmark);
  };
  document.addEventListener('focusin', (e) => ((start = e.target as Node), unmark()), true);
  document.addEventListener('pointerdown', (e) => (start = e.target as Node), true);

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
    const back = e.shiftKey;
    const active = document.activeElement;
    const from = active && active !== document.body ? active : start?.isConnected ? start : null;
    const run =
      from && (lead.some((el) => el.contains(from)) ? lead : from !== list && list.contains(from) ? tail : null);
    if (!run) {
      const before = !from || from === list || follows(from, list);
      if (before && !back && stops(tail).length) mark(lead);
      if (from && !before && back && stops(lead).length) mark(tail);
      return;
    }
    const further = stops(run).some((el) => {
      const at = outer(el);
      return at !== from && (back ? follows(at, from!) : follows(from!, at));
    });
    if (further) return;
    if (run === (back ? tail : lead)) return mark(back ? lead : tail);
    if (e.isComposing) return;
    const target = back ? stops(tail).at(-1) : stops(lead)[0];
    if (!target) return;
    e.preventDefault();
    target.focus({ focusVisible: true } as any);
    if (select && target instanceof HTMLInputElement) target.select();
  });
};

export {};
