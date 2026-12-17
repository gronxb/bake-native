// Full WHATWG URL Standard (`URL` and `URLSearchParams`) implementation in pure zero-dependency ESM JS.
// Runs identically in Hermes, V8, and JSC without relying on Node built-ins or host globals.

const URL_STATE = new WeakMap();
const PARAMS_STATE = new WeakMap();
const PARAMS_ITER_STATE = new WeakMap();

const SPECIAL_PORTS = Object.assign(Object.create(null), {
  http: 80,
  https: 443,
  ws: 80,
  wss: 443,
  ftp: 21,
  file: null,
});

const ORIGIN_SPECIAL = Object.assign(Object.create(null), {
  http: true,
  https: true,
  ws: true,
  wss: true,
  ftp: true,
});

const HEX = Array.from({ length: 256 }, (_, i) => '%' + (i < 16 ? '0' : '') + i.toString(16).toUpperCase());

function isSpecial(scheme) {
  return scheme in SPECIAL_PORTS;
}

function isAsciiAlpha(c) {
  return (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
}

function isAsciiDigit(c) {
  return c >= 0x30 && c <= 0x39;
}

function isAsciiAlnum(c) {
  return isAsciiAlpha(c) || isAsciiDigit(c);
}

function hexValue(c) {
  if (c >= 0x30 && c <= 0x39) return c - 0x30;
  if (c >= 0x41 && c <= 0x46) return c - 0x37;
  if (c >= 0x61 && c <= 0x66) return c - 0x57;
  return -1;
}

// ------------------------------------------------------------------ USVString & UTF-8

function toUSVString(value) {
  // Template literal invokes WebIDL/ECMAScript ToString (throws TypeError on Symbol).
  const s = `${value}`;
  const len = s.length;
  let out = '';
  let last = 0;
  for (let i = 0; i < len; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdfff) {
      if (c <= 0xdbff && i + 1 < len) {
        const d = s.charCodeAt(i + 1);
        if (d >= 0xdc00 && d <= 0xdfff) {
          i++;
          continue;
        }
      }
      out += s.slice(last, i) + '\ufffd';
      last = i + 1;
    }
  }
  return last === 0 ? s : out + s.slice(last);
}

function utf8EncodeBytes(str) {
  const out = [];
  const len = str.length;
  for (let i = 0; i < len; i++) {
    let cp = str.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < len) {
      const low = str.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (low - 0xdc00);
        i++;
      } else {
        cp = 0xfffd;
      }
    } else if (cp >= 0xd800 && cp <= 0xdfff) {
      cp = 0xfffd;
    }
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return out;
}

// WHATWG Encoding Standard UTF-8 decoder (replacement mode: one U+FFFD per maximal invalid subsequence).
function utf8DecodeBytes(bytes) {
  let out = '';
  const chunk = [];
  const emit = (cp) => {
    if (cp <= 0xffff) {
      chunk.push(cp);
    } else {
      cp -= 0x10000;
      chunk.push(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
    if (chunk.length >= 4096) {
      out += String.fromCharCode.apply(null, chunk);
      chunk.length = 0;
    }
  };
  let cp = 0;
  let needed = 0;
  let seen = 0;
  let lower = 0x80;
  let upper = 0xbf;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (needed === 0) {
      if (b <= 0x7f) {
        emit(b);
      } else if (b >= 0xc2 && b <= 0xdf) {
        needed = 1;
        cp = b & 0x1f;
      } else if (b >= 0xe0 && b <= 0xef) {
        if (b === 0xe0) lower = 0xa0;
        else if (b === 0xed) upper = 0x9f;
        needed = 2;
        cp = b & 0x0f;
      } else if (b >= 0xf0 && b <= 0xf4) {
        if (b === 0xf0) lower = 0x90;
        else if (b === 0xf4) upper = 0x8f;
        needed = 3;
        cp = b & 0x07;
      } else {
        emit(0xfffd);
      }
      continue;
    }
    if (b < lower || b > upper) {
      cp = needed = seen = 0;
      lower = 0x80;
      upper = 0xbf;
      emit(0xfffd);
      i--;
      continue;
    }
    lower = 0x80;
    upper = 0xbf;
    cp = (cp << 6) | (b & 0x3f);
    if (++seen === needed) {
      emit(cp);
      cp = needed = seen = 0;
    }
  }
  if (needed !== 0) emit(0xfffd);
  return chunk.length ? out + String.fromCharCode.apply(null, chunk) : out;
}

function percentDecodeString(str) {
  const bytes = utf8EncodeBytes(str);
  const out = [];
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0x25 && i + 2 < bytes.length) {
      const hi = hexValue(bytes[i + 1]);
      const lo = hexValue(bytes[i + 2]);
      if (hi >= 0 && lo >= 0) {
        out.push((hi << 4) | lo);
        i += 2;
        continue;
      }
    }
    out.push(b);
  }
  return utf8DecodeBytes(out);
}

// ------------------------------------------------------------------ WHATWG Percent-Encode Sets

function isC0ControlEncode(cp) {
  return cp <= 0x1f || cp > 0x7e;
}

function isFragmentEncode(cp) {
  return cp <= 0x20 || cp > 0x7e || cp === 0x22 || cp === 0x3c || cp === 0x3e || cp === 0x60;
}

function isQueryEncode(cp) {
  return cp <= 0x20 || cp > 0x7e || cp === 0x22 || cp === 0x23 || cp === 0x3c || cp === 0x3e;
}

function isSpecialQueryEncode(cp) {
  return isQueryEncode(cp) || cp === 0x27;
}

function isPathEncode(cp) {
  return isQueryEncode(cp) || cp === 0x3f || cp === 0x5e || cp === 0x60 || cp === 0x7b || cp === 0x7d;
}

function isUserinfoEncode(cp) {
  return (
    isPathEncode(cp) ||
    cp === 0x2f ||
    cp === 0x3a ||
    cp === 0x3b ||
    cp === 0x3d ||
    cp === 0x40 ||
    cp === 0x5b ||
    cp === 0x5c ||
    cp === 0x5d ||
    cp === 0x7c
  );
}

function utf8PercentEncodeCodePoint(cp, predicate) {
  if (cp < 0x80) {
    return predicate(cp) ? HEX[cp] : String.fromCharCode(cp);
  }
  if (cp < 0x800) {
    return HEX[0xc0 | (cp >> 6)] + HEX[0x80 | (cp & 0x3f)];
  }
  if (cp < 0x10000) {
    return HEX[0xe0 | (cp >> 12)] + HEX[0x80 | ((cp >> 6) & 0x3f)] + HEX[0x80 | (cp & 0x3f)];
  }
  return (
    HEX[0xf0 | (cp >> 18)] + HEX[0x80 | ((cp >> 12) & 0x3f)] + HEX[0x80 | ((cp >> 6) & 0x3f)] + HEX[0x80 | (cp & 0x3f)]
  );
}

function utf8PercentEncodeString(str, predicate) {
  let out = '';
  const len = str.length;
  for (let i = 0; i < len; i++) {
    let cp = str.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < len) {
      const low = str.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (low - 0xdc00);
        i++;
      } else {
        cp = 0xfffd;
      }
    } else if (cp >= 0xd800 && cp <= 0xdfff) {
      cp = 0xfffd;
    }
    out += utf8PercentEncodeCodePoint(cp, predicate);
  }
  return out;
}

// ------------------------------------------------------------------ application/x-www-form-urlencoded

function isFormSafeByte(b) {
  return (
    b === 0x2a || // *
    b === 0x2d || // -
    b === 0x2e || // .
    (b >= 0x30 && b <= 0x39) || // 0-9
    (b >= 0x41 && b <= 0x5a) || // A-Z
    b === 0x5f || // _
    (b >= 0x61 && b <= 0x7a) // a-z
  );
}

function formEncodePart(str) {
  let out = '';
  const len = str.length;
  // Fast scan for pure ASCII safe characters.
  for (let i = 0; i < len; i++) {
    let cp = str.charCodeAt(i);
    if (cp < 0x80) {
      if (cp === 0x20) out += '+';
      else if (isFormSafeByte(cp)) out += str[i];
      else out += HEX[cp];
      continue;
    }
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < len) {
      const low = str.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (low - 0xdc00);
        i++;
      } else {
        cp = 0xfffd;
      }
    } else if (cp >= 0xd800 && cp <= 0xdfff) {
      cp = 0xfffd;
    }
    out += utf8PercentEncodeCodePoint(cp, isC0ControlEncode);
  }
  return out;
}

function serializeFormUrlEncoded(list) {
  let out = '';
  for (let i = 0; i < list.length; i++) {
    if (i > 0) out += '&';
    out += formEncodePart(list[i][0]) + '=' + formEncodePart(list[i][1]);
  }
  return out;
}

function decodeFormPart(part) {
  // Replace '+' with ' ' and percent-decode UTF-8 bytes.
  let hasPlus = false;
  let hasPercent = false;
  for (let i = 0; i < part.length; i++) {
    const c = part.charCodeAt(i);
    if (c === 0x2b) hasPlus = true;
    else if (c === 0x25) hasPercent = true;
  }
  const replaced = hasPlus ? part.replace(/\+/g, ' ') : part;
  return hasPercent ? percentDecodeString(replaced) : replaced;
}

function parseFormUrlEncoded(str) {
  if (str === '') return [];
  const list = [];
  const parts = str.split('&');
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part === '') continue;
    const eq = part.indexOf('=');
    const rawName = eq < 0 ? part : part.slice(0, eq);
    const rawValue = eq < 0 ? '' : part.slice(eq + 1);
    list.push([decodeFormPart(rawName), decodeFormPart(rawValue)]);
  }
  return list;
}

// ------------------------------------------------------------------ RFC 3492 Punycode & UTS #46 IDNA

const PUNY_BASE = 36;
const PUNY_TMIN = 1;
const PUNY_TMAX = 26;
const PUNY_SKEW = 38;
const PUNY_DAMP = 700;
const PUNY_INITIAL_BIAS = 72;
const PUNY_INITIAL_N = 128;
const PUNY_MAX_INT = 0x7fffffff;

function punyAdapt(delta, numPoints, firstTime) {
  delta = firstTime ? Math.floor(delta / PUNY_DAMP) : delta >> 1;
  delta += Math.floor(delta / numPoints);
  let k = 0;
  while (delta > ((PUNY_BASE - PUNY_TMIN) * PUNY_TMAX) >> 1) {
    delta = Math.floor(delta / (PUNY_BASE - PUNY_TMIN));
    k += PUNY_BASE;
  }
  return Math.floor(k + ((PUNY_BASE - PUNY_TMIN + 1) * delta) / (delta + PUNY_SKEW));
}

function punyDigitToBasic(digit) {
  return digit + 22 + 75 * (digit < 26 ? 1 : 0);
}

function punyBasicToDigit(code) {
  if (code >= 0x30 && code <= 0x39) return code - 0x30 + 26;
  if (code >= 0x41 && code <= 0x5a) return code - 0x41;
  if (code >= 0x61 && code <= 0x7a) return code - 0x61;
  return -1;
}

function stringToCodePoints(str) {
  const cps = [];
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const d = str.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        cps.push(0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00));
        i++;
        continue;
      }
    }
    cps.push(c);
  }
  return cps;
}

function codePointsToString(cps) {
  let out = '';
  for (let i = 0; i < cps.length; i++) {
    const cp = cps[i];
    if (cp <= 0xffff) {
      out += String.fromCharCode(cp);
    } else {
      const u = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (u >> 10), 0xdc00 + (u & 0x3ff));
    }
  }
  return out;
}

function punycodeEncode(codePoints) {
  const out = [];
  for (let i = 0; i < codePoints.length; i++) {
    if (codePoints[i] < 0x80) out.push(codePoints[i]);
  }
  let handled = out.length;
  const basicLength = handled;
  if (basicLength > 0) out.push(0x2d); // '-'
  let n = PUNY_INITIAL_N;
  let delta = 0;
  let bias = PUNY_INITIAL_BIAS;

  while (handled < codePoints.length) {
    let m = PUNY_MAX_INT;
    for (let i = 0; i < codePoints.length; i++) {
      const c = codePoints[i];
      if (c >= n && c < m) m = c;
    }
    const handledPlusOne = handled + 1;
    if (m - n > Math.floor((PUNY_MAX_INT - delta) / handledPlusOne)) return null;
    delta += (m - n) * handledPlusOne;
    n = m;
    for (let i = 0; i < codePoints.length; i++) {
      const c = codePoints[i];
      if (c < n) {
        if (++delta > PUNY_MAX_INT) return null;
      } else if (c === n) {
        let q = delta;
        for (let k = PUNY_BASE; ; k += PUNY_BASE) {
          const t = k <= bias ? PUNY_TMIN : k >= bias + PUNY_TMAX ? PUNY_TMAX : k - bias;
          if (q < t) break;
          const qMinusT = q - t;
          const baseMinusT = PUNY_BASE - t;
          out.push(punyDigitToBasic(t + (qMinusT % baseMinusT)));
          q = Math.floor(qMinusT / baseMinusT);
        }
        out.push(punyDigitToBasic(q));
        bias = punyAdapt(delta, handledPlusOne, handled === basicLength);
        delta = 0;
        handled++;
      }
    }
    delta++;
    n++;
  }
  return String.fromCharCode.apply(null, out);
}

function punycodeDecode(input) {
  const out = [];
  const len = input.length;
  if (len === 0) return null;
  let basicEnd = input.lastIndexOf('-');
  if (basicEnd < 0) basicEnd = 0;
  for (let i = 0; i < basicEnd; i++) {
    const c = input.charCodeAt(i);
    if (c >= 0x80) return null;
    out.push(c);
  }
  let idx = basicEnd > 0 ? basicEnd + 1 : 0;
  if (idx >= len) return null; // Trailing '-' with no non-ASCII insertions (e.g. 'xn--ascii-' or 'xn---')

  let n = PUNY_INITIAL_N;
  let i = 0;
  let bias = PUNY_INITIAL_BIAS;

  while (idx < len) {
    const oldI = i;
    let w = 1;
    for (let k = PUNY_BASE; ; k += PUNY_BASE) {
      if (idx >= len) return null; // Truncated variable-length integer
      const digit = punyBasicToDigit(input.charCodeAt(idx++));
      if (digit < 0) return null;
      if (digit > Math.floor((PUNY_MAX_INT - i) / w)) return null;
      i += digit * w;
      const t = k <= bias ? PUNY_TMIN : k >= bias + PUNY_TMAX ? PUNY_TMAX : k - bias;
      if (digit < t) break;
      const baseMinusT = PUNY_BASE - t;
      if (w > Math.floor(PUNY_MAX_INT / baseMinusT)) return null;
      w *= baseMinusT;
    }
    const nextLen = out.length + 1;
    bias = punyAdapt(i - oldI, nextLen, oldI === 0);
    const inc = Math.floor(i / nextLen);
    if (inc > PUNY_MAX_INT - n) return null;
    n += inc;
    if (n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return null;
    i %= nextLen;
    out.splice(i++, 0, n);
  }
  return out;
}

const LEADING_COMBINING_MARK_RE = (() => {
  try {
    const re = new RegExp('^\\p{M}', 'u');
    return re.test('\u0300') ? re : null;
  } catch {
    return null;
  }
})();

const DISALLOWED_UNICODE_CAT_RE = (() => {
  try {
    const re = new RegExp('^[\\p{Z}\\p{Cf}\\p{Cn}\\p{Co}\\p{Cs}]$', 'u');
    return re.test('\u1680') && re.test('\u0378') && re.test('\u06dd') ? re : null;
  } catch {
    return null;
  }
})();

const NONSPACING_MARK_RE = (() => {
  try {
    const re = new RegExp('^[\\p{Mn}\\p{Me}]$', 'u');
    return re.test('\u0300') ? re : null;
  } catch {
    return null;
  }
})();

function hasLeadingCombiningMark(str) {
  if (str.length === 0) return false;
  if (LEADING_COMBINING_MARK_RE) return LEADING_COMBINING_MARK_RE.test(str);
  const cp = str.charCodeAt(0);
  return (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe20 && cp <= 0xfe2f)
  );
}

function isNonspacingMark(cp) {
  if (NONSPACING_MARK_RE) return NONSPACING_MARK_RE.test(String.fromCodePoint(cp));
  return (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x0483 && cp <= 0x0489) ||
    (cp >= 0x0591 && cp <= 0x05bd) ||
    cp === 0x05bf ||
    (cp >= 0x05c1 && cp <= 0x05c2) ||
    (cp >= 0x05c4 && cp <= 0x05c5) ||
    cp === 0x05c7 ||
    (cp >= 0x0610 && cp <= 0x061a) ||
    (cp >= 0x064b && cp <= 0x065f) ||
    cp === 0x0670 ||
    (cp >= 0x06d6 && cp <= 0x06dc) ||
    (cp >= 0x06df && cp <= 0x06e4) ||
    (cp >= 0x06e7 && cp <= 0x06e8) ||
    (cp >= 0x06ea && cp <= 0x06ed)
  );
}

function isForbiddenHostCodePoint(cp) {
  return (
    cp === 0x00 ||
    cp === 0x09 ||
    cp === 0x0a ||
    cp === 0x0d ||
    cp === 0x20 ||
    cp === 0x23 || // #
    cp === 0x2f || // /
    cp === 0x3a || // :
    cp === 0x3c || // <
    cp === 0x3e || // >
    cp === 0x3f || // ?
    cp === 0x40 || // @
    cp === 0x5b || // [
    cp === 0x5c || // \
    cp === 0x5d || // ]
    cp === 0x5e || // ^
    cp === 0x7c // |
  );
}

function isForbiddenDomainCodePoint(cp) {
  return isForbiddenHostCodePoint(cp) || cp <= 0x1f || cp === 0x25 || cp === 0x7f;
}

// UTS #46 ignored code points (Unicode 16 IdnaMappingTable.txt).
function isIgnoredIdnaCodePoint(cp) {
  return (
    cp === 0x00ad ||
    cp === 0x034f ||
    cp === 0x115f ||
    cp === 0x1160 ||
    cp === 0x17b4 ||
    cp === 0x17b5 ||
    (cp >= 0x180b && cp <= 0x180f) ||
    cp === 0x200b ||
    (cp >= 0x2060 && cp <= 0x2064) ||
    (cp >= 0x206a && cp <= 0x206f) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    cp === 0xfeff ||
    cp === 0xffa0 ||
    (cp >= 0xe0100 && cp <= 0xe01ef)
  );
}

function isDisallowedIdnaCodePoint(cp) {
  if (cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f)) return true;
  if (cp === 0x2e || cp === 0xfffd) return true; // '.' or replacement char
  if (cp >= 0xd800 && cp <= 0xdfff) return true;
  if (cp >= 0xfdd0 && cp <= 0xfdef) return true;
  if ((cp & 0xffff) >= 0xfffe) return true;
  if (isForbiddenDomainCodePoint(cp)) return true;
  // Ignored code points must not survive in a decoded label.
  if (isIgnoredIdnaCodePoint(cp)) return true;
  // CONTEXTJ joiners are validated by checkIdnaJoiners.
  if (cp === 0x200c || cp === 0x200d) return false;
  // Ideographic Description Characters and Tag characters are disallowed.
  if ((cp >= 0x2ff0 && cp <= 0x2fff) || cp === 0xe0001 || (cp >= 0xe0020 && cp <= 0xe007f)) return true;
  if (cp >= 0x80) {
    if (DISALLOWED_UNICODE_CAT_RE) {
      if (DISALLOWED_UNICODE_CAT_RE.test(String.fromCodePoint(cp))) return true;
    } else {
      if (
        cp === 0x00a0 ||
        cp === 0x0378 ||
        cp === 0x06dd ||
        cp === 0x1680 ||
        (cp >= 0x2000 && cp <= 0x200a) ||
        (cp >= 0x2028 && cp <= 0x202f) ||
        cp === 0x205f ||
        cp === 0x3000 ||
        (cp >= 0xfff9 && cp <= 0xfffb)
      ) {
        return true;
      }
    }
  }
  return false;
}

// Unicode Canonical_Combining_Class == 9 (Virama) for RFC 5892 CONTEXTJ rules.
const VIRAMA_SET = new Set([
  0x094d, 0x09cd, 0x0a4d, 0x0acd, 0x0b4d, 0x0bcd, 0x0c4d, 0x0ccd, 0x0d3b, 0x0d3c, 0x0d4d, 0x0dca, 0x0e3a, 0x0eba,
  0x0f84, 0x1039, 0x103a, 0x1714, 0x1734, 0x17d2, 0x1a60, 0x1b44, 0x1baa, 0x1bab, 0x1bf2, 0x1bf3, 0x2d7f, 0xa806,
  0xa82c, 0xa8c4, 0xa953, 0xa9c0, 0xaaf6, 0xabed, 0x10a3f, 0x11046, 0x1107f, 0x110b9, 0x11133, 0x11134, 0x111c0,
  0x11235, 0x112ea, 0x1134d, 0x11442, 0x114c2, 0x115bf, 0x1163f, 0x116b6, 0x1172b, 0x11839, 0x1193d, 0x1193e, 0x119e0,
  0x11a34, 0x11a47, 0x11a99, 0x11c3f, 0x11d44, 0x11d45, 0x11d97,
]);

// Arabic/Syriac/NKo Joining_Type classification for RFC 5892 Appendix A.1 (ZWNJ).
function getJoiningType(cp) {
  if (isNonspacingMark(cp)) return 'T';
  if (
    (cp >= 0x0622 && cp <= 0x0625) ||
    cp === 0x0627 ||
    cp === 0x0629 ||
    (cp >= 0x062f && cp <= 0x0632) ||
    cp === 0x0648 ||
    (cp >= 0x0671 && cp <= 0x0673) ||
    (cp >= 0x0675 && cp <= 0x0677) ||
    (cp >= 0x0688 && cp <= 0x0699) ||
    cp === 0x06c0 ||
    (cp >= 0x06c3 && cp <= 0x06cb) ||
    cp === 0x06cd ||
    cp === 0x06cf ||
    (cp >= 0x06d2 && cp <= 0x06d3) ||
    cp === 0x06d5 ||
    (cp >= 0x06ee && cp <= 0x06ef)
  ) {
    return 'R';
  }
  if (
    cp === 0x0620 ||
    cp === 0x0626 ||
    cp === 0x0628 ||
    (cp >= 0x062a && cp <= 0x062e) ||
    (cp >= 0x0633 && cp <= 0x063f) ||
    (cp >= 0x0641 && cp <= 0x0647) ||
    (cp >= 0x0649 && cp <= 0x064a) ||
    (cp >= 0x066e && cp <= 0x066f) ||
    (cp >= 0x0678 && cp <= 0x0687) ||
    (cp >= 0x069a && cp <= 0x06bf) ||
    (cp >= 0x06c1 && cp <= 0x06c2) ||
    cp === 0x06cc ||
    cp === 0x06ce ||
    (cp >= 0x06d0 && cp <= 0x06d1) ||
    (cp >= 0x06fa && cp <= 0x06fc) ||
    cp === 0x06ff ||
    (cp >= 0x0750 && cp <= 0x077f) ||
    (cp >= 0x07ca && cp <= 0x07ea) ||
    (cp >= 0x08a0 && cp <= 0x08b4)
  ) {
    return 'D';
  }
  if (cp === 0xa872 || cp === 0x10acd || cp === 0x10ad7 || cp === 0x10d00) return 'L';
  return 'U';
}

function checkIdnaJoiners(codePoints) {
  for (let i = 0; i < codePoints.length; i++) {
    const cp = codePoints[i];
    if (cp === 0x200d) {
      if (i === 0 || !VIRAMA_SET.has(codePoints[i - 1])) return false;
    } else if (cp === 0x200c) {
      if (i > 0 && VIRAMA_SET.has(codePoints[i - 1])) continue;
      let left = i - 1;
      while (left >= 0 && getJoiningType(codePoints[left]) === 'T') left--;
      if (left < 0) return false;
      const lt = getJoiningType(codePoints[left]);
      if (lt !== 'L' && lt !== 'D') return false;
      let right = i + 1;
      while (right < codePoints.length && getJoiningType(codePoints[right]) === 'T') right++;
      if (right >= codePoints.length) return false;
      const rt = getJoiningType(codePoints[right]);
      if (rt !== 'R' && rt !== 'D') return false;
    }
  }
  return true;
}

// RFC 5893 Bidi class approximation sufficient for IDNA CheckBidi.
function getBidiClass(cp) {
  if (cp === 0x200c || cp === 0x200d) return 'BN';
  if (isNonspacingMark(cp)) return 'NSM';
  if (cp >= 0x30 && cp <= 0x39) return 'EN';
  if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a)) return 'L';
  if (cp === 0x2b || cp === 0x2d) return 'ES';
  if (cp === 0x2c || cp === 0x2e || cp === 0x3a) return 'CS';
  if (cp === 0x23 || cp === 0x24 || cp === 0x25) return 'ET';
  if (cp < 0x80) return 'ON';
  if ((cp >= 0x0660 && cp <= 0x0669) || cp === 0x066b || cp === 0x066c) return 'AN';
  if (cp >= 0x06f0 && cp <= 0x06f9) return 'EN';
  if (
    (cp >= 0x0590 && cp <= 0x05ff) ||
    (cp >= 0x07c0 && cp <= 0x085f) ||
    (cp >= 0xfb1d && cp <= 0xfb4f) ||
    (cp >= 0x10800 && cp <= 0x10fff)
  ) {
    return 'R';
  }
  if (
    (cp >= 0x0600 && cp <= 0x07bf) ||
    (cp >= 0x0860 && cp <= 0x08ff) ||
    (cp >= 0xfb50 && cp <= 0xfdff) ||
    (cp >= 0xfe70 && cp <= 0xfeff)
  ) {
    return 'AL';
  }
  return 'L';
}

function checkIdnaBidi(decodedLabels) {
  let isBidiDomain = false;
  for (let li = 0; li < decodedLabels.length && !isBidiDomain; li++) {
    const cps = stringToCodePoints(decodedLabels[li]);
    for (let i = 0; i < cps.length; i++) {
      const bc = getBidiClass(cps[i]);
      if (bc === 'R' || bc === 'AL' || bc === 'AN') {
        isBidiDomain = true;
        break;
      }
    }
  }
  if (!isBidiDomain) return true;

  for (let li = 0; li < decodedLabels.length; li++) {
    const label = decodedLabels[li];
    if (label === '') continue;
    const cps = stringToCodePoints(label);
    const first = getBidiClass(cps[0]);
    if (first === 'R' || first === 'AL') {
      let hasEN = false;
      let hasAN = false;
      let lastNonNSM = first;
      for (let i = 0; i < cps.length; i++) {
        const bc = getBidiClass(cps[i]);
        if (bc === 'L') return false;
        if (bc === 'EN') hasEN = true;
        if (bc === 'AN') hasAN = true;
        if (bc !== 'NSM') lastNonNSM = bc;
      }
      if (hasEN && hasAN) return false;
      if (lastNonNSM !== 'R' && lastNonNSM !== 'AL' && lastNonNSM !== 'EN' && lastNonNSM !== 'AN') return false;
    } else if (first === 'L') {
      let lastNonNSM = first;
      for (let i = 0; i < cps.length; i++) {
        const bc = getBidiClass(cps[i]);
        if (bc === 'R' || bc === 'AL' || bc === 'AN') return false;
        if (bc !== 'NSM') lastNonNSM = bc;
      }
      if (lastNonNSM !== 'L' && lastNonNSM !== 'EN') return false;
    } else {
      return false;
    }
  }
  return true;
}

const CYRILLIC_EXT_C_FOLD = '\u0432\u0434\u043e\u0441\u0442\u0442\u044a\u0463\ua64b';

function idnaCaseFold(str) {
  // Unicode CaseFolding (UTS #46):
  // 1. Greek capital/lunate sigma folds unconditionally to U+03C3 (never word-final U+03C2).
  let s = str.replace(/[\u03a3\u03f2\u03f9]/g, '\u03c3').toLowerCase();
  // 2. Decompose to NFD so U+0345 (iota subscript, including Greek Extended U+1F80..U+1FFC) folds to U+03B9.
  s = s.normalize('NFD').replace(/\u0345/g, '\u03b9');
  // 3. Fold Cherokee to uppercase (U+13A0..U+13F5) and Cyrillic Extended-C (U+1C80..U+1C88).
  s = s.replace(/[\u13f8-\u13fd\u1c80-\u1c88\uab70-\uabbf]/g, (ch) => {
    const cp = ch.charCodeAt(0);
    if (cp >= 0xab70) return String.fromCharCode(cp - 0xab70 + 0x13a0);
    if (cp >= 0x1c80) return CYRILLIC_EXT_C_FOLD[cp - 0x1c80];
    return String.fromCharCode(cp - 8);
  });
  return s.normalize('NFC');
}

// UTS #46 mapping for non-ASCII domain labels (Unicode 16 non-transitional).
// Returns null if a non-separator code point's NFKC expansion contains '.' (disallowed in UTS #46).
function mapUnicodeLabel(label) {
  const cps = stringToCodePoints(label);
  const canNormalize = typeof String.prototype.normalize === 'function';
  let stripped = '';
  for (let i = 0; i < cps.length; i++) {
    const cp = cps[i];
    if (isIgnoredIdnaCodePoint(cp)) continue;
    const ch = cp <= 0xffff ? String.fromCharCode(cp) : String.fromCodePoint(cp);
    if (canNormalize && cp >= 0x80 && ch.normalize('NFKC').indexOf('.') >= 0) {
      return null;
    }
    stripped += ch;
  }
  if (!canNormalize) return stripped.toLowerCase();
  // Lunate sigma (U+03F2) and mathematical final sigmas map to U+03C3 in UTS #46 before NFKC turns them into U+03C2.
  const preFolded = stripped.replace(/[\u03f2\u03f9\u{1d6d3}\u{1d70d}\u{1d747}\u{1d781}\u{1d7bb}]/gu, '\u03c3');
  return idnaCaseFold(preFolded.normalize('NFKC'));
}

function validateDecodedIdnaLabel(decoded, codePoints) {
  let hasNonAscii = false;
  for (let i = 0; i < codePoints.length; i++) {
    const cp = codePoints[i];
    if (cp >= 0x80) hasNonAscii = true;
    if (isDisallowedIdnaCodePoint(cp)) return false;
  }
  if (!hasNonAscii) return false;
  if (hasLeadingCombiningMark(decoded)) return false;
  if (!checkIdnaJoiners(codePoints)) return false;
  if (mapUnicodeLabel(decoded) !== decoded) return false;
  return true;
}

function domainToASCII(domain) {
  // Replace Unicode label separators (U+3002, U+FF0E, U+FF61) with '.'.
  const normalizedDots = domain.replace(/[\u3002\uff0e\uff61]/g, '.');
  const rawLabels = normalizedDots.split('.');
  const outLabels = [];
  const decodedLabels = [];

  for (let li = 0; li < rawLabels.length; li++) {
    const raw = rawLabels[li];
    if (raw === '') {
      outLabels.push('');
      decodedLabels.push('');
      continue;
    }
    let hasNonAscii = false;
    for (let i = 0; i < raw.length; i++) {
      if (raw.charCodeAt(i) >= 0x80) {
        hasNonAscii = true;
        break;
      }
    }

    const label = hasNonAscii ? mapUnicodeLabel(raw) : raw.toLowerCase();
    if (label === null) return null;
    // Mapping may eliminate all chars (e.g. only ignored chars).
    if (label === '') {
      outLabels.push('');
      decodedLabels.push('');
      continue;
    }
    let subNonAscii = false;
    for (let i = 0; i < label.length; i++) {
      if (label.charCodeAt(i) >= 0x80) {
        subNonAscii = true;
        break;
      }
    }
    if (!subNonAscii) {
      if (label.startsWith('xn--')) {
        const decodedCps = punycodeDecode(label.slice(4));
        if (!decodedCps) return null;
        const decoded = codePointsToString(decodedCps);
        if (!validateDecodedIdnaLabel(decoded, decodedCps)) return null;
        const reencoded = punycodeEncode(decodedCps);
        if (reencoded === null || 'xn--' + reencoded !== label) return null;
        decodedLabels.push(decoded);
      } else {
        decodedLabels.push(label);
      }
      outLabels.push(label);
    } else {
      // A non-ASCII label starting with 'xn--' is invalid Punycode (UTS #46 §4).
      if (label.startsWith('xn--')) return null;
      const cps = stringToCodePoints(label);
      if (!validateDecodedIdnaLabel(label, cps)) return null;
      const encoded = punycodeEncode(cps);
      if (encoded === null) return null;
      outLabels.push('xn--' + encoded);
      decodedLabels.push(label);
    }
  }
  if (!checkIdnaBidi(decodedLabels)) return null;
  return outLabels.join('.');
}

// ------------------------------------------------------------------ IPv4 & IPv6 Parsing/Serialization

function parseIPv4Number(input) {
  if (input === '') return null;
  let r = 10;
  let s = input;
  if (s.length >= 2 && s.charCodeAt(0) === 0x30 && (s.charCodeAt(1) === 0x78 || s.charCodeAt(1) === 0x58)) {
    s = s.slice(2);
    r = 16;
  } else if (s.length >= 2 && s.charCodeAt(0) === 0x30) {
    s = s.slice(1);
    r = 8;
  }
  if (s === '') return 0;
  let val = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    let d;
    if (r === 16) d = hexValue(c);
    else if (r === 8) d = c >= 0x30 && c <= 0x37 ? c - 0x30 : -1;
    else d = c >= 0x30 && c <= 0x39 ? c - 0x30 : -1;
    if (d < 0) return null;
    val = val * r + d;
    if (val > 0xffffffff) return val; // Overflow handled by caller bounds check
  }
  return val;
}

function endsInANumber(input) {
  const parts = input.split('.');
  if (parts[parts.length - 1] === '') {
    if (parts.length === 1) return false;
    parts.pop();
  }
  const last = parts[parts.length - 1];
  if (last === '') return false;
  let allDigits = true;
  for (let i = 0; i < last.length; i++) {
    if (!isAsciiDigit(last.charCodeAt(i))) {
      allDigits = false;
      break;
    }
  }
  if (allDigits) return true;
  if (parseIPv4Number(last) !== null) return true;
  return false;
}

function parseIPv4(input) {
  const parts = input.split('.');
  if (parts[parts.length - 1] === '') {
    if (parts.length > 1) parts.pop();
  }
  if (parts.length > 4) return null;
  const numbers = [];
  for (let i = 0; i < parts.length; i++) {
    const n = parseIPv4Number(parts[i]);
    if (n === null) return null;
    numbers.push(n);
  }
  for (let i = 0; i < numbers.length - 1; i++) {
    if (numbers[i] > 255) return null;
  }
  const last = numbers[numbers.length - 1];
  if (last >= 256 ** (5 - numbers.length)) return null;
  let ipv4 = numbers.pop();
  for (let i = 0; i < numbers.length; i++) {
    ipv4 += numbers[i] * 256 ** (3 - i);
  }
  return `${(ipv4 >>> 24) & 255}.${(ipv4 >>> 16) & 255}.${(ipv4 >>> 8) & 255}.${ipv4 & 255}`;
}

function parseIPv6(input) {
  const address = [0, 0, 0, 0, 0, 0, 0, 0];
  let pieceIndex = 0;
  let compress = null;
  let pointer = 0;
  const len = input.length;

  if (len === 0) return null;
  if (input.charCodeAt(pointer) === 0x3a) {
    if (input.charCodeAt(pointer + 1) !== 0x3a) return null;
    pointer += 2;
    pieceIndex++;
    compress = pieceIndex;
  }

  while (pointer < len) {
    if (pieceIndex === 8) return null;
    if (input.charCodeAt(pointer) === 0x3a) {
      if (compress !== null) return null;
      pointer++;
      pieceIndex++;
      compress = pieceIndex;
      continue;
    }
    let value = 0;
    let length = 0;
    while (length < 4 && pointer < len) {
      const hv = hexValue(input.charCodeAt(pointer));
      if (hv < 0) break;
      value = (value << 4) | hv;
      pointer++;
      length++;
    }
    if (pointer < len && input.charCodeAt(pointer) === 0x2e) {
      if (length === 0) return null;
      pointer -= length;
      if (pieceIndex > 6) return null;
      let numbersSeen = 0;
      while (pointer < len) {
        let ipv4Piece = null;
        if (numbersSeen > 0) {
          if (input.charCodeAt(pointer) === 0x2e && numbersSeen < 4) {
            pointer++;
          } else {
            return null;
          }
        }
        if (pointer >= len || !isAsciiDigit(input.charCodeAt(pointer))) return null;
        while (pointer < len && isAsciiDigit(input.charCodeAt(pointer))) {
          const digit = input.charCodeAt(pointer) - 0x30;
          if (ipv4Piece === null) ipv4Piece = digit;
          else if (ipv4Piece === 0) return null; // Leading zero disallowed in embedded IPv4
          else ipv4Piece = ipv4Piece * 10 + digit;
          if (ipv4Piece > 255) return null;
          pointer++;
        }
        address[pieceIndex] = (address[pieceIndex] << 8) | ipv4Piece;
        numbersSeen++;
        if (numbersSeen === 2 || numbersSeen === 4) pieceIndex++;
      }
      if (numbersSeen !== 4) return null;
      break;
    } else if (pointer < len && input.charCodeAt(pointer) === 0x3a) {
      pointer++;
      if (pointer >= len) return null;
    } else if (pointer < len) {
      return null;
    }
    address[pieceIndex] = value;
    pieceIndex++;
  }

  if (compress !== null) {
    let swaps = pieceIndex - compress;
    pieceIndex = 7;
    while (pieceIndex !== 0 && swaps > 0) {
      const tmp = address[pieceIndex];
      address[pieceIndex] = address[compress + swaps - 1];
      address[compress + swaps - 1] = tmp;
      pieceIndex--;
      swaps--;
    }
  } else if (pieceIndex !== 8) {
    return null;
  }

  return serializeIPv6(address);
}

function serializeIPv6(address) {
  // Find longest sequence of >1 consecutive 0 pieces (first wins on tie).
  let compress = null;
  let longest = 1;
  let currentStart = -1;
  let currentLen = 0;
  for (let i = 0; i < 8; i++) {
    if (address[i] === 0) {
      if (currentStart < 0) currentStart = i;
      currentLen++;
      if (currentLen > longest) {
        longest = currentLen;
        compress = currentStart;
      }
    } else {
      currentStart = -1;
      currentLen = 0;
    }
  }

  let output = '[';
  let ignore0 = false;
  for (let i = 0; i < 8; i++) {
    if (ignore0 && address[i] === 0) continue;
    if (ignore0) ignore0 = false;
    if (compress === i) {
      output += i === 0 ? '::' : ':';
      ignore0 = true;
      continue;
    }
    output += address[i].toString(16);
    if (i !== 7) output += ':';
  }
  return output + ']';
}

function parseOpaqueHost(input) {
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    if (isForbiddenHostCodePoint(c)) return null;
  }
  return utf8PercentEncodeString(input, isC0ControlEncode);
}

function parseHost(input, isOpaque) {
  if (input.length > 0 && input.charCodeAt(0) === 0x5b) {
    if (input.charCodeAt(input.length - 1) !== 0x5d) return null;
    return parseIPv6(input.slice(1, -1));
  }
  if (isOpaque) return parseOpaqueHost(input);
  const domain = percentDecodeString(input);
  const asciiDomain = domainToASCII(domain);
  if (asciiDomain === null || asciiDomain === '') return null;
  for (let i = 0; i < asciiDomain.length; i++) {
    if (isForbiddenDomainCodePoint(asciiDomain.charCodeAt(i))) return null;
  }
  if (endsInANumber(asciiDomain)) return parseIPv4(asciiDomain);
  return asciiDomain;
}

// ------------------------------------------------------------------ WHATWG Basic URL Parser (§4.3)

function isWindowsDriveLetter(s) {
  if (s.length !== 2) return false;
  if (!isAsciiAlpha(s.charCodeAt(0))) return false;
  const c1 = s.charCodeAt(1);
  return c1 === 0x3a || c1 === 0x7c; // ':' or '|'
}

function isNormalizedWindowsDriveLetter(s) {
  return s.length === 2 && isAsciiAlpha(s.charCodeAt(0)) && s.charCodeAt(1) === 0x3a;
}

function startsWithWindowsDriveLetter(input, pointer) {
  if (pointer + 1 >= input.length) return false;
  if (!isAsciiAlpha(input.charCodeAt(pointer))) return false;
  const c1 = input.charCodeAt(pointer + 1);
  if (c1 !== 0x3a && c1 !== 0x7c) return false;
  if (pointer + 2 >= input.length) return true;
  const c2 = input.charCodeAt(pointer + 2);
  return c2 === 0x2f || c2 === 0x5c || c2 === 0x3f || c2 === 0x23;
}

function isSingleDotSegment(s) {
  return s === '.' || s.toLowerCase() === '%2e';
}

function isDoubleDotSegment(s) {
  if (s === '..') return true;
  const l = s.toLowerCase();
  return l === '.%2e' || l === '%2e.' || l === '%2e%2e';
}

function shortenPath(url) {
  if (url.path.length === 0) return;
  if (url.scheme === 'file' && url.path.length === 1 && isNormalizedWindowsDriveLetter(url.path[0])) return;
  url.path.pop();
}

function includesCredentials(url) {
  return url.username !== '' || url.password !== '';
}

function cannotHaveUsernamePasswordPort(url) {
  return url.host === null || url.host === '' || url.scheme === 'file';
}

function createUrlRecord() {
  return {
    scheme: '',
    username: '',
    password: '',
    host: null,
    port: null,
    path: [],
    opaquePath: false,
    query: null,
    fragment: null,
  };
}

function stripLeadingTrailingC0Space(s) {
  let start = 0;
  let end = s.length;
  while (start < end && s.charCodeAt(start) <= 0x20) start++;
  while (end > start && s.charCodeAt(end - 1) <= 0x20) end--;
  return start === 0 && end === s.length ? s : s.slice(start, end);
}

function stripTabsAndNewlines(s) {
  if (s.indexOf('\t') < 0 && s.indexOf('\n') < 0 && s.indexOf('\r') < 0) return s;
  return s.replace(/[\t\n\r]/g, '');
}

const EOF = -1;

function basicURLParse(rawInput, base = null, url = null, stateOverride = null) {
  let input = toUSVString(rawInput);
  if (url === null) {
    url = createUrlRecord();
    input = stripLeadingTrailingC0Space(input);
  }
  input = stripTabsAndNewlines(input);

  let state = stateOverride || 'scheme start';
  let buffer = '';
  let atSignSeen = false;
  let insideBrackets = false;
  let passwordTokenSeen = false;
  let pointer = 0;
  const len = input.length;

  // Read code point at current UTF-16 pointer (returns EOF at end; sets cpLen = 1 or 2).
  let cpLen = 1;
  const readCodePoint = (pos) => {
    if (pos >= len) {
      cpLen = 1;
      return EOF;
    }
    const c = input.charCodeAt(pos);
    if (c >= 0xd800 && c <= 0xdbff && pos + 1 < len) {
      const low = input.charCodeAt(pos + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        cpLen = 2;
        return 0x10000 + ((c - 0xd800) << 10) + (low - 0xdc00);
      }
    }
    cpLen = 1;
    return c;
  };

  while (pointer <= len) {
    const c = readCodePoint(pointer);
    const step = cpLen;

    switch (state) {
      case 'scheme start': {
        if (isAsciiAlpha(c)) {
          buffer += String.fromCharCode(c | 0x20);
          state = 'scheme';
        } else if (!stateOverride) {
          state = 'no scheme';
          pointer -= step;
        } else {
          return null;
        }
        break;
      }

      case 'scheme': {
        if (isAsciiAlnum(c) || c === 0x2b || c === 0x2d || c === 0x2e) {
          buffer += String.fromCharCode(isAsciiAlpha(c) ? c | 0x20 : c);
        } else if (c === 0x3a) {
          if (stateOverride) {
            if (isSpecial(url.scheme) !== isSpecial(buffer)) return url;
            if ((includesCredentials(url) || url.port !== null) && buffer === 'file') return url;
            if (url.scheme === 'file' && url.host === '') return url;
          }
          url.scheme = buffer;
          if (stateOverride) {
            if (url.port === SPECIAL_PORTS[url.scheme]) url.port = null;
            return url;
          }
          buffer = '';
          if (url.scheme === 'file') {
            state = 'file';
          } else if (isSpecial(url.scheme) && base !== null && base.scheme === url.scheme) {
            state = 'special relative or authority';
          } else if (isSpecial(url.scheme)) {
            state = 'special authority slashes';
          } else if (pointer + 1 < len && input.charCodeAt(pointer + 1) === 0x2f) {
            state = 'path or authority';
            pointer++;
          } else {
            url.opaquePath = true;
            url.path = '';
            state = 'opaque path';
          }
        } else if (!stateOverride) {
          buffer = '';
          state = 'no scheme';
          pointer = -1;
          // Loop will increment by step (1) -> 0
          pointer += 1 - step;
        } else {
          return null;
        }
        break;
      }

      case 'no scheme': {
        if (base === null || (base.opaquePath && c !== 0x23)) {
          return null;
        } else if (base.opaquePath && c === 0x23) {
          url.scheme = base.scheme;
          url.path = base.path;
          url.opaquePath = true;
          url.query = base.query;
          url.fragment = '';
          state = 'fragment';
        } else if (base.scheme !== 'file') {
          state = 'relative';
          pointer -= step;
        } else {
          state = 'file';
          pointer -= step;
        }
        break;
      }

      case 'special relative or authority': {
        if (c === 0x2f && pointer + 1 < len && input.charCodeAt(pointer + 1) === 0x2f) {
          state = 'special authority ignore slashes';
          pointer++;
        } else {
          state = 'relative';
          pointer -= step;
        }
        break;
      }

      case 'path or authority': {
        if (c === 0x2f) {
          state = 'authority';
        } else {
          state = 'path';
          pointer -= step;
        }
        break;
      }

      case 'relative': {
        url.scheme = base.scheme;
        if (c === 0x2f) {
          state = 'relative slash';
        } else if (isSpecial(url.scheme) && c === 0x5c) {
          state = 'relative slash';
        } else {
          url.username = base.username;
          url.password = base.password;
          url.host = base.host;
          url.port = base.port;
          url.path = base.path.slice();
          url.opaquePath = false;
          url.query = base.query;
          if (c === 0x3f) {
            url.query = '';
            state = 'query';
          } else if (c === 0x23) {
            url.fragment = '';
            state = 'fragment';
          } else if (c !== EOF) {
            url.query = null;
            shortenPath(url);
            state = 'path';
            pointer -= step;
          }
        }
        break;
      }

      case 'relative slash': {
        if (isSpecial(url.scheme) && (c === 0x2f || c === 0x5c)) {
          state = 'special authority ignore slashes';
        } else if (c === 0x2f) {
          state = 'authority';
        } else {
          url.username = base.username;
          url.password = base.password;
          url.host = base.host;
          url.port = base.port;
          state = 'path';
          pointer -= step;
        }
        break;
      }

      case 'special authority slashes': {
        if (c === 0x2f && pointer + 1 < len && input.charCodeAt(pointer + 1) === 0x2f) {
          state = 'special authority ignore slashes';
          pointer++;
        } else {
          state = 'special authority ignore slashes';
          pointer -= step;
        }
        break;
      }

      case 'special authority ignore slashes': {
        if (c !== 0x2f && c !== 0x5c) {
          state = 'authority';
          pointer -= step;
        }
        break;
      }

      case 'authority': {
        if (c === 0x40) {
          if (atSignSeen) buffer = '%40' + buffer;
          atSignSeen = true;
          for (let bi = 0; bi < buffer.length; bi++) {
            let bcp = buffer.charCodeAt(bi);
            if (bcp >= 0xd800 && bcp <= 0xdbff && bi + 1 < buffer.length) {
              const low = buffer.charCodeAt(bi + 1);
              if (low >= 0xdc00 && low <= 0xdfff) {
                bcp = 0x10000 + ((bcp - 0xd800) << 10) + (low - 0xdc00);
                bi++;
              }
            }
            if (bcp === 0x3a && !passwordTokenSeen) {
              passwordTokenSeen = true;
              continue;
            }
            const enc = utf8PercentEncodeCodePoint(bcp, isUserinfoEncode);
            if (passwordTokenSeen) url.password += enc;
            else url.username += enc;
          }
          buffer = '';
        } else if (c === EOF || c === 0x2f || c === 0x3f || c === 0x23 || (isSpecial(url.scheme) && c === 0x5c)) {
          if (atSignSeen && buffer === '') return null;
          pointer -= buffer.length + step;
          buffer = '';
          state = 'host';
        } else {
          buffer += input.slice(pointer, pointer + step);
        }
        break;
      }

      case 'host':
      case 'hostname': {
        if (stateOverride && url.scheme === 'file') {
          pointer -= step;
          state = 'file host';
        } else if (c === 0x3a && !insideBrackets) {
          if (buffer === '') return null;
          if (stateOverride === 'hostname') return url;
          const host = parseHost(buffer, !isSpecial(url.scheme));
          if (host === null) return null;
          url.host = host;
          buffer = '';
          state = 'port';
        } else if (c === EOF || c === 0x2f || c === 0x3f || c === 0x23 || (isSpecial(url.scheme) && c === 0x5c)) {
          pointer -= step;
          if (isSpecial(url.scheme) && buffer === '') return null;
          if (stateOverride && buffer === '' && (includesCredentials(url) || url.port !== null)) return url;
          const host = parseHost(buffer, !isSpecial(url.scheme));
          if (host === null) return null;
          url.host = host;
          buffer = '';
          state = 'path start';
          if (stateOverride) return url;
        } else {
          if (c === 0x5b) insideBrackets = true;
          else if (c === 0x5d) insideBrackets = false;
          buffer += input.slice(pointer, pointer + step);
        }
        break;
      }

      case 'port': {
        if (isAsciiDigit(c)) {
          buffer += String.fromCharCode(c);
        } else if (
          c === EOF ||
          c === 0x2f ||
          c === 0x3f ||
          c === 0x23 ||
          (isSpecial(url.scheme) && c === 0x5c) ||
          stateOverride
        ) {
          if (buffer !== '') {
            const port = parseInt(buffer, 10);
            if (port > 65535) return null;
            url.port = port === SPECIAL_PORTS[url.scheme] ? null : port;
            buffer = '';
            if (stateOverride) return url;
          }
          if (stateOverride) return null;
          state = 'path start';
          pointer -= step;
        } else {
          return null;
        }
        break;
      }

      case 'file': {
        url.scheme = 'file';
        url.host = '';
        if (c === 0x2f || c === 0x5c) {
          state = 'file slash';
        } else if (base !== null && base.scheme === 'file') {
          url.host = base.host;
          url.path = base.path.slice();
          url.query = base.query;
          if (c === 0x3f) {
            url.query = '';
            state = 'query';
          } else if (c === 0x23) {
            url.fragment = '';
            state = 'fragment';
          } else if (c !== EOF) {
            url.query = null;
            if (!startsWithWindowsDriveLetter(input, pointer)) {
              shortenPath(url);
            } else {
              url.path = [];
            }
            state = 'path';
            pointer -= step;
          }
        } else {
          state = 'path';
          pointer -= step;
        }
        break;
      }

      case 'file slash': {
        if (c === 0x2f || c === 0x5c) {
          state = 'file host';
        } else {
          if (base !== null && base.scheme === 'file') {
            url.host = base.host;
            if (
              !startsWithWindowsDriveLetter(input, pointer) &&
              base.path.length > 0 &&
              isNormalizedWindowsDriveLetter(base.path[0])
            ) {
              url.path.push(base.path[0]);
            }
          }
          state = 'path';
          pointer -= step;
        }
        break;
      }

      case 'file host': {
        if (c === EOF || c === 0x2f || c === 0x5c || c === 0x3f || c === 0x23) {
          pointer -= step;
          if (!stateOverride && isWindowsDriveLetter(buffer)) {
            state = 'path';
          } else if (buffer === '') {
            url.host = '';
            if (stateOverride) return url;
            state = 'path start';
          } else {
            let host = parseHost(buffer, false);
            if (host === null) return null;
            if (host === 'localhost') host = '';
            url.host = host;
            if (stateOverride) return url;
            buffer = '';
            state = 'path start';
          }
        } else {
          buffer += input.slice(pointer, pointer + step);
        }
        break;
      }

      case 'path start': {
        if (isSpecial(url.scheme)) {
          state = 'path';
          if (c !== 0x2f && c !== 0x5c) pointer -= step;
        } else if (!stateOverride && c === 0x3f) {
          url.query = '';
          state = 'query';
        } else if (!stateOverride && c === 0x23) {
          url.fragment = '';
          state = 'fragment';
        } else if (c !== EOF) {
          state = 'path';
          if (c !== 0x2f) pointer -= step;
        } else if (stateOverride && url.host === null) {
          url.path.push('');
        }
        break;
      }

      case 'path': {
        if (
          c === EOF ||
          c === 0x2f ||
          (isSpecial(url.scheme) && c === 0x5c) ||
          (!stateOverride && (c === 0x3f || c === 0x23))
        ) {
          if (isDoubleDotSegment(buffer)) {
            shortenPath(url);
            if (c !== 0x2f && !(isSpecial(url.scheme) && c === 0x5c)) {
              url.path.push('');
            }
          } else if (isSingleDotSegment(buffer) && c !== 0x2f && !(isSpecial(url.scheme) && c === 0x5c)) {
            url.path.push('');
          } else if (!isSingleDotSegment(buffer)) {
            if (url.scheme === 'file' && url.path.length === 0 && isWindowsDriveLetter(buffer)) {
              buffer = buffer[0] + ':';
            }
            url.path.push(buffer);
          }
          buffer = '';
          if (c === 0x3f) {
            url.query = '';
            state = 'query';
          } else if (c === 0x23) {
            url.fragment = '';
            state = 'fragment';
          }
        } else {
          buffer += utf8PercentEncodeCodePoint(c, isPathEncode);
        }
        break;
      }

      case 'opaque path': {
        if (c === 0x3f) {
          url.query = '';
          state = 'query';
        } else if (c === 0x23) {
          url.fragment = '';
          state = 'fragment';
        } else if (c === 0x20) {
          const next = pointer + 1 < len ? input.charCodeAt(pointer + 1) : EOF;
          url.path += next === 0x3f || next === 0x23 ? '%20' : ' ';
        } else if (c !== EOF) {
          url.path += utf8PercentEncodeCodePoint(c, isC0ControlEncode);
        }
        break;
      }

      case 'query': {
        if (!stateOverride && c === 0x23) {
          url.fragment = '';
          state = 'fragment';
        } else if (c !== EOF) {
          url.query += utf8PercentEncodeCodePoint(c, isSpecial(url.scheme) ? isSpecialQueryEncode : isQueryEncode);
        }
        break;
      }

      case 'fragment': {
        if (c !== EOF) {
          url.fragment += utf8PercentEncodeCodePoint(c, isFragmentEncode);
        }
        break;
      }
    }

    pointer += step;
  }

  return url;
}

// ------------------------------------------------------------------ WHATWG URL Serializer (§4.5) & Origin (§4.6)

function serializePath(url) {
  if (url.opaquePath) return url.path;
  if (url.path.length === 0) return '';
  return '/' + url.path.join('/');
}

function serializeURL(url) {
  let out = url.scheme + ':';
  if (url.host !== null) {
    out += '//';
    if (includesCredentials(url)) {
      out += url.username;
      if (url.password !== '') out += ':' + url.password;
      out += '@';
    }
    out += url.host;
    if (url.port !== null) out += ':' + url.port;
  }
  if (url.host === null && !url.opaquePath && url.path.length > 1 && url.path[0] === '') {
    out += '/.';
  }
  out += serializePath(url);
  if (url.query !== null) out += '?' + url.query;
  if (url.fragment !== null) out += '#' + url.fragment;
  return out;
}

function serializeOrigin(url) {
  if (url.scheme === 'blob') {
    const inner = basicURLParse(serializePath(url));
    if (inner !== null && (inner.scheme === 'http' || inner.scheme === 'https')) {
      return serializeOrigin(inner);
    }
    return 'null';
  }
  if (url.scheme in ORIGIN_SPECIAL) {
    return url.scheme + '://' + url.host + (url.port !== null ? ':' + url.port : '');
  }
  return 'null';
}

// ------------------------------------------------------------------ Helpers

function invalidUrlError(input, base, hasBase) {
  const msg = hasBase ? `Invalid URL: '${input}' with base '${base}'` : `Invalid URL: '${input}'`;
  const err = new TypeError(msg);
  err.code = 'ERR_INVALID_URL';
  err.input = input;
  if (hasBase) err.base = base;
  return err;
}

function makeWebIDLPrototype(ctor, tag) {
  Object.defineProperty(ctor, 'name', {
    value: tag,
    writable: false,
    enumerable: false,
    configurable: true,
  });
  const proto = ctor.prototype;
  for (const key of Object.getOwnPropertyNames(proto)) {
    if (key === 'constructor') continue;
    const desc = Object.getOwnPropertyDescriptor(proto, key);
    if (desc && !desc.enumerable) {
      desc.enumerable = true;
      Object.defineProperty(proto, key, desc);
    }
  }
  Object.defineProperty(proto, Symbol.toStringTag, {
    value: tag,
    writable: false,
    enumerable: false,
    configurable: true,
  });
}

function getUrlState(self) {
  const state = URL_STATE.get(self);
  if (!state) throw new TypeError('Illegal invocation');
  return state;
}

function getParamsState(self) {
  const state = PARAMS_STATE.get(self);
  if (!state) throw new TypeError('Illegal invocation');
  return state;
}

function getParamsIterState(self) {
  const state = PARAMS_ITER_STATE.get(self);
  if (!state) throw new TypeError('Illegal invocation');
  return state;
}

// ------------------------------------------------------------------ BakeURLSearchParams

const NO_UPDATE = () => {};

function initSearchParamsList(init) {
  if (init === undefined || init === null || init === '') return [];

  if ((typeof init === 'object' && init !== null) || typeof init === 'function') {
    const iterMethod = init[Symbol.iterator];
    if (iterMethod !== undefined && iterMethod !== null) {
      if (typeof iterMethod !== 'function') {
        throw new TypeError("Failed to construct 'URLSearchParams': The provided value is not iterable.");
      }
      // Fast path only when Symbol.iterator & entries are unmodified on BakeURLSearchParams.
      const initState = PARAMS_STATE.get(init);
      if (
        initState &&
        iterMethod === BakeURLSearchParams.prototype[Symbol.iterator] &&
        init.entries === BakeURLSearchParams.prototype.entries
      ) {
        return initState.list.map((p) => [p[0], p[1]]);
      }
      const list = [];
      for (const item of { [Symbol.iterator]: () => iterMethod.call(init) }) {
        if (item == null || (typeof item !== 'object' && typeof item !== 'function')) {
          throw new TypeError(
            "Failed to construct 'URLSearchParams': The provided value cannot be converted to a sequence.",
          );
        }
        const itemIter = item[Symbol.iterator];
        if (typeof itemIter !== 'function') {
          throw new TypeError(
            "Failed to construct 'URLSearchParams': The provided value cannot be converted to a sequence.",
          );
        }
        const pair = [];
        for (const el of { [Symbol.iterator]: () => itemIter.call(item) }) pair.push(el);
        if (pair.length !== 2) {
          throw new TypeError(
            "Failed to construct 'URLSearchParams': Sequence initializer must only contain pair elements.",
          );
        }
        list.push([toUSVString(pair[0]), toUSVString(pair[1])]);
      }
      return list;
    }

    // WebIDL record<USVString, USVString>: Reflect.ownKeys order, checking enumerability at each key's turn.
    // Duplicate converted USVString keys (e.g. lone surrogates -> U+FFFD) overwrite in-place per WebIDL §3.2.23.
    const list = [];
    const indexByKey = new Map();
    const keys = Reflect.ownKeys(init);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const desc = Object.getOwnPropertyDescriptor(init, key);
      if (!desc || !desc.enumerable) continue;
      const typedKey = toUSVString(key);
      const typedValue = toUSVString(init[key]);
      const existingIdx = indexByKey.get(typedKey);
      if (existingIdx !== undefined) {
        list[existingIdx][1] = typedValue;
      } else {
        indexByKey.set(typedKey, list.length);
        list.push([typedKey, typedValue]);
      }
    }
    return list;
  }

  let s = toUSVString(init);
  if (s.charCodeAt(0) === 0x3f) s = s.slice(1);
  return parseFormUrlEncoded(s);
}

export class BakeURLSearchParams {
  constructor(init = '') {
    PARAMS_STATE.set(this, {
      list: initSearchParamsList(init),
      update: NO_UPDATE,
    });
  }

  get size() {
    return getParamsState(this).list.length;
  }

  append(name, value) {
    const st = getParamsState(this);
    if (arguments.length < 2) {
      throw new TypeError(
        `Failed to execute 'append' on 'URLSearchParams': 2 arguments required, but only ${arguments.length} present.`,
      );
    }
    st.list.push([toUSVString(name), toUSVString(value)]);
    st.update();
  }

  delete(name, value = undefined) {
    const st = getParamsState(this);
    if (arguments.length < 1) {
      throw new TypeError("Failed to execute 'delete' on 'URLSearchParams': 1 argument required, but only 0 present.");
    }
    const k = toUSVString(name);
    if (value !== undefined) {
      const v = toUSVString(value);
      st.list = st.list.filter((p) => p[0] !== k || p[1] !== v);
    } else {
      st.list = st.list.filter((p) => p[0] !== k);
    }
    st.update();
  }

  get(name) {
    const st = getParamsState(this);
    if (arguments.length < 1) {
      throw new TypeError("Failed to execute 'get' on 'URLSearchParams': 1 argument required, but only 0 present.");
    }
    const k = toUSVString(name);
    const list = st.list;
    for (let i = 0; i < list.length; i++) {
      if (list[i][0] === k) return list[i][1];
    }
    return null;
  }

  getAll(name) {
    const st = getParamsState(this);
    if (arguments.length < 1) {
      throw new TypeError("Failed to execute 'getAll' on 'URLSearchParams': 1 argument required, but only 0 present.");
    }
    const k = toUSVString(name);
    const list = st.list;
    const out = [];
    for (let i = 0; i < list.length; i++) {
      if (list[i][0] === k) out.push(list[i][1]);
    }
    return out;
  }

  has(name, value = undefined) {
    const st = getParamsState(this);
    if (arguments.length < 1) {
      throw new TypeError("Failed to execute 'has' on 'URLSearchParams': 1 argument required, but only 0 present.");
    }
    const k = toUSVString(name);
    const list = st.list;
    if (value !== undefined) {
      const v = toUSVString(value);
      for (let i = 0; i < list.length; i++) {
        if (list[i][0] === k && list[i][1] === v) return true;
      }
      return false;
    }
    for (let i = 0; i < list.length; i++) {
      if (list[i][0] === k) return true;
    }
    return false;
  }

  set(name, value) {
    const st = getParamsState(this);
    if (arguments.length < 2) {
      throw new TypeError(
        `Failed to execute 'set' on 'URLSearchParams': 2 arguments required, but only ${arguments.length} present.`,
      );
    }
    const k = toUSVString(name);
    const v = toUSVString(value);
    const list = st.list;
    let first = -1;
    for (let i = 0; i < list.length; i++) {
      if (list[i][0] === k) {
        first = i;
        break;
      }
    }
    if (first < 0) {
      list.push([k, v]);
    } else {
      list[first][1] = v;
      let write = first + 1;
      for (let read = first + 1; read < list.length; read++) {
        if (list[read][0] !== k) list[write++] = list[read];
      }
      list.length = write;
    }
    st.update();
  }

  sort() {
    const st = getParamsState(this);
    // Stable sort by UTF-16 code units of key (never localeCompare).
    const decorated = st.list.map((pair, idx) => [pair, idx]);
    decorated.sort((a, b) => (a[0][0] < b[0][0] ? -1 : a[0][0] > b[0][0] ? 1 : a[1] - b[1]));
    st.list = decorated.map((x) => x[0]);
    st.update();
  }

  forEach(callback, thisArg = undefined) {
    const st = getParamsState(this);
    if (arguments.length < 1) {
      throw new TypeError("Failed to execute 'forEach' on 'URLSearchParams': 1 argument required, but only 0 present.");
    }
    if (typeof callback !== 'function') {
      throw new TypeError("Failed to execute 'forEach' on 'URLSearchParams': parameter 1 is not of type 'Function'.");
    }
    for (let i = 0; i < st.list.length; i++) {
      const pair = st.list[i];
      callback.call(thisArg, pair[1], pair[0], this);
    }
  }

  entries() {
    return createSearchParamsIterator(getParamsState(this), 'entries');
  }

  keys() {
    return createSearchParamsIterator(getParamsState(this), 'keys');
  }

  values() {
    return createSearchParamsIterator(getParamsState(this), 'values');
  }

  toString() {
    return serializeFormUrlEncoded(getParamsState(this).list);
  }
}

const IteratorPrototype = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));
const SearchParamsIteratorPrototype = Object.create(IteratorPrototype, {
  next: {
    value: function next() {
      const iter = getParamsIterState(this);
      const st = iter.target;
      if (st === null || iter.index >= st.list.length) {
        iter.target = null;
        return { value: undefined, done: true };
      }
      const pair = st.list[iter.index++];
      const value = iter.mode === 'keys' ? pair[0] : iter.mode === 'values' ? pair[1] : [pair[0], pair[1]];
      return { value, done: false };
    },
    writable: true,
    enumerable: true,
    configurable: true,
  },
  [Symbol.toStringTag]: {
    value: 'URLSearchParams Iterator',
    writable: false,
    enumerable: false,
    configurable: true,
  },
});

function createSearchParamsIterator(target, mode) {
  const iter = Object.create(SearchParamsIteratorPrototype);
  PARAMS_ITER_STATE.set(iter, {
    target,
    mode,
    index: 0,
  });
  return iter;
}

makeWebIDLPrototype(BakeURLSearchParams, 'URLSearchParams');
Object.defineProperty(BakeURLSearchParams.prototype, Symbol.iterator, {
  value: BakeURLSearchParams.prototype.entries,
  writable: true,
  enumerable: false,
  configurable: true,
});

// ------------------------------------------------------------------ BakeURL

function syncQueryFromParams(st) {
  if (!st.queryDirty) return;
  const serialized = serializeFormUrlEncoded(PARAMS_STATE.get(st.params).list);
  st.record.query = serialized === '' ? null : serialized;
  st.queryDirty = false;
}

function isPlainBakeURL(value) {
  return (
    URL_STATE.has(value) &&
    Object.getPrototypeOf(value) === BakeURL.prototype &&
    value.toString === BakeURL.prototype.toString &&
    value[Symbol.toPrimitive] === undefined
  );
}

// Coerces WebIDL USVString inputs first (propagating ToString / Symbol errors), then parses.
// Returns { record, urlStr, baseStr, hasBase } with record === null on URL parse failure.
function tryParseUrlInput(url, base, hasBase) {
  let urlStr;
  if (isPlainBakeURL(url)) {
    const uSt = URL_STATE.get(url);
    syncQueryFromParams(uSt);
    urlStr = serializeURL(uSt.record);
  } else {
    urlStr = toUSVString(url);
  }

  let baseRecord = null;
  let baseStr;
  if (hasBase) {
    if (isPlainBakeURL(base)) {
      const bSt = URL_STATE.get(base);
      syncQueryFromParams(bSt);
      baseRecord = bSt.record;
      baseStr = serializeURL(baseRecord);
    } else {
      baseStr = toUSVString(base);
      baseRecord = basicURLParse(baseStr);
      if (baseRecord === null) return { record: null, urlStr, baseStr, hasBase: true };
    }
  }
  const record = basicURLParse(urlStr, baseRecord);
  return { record, urlStr, baseStr, hasBase };
}

function createBoundParams(st) {
  const params = Object.create(BakeURLSearchParams.prototype);
  const q = st.record.query;
  PARAMS_STATE.set(params, {
    list: q === null ? [] : parseFormUrlEncoded(q),
    update: () => {
      st.queryDirty = true;
    },
  });
  return params;
}

export class BakeURL {
  constructor(url, base = undefined) {
    if (arguments.length < 1) {
      throw new TypeError("Failed to construct 'URL': 1 argument required, but only 0 present.");
    }
    const { record, urlStr, baseStr, hasBase } = tryParseUrlInput(url, base, base !== undefined);
    if (record === null) throw invalidUrlError(urlStr, baseStr, hasBase);
    URL_STATE.set(this, {
      record,
      params: null,
      queryDirty: false,
    });
  }

  static canParse(url, base = undefined) {
    if (arguments.length < 1) {
      throw new TypeError("Failed to execute 'canParse' on 'URL': 1 argument required, but only 0 present.");
    }
    return tryParseUrlInput(url, base, base !== undefined).record !== null;
  }

  static parse(url, base = undefined) {
    if (arguments.length < 1) {
      throw new TypeError("Failed to execute 'parse' on 'URL': 1 argument required, but only 0 present.");
    }
    const { record } = tryParseUrlInput(url, base, base !== undefined);
    if (record === null) return null;
    const out = Object.create(BakeURL.prototype);
    URL_STATE.set(out, {
      record,
      params: null,
      queryDirty: false,
    });
    return out;
  }

  get href() {
    const st = getUrlState(this);
    syncQueryFromParams(st);
    return serializeURL(st.record);
  }

  set href(value) {
    const st = getUrlState(this);
    const str = toUSVString(value);
    const next = basicURLParse(str);
    if (next === null) throw invalidUrlError(str, undefined, false);
    st.record = next;
    st.queryDirty = false;
    if (st.params !== null) {
      PARAMS_STATE.get(st.params).list = next.query === null ? [] : parseFormUrlEncoded(next.query);
    }
  }

  get origin() {
    const st = getUrlState(this);
    return serializeOrigin(st.record);
  }

  get protocol() {
    const st = getUrlState(this);
    return st.record.scheme + ':';
  }

  set protocol(value) {
    const st = getUrlState(this);
    basicURLParse(toUSVString(value) + ':', null, st.record, 'scheme start');
  }

  get username() {
    const st = getUrlState(this);
    return st.record.username;
  }

  set username(value) {
    const st = getUrlState(this);
    const str = toUSVString(value);
    if (cannotHaveUsernamePasswordPort(st.record)) return;
    st.record.username = utf8PercentEncodeString(str, isUserinfoEncode);
  }

  get password() {
    const st = getUrlState(this);
    return st.record.password;
  }

  set password(value) {
    const st = getUrlState(this);
    const str = toUSVString(value);
    if (cannotHaveUsernamePasswordPort(st.record)) return;
    st.record.password = utf8PercentEncodeString(str, isUserinfoEncode);
  }

  get host() {
    const st = getUrlState(this);
    const r = st.record;
    if (r.host === null) return '';
    return r.port === null ? r.host : r.host + ':' + r.port;
  }

  set host(value) {
    const st = getUrlState(this);
    const str = toUSVString(value);
    if (st.record.opaquePath) return;
    basicURLParse(str, null, st.record, 'host');
  }

  get hostname() {
    const st = getUrlState(this);
    return st.record.host === null ? '' : st.record.host;
  }

  set hostname(value) {
    const st = getUrlState(this);
    const str = toUSVString(value);
    if (st.record.opaquePath) return;
    basicURLParse(str, null, st.record, 'hostname');
  }

  get port() {
    const st = getUrlState(this);
    return st.record.port === null ? '' : String(st.record.port);
  }

  set port(value) {
    const st = getUrlState(this);
    const str = toUSVString(value);
    if (cannotHaveUsernamePasswordPort(st.record)) return;
    if (str === '') {
      st.record.port = null;
      return;
    }
    basicURLParse(str, null, st.record, 'port');
  }

  get pathname() {
    const st = getUrlState(this);
    return serializePath(st.record);
  }

  set pathname(value) {
    const st = getUrlState(this);
    const str = toUSVString(value);
    if (st.record.opaquePath) return;
    st.record.path = [];
    basicURLParse(str, null, st.record, 'path start');
  }

  get search() {
    const st = getUrlState(this);
    syncQueryFromParams(st);
    const q = st.record.query;
    return q === null || q === '' ? '' : '?' + q;
  }

  set search(value) {
    const st = getUrlState(this);
    const str = toUSVString(value);
    st.queryDirty = false;
    if (str === '') {
      st.record.query = null;
      if (st.params !== null) PARAMS_STATE.get(st.params).list = [];
      return;
    }
    const input = str.charCodeAt(0) === 0x3f ? str.slice(1) : str;
    st.record.query = '';
    basicURLParse(input, null, st.record, 'query');
    if (st.params !== null) {
      PARAMS_STATE.get(st.params).list = parseFormUrlEncoded(st.record.query);
    }
  }

  get searchParams() {
    const st = getUrlState(this);
    if (st.params === null) st.params = createBoundParams(st);
    return st.params;
  }

  get hash() {
    const st = getUrlState(this);
    const f = st.record.fragment;
    return f === null || f === '' ? '' : '#' + f;
  }

  set hash(value) {
    const st = getUrlState(this);
    const str = toUSVString(value);
    if (str === '') {
      st.record.fragment = null;
      return;
    }
    const input = str.charCodeAt(0) === 0x23 ? str.slice(1) : str;
    st.record.fragment = '';
    basicURLParse(input, null, st.record, 'fragment');
  }

  toString() {
    const st = getUrlState(this);
    syncQueryFromParams(st);
    return serializeURL(st.record);
  }

  toJSON() {
    const st = getUrlState(this);
    syncQueryFromParams(st);
    return serializeURL(st.record);
  }
}

makeWebIDLPrototype(BakeURL, 'URL');

// ------------------------------------------------------------------ Installer

export function installWebUrl(g, { force = false } = {}) {
  if (force || typeof g.URL === 'undefined') {
    Object.defineProperty(g, 'URL', {
      value: BakeURL,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  }
  if (force || typeof g.URLSearchParams === 'undefined') {
    Object.defineProperty(g, 'URLSearchParams', {
      value: BakeURLSearchParams,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  }
  return { URL: g.URL, URLSearchParams: g.URLSearchParams };
}
