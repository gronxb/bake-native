// The module registry of a `bake dev` native bundle (never in a `bake build` bundle, and not an
// export of this package). `bake dev` builds each module of the app as one factory:
//
//   __bakeHmr.define('src/App.tsx', function (require, module, exports, __bakeHot, $RefreshReg$, $RefreshSig$) { … });
//   __bakeHmr.require('.bake/native-entry.js');
//
// and, after a saved change, sends the host a patch that defines the changed factories again and
// applies them in the running app:
//
//   __bakeHmr.define('src/App.tsx', function (…) { … });
//   __bakeHmr.apply(['src/App.tsx']);
//
// `apply` evaluates each changed module again and looks for who takes the update, as Vite's client
// does in a browser (`__bakeHot` is `import.meta.hot`: data, accept, dispose, prune, invalidate):
//
//   1  a boundary takes it: the module accepts itself (`hot.accept()`, as Octane's compiled
//      components do), an importer accepts it (`hot.accept('./dep', cb)`), or it is a React module
//      whose exports are all components (React Fast Refresh: mounted components keep their state).
//   2  nobody takes it: its importers are evaluated again, and theirs, up to the entry, which mounts
//      again; the mounted root renders the new component (host-runtime.js `rerender`). The window,
//      the runtime and the modules the update did not reach stay.
//   3  `hot.invalidate()` with nothing above to take it: `apply` throws an error whose message
//      starts with `__BAKE_HMR_RELOAD__`, and the host asks `bake dev` for a full reload.
//
// A factory that throws stops the update: the registry goes back to the modules it had, and the
// error leaves `apply` for the host to report. `apply` returns the level (1 or 2), which is also
// `globalThis.__bakeHmrLastLevel` for the host.
//
// A classic script: Hermes runs it before the module definitions, and it uses only what hermesc
// compiles (no classes, no async functions).
(function (global) {
  'use strict';
  if (global.__bakeHmr) return;

  var RELOAD = '__BAKE_HMR_RELOAD__';
  /** id -> { id, factory, next, module, inst, deps, data } */
  var records = new Map();
  /** The React refresh runtime's exports (refresh-runtime.js), or null (Octane, or before it loaded). */
  var refresh = null;
  /** The modules required from outside a module: the entry (and the refresh runtime). */
  var entryIds = new Set();
  /** The apply that is running, or null. */
  var txn = null;
  var noSignature = function () {
    return function (type) {
      return type;
    };
  };

  function reloadError(reason) {
    return new Error(RELOAD + ': ' + reason);
  }

  function recordOf(id) {
    var rec = records.get(id);
    if (!rec) {
      rec = { id: id, factory: null, next: null, module: null, inst: null, deps: new Set(), data: {} };
      records.set(id, rec);
    }
    return rec;
  }

  /** The modules that required `id` in their last evaluation. */
  function importersOf(id) {
    var out = [];
    records.forEach(function (rec) {
      if (rec.module && rec.deps.has(id)) out.push(rec);
    });
    return out;
  }

  var EXTENSIONS = ['', '.tsx', '.ts', '.tsrx', '.jsx', '.js', '.mjs', '/index.tsx', '/index.ts', '/index.js'];

  /** The id of the module `spec` names in `hot.accept(spec)` of `rec`: an id, or a path relative to the module. */
  function resolveDep(rec, spec) {
    if (records.has(spec)) return spec;
    var parts = rec.id.split('/');
    parts.pop();
    var segments = String(spec).split('/');
    for (var i = 0; i < segments.length; i++) {
      if (segments[i] === '..') parts.pop();
      else if (segments[i] !== '.' && segments[i] !== '') parts.push(segments[i]);
    }
    var base = parts.join('/');
    for (var k = 0; k < EXTENSIONS.length; k++) if (records.has(base + EXTENSIONS[k])) return base + EXTENSIONS[k];
    return base;
  }

  /** One evaluation of a module: what it registered on its `hot`, and whether it registered components. */
  function createInstance(rec) {
    var inst = {
      selfAccept: false,
      selfCallbacks: [],
      depCallbacks: [],
      dispose: null,
      prune: null,
      invalidated: false,
      message: undefined,
      registered: false,
      hot: null,
      reg: null,
      sig: null,
    };
    inst.hot = {
      get data() {
        return rec.data;
      },
      accept: function (deps, callback) {
        if (typeof deps === 'function' || deps === undefined) {
          inst.selfAccept = true;
          if (deps) inst.selfCallbacks.push(deps);
        } else if (typeof deps === 'string') {
          inst.depCallbacks.push({
            deps: [resolveDep(rec, deps)],
            call: function (modules) {
              if (callback) callback(modules[0]);
            },
          });
        } else if (Array.isArray(deps)) {
          inst.depCallbacks.push({
            deps: deps.map(function (d) {
              return resolveDep(rec, d);
            }),
            call: function (modules) {
              if (callback) callback(modules);
            },
          });
        } else throw new Error('invalid hot.accept() usage.');
      },
      // Vite's partial accept: here, the module accepts itself.
      acceptExports: function (_names, callback) {
        inst.selfAccept = true;
        if (callback) inst.selfCallbacks.push(callback);
      },
      dispose: function (callback) {
        inst.dispose = callback;
      },
      prune: function (callback) {
        inst.prune = callback;
      },
      invalidate: function (message) {
        inst.invalidated = true;
        inst.message = message;
        // Outside an update nothing can take it.
        if (!txn) throw reloadError(rec.id + ' invalidated' + (message ? ': ' + message : ''));
      },
      // Vite's custom events: a native host has none.
      on: function () {},
      off: function () {},
      send: function () {},
    };
    inst.reg = function (type, id) {
      inst.registered = true;
      if (refresh) refresh.register(type, rec.id + ' ' + id);
    };
    inst.sig = function () {
      inst.registered = true;
      return refresh ? refresh.createSignatureFunctionForTransform() : noSignature();
    };
    return inst;
  }

  /** Not one of the app's own modules: `bake dev` gives those ids `~` (build.ts devModules). */
  var vendor = function (id) {
    return id.charAt(0) === '~';
  };

  /** Runs the module's factory into a new module object. */
  function evaluate(rec) {
    if (!rec.factory) throw new Error('bake dev: the module "' + rec.id + '" is not in the bundle');
    var module = { id: rec.id, exports: {} };
    var inst = createInstance(rec);
    rec.module = module;
    rec.inst = inst;
    rec.deps = new Set();
    rec.factory.call(
      module.exports,
      function (id) {
        return requireFrom(rec, id);
      },
      module,
      module.exports,
      inst.hot,
      inst.reg,
      inst.sig,
    );
    // Components the transform did not see (a class, a styled component).
    if (refresh && !vendor(rec.id)) refresh.registerExportsForReactRefresh(rec.id, module.exports);
  }

  function requireFrom(parent, id) {
    var rec = records.get(id);
    if (!rec || !rec.factory)
      throw new Error(
        'bake dev: the module "' + id + '" is not in the bundle' + (parent ? ' (required by ' + parent.id + ')' : ''),
      );
    if (parent) parent.deps.add(id);
    // A changed module is evaluated again before the module that requires it.
    if (txn && txn.dirty.has(id) && !txn.done.has(id)) reevaluate(rec);
    else if (!rec.module) {
      if (txn) snapshot(rec);
      evaluate(rec);
    }
    return rec.module.exports;
  }

  // ---- an update

  function snapshot(rec) {
    if (txn.before.has(rec.id)) return;
    txn.before.set(rec.id, {
      factory: rec.factory,
      next: rec.next,
      module: rec.module,
      inst: rec.inst,
      deps: rec.deps,
      data: Object.assign({}, rec.data),
    });
  }

  function rollback(t) {
    t.before.forEach(function (was, id) {
      var rec = records.get(id);
      if (!rec) return;
      rec.factory = was.factory;
      rec.next = null;
      rec.module = was.module;
      rec.inst = was.inst;
      rec.deps = was.deps;
      for (var key in rec.data) delete rec.data[key];
      Object.assign(rec.data, was.data);
    });
  }

  function reevaluate(rec) {
    txn.done.add(rec.id);
    snapshot(rec);
    var old = { module: rec.module, inst: rec.inst };
    // As Vite: the old evaluation cleans up before the new one runs.
    if (old.inst.dispose) old.inst.dispose(rec.data);
    evaluate(rec);
    settle(rec, old);
  }

  /** Who takes the update of `rec`, evaluated again from `old`. */
  function settle(rec, old) {
    var t = txn;
    var inst = rec.inst;
    var next = rec.module.exports;
    if (inst.invalidated) return bubble(rec, inst.message, true);
    if (old.inst.selfAccept) {
      // The callbacks the old evaluation registered get the new module, once every module of this
      // update was evaluated.
      t.calls.push(function () {
        for (var i = 0; i < old.inst.selfCallbacks.length; i++) old.inst.selfCallbacks[i](next);
        if (old.inst.invalidated || inst.invalidated)
          bubble(rec, old.inst.invalidated ? old.inst.message : inst.message, true);
      });
      return;
    }
    if (refresh && !vendor(rec.id)) {
      if (inst.registered || old.inst.registered) t.refresh = true;
      var message = refresh.validateRefreshBoundaryAndEnqueueUpdate(rec.id, old.module.exports, next);
      if (message === undefined) {
        t.refresh = true;
        return;
      }
      // Not a refresh boundary (an export that is no component was added, removed or changed).
      return bubble(rec, message, false);
    }
    bubble(rec, undefined, false);
  }

  /** The importers of `rec` take its update: one that accepts it is called, the others are evaluated again. */
  function bubble(rec, message, invalidated) {
    var t = txn;
    var importers = importersOf(rec.id);
    if (!importers.length) {
      // A module nothing requires any more: nobody waits for its update.
      if (!entryIds.has(rec.id)) return;
      // The entry. Evaluated again it mounted again: that is the update, unless it was the one
      // that could not take it.
      if (invalidated)
        throw reloadError(
          rec.id + ' invalidated' + (message ? ' (' + message + ')' : '') + ' and no module above it takes the update',
        );
      t.level = 2;
      return;
    }
    importers.forEach(function (importer) {
      // Evaluated in this update already: it required the new module.
      if (t.done.has(importer.id)) return;
      var inst = importer.inst;
      var accepting = inst.depCallbacks.filter(function (c) {
        return c.deps.indexOf(rec.id) >= 0;
      });
      if (accepting.length) {
        t.calls.push(function () {
          for (var i = 0; i < accepting.length; i++)
            accepting[i].call(
              accepting[i].deps.map(function (dep) {
                return dep === rec.id ? rec.module.exports : undefined;
              }),
            );
          if (inst.invalidated) {
            // It gave the update up: its own importers take it, with the module evaluated again.
            inst.invalidated = false;
            if (!t.done.has(importer.id)) {
              t.dirty.add(importer.id);
              t.queue.push(importer.id);
            }
          }
        });
        return;
      }
      t.dirty.add(importer.id);
      t.queue.push(importer.id);
    });
  }

  function apply(changed, entries, removed) {
    if (txn) throw new Error('bake dev: an update is already being applied');
    var errSeqBefore =
      global.__bakeDevOverlay && typeof global.__bakeDevOverlay.errorSeq === 'function'
        ? global.__bakeDevOverlay.errorSeq()
        : 0;
    var t = (txn = {
      dirty: new Set(),
      done: new Set(),
      queue: [],
      calls: [],
      before: new Map(),
      refresh: false,
      level: 1,
    });
    (entries || []).forEach(function (id) {
      entryIds.add(id);
    });
    try {
      (changed || []).forEach(function (id) {
        var rec = records.get(id);
        if (!rec || !rec.next) return;
        snapshot(rec);
        rec.factory = rec.next;
        rec.next = null;
        // A module nothing has required yet runs its new factory when something does.
        if (rec.module) {
          t.dirty.add(id);
          t.queue.push(id);
        }
      });
      while (t.queue.length || t.calls.length) {
        while (t.queue.length) {
          var rec = records.get(t.queue.shift());
          if (rec && !t.done.has(rec.id)) reevaluate(rec);
        }
        var calls = t.calls;
        t.calls = [];
        for (var i = 0; i < calls.length; i++) calls[i]();
      }
      (removed || []).forEach(function (id) {
        var rec = records.get(id);
        if (!rec) return;
        if (importersOf(id).length) return; // still required: a later update removes it
        snapshot(rec);
        if (rec.inst && rec.inst.prune) rec.inst.prune(rec.data);
        records.delete(id);
        t.pruned = (t.pruned || []).concat([rec]);
      });
      // Now, not on the refresh runtime's timer: a host may run timers only when it has a frame to draw.
      if (t.refresh && refresh) refresh.performReactRefresh();
    } catch (error) {
      var isReload = error && typeof error.message === 'string' && error.message.indexOf(RELOAD) >= 0;
      if (!isReload && typeof global.__bakeReportHmrError === 'function') {
        try {
          global.__bakeReportHmrError(error, changed);
        } catch (_e) {}
      }
      (t.pruned || []).forEach(function (rec) {
        records.set(rec.id, rec);
      });
      rollback(t);
      txn = null;
      throw error;
    }
    txn = null;
    var errSeqAfter =
      global.__bakeDevOverlay && typeof global.__bakeDevOverlay.errorSeq === 'function'
        ? global.__bakeDevOverlay.errorSeq()
        : 0;
    // Keep any error modal opened during React Fast Refresh (`onUncaughtError` inside `performReactRefresh`).
    if (errSeqAfter === errSeqBefore && global.__bakeDevOverlay) {
      try {
        if (typeof global.__bakeDevOverlay.applied === 'function') global.__bakeDevOverlay.applied();
        else if (typeof global.__bakeDevOverlay.hide === 'function') global.__bakeDevOverlay.hide();
      } catch (_e) {}
    }
    api.last = { level: t.level, modules: Array.from(t.done) };
    // The host reads the level of the patch it just ran (and clears it) for its `applied` answer.
    global.__bakeHmrLastLevel = t.level;
    return t.level;
  }

  var api = {
    /** The protocol of this runtime, for the host and `bake dev`. */
    version: 1,
    /** The level and the evaluated modules of the last update that was applied. */
    last: null,
    define: function (id, factory) {
      var rec = recordOf(id);
      // An evaluated module keeps its factory until `apply` swaps the new one in.
      if (rec.module) rec.next = factory;
      else rec.factory = factory;
    },
    require: function (id) {
      if (!txn) entryIds.add(id);
      return requireFrom(null, id);
    },
    apply: apply,
    /** Starts React Fast Refresh with the refresh runtime's exports, before any React module runs. */
    refresh: function (runtime) {
      refresh = runtime;
      runtime.injectIntoGlobalHook(global);
    },
    has: function (id) {
      return records.has(id);
    },
    ids: function () {
      return Array.from(records.keys());
    },
  };
  global.__bakeHmr = api;
})(globalThis);
