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
// Reads of the time zone, and any clock, random or language read while a module loads, are not refused at
// once: the build evaluates the screen again with other samples and refuses those that change it.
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

  /** Records an open read. True when this evaluation gives it another value. */
  function openRead(what, kind) {
    const stack = String(new Error().stack ?? '');
    open.push({ what, stack, kind, ...(loading && { load: true }) });
    const changed = kind === 'zone' ? sample.zone !== undefined : sample.value !== undefined;
    return changed && (sample.only === undefined || sample.only === `${what}\n${stack}`);
  }

  // Every part of the two moments differs: year, month, day, weekday, hour, minute, half of the day.
  // A winter Saturday, an autumn Friday and a summer Wednesday.
  const MOMENTS = [
    Date.UTC(2001, 1, 3, 4, 5, 6, 7),
    Date.UTC(2038, 10, 26, 17, 48, 59, 958),
    Date.UTC(2031, 6, 16, 12, 30, 33, 500),
  ];
  /** The answer of this evaluation: the first one, or that of `sample.value` (1 or 2). */
  const pick = (what, values) => values[openRead(what, 'value') ? Math.min(sample.value, values.length - 1) : 0];
  // Near 0, near 1 and between. Never the same twice: a loop that looks for an unused value must end.
  const random = (what) => pick(what, [1e-4, 0.9998, 0.5]) + (count = (count + 1) % 1e6) * 1e-10;

  // Counted like `random`, for the same reason.
  const uuid = (head) => head + (count = (count + 1) % 1e6).toString(16).padStart(12, '0');
  function fill(array, first) {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    for (let i = 0; i < bytes.length; i++) bytes[i] = first + (count = (count + 1) % 1e6);
    return array;
  }

  const codePoints = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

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
    // `other`: the answers of a read while a module loads. In a render the read is refused.
    const standIn = (what, value, other) =>
      function () {
        const answer = loading && other ? pick(what, other) : (recordRead(what), value);
        return typeof answer === 'function' ? answer.apply(this, arguments) : answer;
      };

    const RealDate = originals.get(g.Date) ?? g.Date;
    const getTime = RealDate.prototype.getTime;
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
    /** Milliseconds east of UTC that a local-time read gets, in a render too: `dayjs(date)` reads
     *  every local part of a date, also when only its UTC text is shown. */
    const zone = (what) => (openRead(what, 'zone') ? sample.zone * 60000 : 0);
    // A zone written in the text: `Z`, `GMT+0900 (KST)`, `EST`, or an offset after a time. `03-08-2026` has none.
    const zoned =
      /(?:\dZ|\b(?:Z|UTC?|GMT|[ECMP][SD]T)|(?:\d:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s*[ap]m)?\s*|\b(?:Z|UTC?|GMT)\s*)[+-]\d{1,2}(?::?\d{2})?)\s*(?:\(.*\))?\s*$/i;
    const parse = (text) => {
      const time = RealDate.parse(text);
      if (portableDate.test(text) || zoned.test(text) || Number.isNaN(time)) return time;
      // Read as UTC, never in the build machine's zone, where a daylight-saving change skips an hour.
      const what = 'Date parsing without a portable time zone';
      const [utc] = [`${text}Z`, `${text} UTC`].map((t) => RealDate.parse(t)).filter((t) => !Number.isNaN(t));
      return utc === undefined ? (recordRead(what), 0) : utc - zone(what);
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
    // What follows the language: refused in a render, compared while a module loads.
    const byLanguage = (what, answers) =>
      function (...args) {
        const answer = loading ? pick(what, answers) : (recordRead(what), answers[0]);
        return answer.apply(this, args);
      };
    // Real formatters of two languages, so an app finds the parts and options it looks for. All they
    // print differs: the digits, the words and the time zone.
    const languages = [
      { tag: 'en-US', numberingSystem: 'latn', timeZone: 'UTC' },
      { tag: 'ar-EG-u-nu-arab', numberingSystem: 'arab', timeZone: 'Asia/Seoul' },
    ];
    const inLanguage = (i, options, dated) => [
      languages[i].tag,
      {
        ...options,
        ...(options?.numberingSystem && { numberingSystem: languages[i].numberingSystem }),
        ...(dated && { timeZone: languages[i].timeZone }),
      },
    ];
    const RealIntl = originals.get(g.Intl) ?? g.Intl;
    /** The stand-in of `new Intl[key](…)`; an engine without that formatter prints '1' or '22'. */
    const formatter = (key, i, options) => {
      const label = ['1', '22'][i];
      let f;
      try {
        f = new RealIntl[key](...inLanguage(i, options, key === 'DateTimeFormat'));
      } catch {
        f = {
          format: () => label,
          formatToParts: () => [{ type: 'literal', value: label }],
          formatRange: () => label,
          resolvedOptions: () => ({ locale: languages[i].tag, timeZone: languages[i].timeZone }),
          of: () => label,
        };
      }
      const own = (name, value) => Object.defineProperty(f, name, { value, configurable: true });
      if (key === 'PluralRules') own('select', () => (i ? 'one' : 'other'));
      if (key === 'Collator') own('compare', i ? (a, b) => (a < b ? 1 : a > b ? -1 : 0) : codePoints);
      if (key === 'Segmenter' && i) {
        own('segment', (input) => {
          const whole = { segment: input, index: 0, input };
          return Object.assign([whole], { containing: () => whole });
        });
      }
      return f;
    };
    // Every Intl member (a constructor, supportedValuesOf, ...) is a read. An engine without Intl (a
    // Hermes built without it, such as an older runtime) gets a stand-in, so the read is reported the
    // same way there instead of a ReferenceError. What only takes a language tag apart is no read:
    // its answer is in its arguments.
    const intlRead = (key, real) => {
      if ((key === 'Locale' || key === 'getCanonicalLocales') && real) return real;
      if (key === 'supportedValuesOf')
        return byLanguage('Intl.supportedValuesOf', [(k) => real?.(k) ?? ['1'], () => []]);
      const member = byLanguage(
        `Intl.${String(key)}`,
        [0, 1].map((i) => (_, options) => formatter(key, i, options)),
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
            return typeof v === 'function' ? intlRead(key, v) : v;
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
    const localeText = (owner, type, method, dated) => {
      const real = owner[method];
      const what = `${type}.prototype.${method}()`;
      swap(
        owner,
        method,
        byLanguage(
          what,
          [0, 1].map(
            (i) =>
              function (_, options) {
                return real.apply(this, inLanguage(i, options, dated));
              },
          ),
        ),
      );
    };
    localeText(g.Number.prototype, 'Number', 'toLocaleString');
    for (const m of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'])
      localeText(RealDate.prototype, 'Date', m, true);
    swap(g.Array.prototype, 'toLocaleString', byLanguage('Array.prototype.toLocaleString()', [() => '1', () => '22']));
    // Collation and case mapping follow the device's locale and ICU (Intl on every Hermes target),
    // so a first render that sorts or maps case with them may differ on the device. The stand-ins
    // are the deterministic forms the fix names: code point order, toUpperCase / toLowerCase.
    const S = g.String.prototype;
    const cased = (method, from, to) => [
      function () {
        return String(this)[method]();
      },
      // Turkish pairs i with İ and ı with I.
      function () {
        return String(this).replaceAll(from, to)[method]();
      },
    ];
    swap(
      S,
      'localeCompare',
      byLanguage('String.prototype.localeCompare()', [
        function (that) {
          return codePoints(String(this), String(that));
        },
        function (that) {
          return codePoints(String(that), String(this));
        },
      ]),
    );
    swap(S, 'toLocaleUpperCase', byLanguage('String.prototype.toLocaleUpperCase()', cased('toUpperCase', 'i', 'İ')));
    swap(S, 'toLocaleLowerCase', byLanguage('String.prototype.toLocaleLowerCase()', cased('toLowerCase', 'I', 'ı')));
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
