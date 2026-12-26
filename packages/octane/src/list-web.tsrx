export function WebSlotBox(p) @{
  <div
    ref={p.ref}
    data-bake-slot={p['data-bake-slot']}
    data-bake-recycle={p['data-bake-recycle']}
    style={p.style}
  >{p.children}</div>
}

export function WebListBox(p) @{
  <div
    ref={p.ref}
    role={p.role}
    class={p.class}
    style={p.style}
    data-bake-virtual={p['data-bake-virtual']}
    onLayout={p.onLayout}
  >{p.children}</div>
}

export function WebListSpacer(p) @{
  <div style={p.style} aria-hidden={p['aria-hidden']}>{p.children}</div>
}
