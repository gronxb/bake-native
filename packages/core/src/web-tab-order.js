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
//
// An open Modal uses the same listener (`keepTabIn`). The handlers of the app come first, as with the browser's own Tab.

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
  const slots = [...list.children].filter((el) => el.hasAttribute('data-bake-slot'));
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

/** Tab goes to the controls with a positive `tabIndex` first, from the lowest. Editable text has -1. */
export const tabRank = (el) => (el.tabIndex > 0 ? el.tabIndex : Infinity);

/** The node that the range `place` is around, or null when that has been removed. */
export const inPlace = (place) => (place.collapsed ? null : place.startContainer.childNodes[place.startOffset]);

/** The element whose `tabIndex` Tab goes on with in Chromium: the control, or when it has been removed what stands
 * before it, or after it with `back`. Null counts as no `tabIndex`: at the end of the page, and for `root`. */
function origin(place, back, root) {
  const { startContainer: around, startOffset: at } = place;
  let node = inPlace(place);
  if (!node) {
    node = around.childNodes[at] ?? (at ? null : around);
    for (let up = around; !node && up; up = up.parentNode) node = up.nextSibling;
    if (node && !back) {
      node = at ? around.childNodes[at - 1] : around;
      while (at && node.lastChild) node = node.lastChild;
      if (node.nodeType !== around.ELEMENT_NODE) node = node.parentNode;
    }
  }
  return node !== root && node?.nodeType === around.ELEMENT_NODE ? node : null;
}

/** The stop that Tab goes to from `place`, a range around a control that cannot have the focus any more, or where it was.
 * `stops` are in the order of the rows. As in Chromium, `tabIndex` counts when `origin` has one or is a stop.
 * Otherwise Tab goes on in the document. `root` is the layer. */
export function stopFrom(stops, place, back, root) {
  const around = place.startContainer;
  const own = inPlace(place);
  const isAfter = (el) => {
    let list = around.closest('[data-bake-virtual]');
    while (list && !list.contains(el)) list = list.parentElement.closest('[data-bake-virtual]');
    const turned = list && runs(list);
    if (turned) {
      const inLead = holds(turned.lead, el);
      if (inLead !== place.comparePoint(turned.tail[0], 0) > 0) return inLead;
    }
    // A control around the place starts before it.
    return place.comparePoint(el, 0) >= 0 && !el.contains(around);
  };
  const others = stops.filter((el) => el !== own);
  const near = origin(place, back, root);
  let isNext = isAfter;
  if (!near || stops.includes(near) || (near.tabIndex >= 0 && near.hasAttribute('tabindex'))) {
    const rank = near ? tabRank(near) : Infinity;
    others.sort((a, b) => tabRank(a) - tabRank(b));
    isNext = (el) => (tabRank(el) === rank ? isAfter(el) : tabRank(el) > rank);
  }
  return back ? others.findLast((el) => !isNext(el)) : others.find(isNext);
}

function createPage(doc) {
  const win = doc.defaultView;
  const lists = new Set();
  const traps = new Set();
  let start = null; // where the user last pressed or the focus last was: Tab goes on from there
  let hidden = [];
  const waits = new Map(); // each Tab on its way, and what takes its listeners away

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

  /** What Tab needs in `list`: the row to focus, or the rows to keep from the browser. */
  function plan(list, e) {
    const turned = runs(list);
    if (!turned) return null;
    const { activeElement, body } = doc;
    const focused = activeElement && activeElement !== body ? activeElement : start;
    // The browser goes on from where the element was. That place is not known here.
    if (focused && !focused.isConnected) return null;
    const from = list.getRootNode().activeElement ?? focused;
    const { lead, tail } = turned;
    const back = e.shiftKey;
    const [first, last] = back ? [lead, tail] : [tail, lead]; // the runs in the direction of Tab
    const run = from && [lead, tail].find((slots) => holds(slots, from));
    if (!run) {
      const before = !from || from === list || isPast(from, list, false);
      return before !== back && find(first, back, rowStop) ? { rest: last } : null;
    }
    if (find(run, back, (el) => rowStop(el) && isPast(from, el, back))) return null;
    if (run === last) return { rest: first };
    const next = e.isComposing ? null : find(last, back, rowStop);
    return next && { next };
  }

  /** Ends the waits for which `test` holds. */
  const disarm = (test) => {
    for (const [tab, end] of waits) if (test(tab)) end();
  };
  // `stopImmediatePropagation()` can end a Tab before `last` hears it. A handler can send such a Tab again.
  const isOver = (tab) => !tab.eventPhase;
  // The page hears each key here, before the handlers of the app, except one that captures on the window and was there
  // first. Tab waits for them in `last`, on the window, after the listeners that are there by then.
  // One that stops the event does not stop the browser's Tab. Where the browser would go to a wrong row, each node that
  // the event can end at gets `last`. Nothing else hears that end. Most Tabs go from row to row, and need only the window.
  // `go` plans again: a handler can change `checked` or a CSS rule, and no record of the page tells.
  // A handler can send another key before the Tab is at its end. Each Tab has its own `last`, and keeps it then.
  const onKeyDown = (tab) => {
    if (waits.size) disarm((other) => other === tab || isOver(other));
    if (tab.key !== 'Tab' || tab.ctrlKey || tab.metaKey) return;
    const path = [...lists].some((list) => plan(list, tab)) ? tab.composedPath() : [win];
    // A stopped Tab is the browser's. It stays in an open Modal until the last control, because the rest of the root is
    // inert.
    const last = (e) => {
      const isEnd = e.currentTarget === win && e.eventPhase === e.BUBBLING_PHASE;
      const stopped = e.cancelBubble && !isEnd;
      if (e !== tab || (!stopped && !isEnd)) return;
      end();
      if (!e.defaultPrevented) go(e, stopped);
    };
    const end = () => {
      waits.delete(tab);
      for (const node of path) {
        node.removeEventListener('keydown', last, true);
        node.removeEventListener('keydown', last);
      }
    };
    waits.set(tab, end);
    for (const node of path) {
      node.addEventListener('keydown', last, true);
      node.addEventListener('keydown', last);
    }
  };
  const go = (e, stopped) => {
    if (!stopped) for (const trap of traps) if (trap(e)) return;
    for (const list of lists) {
      const { rest, next } = plan(list, e) ?? {};
      if (rest) hide(rest);
      if (!next) continue;
      e.preventDefault();
      focusAsTab(next);
      return;
    }
  };
  const onStart = (e) => {
    start = e.target;
    if (e.type === 'focusin') show();
  };
  const listeners = [
    ['focusin', onStart, true],
    ['pointerdown', onStart, true],
  ];
  /** Runs `change`, and has the keys of the page for as long as a list or a trap needs them. */
  const hear = (change) => {
    const before = lists.size + traps.size;
    change();
    const after = lists.size + traps.size;
    if (!before && after) win.addEventListener('keydown', onKeyDown, true);
    if (before && !after) {
      win.removeEventListener('keydown', onKeyDown, true);
      disarm(() => true);
    }
  };
  return {
    add(list) {
      if (!lists.size) for (const args of listeners) win.addEventListener(...args);
      hear(() => lists.add(list));
    },
    remove(list) {
      hear(() => lists.delete(list));
      if (!lists.size) for (const args of listeners) win.removeEventListener(...args);
    },
    trap(move) {
      hear(() => traps.add(move));
      return () => hear(() => traps.delete(move));
    },
  };
}

const pages = new WeakMap();

function pageOf(doc) {
  if (!pages.has(doc)) pages.set(doc, createPage(doc));
  return pages.get(doc);
}

/** Asks `move` about each Tab that no handler has cancelled, before the lists. It answers whether it moved the focus. */
export const keepTabIn = (doc, move) => pageOf(doc).trap(move);

/** Keeps Tab in the order of the rows of `list` until the returned function runs. */
export function keepTabOrder(list) {
  const page = pageOf(list.ownerDocument);
  page.add(list);
  return () => page.remove(list);
}
