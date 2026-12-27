// `#web-flush` on native targets: a native host commits by itself after an event.
export const flushSync = (run) => run();
