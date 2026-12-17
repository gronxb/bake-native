// The shared JSI proxy can dispatch arbitrary host calls. Standalone GPUI has no
// app handler, so only expose the methods it can actually dispatch to hasNative.
(() => {
  const bridge = globalThis.native;
  const installed = Object.create(null);
  installed.$views = bridge.$views;
  const modules = {
    Platform: ['info', 'getOS', 'delay'],
    Clipboard: ['writeText', 'readText', 'setString', 'getString'],
    Linking: ['canOpenURL', 'getInitialURL', 'getInitialURLSync', 'openURL'],
    Share: ['share'],
    BakeDialogs: ['alert', 'confirm', 'prompt', 'showAlert', 'pickImages'],
    HttpStream: ['open', 'abort'],
    Storage: ['set', 'setItem', 'get', 'getItem', 'keys'],
  };
  for (const [name, methods] of Object.entries(modules)) {
    const module = Object.create(null);
    for (const method of methods) module[method] = bridge[name][method];
    installed[name] = module;
  }
  const bindMethod = (name, method) => (...args) => __bn.invokeModule(name, method, args);
  const registered = globalThis.__bakeDesktopModules || {};
  delete globalThis.__bakeDesktopModules;
  for (const [name, members] of Object.entries(registered)) {
    const module = installed[name] || (installed[name] = Object.create(null));
    for (const entry of members) {
      const key = entry[0];
      if (entry.length === 1) module[key] = bindMethod(name, key);
      else Object.defineProperty(module, key, { value: entry[1], enumerable: true });
    }
  }
  // A custom handler may be registered after the bundle has captured native.
  globalThis.native = new Proxy(installed, {
    get: (target, key) => (globalThis.__bakeDesktopCustomModules && !(key in registered) ? bridge : target)[key],
    has: (target, key) => key in (globalThis.__bakeDesktopCustomModules ? bridge : target),
  });
})();
