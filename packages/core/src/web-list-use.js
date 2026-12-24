// Whether the user is in the middle of something in the rows of a List on the web. Putting the rows back
// in order takes elements out of the document and in again: that breaks a syllable that is being typed,
// drops the focus and a text selection, and a pressed control never gets its click.

/** Watches `list` until `release` runs. `inUse()` is true while its rows hold the focus, an end of a text
 * selection or a press. */
export function watchListUse(list) {
  const doc = list.ownerDocument;
  const win = doc.defaultView;
  const events = new AbortController();
  const holds = new Set();
  const inRows = (node) => node && node !== list && list.contains(node);

  // Lets go in a task of its own. The click comes after `pointerup`, and the next control has the focus
  // only after `blur`, but an app may render in between.
  const hold = () => {
    const key = {};
    holds.add(key);
    return () => win.setTimeout(() => holds.delete(key));
  };

  const onPress = (e) => {
    if (!e.isPrimary || !inRows(e.target)) return;
    const press = new AbortController();
    const letGo = hold();
    const end = (event) => {
      // `blur` of an element comes by here too. Only the window's own means that the pointer is lost.
      if (event.type === 'blur' && event.target !== win) return;
      press.abort();
      letGo();
    };
    for (const type of ['pointerup', 'pointercancel', 'blur'])
      win.addEventListener(type, end, { capture: true, signal: press.signal });
  };
  list.addEventListener('pointerdown', onPress, { capture: true, signal: events.signal });
  list.addEventListener('blur', () => hold()(), { capture: true, signal: events.signal });

  return {
    inUse() {
      if (holds.size || inRows(list.getRootNode().activeElement)) return true;
      const selection = doc.getSelection();
      return !!selection && !selection.isCollapsed && [selection.anchorNode, selection.focusNode].some(inRows);
    },
    release: () => events.abort(),
  };
}
