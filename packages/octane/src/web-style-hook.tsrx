import { useInsertionEffect, useRef } from 'octane';
import { StyledElement, webStyle } from './web-style.js';

/**
 * The `{ ref, style }` for a DOM element whose style is a signal. When the style becomes plain, the
 * element's ref changes and stops this.
 */
export function useStyle(style, ref) {
  const styled = useRef(null);
  const element = (styled.current ??= new StyledElement());
  const web = webStyle(style);
  web.update();
  const version = web.version;
  useInsertionEffect(() => {
    element.follow(web, version);
  }, [web]);
  return { ref: element.ref(ref), style: web.style };
}
