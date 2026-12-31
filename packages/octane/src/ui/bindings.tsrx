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
      tabindex={p.tabindex}
      aria-label={p['aria-label']}
      aria-description={p['aria-description']}
      aria-checked={p['aria-checked']}
      aria-disabled={p['aria-disabled']}
      aria-selected={p['aria-selected']}
      onClick={p.onClick}
      onKeyDown={p.onKeyDown}
    >{p.children}</div>
  } @else {
    <bake-container
      data-bake-ime={p['data-bake-ime']}
      class={p.class}
      style={p.style}
      hidden={p.hidden}
      data-testid={p['data-testid']}
      role={p.role}
      tabindex={p.tabindex}
      aria-label={p['aria-label']}
      aria-description={p['aria-description']}
      aria-checked={p['aria-checked']}
      aria-disabled={p['aria-disabled']}
      aria-selected={p['aria-selected']}
      onClick={p.onClick}
      onKeyDown={p.onKeyDown}
    >{p.children}</bake-container>
  }
}

export function Label(p) @{
  @if (WEB) {
    <span class={p.class} aria-hidden={p['aria-hidden']}>{p.children}</span>
  } @else {
    <bake-text class={p.class} aria-hidden={p['aria-hidden']}>{p.children}</bake-text>
  }
}

export function Banner(p) @{
  @if (WEB) {
    <header class={p.class} role="banner" style={p.style}>{p.children}</header>
  } @else {
    <bake-container class={p.class} role="banner" style={p.style}>{p.children}</bake-container>
  }
}

export function TitleText(p) @{
  @if (WEB) {
    <div class={p.class} role={p.role} aria-level={p['aria-level']}>{p.children}</div>
  } @else {
    <bake-text class={p.class} role={p.role} aria-level={p['aria-level']}>{p.children}</bake-text>
  }
}

export function HeaderButton(p) @{
  @if (WEB) {
    <button
      type="button"
      class={p.class}
      style={p.style}
      aria-label={p['aria-label']}
      aria-description={p['aria-description']}
      title={p.title}
      disabled={p.disabled}
      onClick={p.onClick}
    >{p.children}</button>
  } @else {
    <bake-container
      class={p.class}
      style={p.style}
      role="button"
      tabindex={p.disabled ? -1 : 0}
      aria-disabled={p.disabled ? 'true' : 'false'}
      aria-label={p['aria-label']}
      aria-description={p['aria-description']}
      onClick={p.disabled ? undefined : p.onClick}
      onKeyDown={p.disabled ? undefined : p.onKeyDown}
    >{p.children}</bake-container>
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
      data-bake-button={p.disabled ? 'disabled' : true}
      role="button"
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
      aria-hidden={p['aria-hidden']}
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
      aria-hidden={p['aria-hidden']}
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
