import { createHostDispatch } from '@signal/event-phases.js';
export const connect = (s, root, el) => createHostDispatch(s, root, el, undefined);
