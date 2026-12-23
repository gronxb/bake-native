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

  /** Records a read of `what` (with the stack that made it) while baking; true when it did. */
  function recordRead(what) {
    if (!globalThis.__bakeBaking) return false;
    reads.push({ what, stack: String(new Error().stack ?? '') });
    return true;
  }

  // Reads the build can answer in two ways: it evaluates the screen again with other samples and
  // compares (first-screen-samples.ts), instead of refusing the read. `globalThis.__bakeSample`:
  // { value?, zone?, only? }, what this evaluation changes.
  const open = [];
  const sample = globalThis.__bakeSample ?? {};
  let count = 0;

  /** Records an open read. True when this evaluation gives it the other value. */
  function openRead(what, kind) {
    const stack = String(new Error().stack ?? '');
    open.push({ what, stack, kind, ...(loading && { load: true }) });
    const changed = kind === 'zone' ? sample.zone !== undefined : sample.value === true;
    return changed && (sample.only === undefined || sample.only === `${what}\n${stack}`);
  }

  // Every part of the two moments differs: year, month, day, weekday, hour, minute, half of the day.
  const MOMENTS = [Date.UTC(2001, 1, 3, 4, 5, 6, 7), Date.UTC(2038, 10, 28, 17, 48, 59, 958)];
  const pick = (what, values) => values[openRead(what, 'value') ? 1 : 0];
  // Near 0 and near 1. Never the same twice: a loop that looks for an unused value must end.
  const random = (what) => pick(what, [1e-4, 0.9998]) + (count = (count + 1) % 1e6) * 1e-10;

  // Counted like `random`, for the same reason.
  const uuid = (head) => head + (count = (count + 1) % 1e6).toString(16).padStart(12, '0');
  function fill(array, first) {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    for (let i = 0; i < bytes.length; i++) bytes[i] = first + (count = (count + 1) % 1e6);
    return array;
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
    // `other`: the two answers of a read while a module loads. In a render the read is refused.
    const standIn = (what, value, other) =>
      function () {
        const answer = loading && other ? pick(what, other) : (recordRead(what), value);
        return typeof answer === 'function' ? answer.apply(this, arguments) : answer;
      };

    const RealDate = originals.get(g.Date) ?? g.Date;
    const getTime = RealDate.prototype.getTime;
    const getOffset = originals.get(RealDate.prototype.getTimezoneOffset) ?? RealDate.prototype.getTimezoneOffset;
    const toUTC = RealDate.prototype.toUTCString;
    /** `Mon Jan 05 2026 20:00:00 GMT+0000`, or its `Date` or `Time` half. */
    const text = (time, offset, part = 'String') => {
      if (Number.isNaN(time)) return 'Invalid Date';
      const [, week, day, month, year, clock] = /^(\w+), (\d+) (\w+) (-?\d+) ([\d:]+)/.exec(
        toUTC.call(new RealDate(time + offset)),
      );
      const minutes = Math.abs(offset / 60000);
      const pad = (n) => String(n).padStart(2, '0');
      const gmt = `GMT${offset < 0 ? '-' : '+'}${pad(Math.trunc(minutes / 60))}${pad(minutes % 60)}`;
      const halves = { DateString: `${week} ${month} ${day} ${year}`, TimeString: `${clock} ${gmt}` };
      return halves[part] ?? `${halves.DateString} ${halves.TimeString}`;
    };
    // Only ISO date-only or explicitly zoned ISO timestamps have a portable string parse.
    const portableDate =
      /^(?:[+-]\d{6}|\d{4})(?:-\d{2}(?:-\d{2})?)?(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/i;
    const strict = g.__bakeStrictBake === true;
    /** Minutes east of UTC a local-time read gets. Strict refuses the read in a render. */
    const zone = (what) => {
      if (!strict || loading) return openRead(what, 'zone') ? sample.zone * 60000 : 0;
      recordRead(what);
      return 0;
    };
    const zoned = /(?:Z|GMT|UTC|[+-]\d{2}:?\d{2})\s*(?:\(.*\))?\s*$/i;
    const parse = (text) => {
      const time = RealDate.parse(text);
      if (portableDate.test(text) || zoned.test(text) || Number.isNaN(time)) return time;
      const offset = zone('Date parsing without a portable time zone');
      const d = new RealDate(time);
      return time - getOffset.call(d) * 60000 - offset;
    };
    const now = (what) => (loading ? pick(what, MOMENTS) : (recordRead(what), 0));
    function BakeDate(...args) {
      if (!new.target) {
        return text(now('Date()'), 0);
      }
      let value = args;
      if (args.length === 0) value = [now('new Date()')];
      else if (args.length > 1) value = [RealDate.UTC(...args) - zone('new Date() with local calendar fields')];
      else if (typeof args[0] === 'string') value = [parse(args[0])];
      return Reflect.construct(RealDate, value, new.target);
    }
    BakeDate.prototype = RealDate.prototype;
    BakeDate.UTC = RealDate.UTC;
    BakeDate.parse = (s) => parse(String(s));
    // Local time in the zone of the sample, never the build machine's.
    const local = (what, method) => {
      const [, verb, part] = /^(get|set|to)(.*)$/.exec(method);
      return function (...args) {
        const time = getTime.call(this);
        const offset = zone(what);
        if (verb === 'to') return text(time, offset, part);
        if (part === 'TimezoneOffset') return Number.isNaN(time) ? NaN : 0 - offset / 60000;
        const d = new RealDate(time + offset);
        if (part === 'Year') {
          if (verb === 'get') return d.getUTCFullYear() - 1900;
          const y = Math.trunc(Number(args[0]));
          d.setUTCFullYear(y >= 0 && y <= 99 ? 1900 + y : y);
        } else {
          const value = d[`${verb}UTC${part}`](...args);
          if (verb === 'get') return value;
        }
        return this.setTime(d.getTime() - offset);
      };
    };
    for (const method of Object.getOwnPropertyNames(RealDate.prototype)) {
      if (
        /^(?:get|set)(?:Date|Day|FullYear|Hours|Milliseconds|Minutes|Month|Seconds|TimezoneOffset|Year)$|^to(?:Date|Time)?String$/.test(
          method,
        )
      )
        swap(RealDate.prototype, method, local(`Date.prototype.${method}()`, method));
    }
    BakeDate.now = function () {
      return now('Date.now()');
    };
    swap(g, 'Date', BakeDate);
    swap(g.performance, 'now', standIn('performance.now()', 0, [12.5, 98765.4]));
    swap(g.Math, 'random', function () {
      return loading ? random('Math.random()') : (recordRead('Math.random()'), 0);
    });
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
    // The host brings `crypto` with the app's modules, after this script: they find this one instead.
    if (!g.crypto) {
      const crypto = { getRandomValues: undefined, randomUUID: undefined };
      originals.set(crypto, undefined);
      add(g, 'crypto', crypto);
    }
    swap(
      g.crypto,
      'getRandomValues',
      standIn('crypto.getRandomValues()', (a) => a, [(a) => fill(a, 0x01), (a) => fill(a, 0xc3)]),
    );
    swap(
      g.crypto,
      'randomUUID',
      standIn('crypto.randomUUID()', '00000000-0000-4000-8000-000000000000', [
        () => uuid('00000000-0000-4000-8000-'),
        () => uuid('ffffffff-ffff-4fff-bfff-'),
      ]),
    );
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
    // What a formatter made while a module loads answers, also later in the render: the device's
    // language and formats decide it.
    const answers = (label, order, options) => ({
      format: () => label,
      formatToParts: () => [{ type: 'literal', value: label }],
      formatRange: () => label,
      resolvedOptions: () => ({ ...options }),
      select: () => (order > 0 ? 'other' : 'one'),
      compare: (a, b) => (a < b ? -order : a > b ? order : 0),
      of: () => label,
      segment: (input) => (order > 0 ? [{ segment: input, index: 0, input }] : []),
    });
    const samples = [
      answers('1', 1, { locale: 'en-US', timeZone: 'UTC', calendar: 'gregory', numberingSystem: 'latn' }),
      answers('2', -1, { locale: 'ko-KR', timeZone: 'Asia/Seoul', calendar: 'buddhist', numberingSystem: 'thai' }),
    ];
    // Every Intl member a render calls (a constructor, getCanonicalLocales, ...) is a read. An
    // engine without Intl (a Hermes built without it, such as an older runtime) gets a stand-in for the
    // first render, so the read is reported the same way there instead of a ReferenceError.
    const intlRead = (key) => {
      const member = standIn(
        `Intl.${String(key)}`,
        () => formatter,
        samples.map((s) => () => s),
      );
      member.supportedLocalesOf = (tags = []) => [].concat(tags);
      return member;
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
    swap(g.Number.prototype, 'toLocaleString', standIn('Number.prototype.toLocaleString()', '', ['1', '2']));
    swap(g.Array.prototype, 'toLocaleString', standIn('Array.prototype.toLocaleString()', '', ['1', '2']));
    for (const m of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'])
      swap(RealDate.prototype, m, standIn(`Date.prototype.${m}()`, '', ['1', '2']));
    // Collation and case mapping follow the device's locale and ICU (Intl on every Hermes target),
    // so a first render that sorts or maps case with them may differ on the device. The stand-ins
    // are the deterministic forms the fix names: code point order, toUpperCase / toLowerCase.
    const S = g.String.prototype;
    const order = (sign) =>
      function (that) {
        const a = String(this),
          b = String(that);
        return a < b ? -sign : a > b ? sign : 0;
      };
    const cased = (method, from, to) => [
      function () {
        return String(this)[method]();
      },
      // Turkish pairs i with İ and ı with I.
      function () {
        return String(this).replaceAll(from, to)[method]();
      },
    ];
    const [upper, turkishUpper] = cased('toUpperCase', 'i', 'İ');
    const [lower, turkishLower] = cased('toLowerCase', 'I', 'ı');
    swap(S, 'localeCompare', standIn('String.prototype.localeCompare()', order(1), [order(1), order(-1)]));
    swap(S, 'toLocaleUpperCase', standIn('String.prototype.toLocaleUpperCase()', upper, [upper, turkishUpper]));
    swap(S, 'toLocaleLowerCase', standIn('String.prototype.toLocaleLowerCase()', lower, [lower, turkishLower]));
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
    openReads: open,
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
