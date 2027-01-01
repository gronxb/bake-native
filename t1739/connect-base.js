// host-runtime.js of the base.
export const connect = (s, root, el) => (key, type, payload, extra) => s.dispatchFromNative(root, el, null, key, type, payload, extra, undefined);
