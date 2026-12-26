// A module of its own, as Octane's native compiler refuses this import: a native host commits by itself after an event.
export { flushSync } from 'octane';
