// Lightweight polyfill for Intl.NumberFormat `notation: 'compact'` and `formatToParts` on
// Hermes iOS/Foundation runtimes where either is missing or ignored. Never runs during baking.
export function installIntlNumberFormatPolyfill(g) {
  const I = g.Intl;
  if (!I || typeof I.NumberFormat !== 'function') return;
  const RealNF = I.NumberFormat;
  let needsCompact = false;
  let needsParts = typeof RealNF.prototype.formatToParts !== 'function';
  let needsJpyFullwidth = false;
  try {
    const out = new RealNF('en-US', { notation: 'compact' }).format(1234567);
    if (!/m/i.test(String(out))) needsCompact = true;
  } catch {
    needsCompact = true;
  }
  if (!needsParts) {
    try {
      const ps = new RealNF('en-US', { style: 'currency', currency: 'USD' }).formatToParts(-1234.5);
      if (!Array.isArray(ps) || !ps.some((p) => p && p.type === 'currency') || !ps.some((p) => p.type === 'integer')) {
        needsParts = true;
      }
    } catch {
      needsParts = true;
    }
  }
  try {
    needsJpyFullwidth = String(new RealNF('ja-JP', { style: 'currency', currency: 'JPY' }).format(1)).includes(
      '\u00a5',
    );
  } catch {}
  if (!needsCompact && !needsParts && !needsJpyFullwidth) return;

  function isJaLocale(locales, inst) {
    let loc = Array.isArray(locales) ? locales[0] : locales;
    if (loc == null && inst && typeof inst.resolvedOptions === 'function') {
      try {
        loc = inst.resolvedOptions().locale;
      } catch {}
    }
    if (typeof loc !== 'string') return false;
    const lower = loc.toLowerCase();
    return lower === 'ja' || lower.startsWith('ja-') || lower.startsWith('ja_');
  }

  function shouldNormalizeJpy(locales, opts, inst) {
    if (!needsJpyFullwidth) return false;
    if (opts?.style !== 'currency') return false;
    if (String(opts.currency || '').toUpperCase() !== 'JPY') return false;
    if (opts.currencyDisplay !== undefined && opts.currencyDisplay !== 'symbol') return false;
    return isJaLocale(locales, inst);
  }

  function normalizeJpyStr(s) {
    return typeof s === 'string' ? s.replace(/\u00a5/g, '\uffe5') : s;
  }

  function normalizeJpyParts(parts) {
    return Array.isArray(parts)
      ? parts.map((p) =>
          p && typeof p.value === 'string' && p.value.includes('\u00a5')
            ? { ...p, value: p.value.replace(/\u00a5/g, '\uffe5') }
            : p,
        )
      : parts;
  }

  const meta = new WeakMap();
  // Compact decimal patterns from ICU 78. Each tier starts at its divisor.
  const english = [
    [1e3, 'K', 'thousand'],
    [1e6, 'M', 'million'],
    [1e9, 'B', 'billion'],
    [1e12, 'T', 'trillion'],
  ];
  const korean = [
    [1e3, '천'],
    [1e4, '만'],
    [1e8, '억'],
    [1e12, '조'],
  ];
  const simplified = [
    [1e4, '万'],
    [1e8, '亿'],
    [1e12, '万亿'],
  ];
  const traditional = [
    [1e4, '萬'],
    [1e8, '億'],
    [1e12, '兆'],
  ];
  const serbian = [
    [1e3, 'хиљ.', ['хиљада', 'хиљаде', 'хиљада']],
    [1e6, 'мил.', ['милион', 'милиона', 'милиона']],
    [1e9, 'млрд.', ['милијарда', 'милијарде', 'милијарди']],
    [1e12, 'бил.', ['билион', 'билиона', 'билиона']],
  ];

  function compactTiers(locale) {
    const [language, script] = locale.toLowerCase().split(/[-_]/);
    if (language === 'ko') return korean;
    if (language === 'zh') {
      return script === 'hant' || (script !== 'hans' && ['tw', 'hk', 'mo'].includes(script)) ? traditional : simplified;
    }
    if (language === 'sr' && script !== 'latn') return serbian;
    return english;
  }

  // Serbian one/few/other use the visible fraction digits when present.
  function serbianForm(parts) {
    const fraction = parts.find((p) => p.type === 'fraction');
    const digits =
      fraction?.value ??
      parts
        .filter((p) => p.type === 'integer')
        .map((p) => p.value)
        .join('');
    const end = Number(digits.slice(-2));
    if (end >= 11 && end <= 14) return 2;
    if (end % 10 === 1) return 0;
    return end % 10 >= 2 && end % 10 <= 4 ? 1 : 2;
  }

  function localeSeparators(locales) {
    let decimal = '.';
    let group = ',';
    try {
      const decStr = new RealNF(locales, { useGrouping: false }).format(1.1);
      const dm = /^1([^\d]+)1$/.exec(decStr);
      if (dm) decimal = dm[1];
    } catch {}
    try {
      const grpStr = new RealNF(locales, { useGrouping: true }).format(1000);
      const gm = /^1([^\d]+)000$/.exec(grpStr);
      if (gm) group = gm[1];
    } catch {}
    return { decimal, group };
  }

  function compactFormatParts(locales, options, value, tiers) {
    const n = Number(value);
    if (!Number.isFinite(n)) {
      const s = new RealNF(locales, { ...options, notation: undefined }).format(n);
      return [{ type: Number.isNaN(n) ? 'nan' : 'infinity', value: s }];
    }
    const neg = n < 0 || Object.is(n, -0);
    const abs = Math.abs(n);
    const long = options?.compactDisplay === 'long';
    const baseOpts = { ...options };
    delete baseOpts.notation;
    delete baseOpts.compactDisplay;
    const defaultPrecision =
      baseOpts.maximumFractionDigits === undefined && baseOpts.minimumFractionDigits === undefined;
    let tier;
    for (const candidate of tiers) {
      const scaled = abs / (tier?.[0] ?? 1);
      // Rounding can promote a value across a scale boundary, e.g. 9.999천 becomes 1만.
      const rounded = defaultPrecision ? (scaled < 10 ? Math.round(scaled * 10) / 10 : Math.round(scaled)) : scaled;
      if (rounded * (tier?.[0] ?? 1) < candidate[0]) break;
      tier = candidate;
    }
    const scaled = (neg ? -abs : abs) / (tier?.[0] ?? 1);
    if (defaultPrecision && tier) {
      baseOpts.minimumFractionDigits = 0;
      baseOpts.maximumFractionDigits = Math.abs(scaled) < 10 ? 1 : 0;
    }
    // Compact notation groups only when at least two digits precede the separator.
    if (baseOpts.useGrouping === undefined && Math.abs(scaled) < 1e4) baseOpts.useGrouping = false;
    const inner = new RealNF(locales, baseOpts);
    const parts = splitFormattedToParts(inner.format(scaled), locales, baseOpts, scaled);
    if (tier) {
      const suffix = long && tier[2] ? tier[2] : tier[1];
      const space = tiers === serbian && !long ? '\u00a0' : long && tier[2] ? ' ' : '';
      if (space) parts.push({ type: 'literal', value: space });
      parts.push({ type: 'compact', value: Array.isArray(suffix) ? suffix[serbianForm(parts)] : suffix });
    }
    return parts;
  }

  function splitFormattedToParts(str, locales, options, value) {
    const n = Number(value);
    if (Number.isNaN(n)) return [{ type: 'nan', value: str }];
    if (!Number.isFinite(n)) {
      const out = [];
      let rest = str;
      if (rest.startsWith('-') || rest.startsWith('\u2212')) {
        out.push({ type: 'minusSign', value: rest[0] });
        rest = rest.slice(1);
      }
      out.push({ type: 'infinity', value: rest });
      return out;
    }
    const { decimal, group } = localeSeparators(locales);
    const style = options?.style || 'decimal';
    const out = [];
    let i = 0;
    const len = str.length;
    const isDigit = (c) => c >= '0' && c <= '9';

    function pushPrefixOrSuffix(seg) {
      if (!seg) return;
      let j = 0;
      while (j < seg.length) {
        const ch = seg[j];
        if (ch === '-' || ch === '\u2212') {
          out.push({ type: 'minusSign', value: ch });
          j++;
        } else if (ch === '+') {
          out.push({ type: 'plusSign', value: ch });
          j++;
        } else if (ch === '%' && style === 'percent') {
          out.push({ type: 'percentSign', value: '%' });
          j++;
        } else if (/\s/.test(ch)) {
          let k = j + 1;
          while (k < seg.length && /\s/.test(seg[k])) k++;
          out.push({ type: 'literal', value: seg.slice(j, k) });
          j = k;
        } else {
          let k = j + 1;
          while (k < seg.length && !/[\s+\-\u2212%]/.test(seg[k])) k++;
          const tok = seg.slice(j, k);
          out.push({
            type: style === 'currency' ? 'currency' : style === 'unit' ? 'unit' : 'literal',
            value: tok,
          });
          j = k;
        }
      }
    }

    // Locate the numeric span (first digit to last digit)
    let firstDigit = -1;
    let lastDigit = -1;
    for (let k = 0; k < len; k++) {
      if (isDigit(str[k])) {
        if (firstDigit === -1) firstDigit = k;
        lastDigit = k;
      }
    }
    if (firstDigit === -1) return [{ type: 'literal', value: str }];

    if (firstDigit > 0) pushPrefixOrSuffix(str.slice(0, firstDigit));

    const numPart = str.slice(firstDigit, lastDigit + 1);
    const decIdx = decimal ? numPart.lastIndexOf(decimal) : -1;
    const intPart = decIdx >= 0 ? numPart.slice(0, decIdx) : numPart;
    const fracPart = decIdx >= 0 ? numPart.slice(decIdx + decimal.length) : '';

    i = 0;
    while (i < intPart.length) {
      if (isDigit(intPart[i])) {
        let j = i + 1;
        while (j < intPart.length && isDigit(intPart[j])) j++;
        out.push({ type: 'integer', value: intPart.slice(i, j) });
        i = j;
      } else if (group && intPart.startsWith(group, i)) {
        out.push({ type: 'group', value: group });
        i += group.length;
      } else {
        out.push({ type: 'group', value: intPart[i] });
        i++;
      }
    }
    if (decIdx >= 0) {
      out.push({ type: 'decimal', value: decimal });
      if (fracPart.length > 0) out.push({ type: 'fraction', value: fracPart });
    }
    if (lastDigit + 1 < len) pushPrefixOrSuffix(str.slice(lastDigit + 1));
    return out;
  }

  function PatchedNumberFormat(locales, options) {
    const opts = options && typeof options === 'object' ? { ...options } : undefined;
    const isCompact = needsCompact && opts?.notation === 'compact';
    let innerOpts = opts;
    if (isCompact) {
      innerOpts = { ...opts };
      delete innerOpts.notation;
      delete innerOpts.compactDisplay;
    }
    const inst = new RealNF(locales, innerOpts);
    const fixJpy = shouldNormalizeJpy(locales, opts, inst);
    const tiers = isCompact
      ? compactTiers(inst.resolvedOptions?.().locale ?? (Array.isArray(locales) ? locales[0] : locales) ?? 'en')
      : undefined;
    meta.set(inst, { locales, options: opts, tiers, fixJpy });
    if (isCompact) {
      const boundFormat = (value) => {
        const s = compactFormatParts(locales, opts, value, tiers)
          .map((p) => p.value)
          .join('');
        return fixJpy ? normalizeJpyStr(s) : s;
      };
      Object.defineProperty(inst, 'format', { value: boundFormat, configurable: true, writable: true });
      const origResolved = typeof inst.resolvedOptions === 'function' ? inst.resolvedOptions.bind(inst) : () => ({});
      inst.resolvedOptions = () => ({
        ...origResolved(),
        notation: 'compact',
        compactDisplay: opts.compactDisplay || 'short',
      });
    } else if (fixJpy) {
      const origFormat = inst.format.bind(inst);
      const boundFormat = (value) => normalizeJpyStr(origFormat(value));
      Object.defineProperty(inst, 'format', { value: boundFormat, configurable: true, writable: true });
    }
    if (needsParts || isCompact) {
      inst.formatToParts = function formatToParts(value) {
        const parts = isCompact
          ? compactFormatParts(locales, opts, value, tiers)
          : splitFormattedToParts(inst.format(value), locales, opts, value);
        return fixJpy ? normalizeJpyParts(parts) : parts;
      };
    } else if (fixJpy && typeof inst.formatToParts === 'function') {
      const origFormatToParts = inst.formatToParts.bind(inst);
      inst.formatToParts = function formatToParts(value) {
        return normalizeJpyParts(origFormatToParts(value));
      };
    }
    return inst;
  }
  PatchedNumberFormat.prototype = RealNF.prototype;
  PatchedNumberFormat.supportedLocalesOf = RealNF.supportedLocalesOf;
  if (needsParts) {
    RealNF.prototype.formatToParts = function formatToParts(value) {
      const m = meta.get(this);
      const parts = m?.tiers
        ? compactFormatParts(m.locales, m.options, value, m.tiers)
        : splitFormattedToParts(this.format(value), m?.locales, m?.options, value);
      return m?.fixJpy ? normalizeJpyParts(parts) : parts;
    };
  }
  I.NumberFormat = PatchedNumberFormat;
}
