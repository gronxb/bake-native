// `alert()`, `confirm()` and `prompt()` on the native targets: the platform's system dialog (the
// built-in `native.BakeDialogs` module every host registers: UIAlertController, NSAlert,
// AlertDialog, MessageBox / TaskDialogIndirect).
//
// Every shipped host runs Hermes on the UI thread, and a blocking call would need a nested modal
// loop that iOS and Android do not have. So on native these return a Promise: `await confirm(x)`
// gives the same boolean and `await prompt(x, def)` gives the same string | null the web's
// blocking dialogs do, and the build fails on a confirm() or prompt() whose result is not awaited
// or returned (`if (confirm(x))`: a Promise is always truthy; global-confirm-sync) and on `.then`
// of any of them, which throws on the web (global-dialog-then; fail-closed.ts).
//
// - One dialog at a time: calls made while one is shown wait their turn, in order.
// - A dismissal (back on Android, Escape on desktop) resolves as Cancel: confirm() gives false,
//   prompt() gives null.
// - No window to present from (a closed root, an app without the built-in modules): resolves as
//   Cancel at once and warns, so app code needs no try.
// - The bake records a first-render call as a read (bake-prelude.js), so a baked first screen never
//   depends on a dialog.
//
// Bundled only when the app names `alert`, `confirm` or `prompt` (bake build, __BAKE_DIALOGS__);
// the bundle's manifest then requires the runtime global `dialogs` (compat.ts).

import { NativeModuleRegistry } from './native.js';

/** Installs `g.alert`, `g.confirm` and `g.prompt` (Promise-returning). */
export function installDialogs(g) {
  let tail = Promise.resolve();
  const dialogs = () => (g === globalThis ? NativeModuleRegistry.get('BakeDialogs') : g.__bnModules?.BakeDialogs);

  /** Runs `call` after every dialog before it closed; `cancel` when there is nothing to show it in. */
  const queue = (what, args, cancel) => {
    const run = () => {
      const module = dialogs();
      const fn = module && what in module && typeof module[what] === 'function' ? module[what] : null;
      if (!fn) {
        // bake build's layout preview has no host: nothing to warn about.
        if (g.__bakeBakePreview !== true)
          g.console?.warn?.(`${what}(): this root has no system dialogs (BakeDialogs); resolving as Cancel`);
        return cancel;
      }
      const failed = (e) => {
        g.console?.warn?.(`${what}(): ${e?.message ?? e}; resolving as Cancel`);
        return cancel;
      };
      return Promise.resolve()
        .then(() => fn.apply(module, args))
        .then(
          (value) =>
            what === 'confirm'
              ? value === true
              : what === 'prompt'
                ? typeof value === 'string'
                  ? value
                  : null
                : undefined,
          failed,
        );
    };
    const result = tail.then(run, run);
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };

  const define = (name, fn) =>
    Object.defineProperty(g, name, { value: fn, writable: true, configurable: true, enumerable: false });
  define('alert', function alert(message) {
    const text = message === undefined ? '' : String(message);
    return queue('alert', [text], undefined);
  });
  define('confirm', function confirm(message) {
    const text = message === undefined ? '' : String(message);
    return queue('confirm', [text], false);
  });
  define('prompt', function prompt(message, defaultValue) {
    const text = message === undefined ? '' : String(message);
    const def = defaultValue === undefined ? '' : String(defaultValue);
    return queue('prompt', [text, def], null);
  });
}
