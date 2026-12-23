const WEB = import.meta.env.BAKE_TARGET === 'web';

export function Box(p) @{
  @if (WEB) {
    <div
      ref={p.webRef}
      class={p.class}
      style={p.style}
      hidden={p.hidden}
      data-testid={p['data-testid']}
      role={p.role}
      aria-label={p['aria-label']}
      aria-checked={p['aria-checked']}
      aria-disabled={p['aria-disabled']}
      aria-selected={p['aria-selected']}
      onClick={p.onClick}
    >{p.children}</div>
  } @else {
    <bake-container
      data-bake-ime={p['data-bake-ime']}
      class={p.class}
      style={p.style}
      hidden={p.hidden}
      data-testid={p['data-testid']}
      role={p.role}
      aria-label={p['aria-label']}
      aria-checked={p['aria-checked']}
      aria-disabled={p['aria-disabled']}
      aria-selected={p['aria-selected']}
      onClick={p.onClick}
    >{p.children}</bake-container>
  }
}

export function Label(p) @{
  @if (WEB) {
    <span class={p.class}>{p.children}</span>
  } @else {
    <bake-text class={p.class}>{p.children}</bake-text>
  }
}

export function BlockText(p) @{
  @if (WEB) {
    <div class={p.class} style={p.style} hidden={p.hidden} data-testid={p['data-testid']}>{p.children}</div>
  } @else {
    <bake-text
      class={p.class}
      style={p.style}
      hidden={p.hidden}
      data-testid={p['data-testid']}
    >{p.children}</bake-text>
  }
}

export function Action(p) @{
  @if (WEB) {
    <button
      disabled={p.disabled}
      onClick={p.onClick}
      class={p.class}
      style={p.style}
      hidden={p.hidden}
      data-testid={p['data-testid']}
    >{p.children}</button>
  } @else {
    <bake-container
      role="button"
      type="button"
      disabled={p.disabled}
      aria-disabled={p.disabled ? 'true' : 'false'}
      onClick={p.disabled ? undefined : p.onClick}
      class={p.class}
      style={p.style}
      hidden={p.hidden}
      data-testid={p['data-testid']}
    >{p.children}</bake-container>
  }
}

export function TabList(p) @{
  @if (WEB) {
    <nav class={p.class} role={p.role} style={p.style}>{p.children}</nav>
  } @else {
    <bake-container class={p.class} role={p.role} style={p.style}>{p.children}</bake-container>
  }
}

export function SliderTrack(p) @{
  @if (WEB) {
    <div
      class={p.class}
      style={p.style}
      role={p.role}
      aria-label={p['aria-label']}
      aria-valuemin={p['aria-valuemin']}
      aria-valuemax={p['aria-valuemax']}
      aria-valuenow={p['aria-valuenow']}
      aria-disabled={p['aria-disabled']}
      tabindex={p.tabindex}
      data-testid={p['data-testid']}
      onKeyDown={p.onKeyDown}
      onLayout={p.onLayout}
      onPointerDown={p.onPointerDown}
      onPointerMove={p.onPointerMove}
    >{p.children}</div>
  } @else {
    <bake-container
      class={p.class}
      style={p.style}
      role={p.role}
      aria-label={p['aria-label']}
      aria-valuemin={p['aria-valuemin']}
      aria-valuemax={p['aria-valuemax']}
      aria-valuenow={p['aria-valuenow']}
      aria-disabled={p['aria-disabled']}
      tabindex={p.tabindex}
      data-testid={p['data-testid']}
      onKeyDown={p.onKeyDown}
      onLayout={p.onLayout}
      onPointerDown={p.onPointerDown}
      onPointerMove={p.onPointerMove}
    >{p.children}</bake-container>
  }
}
