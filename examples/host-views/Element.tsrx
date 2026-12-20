// The geometry and focus demos need the host element itself. View refs expose
// the transform writer, which has no getBoundingClientRect or focus.
export function Element(props) @{
  <bake-container
    ref={props.ref}
    class={props.class}
    role={props.role}
    tabIndex={props.tabIndex}
    aria-label={props['aria-label']}
    aria-modal={props['aria-modal']}
    aria-checked={props['aria-checked']}
    aria-selected={props['aria-selected']}
    aria-haspopup={props['aria-haspopup']}
    aria-expanded={props['aria-expanded']}
    aria-controls={props['aria-controls']}
    onFocus={props.onFocus}
    onClick={props.onClick}
    onKeyDown={props.onKeyDown}
  >{props.children}</bake-container>
}
