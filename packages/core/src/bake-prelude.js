// The values a baked first screen cannot know (docs/design/first-screen-locales.md), as the bake
// traps them: bake build compiles this script to its own bytecode and bake-frame (and bake-snap) run
// it before the app's app.hbc (`BAKE_FRAME_PRELUDE`, bake-runtime bake.rs), so none of it ships in
// an app bundle; the app reaches it through first-screen.js (`globalThis.__bakeBake`), which is a
// no-op on a device. While the build bakes the first commit (`globalThis.__bakeBaking`, set by
// bake-frame), every read of one is recorded with its stack, and the render goes on with a
// stand-in value, so one bake finds them all. When the first render ends, `throwIfRead` fails
// the bake with the list (a FirstScreenReads error whose message is `FirstScreenReads: <JSON>`),
// which `bake build` turns into one error per place: the app's file, line and column, the line of
// code, the value, the component path and the fix (first-screen-report.ts).
//
// The fix: draw the first screen with a default and read the value after the first render
// (a root component parameter default for the host's props, a state's initial value set from an
// effect for time, randomness and native reads), or `bake: false` in bake.config.ts for an app
// whose first screen must show it. The device's first render uses the same defaults, so its
// first commit is the first screen.
(function () {
  class FirstScreenReads extends Error {
    constructor(reads, cause) {
      super(`FirstScreenReads: ${JSON.stringify(reads)}`);
      this.name = 'FirstScreenReads';
      this.reads = reads;
      if (cause !== undefined) this.cause = cause;
    }
  }

  /** Reads recorded since the traps went in. */
  const reads = [];

  /** The app's modules are still loading: the root has not started to render. */
  let loading = false;

  /** Records a read of `what` (with the stack that made it) while baking; true when it did.
   *  `load`: a module made it while it loaded, so no component is on its stack. */
  function recordRead(what) {
    if (!globalThis.__bakeBaking) return false;
    reads.push({ what, stack: String(new Error().stack ?? ''), ...(loading && { load: true }) });
    return true;
  }

  /** A value read can use a parameter default. The presence or enumeration of host keys cannot. */
  const propReads = [];
  function bakeProps(reserved = []) {
    const appKey = (key) => typeof key === 'string' && !reserved.includes(key);
    function checkPresence(key) {
      if (globalThis.__bakeStrictBake && appKey(key)) recordRead(`props.${key}`);
    }
    return new Proxy(
      {},
      {
        get(target, key) {
          if (appKey(key)) propReads.push({ key, stack: String(new Error().stack ?? '') });
          return Reflect.get(target, key);
        },
        has(target, key) {
          checkPresence(key);
          return Reflect.has(target, key);
        },
        getOwnPropertyDescriptor(target, key) {
          checkPresence(key);
          return Reflect.getOwnPropertyDescriptor(target, key);
        },
        ownKeys(target) {
          if (globalThis.__bakeStrictBake) recordRead('host.props');
          return Reflect.ownKeys(target);
        },
      },
    );
  }

  /** The prop reads recorded so far (emptied). */
  function takePropReads() {
    return propReads.splice(0);
  }

  /** Fails the bake with every read the first render made (none: returns). `cause`: the error the
   *  render threw after them. */
  function throwIfRead(cause) {
    if (reads.length) throw new FirstScreenReads(reads.splice(0), cause);
  }

  /** The value each trap in place stands for. */
  const originals = new Map();

  /**
   * Replaces the time, randomness and Intl globals and the locale-dependent string methods with
   * ones that record the read and return a stand-in while the first commit is rendered; returns
   * the function that puts them back. A second call traps only what the host has added or replaced
   * since: its alert() and Worker come after this script.
   */
  function installBakeTraps(g = globalThis) {
    const undo = [];
    // Undone only while the trap is in place: a value the host set over it stays.
    const put = (owner, key, descriptor, restore) => {
      Object.defineProperty(owner, key, descriptor);
      undo.push(() => {
        if (Object.getOwnPropertyDescriptor(owner, key)?.value === descriptor.value) restore();
      });
    };
    const add = (owner, key, value) =>
      put(owner, key, { value, writable: true, configurable: true }, () => delete owner[key]);
    // An own property is replaced and put back; one the object inherits (performance.now,
    // crypto.randomUUID on their prototypes) is shadowed by an own one and the shadow removed.
    const swap = (owner, key, value) => {
      if (!owner || !(key in owner) || originals.has(owner[key])) return;
      const had = Object.getOwnPropertyDescriptor(owner, key);
      originals.set(value, owner[key]);
      if (had) put(owner, key, { ...had, value }, () => Object.defineProperty(owner, key, had));
      else add(owner, key, value);
    };
    const standIn = (what, value) =>
      function () {
        recordRead(what);
        return typeof value === 'function' ? value.apply(this, arguments) : value;
      };

    const RealDate = originals.get(g.Date) ?? g.Date;
    // Only ISO date-only or explicitly zoned ISO timestamps have a portable string parse.
    const portableDate =
      /^(?:[+-]\d{6}|\d{4})(?:-\d{2}(?:-\d{2})?)?(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/i;
    const strict = g.__bakeStrictBake === true;
    const checkDateText = (text) => {
      if (strict && typeof text === 'string' && !portableDate.test(text))
        recordRead('Date parsing without a portable time zone');
    };
    function BakeDate(...args) {
      if (!new.target) {
        recordRead('Date()');
        return strict ? 'Thu, 01 Jan 1970 00:00:00 GMT' : new RealDate(0).toString();
      }
      if (args.length === 0) {
        recordRead('new Date()');
        return Reflect.construct(RealDate, [0], new.target);
      }
      if (strict && args.length > 1) recordRead('new Date() with local calendar fields');
      checkDateText(args[0]);
      return Reflect.construct(RealDate, args, new.target);
    }
    BakeDate.prototype = RealDate.prototype;
    BakeDate.UTC = RealDate.UTC;
    BakeDate.parse = strict
      ? (s) => {
          const text = String(s);
          checkDateText(text);
          return RealDate.parse(text);
        }
      : RealDate.parse;
    if (strict) {
      for (const method of Object.getOwnPropertyNames(RealDate.prototype)) {
        if (
          /^(?:get|set)(?:Date|Day|FullYear|Hours|Milliseconds|Minutes|Month|Seconds|TimezoneOffset|Year)$|^to(?:Date|Time)?String$/.test(
            method,
          )
        ) {
          swap(RealDate.prototype, method, standIn(`Date.prototype.${method}()`, RealDate.prototype[method]));
        }
      }
    }
    BakeDate.now = standIn('Date.now()', 0);
    swap(g, 'Date', BakeDate);
    swap(g.performance, 'now', standIn('performance.now()', 0));
    swap(g.Math, 'random', standIn('Math.random()', 0));
    // alert() / confirm() / prompt() show a dialog on the device; the bake's stand-in resolves as Cancel.
    swap(
      g,
      'alert',
      standIn('alert()', () => Promise.resolve(undefined)),
    );
    swap(
      g,
      'confirm',
      standIn('confirm()', () => Promise.resolve(false)),
    );
    swap(
      g,
      'prompt',
      standIn('prompt()', () => Promise.resolve(null)),
    );
    function BakeWorker() {
      recordRead('new Worker()');
      this.onmessage = null;
      this.onmessageerror = null;
      this.onerror = null;
      this.postMessage = () => {};
      this.terminate = () => {};
      this.addEventListener = () => {};
      this.removeEventListener = () => {};
      this.dispatchEvent = () => true;
    }
    if ('Worker' in g) {
      swap(g, 'Worker', BakeWorker);
    } else {
      originals.set(BakeWorker, undefined);
      add(g, 'Worker', BakeWorker);
    }
    if (g.crypto) {
      swap(
        g.crypto,
        'getRandomValues',
        standIn('crypto.getRandomValues()', (a) => a),
      );
      swap(g.crypto, 'randomUUID', standIn('crypto.randomUUID()', '00000000-0000-4000-8000-000000000000'));
    }
    // A formatter that formats nothing: the read is recorded when it is made.
    const formatter = {
      format: () => '',
      formatToParts: () => [],
      formatRange: () => '',
      resolvedOptions: () => ({}),
      select: () => 'other',
      compare: () => 0,
      of: () => '',
      segment: () => [],
    };
    // Every Intl member a render calls (a constructor, getCanonicalLocales, ...) is a read. An
    // engine without Intl (a Hermes built without it, such as an older runtime) gets a stand-in for the
    // first render, so the read is reported the same way there instead of a ReferenceError.
    const intlRead = (key) => {
      const what = `Intl.${String(key)}`;
      return function () {
        recordRead(what);
        return formatter;
      };
    };
    if (g.Intl) {
      swap(
        g,
        'Intl',
        new Proxy(g.Intl, {
          get(target, key) {
            const v = Reflect.get(target, key);
            return typeof v === 'function' ? intlRead(key) : v;
          },
        }),
      );
    } else {
      const stub = new Proxy(
        {},
        {
          get(target, key) {
            return typeof key === 'symbol' ? Reflect.get(target, key) : intlRead(key);
          },
        },
      );
      originals.set(stub, undefined);
      add(g, 'Intl', stub);
    }
    swap(g.Number.prototype, 'toLocaleString', standIn('Number.prototype.toLocaleString()', ''));
    swap(g.Array.prototype, 'toLocaleString', standIn('Array.prototype.toLocaleString()', ''));
    for (const m of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'])
      swap(RealDate.prototype, m, standIn(`Date.prototype.${m}()`, ''));
    // Collation and case mapping follow the device's locale and ICU (Intl on every Hermes target),
    // so a first render that sorts or maps case with them may differ on the device. The stand-ins
    // are the deterministic forms the fix names: code point order, toUpperCase / toLowerCase.
    const S = g.String.prototype;
    swap(
      S,
      'localeCompare',
      standIn('String.prototype.localeCompare()', function (that) {
        const a = String(this),
          b = String(that);
        return a < b ? -1 : a > b ? 1 : 0;
      }),
    );
    swap(
      S,
      'toLocaleUpperCase',
      standIn('String.prototype.toLocaleUpperCase()', function () {
        return String(this).toUpperCase();
      }),
    );
    swap(
      S,
      'toLocaleLowerCase',
      standIn('String.prototype.toLocaleLowerCase()', function () {
        return String(this).toLowerCase();
      }),
    );
    return () => {
      for (const u of undo.reverse()) u();
    };
  }

  // A bake covers the initialization of modules as well as the root's render: a value of the build
  // machine that a module keeps would be in the first screen too. Device VMs never load this
  // script. Mount adds the traps for what the host brought since, then takes all of them out.
  const early = globalThis.__bakeBaking ? installBakeTraps() : null;
  loading = early !== null;
  globalThis.__bakeBake = {
    FirstScreenReads,
    recordRead,
    bakeProps,
    takePropReads,
    throwIfRead,
    installBakeTraps: () => {
      loading = false;
      const mount = installBakeTraps();
      return () => {
        mount();
        early?.();
      };
    },
  };
})();
