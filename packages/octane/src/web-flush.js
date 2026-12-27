// Browsers only. The name `#web-flush` leads here there, and to web-flush.native.js on native targets:
// this import would bring Octane's browser runtime into the bundle of `bake dev`, which drops no unused module.
export { flushSync } from 'octane';
