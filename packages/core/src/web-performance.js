// W3C High Resolution Time, Performance Timeline Level 2, and User Timing Level 3
// for native targets (Hermes only ships a bare monotonic performance.now()).
import { DOMExceptionPolyfill, installDOMException } from './dom-exception.js';
import { structuredClone } from './structured-clone.js';
import { BakeEventTarget, getEventHandler, installWebEvents, setEventHandler } from './web-events.js';

const INTERNAL = Symbol('bake.performance.internal');
const STATE = Symbol('bake.performance.state');
const ENTRY_STATE = Symbol('bake.performance.entryState');
const MARK_STATE = Symbol('bake.performance.markState');
const MEASURE_STATE = Symbol('bake.performance.measureState');
const SUPPORTED_ENTRY_TYPES = Object.freeze(['mark', 'measure']);
const SUPPORTED_SET = new Set(SUPPORTED_ENTRY_TYPES);

const scheduleMicrotask = typeof queueMicrotask === 'function' ? queueMicrotask : (fn) => Promise.resolve().then(fn);

function setWebIdlName(ctor, name) {
  Object.defineProperty(ctor, 'name', {
    value: name,
    writable: false,
    enumerable: false,
    configurable: true,
  });
}

const hasOwn = Object.prototype.hasOwnProperty;

function getEntryState(self) {
  if (self == null || typeof self !== 'object' || !hasOwn.call(self, ENTRY_STATE)) {
    throw new TypeError('Illegal invocation');
  }
  return self[ENTRY_STATE];
}

function getMarkState(self) {
  if (self == null || typeof self !== 'object' || !hasOwn.call(self, MARK_STATE)) {
    throw new TypeError('Illegal invocation');
  }
  return self[MARK_STATE];
}

function getMeasureState(self) {
  if (self == null || typeof self !== 'object' || !hasOwn.call(self, MEASURE_STATE)) {
    throw new TypeError('Illegal invocation');
  }
  return self[MEASURE_STATE];
}

function getPerformanceState(self) {
  if (self == null || typeof self !== 'object' || !hasOwn.call(self, STATE)) {
    throw new TypeError('Illegal invocation');
  }
  return self[STATE];
}

function makeDOMException(message, name, g) {
  const DOMEx = g?.DOMException ?? globalThis.DOMException ?? DOMExceptionPolyfill;
  return new DOMEx(message, name);
}

function sortEntries(entries) {
  // ES2019+ Array.prototype.sort is stable; marks are placed before measures prior to sorting,
  // so equal startTimes come in creation order with marks first.
  return entries.sort((a, b) => a.startTime - b.startTime);
}

function validateNonNegativeNumber(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) {
    throw new TypeError(`${label} must be a non-negative finite number.`);
  }
  return n;
}

function validateFiniteNumber(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    throw new TypeError(`${label} must be a finite number.`);
  }
  return n;
}

export class BakePerformanceEntry {
  constructor() {
    if (arguments[0] !== INTERNAL) {
      throw new TypeError('Illegal constructor');
    }
    const name = arguments[1];
    const entryType = arguments[2];
    const startTime = arguments[3];
    const duration = arguments[4];
    Object.defineProperty(this, ENTRY_STATE, {
      value: {
        name: String(name),
        entryType: String(entryType),
        startTime: Number(startTime),
        duration: Number(duration),
      },
      writable: false,
      enumerable: false,
      configurable: false,
    });
  }

  toJSON() {
    const st = getEntryState(this);
    return {
      name: st.name,
      entryType: st.entryType,
      startTime: st.startTime,
      duration: st.duration,
    };
  }
}
setWebIdlName(BakePerformanceEntry, 'PerformanceEntry');
Object.defineProperties(BakePerformanceEntry.prototype, {
  name: {
    get() {
      return getEntryState(this).name;
    },
    enumerable: true,
    configurable: true,
  },
  entryType: {
    get() {
      return getEntryState(this).entryType;
    },
    enumerable: true,
    configurable: true,
  },
  startTime: {
    get() {
      return getEntryState(this).startTime;
    },
    enumerable: true,
    configurable: true,
  },
  duration: {
    get() {
      return getEntryState(this).duration;
    },
    enumerable: true,
    configurable: true,
  },
  [Symbol.toStringTag]: {
    value: 'PerformanceEntry',
    configurable: true,
  },
});

function resolveDefaultNow(clock) {
  if (typeof clock === 'function') return clock();
  if (typeof globalThis.performance?.now === 'function') return globalThis.performance.now();
  return 0;
}

const BOUND_NOW = Symbol('bake.performance.boundNow');

export class BakePerformanceMark extends BakePerformanceEntry {
  constructor(markName, markOptions) {
    if (arguments.length < 1) {
      throw new TypeError("Failed to construct 'PerformanceMark': 1 argument required, but only 0 present.");
    }
    if (markOptions !== undefined && markOptions !== null && typeof markOptions !== 'object') {
      throw new TypeError(
        "Failed to construct 'PerformanceMark': The provided value is not of type 'PerformanceMarkOptions'.",
      );
    }
    const hasOpts = markOptions !== undefined && markOptions !== null;
    const rawDetail = hasOpts ? markOptions.detail : undefined;
    const rawStartTime = hasOpts ? markOptions.startTime : undefined;
    let startTime;
    if (rawStartTime !== undefined) {
      startTime = validateNonNegativeNumber(rawStartTime, "PerformanceMark 'startTime'");
    } else {
      const boundNow = new.target?.[BOUND_NOW];
      startTime = resolveDefaultNow(boundNow);
    }
    const detail = rawDetail !== undefined ? structuredClone(rawDetail) : null;
    super(INTERNAL, String(markName), 'mark', startTime, 0);
    Object.defineProperty(this, MARK_STATE, {
      value: { detail },
      writable: false,
      enumerable: false,
      configurable: false,
    });
  }

  toJSON() {
    const st = getEntryState(this);
    const ms = getMarkState(this);
    return {
      name: st.name,
      entryType: st.entryType,
      startTime: st.startTime,
      duration: st.duration,
      detail: ms.detail,
    };
  }
}
setWebIdlName(BakePerformanceMark, 'PerformanceMark');
Object.defineProperties(BakePerformanceMark.prototype, {
  detail: {
    get() {
      return getMarkState(this).detail;
    },
    enumerable: true,
    configurable: true,
  },
  [Symbol.toStringTag]: {
    value: 'PerformanceMark',
    configurable: true,
  },
});

function createMarkClass(getNow) {
  class PerformanceMark extends BakePerformanceMark {}
  PerformanceMark[BOUND_NOW] = getNow;
  Object.defineProperties(PerformanceMark.prototype, {
    detail: {
      get() {
        return getMarkState(this).detail;
      },
      enumerable: true,
      configurable: true,
    },
    [Symbol.toStringTag]: {
      value: 'PerformanceMark',
      configurable: true,
    },
  });
  return PerformanceMark;
}

export class BakePerformanceMeasure extends BakePerformanceEntry {
  constructor() {
    if (arguments[0] !== INTERNAL) {
      throw new TypeError('Illegal constructor');
    }
    const name = arguments[1];
    const startTime = arguments[2];
    const duration = arguments[3];
    const detail = arguments[4];
    super(INTERNAL, String(name), 'measure', startTime, duration);
    Object.defineProperty(this, MEASURE_STATE, {
      value: { detail },
      writable: false,
      enumerable: false,
      configurable: false,
    });
  }

  toJSON() {
    const st = getEntryState(this);
    const ms = getMeasureState(this);
    return {
      name: st.name,
      entryType: st.entryType,
      startTime: st.startTime,
      duration: st.duration,
      detail: ms.detail,
    };
  }
}
setWebIdlName(BakePerformanceMeasure, 'PerformanceMeasure');
Object.defineProperties(BakePerformanceMeasure.prototype, {
  detail: {
    get() {
      return getMeasureState(this).detail;
    },
    enumerable: true,
    configurable: true,
  },
  [Symbol.toStringTag]: {
    value: 'PerformanceMeasure',
    configurable: true,
  },
});

export class BakePerformanceObserverEntryList {
  constructor() {
    if (arguments[0] !== INTERNAL) {
      throw new TypeError('Illegal constructor');
    }
    this[STATE] = sortEntries(arguments[1].slice());
  }

  getEntries() {
    return this[STATE].slice();
  }

  getEntriesByType(type) {
    if (arguments.length < 1) {
      const err = new TypeError(
        "Failed to execute 'getEntriesByType' on 'PerformanceObserverEntryList': 1 argument required, but only 0 present.",
      );
      err.code = 'ERR_MISSING_ARGS';
      throw err;
    }
    const t = String(type);
    return this[STATE].filter((e) => e.entryType === t);
  }

  getEntriesByName(name, type) {
    if (arguments.length < 1) {
      const err = new TypeError(
        "Failed to execute 'getEntriesByName' on 'PerformanceObserverEntryList': 1 argument required, but only 0 present.",
      );
      err.code = 'ERR_MISSING_ARGS';
      throw err;
    }
    const n = String(name);
    const hasType = arguments.length >= 2 && type !== undefined;
    const t = hasType ? String(type) : '';
    return this[STATE].filter((e) => e.name === n && (!hasType || e.entryType === t));
  }
}
setWebIdlName(BakePerformanceObserverEntryList, 'PerformanceObserverEntryList');
Object.defineProperty(BakePerformanceObserverEntryList.prototype, Symbol.toStringTag, {
  value: 'PerformanceObserverEntryList',
  configurable: true,
});

const BOUND_TIMELINE = Symbol('bake.performance.boundTimeline');
const BOUND_GLOBAL = Symbol('bake.performance.boundGlobal');

const defaultTimeline = {
  marks: [],
  measures: [],
  observers: new Set(),
  getEntriesByType: () => [],
};

export class BakePerformanceObserver {
  static get supportedEntryTypes() {
    return SUPPORTED_ENTRY_TYPES;
  }

  constructor(callback) {
    if (arguments.length < 1 || typeof callback !== 'function') {
      throw new TypeError("Failed to construct 'PerformanceObserver': parameter 1 is not of type 'Function'.");
    }
    this[STATE] = {
      callback,
      mode: null, // null | 'entryTypes' | 'type'
      types: new Set(),
      buffer: [],
      deliveredEntries: new WeakSet(),
      generation: 0,
      scheduled: false,
      timeline: null,
      getTimeline: new.target?.[BOUND_TIMELINE] || null,
      g: new.target?.[BOUND_GLOBAL] || globalThis,
    };
  }

  observe(options) {
    if (arguments.length < 1 || options === null || typeof options !== 'object') {
      throw new TypeError(
        "Failed to execute 'observe' on 'PerformanceObserver': parameter 1 is not of type 'PerformanceObserverInit'.",
      );
    }
    const s = this[STATE];
    const rawEntryTypes = options.entryTypes;
    const rawType = options.type;
    const hasEntryTypes = rawEntryTypes !== undefined;
    const hasType = rawType !== undefined;

    if (hasEntryTypes && hasType) {
      throw new TypeError(
        "Failed to execute 'observe' on 'PerformanceObserver': A PerformanceObserverInit must not include both 'entryTypes' and 'type'.",
      );
    }
    if (!hasEntryTypes && !hasType) {
      throw new TypeError(
        "Failed to execute 'observe' on 'PerformanceObserver': A PerformanceObserverInit must include either 'entryTypes' or 'type'.",
      );
    }

    const timeline =
      typeof s.getTimeline === 'function'
        ? s.getTimeline()
        : globalThis.performance?.[STATE]?.timeline || defaultTimeline;

    if (hasEntryTypes) {
      if (options.buffered) {
        throw new TypeError(
          "Failed to execute 'observe' on 'PerformanceObserver': The 'buffered' flag cannot be used with 'entryTypes'.",
        );
      }
      if (
        rawEntryTypes === null ||
        (typeof rawEntryTypes !== 'object' && typeof rawEntryTypes !== 'function') ||
        typeof rawEntryTypes[Symbol.iterator] !== 'function'
      ) {
        throw new TypeError(
          "Failed to execute 'observe' on 'PerformanceObserver': Failed to read the 'entryTypes' property from 'PerformanceObserverInit': The provided value cannot be converted to a sequence.",
        );
      }
      if (s.mode === 'type') {
        throw makeDOMException(
          'Cannot switch PerformanceObserver from single-type mode to entryTypes mode without calling disconnect().',
          'InvalidModificationError',
          s.g,
        );
      }
      const rawTypes = [];
      for (const t of rawEntryTypes) {
        rawTypes.push(`${t}`);
      }
      const validTypes = rawTypes.filter((t) => SUPPORTED_SET.has(t));
      if (validTypes.length === 0) return;

      s.mode = 'entryTypes';
      s.types = new Set(validTypes);
      s.timeline = timeline;
      timeline.observers.add(this);
      return;
    }

    // Single-type mode ('type')
    if (s.mode === 'entryTypes') {
      throw makeDOMException(
        'Cannot switch PerformanceObserver from entryTypes mode to single-type mode without calling disconnect().',
        'InvalidModificationError',
        s.g,
      );
    }
    const entryType = `${rawType}`;
    if (!SUPPORTED_SET.has(entryType)) return;

    s.mode = 'type';
    s.types.add(entryType);
    s.timeline = timeline;
    timeline.observers.add(this);

    if (options.buffered) {
      const existing = timeline.getEntriesByType(entryType);
      let added = false;
      for (let i = 0; i < existing.length; i++) {
        const entry = existing[i];
        if (!s.deliveredEntries.has(entry)) {
          s.deliveredEntries.add(entry);
          s.buffer.push(entry);
          added = true;
        }
      }
      if (added) {
        scheduleDelivery(this);
      }
    }
  }

  disconnect() {
    const s = this[STATE];
    if (s.timeline) {
      s.timeline.observers.delete(this);
    }
    s.mode = null;
    s.types.clear();
    s.buffer.length = 0;
    s.deliveredEntries = new WeakSet();
    s.generation++;
    s.scheduled = false;
    s.timeline = null;
  }

  takeRecords() {
    const s = this[STATE];
    const records = sortEntries(s.buffer.slice());
    s.buffer.length = 0;
    return records;
  }
}
setWebIdlName(BakePerformanceObserver, 'PerformanceObserver');
Object.defineProperty(BakePerformanceObserver.prototype, Symbol.toStringTag, {
  value: 'PerformanceObserver',
  configurable: true,
});

function createObserverClass(getTimeline, g) {
  class PerformanceObserver extends BakePerformanceObserver {}
  PerformanceObserver[BOUND_TIMELINE] = getTimeline;
  PerformanceObserver[BOUND_GLOBAL] = g;
  return PerformanceObserver;
}

function scheduleDelivery(observer) {
  const s = observer[STATE];
  if (s.scheduled) return;
  s.scheduled = true;
  const gen = s.generation;
  scheduleMicrotask(() => {
    if (s.generation !== gen) return;
    s.scheduled = false;
    if (s.buffer.length === 0) return;
    const entries = sortEntries(s.buffer.slice());
    s.buffer.length = 0;
    const list = new BakePerformanceObserverEntryList(INTERNAL, entries);
    s.callback.call(observer, list, observer);
  });
}

function notifyObservers(timeline, entry) {
  for (const observer of timeline.observers) {
    const s = observer[STATE];
    if (s.types.has(entry.entryType)) {
      s.deliveredEntries.add(entry);
      s.buffer.push(entry);
      scheduleDelivery(observer);
    }
  }
}

export class BakePerformance extends BakeEventTarget {
  constructor() {
    if (arguments[0] !== INTERNAL) {
      throw new TypeError('Illegal constructor');
    }
    super();
    const opts = arguments[1] || {};
    const g = arguments[2] || globalThis;
    const nativeNow = typeof opts.now === 'function' ? opts.now : null;
    let timeOrigin;
    if (typeof opts.timeOrigin === 'number' && Number.isFinite(opts.timeOrigin)) {
      timeOrigin = opts.timeOrigin;
    } else if (nativeNow) {
      const initial = Number(nativeNow());
      timeOrigin = Date.now() - (Number.isFinite(initial) && initial >= 0 ? initial : 0);
    } else {
      timeOrigin = Date.now();
    }

    const timeline = {
      marks: [],
      measures: [],
      observers: new Set(),
      getEntriesByType: (type) => {
        if (type === 'mark') return sortEntries(timeline.marks.slice());
        if (type === 'measure') return sortEntries(timeline.measures.slice());
        return [];
      },
    };

    Object.defineProperty(this, STATE, {
      value: {
        g,
        nativeNow,
        timeOrigin,
        lastNow: 0,
        timeline,
        MarkCtor: opts.MarkCtor || null,
      },
      writable: false,
      enumerable: false,
      configurable: false,
    });
  }

  now() {
    const s = getPerformanceState(this);
    let t;
    if (s.nativeNow) {
      t = Number(s.nativeNow());
    } else {
      t = Date.now() - s.timeOrigin;
    }
    if (!Number.isFinite(t) || t < s.lastNow) {
      t = s.lastNow;
    } else {
      s.lastNow = t;
    }
    return t;
  }

  mark(markName, markOptions) {
    if (arguments.length < 1) {
      throw new TypeError("Failed to execute 'mark' on 'Performance': 1 argument required, but only 0 present.");
    }
    const s = getPerformanceState(this);
    const MarkCtor = s.MarkCtor || BakePerformanceMark;
    const entry = new MarkCtor(markName, markOptions);
    s.timeline.marks.push(entry);
    notifyObservers(s.timeline, entry);
    return entry;
  }

  clearMarks(markName) {
    const { marks } = getPerformanceState(this).timeline;
    if (arguments.length === 0 || markName === undefined) {
      marks.length = 0;
      return;
    }
    const target = String(markName);
    let write = 0;
    for (let i = 0; i < marks.length; i++) {
      if (marks[i].name !== target) {
        marks[write++] = marks[i];
      }
    }
    marks.length = write;
  }

  measure(measureName, startOrMeasureOptions, endMark) {
    if (arguments.length < 1) {
      throw new TypeError("Failed to execute 'measure' on 'Performance': 1 argument required, but only 0 present.");
    }
    const s = getPerformanceState(this);
    const { marks, measures } = s.timeline;

    const lookupMarkTimestamp = (mark) => {
      const key = `${mark}`;
      for (let i = marks.length - 1; i >= 0; i--) {
        if (marks[i].name === key) {
          return marks[i].startTime;
        }
      }
      throw makeDOMException(
        `Failed to execute 'measure' on 'Performance': The mark '${key}' does not exist.`,
        'SyntaxError',
        s.g,
      );
    };

    const convertOptionMarkOrTimestamp = (mark) => {
      if (typeof mark === 'number') {
        return validateNonNegativeNumber(mark, 'Performance.measure timestamp');
      }
      return lookupMarkTimestamp(mark);
    };

    const isOptionsObj =
      startOrMeasureOptions !== undefined &&
      startOrMeasureOptions !== null &&
      typeof startOrMeasureOptions === 'object';

    // Read each dictionary option member at most ONCE per WebIDL PerformanceMeasureOptions.
    let optDetail;
    let optStart;
    let optDuration;
    let optEnd;
    if (isOptionsObj) {
      optDetail = startOrMeasureOptions.detail;
      optStart = startOrMeasureOptions.start;
      optDuration = startOrMeasureOptions.duration;
      optEnd = startOrMeasureOptions.end;
    }

    const hasDetail = isOptionsObj && optDetail !== undefined;
    const hasStart = isOptionsObj && optStart !== undefined;
    const hasDuration = isOptionsObj && optDuration !== undefined;
    const hasEnd = isOptionsObj && optEnd !== undefined;
    const hasAnyOption = hasStart || hasDuration || hasEnd || hasDetail;

    if (isOptionsObj && hasAnyOption) {
      if (endMark !== undefined) {
        throw new TypeError(
          "Failed to execute 'measure' on 'Performance': Cannot pass 'endMark' when using a PerformanceMeasureOptions object.",
        );
      }
      if (!hasStart && !hasEnd) {
        throw new TypeError(
          "Failed to execute 'measure' on 'Performance': At least one of 'start' or 'end' must be specified.",
        );
      }
      if (hasStart && hasDuration && hasEnd) {
        throw new TypeError(
          "Failed to execute 'measure' on 'Performance': Cannot specify 'start', 'duration', and 'end' simultaneously.",
        );
      }
    }

    let resolvedStart;
    let resolvedEnd;
    let resolvedDuration;
    const getOptionStart = () =>
      resolvedStart !== undefined ? resolvedStart : (resolvedStart = convertOptionMarkOrTimestamp(optStart));
    const getOptionEnd = () =>
      resolvedEnd !== undefined ? resolvedEnd : (resolvedEnd = convertOptionMarkOrTimestamp(optEnd));
    const getOptionDuration = () =>
      resolvedDuration !== undefined
        ? resolvedDuration
        : (resolvedDuration = validateFiniteNumber(optDuration, "Performance.measure 'duration'"));

    let endTime;
    if (endMark !== undefined) {
      // Positional endMark is WebIDL DOMString (always a mark lookup, never a numeric timestamp).
      endTime = lookupMarkTimestamp(endMark);
    } else if (hasEnd) {
      endTime = getOptionEnd();
    } else if (hasStart && hasDuration) {
      endTime = getOptionStart() + getOptionDuration();
    } else {
      endTime = this.now();
    }

    let startTime;
    if (hasStart) {
      startTime = getOptionStart();
    } else if (hasDuration && hasEnd) {
      startTime = getOptionEnd() - getOptionDuration();
    } else if (!isOptionsObj && startOrMeasureOptions !== undefined && startOrMeasureOptions !== null) {
      // Positional startMark is WebIDL DOMString (always a mark lookup, never a numeric timestamp).
      startTime = lookupMarkTimestamp(startOrMeasureOptions);
    } else {
      startTime = 0;
    }

    const duration = endTime - startTime;
    const detail = hasDetail ? structuredClone(optDetail) : null;
    const entry = new BakePerformanceMeasure(INTERNAL, `${measureName}`, startTime, duration, detail);
    measures.push(entry);
    notifyObservers(s.timeline, entry);
    return entry;
  }

  clearMeasures(measureName) {
    const { measures } = this[STATE].timeline;
    if (arguments.length === 0 || measureName === undefined) {
      measures.length = 0;
      return;
    }
    const target = String(measureName);
    let write = 0;
    for (let i = 0; i < measures.length; i++) {
      if (measures[i].name !== target) {
        measures[write++] = measures[i];
      }
    }
    measures.length = write;
  }

  getEntries() {
    const { marks, measures } = this[STATE].timeline;
    return sortEntries([...marks, ...measures]);
  }

  getEntriesByType(type) {
    if (arguments.length < 1) {
      const err = new TypeError(
        "Failed to execute 'getEntriesByType' on 'Performance': 1 argument required, but only 0 present.",
      );
      err.code = 'ERR_MISSING_ARGS';
      throw err;
    }
    return this[STATE].timeline.getEntriesByType(String(type));
  }

  getEntriesByName(name, type) {
    if (arguments.length < 1) {
      const err = new TypeError(
        "Failed to execute 'getEntriesByName' on 'Performance': 1 argument required, but only 0 present.",
      );
      err.code = 'ERR_MISSING_ARGS';
      throw err;
    }
    const n = String(name);
    const { marks, measures } = this[STATE].timeline;
    const hasType = arguments.length >= 2 && type !== undefined;
    if (hasType) {
      const t = String(type);
      const src = t === 'mark' ? marks : t === 'measure' ? measures : null;
      if (!src) return [];
      const matched = [];
      for (let i = 0; i < src.length; i++) {
        if (src[i].name === n) matched.push(src[i]);
      }
      return sortEntries(matched);
    }
    const matched = [];
    for (let i = 0; i < marks.length; i++) {
      if (marks[i].name === n) matched.push(marks[i]);
    }
    for (let i = 0; i < measures.length; i++) {
      if (measures[i].name === n) matched.push(measures[i]);
    }
    return sortEntries(matched);
  }

  clearResourceTimings() {}

  setResourceTimingBufferSize() {}

  toJSON() {
    return {
      timeOrigin: this.timeOrigin,
    };
  }
}
setWebIdlName(BakePerformance, 'Performance');
Object.defineProperties(BakePerformance.prototype, {
  timeOrigin: {
    get() {
      return getPerformanceState(this).timeOrigin;
    },
    enumerable: true,
    configurable: true,
  },
  onresourcetimingbufferfull: {
    get() {
      getPerformanceState(this);
      return getEventHandler(this, 'resourcetimingbufferfull');
    },
    set(fn) {
      getPerformanceState(this);
      setEventHandler(this, 'resourcetimingbufferfull', fn);
    },
    enumerable: true,
    configurable: true,
  },
  [Symbol.toStringTag]: {
    value: 'Performance',
    configurable: true,
  },
});

export function createPerformance(opts = {}) {
  const g = opts.global || globalThis;
  let perf;
  const PerformanceMark = createMarkClass(() => perf.now());

  perf = new BakePerformance(INTERNAL, { ...opts, MarkCtor: PerformanceMark }, g);

  const PerformanceObserver = createObserverClass(() => perf[STATE].timeline, g);

  return {
    performance: perf,
    Performance: BakePerformance,
    PerformanceEntry: BakePerformanceEntry,
    PerformanceMark,
    PerformanceMeasure: BakePerformanceMeasure,
    PerformanceObserver,
    PerformanceObserverEntryList: BakePerformanceObserverEntryList,
  };
}

export function installWebPerformance(g, { force = false } = {}) {
  installDOMException(g);
  installWebEvents(g, { force: false });
  const existing = g.performance;
  const alreadyFull =
    !force &&
    existing &&
    typeof existing.now === 'function' &&
    typeof existing.mark === 'function' &&
    typeof existing.measure === 'function' &&
    typeof existing.getEntries === 'function' &&
    typeof g.PerformanceObserver === 'function';

  if (alreadyFull) {
    return existing;
  }

  let nativeNow = null;
  let nativeTimeOrigin;
  if (existing) {
    if (existing[STATE]) {
      nativeNow = existing[STATE].nativeNow;
      nativeTimeOrigin = existing[STATE].timeOrigin;
    } else {
      if (typeof existing.now === 'function') nativeNow = existing.now.bind(existing);
      if (typeof existing.timeOrigin === 'number' && Number.isFinite(existing.timeOrigin)) {
        nativeTimeOrigin = existing.timeOrigin;
      }
    }
  }

  const kit = createPerformance({
    now: nativeNow,
    timeOrigin: nativeTimeOrigin,
    global: g,
  });

  const define = (name, value) => {
    Object.defineProperty(g, name, {
      value,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  };

  define('performance', kit.performance);
  define('Performance', kit.Performance);
  define('PerformanceEntry', kit.PerformanceEntry);
  define('PerformanceMark', kit.PerformanceMark);
  define('PerformanceMeasure', kit.PerformanceMeasure);
  define('PerformanceObserver', kit.PerformanceObserver);
  define('PerformanceObserverEntryList', kit.PerformanceObserverEntryList);

  return kit.performance;
}
