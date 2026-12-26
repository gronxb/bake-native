// Tab through a List on the web. Its slots are reused while it scrolls, so in the document they stand
// in two runs: the higher rows (`lead`), then the lower ones (`tail`). Within a run the browser's own
// Tab is right. No slot moves for the rest, because a moved element loses its frames, animations and
// scroll position, and a syllable that is being typed:
//   - Between the runs the core focuses the control.
//   - Into and out of the list the browser does it, and does not see the run it has to skip: that run
//     is inert until the focus arrives.
//
// Between the runs these differ from the browser's own Tab. A scroll box without a control inside is
// passed by, though Chromium and Firefox stop there, and so is a closed shadow root. An iframe gets the
// focus, not its first control. A link gets it in Safari too, where Tab passes links by unless the user
// changes that. While a syllable is being typed, Tab goes where the document leads.

/** Whether Tab stops at `el`. `tabIndex` alone is not enough: it is -1 for editable text, where Tab stops,
 * and 0 for a link without an address, where it does not. */
export function isTabStop(el) {
  const editable = () => el.isContentEditable && !el.parentElement?.isContentEditable && !el.hasAttribute('tabindex');
  return (
    ((el.tabIndex >= 0 && !el.matches('a:not([*|href], [tabindex])')) || editable()) &&
    !el.closest('[inert],:disabled,[aria-disabled=true]') &&
    el.checkVisibility({ visibilityProperty: true })
  );
}

/** The two runs of slots, or null when the document has the rows in order. */
function runs(list) {
  // The rows stand in the list itself or all in one child of it.
  const first = list.firstElementChild;
  const box = !first || first.hasAttribute('data-bake-slot') ? list : first;
  const slots = [...box.children].filter((el) => el.hasAttribute('data-bake-slot'));
  const top = (el) => parseFloat(el.style.top);
  const cut = slots.findIndex((el, i) => i > 0 && top(el) < top(slots[i - 1]));
  return cut < 0 ? null : { lead: slots.slice(0, cut), tail: slots.slice(cut) };
}

const holds = (run, node) => run.some((slot) => slot.contains(node));

/** `stops`, in the order of the document, in the order of the rows. */
export function inRowOrder(stops) {
  const lists = new Set();
  for (const el of stops) {
    let list = el.closest('[data-bake-virtual]');
    for (; list; list = list.parentElement?.closest('[data-bake-virtual]')) lists.add(list);
  }
  for (const list of lists) {
    const turned = runs(list);
    if (!turned) continue;
    const lead = stops.filter((el) => holds(turned.lead, el));
    const tail = stops.filter((el) => holds(turned.tail, el));
    if (lead.length) stops.splice(stops.indexOf(lead[0]), lead.length + tail.length, ...tail, ...lead);
  }
  return stops;
}

/** The first element in `els` that passes `test`, or from their end the last. Looks into open shadow roots. */
function find(els, back, test) {
  for (const el of back ? [...els].reverse() : els) {
    if (!back && test(el)) return el;
    const inside = find([...(el.shadowRoot?.children ?? []), ...el.children], back, test);
    if (inside) return inside;
    if (back && test(el)) return el;
  }
  return null;
}

const sameGroup = (a, b) =>
  a.type === 'radio' && b.type === 'radio' && a.name && a.name === b.name && a.form === b.form;
const checkedElsewhere = (el) =>
  el.type === 'radio' &&
  !el.checked &&
  [...el.getRootNode().querySelectorAll('input[type=radio]:checked')].some((other) => sameGroup(el, other));

/** Whether Tab stops at `el` in a row. What is in a frame cannot be seen, so a frame counts as a stop. */
const rowStop = (el) => (el.localName === 'iframe' || isTabStop(el)) && !checkedElsewhere(el);

/** Where `el` stands among the nodes of `root`: at the host of the shadow root it is in. */
function placeIn(root, el) {
  while (el && el.getRootNode() !== root) el = el.getRootNode().host;
  return el;
}

/** Whether Tab goes from `from` towards `el`: `el` comes after it, or before it with `back`. */
function isPast(from, el, back) {
  const place = placeIn(from.getRootNode(), el);
  if (!place || place === from || sameGroup(from, el)) return false;
  const side = back ? from.DOCUMENT_POSITION_PRECEDING : from.DOCUMENT_POSITION_FOLLOWING;
  return (from.compareDocumentPosition(place) & side) !== 0;
}

/** Focuses `el` as Tab does: with the focus ring, and the text of a one-line field selected. */
export function focusAsTab(el) {
  el.focus({ focusVisible: true });
  if (el.localName === 'input' && el.getRootNode().activeElement === el) el.select();
}

function createPage(doc) {
  const win = doc.defaultView;
  const lists = new Set();
  let start = null; // where the user last pressed or the focus last was: Tab goes on from there
  let hidden = [];

  const show = () => {
    for (const el of hidden) el.inert = false;
    hidden = [];
  };
  // A task runs after the browser has moved the focus. It also runs when Tab went nowhere, was
  // cancelled, or the list is gone.
  const hide = (run) => {
    win.setTimeout(show);
    for (const el of run) {
      if (el.inert) continue;
      hidden.push(el);
      el.inert = true;
    }
  };

  /** Whether the core has moved the focus itself. */
  function pass(list, from, e) {
    const turned = runs(list);
    if (!turned) return false;
    const { lead, tail } = turned;
    const back = e.shiftKey;
    const [first, last] = back ? [lead, tail] : [tail, lead]; // the runs in the direction of Tab
    const run = from && [lead, tail].find((slots) => holds(slots, from));
    if (!run) {
      const before = !from || from === list || isPast(from, list, false);
      if (before !== back && find(first, back, rowStop)) hide(last);
      return false;
    }
    if (find(run, back, (el) => rowStop(el) && isPast(from, el, back))) return false;
    if (run === last) hide(first);
    else if (!e.isComposing) {
      const next = find(last, back, rowStop);
      if (next) {
        e.preventDefault();
        focusAsTab(next);
        return true;
      }
    }
    return false;
  }

  const onKeyDown = (e) => {
    if (e.key !== 'Tab' || e.defaultPrevented || e.ctrlKey || e.metaKey) return;
    const { activeElement, body } = doc;
    const focused = activeElement && activeElement !== body ? activeElement : start;
    // The browser goes on from where the element was. That place is not known here.
    if (focused && !focused.isConnected) return;
    for (const list of lists) if (pass(list, list.getRootNode().activeElement ?? focused, e)) return;
  };
  const onStart = (e) => {
    start = e.target;
    if (e.type === 'focusin') show();
  };
  const listeners = [
    ['keydown', onKeyDown, false],
    ['focusin', onStart, true],
    ['pointerdown', onStart, true],
  ];
  return {
    add(list) {
      if (!lists.size) for (const args of listeners) win.addEventListener(...args);
      lists.add(list);
    },
    remove(list) {
      lists.delete(list);
      if (!lists.size) for (const args of listeners) win.removeEventListener(...args);
    },
  };
}

const pages = new WeakMap();

/** Keeps Tab in the order of the rows of `list` until the returned function runs. */
export function keepTabOrder(list) {
  const doc = list.ownerDocument;
  if (!pages.has(doc)) pages.set(doc, createPage(doc));
  const page = pages.get(doc);
  page.add(list);
  return () => page.remove(list);
}
