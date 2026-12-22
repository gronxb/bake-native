import { useDomStyle } from './hooks.tsrx';
import { isSignal, SIGNALS } from './style-binding.js';

export function WebSlotBox(p) @{
  <div
    ref={p.ref}
    data-bake-slot={p['data-bake-slot']}
    data-bake-recycle={p['data-bake-recycle']}
    style={p.style}
  >{p.children}</div>
}

export function WebListBox(p) @{
  const dom = SIGNALS && isSignal(p.style) ? useDomStyle(p.style, p.ref) : null;
  <div
    ref={dom === null ? p.ref : dom.ref}
    role={p.role}
    class={p.class}
    style={dom === null ? p.style : dom.style}
    data-bake-virtual={p['data-bake-virtual']}
    onLayout={p.onLayout}
  >{p.children}</div>
}

export function WebListSpacer(p) @{
  <div style={p.style} aria-hidden={p['aria-hidden']}>{p.children}</div>
}
