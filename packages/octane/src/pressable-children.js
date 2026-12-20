import { isChildrenBlock } from 'octane';

// DOM TSRX compiles markup into a callable block. Only Octane may invoke it
// with a render context. Ordinary render props take the press state instead.
export function pressableChildren(children, pressed) {
  return typeof children === 'function' && !isChildrenBlock(children) ? children({ pressed }) : children;
}
