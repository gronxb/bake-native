import { computePosition, flip, offset, shift } from '@floating-ui/core';

// All four buttons and the popover are direct children of the same positioned View.
// Their layout events use that View's coordinate system, even inside an embedded host.
export function platformFor(boundary) {
  return {
    getElementRects: ({ reference, floating }) => ({
      reference,
      floating: { ...floating, x: 0, y: 0 },
    }),
    getDimensions: ({ width, height }) => ({ width, height }),
    getClippingRect: () => ({ ...boundary, x: 0, y: 0 }),
  };
}

export function place(reference, floating, boundary) {
  return computePosition(reference, floating, {
    placement: 'bottom-start',
    middleware: [offset(6), flip({ padding: 8, flipAlignment: false }), shift({ padding: 8 })],
    platform: platformFor(boundary),
  });
}

// Native Modal owns the focus scope. Web needs an explicit loop while the card is visible.
export function focusDialog() {
  const first = document.getElementById('dialog-first');
  const last = document.getElementById('dialog-last');
  const trigger = document.getElementById('open-dialog');
  first?.focus();
  const loop = (event) => {
    if (event.key !== 'Tab') return;
    if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  };
  document.addEventListener('keydown', loop);
  return () => {
    document.removeEventListener('keydown', loop);
    trigger?.focus();
  };
}

export function readOffsets({ wrap, box, fixed }, probe) {
  if (!wrap || !box || !fixed || !probe) return '';
  // The stage has a 4px border. Layout events are relative to parent border boxes.
  const x = Math.round(wrap.x + box.x - 4);
  const y = Math.round(wrap.y + box.y - 4);
  // Measure the painted box independently of its pre-transform layout. The callback runs at once.
  let bounds = { width: 0, height: 0 };
  probe.measureInWindow((_x, _y, width, height) => (bounds = { width, height }));
  const size = (w, h) => Math.round(w) + 'x' + Math.round(h);
  return (
    'offset: ' +
    x +
    ',' +
    y +
    ' ' +
    size(box.width, box.height) +
    ' parent=stage rect=' +
    size(bounds.width, bounds.height) +
    ' fixed=' +
    Math.round(fixed.x) +
    ',' +
    Math.round(fixed.y) +
    ',null'
  );
}
