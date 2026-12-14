// Pure-Node zero-dependency .tar.gz reader with tar-slip protection.
import { isAbsolute, normalize, posix } from 'node:path';
import { gunzipSync } from 'node:zlib';

const BLOCK_SIZE = 512;

function readNullTerminatedUtf8(buf, start, length) {
  let end = start + length;
  for (let i = start; i < end; i++) {
    if (buf[i] === 0) {
      end = i;
      break;
    }
  }
  return buf.subarray(start, end).toString('utf8');
}

function parseOctalOrBase256(buf, start, length) {
  if ((buf[start] & 0x80) !== 0) {
    let val = BigInt(buf[start] & 0x7f);
    for (let i = 1; i < length; i++) {
      val = (val << 8n) | BigInt(buf[start + i]);
    }
    return Number(val);
  }
  const text = readNullTerminatedUtf8(buf, start, length).trim();
  if (!text) return 0;
  const parsed = Number.parseInt(text, 8);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function parsePaxRecords(data) {
  const out = {};
  let offset = 0;
  while (offset < data.length) {
    const spaceIdx = data.indexOf(0x20, offset);
    if (spaceIdx <= offset) break;
    const len = Number.parseInt(data.subarray(offset, spaceIdx).toString('ascii'), 10);
    if (!Number.isFinite(len) || len <= 0 || offset + len > data.length) break;
    const record = data.subarray(spaceIdx + 1, offset + len - 1).toString('utf8');
    const eq = record.indexOf('=');
    if (eq > 0) {
      out[record.slice(0, eq)] = record.slice(eq + 1);
    }
    offset += len;
  }
  return out;
}

/** Reject absolute paths, drive letters, null bytes, trailing slashes, and parent directory traversal. */
export function sanitizeArchiveEntryPath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string' || rawPath.includes('\0')) return null;
  const unified = rawPath.replaceAll('\\', '/').replace(/^\.\//, '');
  if (
    !unified ||
    unified.startsWith('/') ||
    unified.endsWith('/') ||
    /^[a-zA-Z]:/.test(unified) ||
    isAbsolute(unified)
  ) {
    return null;
  }
  const norm = posix.normalize(unified);
  if (
    !norm ||
    norm === '.' ||
    norm === '..' ||
    norm.endsWith('/') ||
    norm.startsWith('../') ||
    norm.includes('/../') ||
    norm.startsWith('/')
  ) {
    return null;
  }
  // Double-check against platform normalize as well.
  const plat = normalize(norm);
  if (plat === '..' || plat.startsWith('..') || isAbsolute(plat)) return null;
  return norm;
}

/**
 * Parse regular file entries from an uncompressed POSIX ustar / PAX / GNU tar buffer.
 * Yields `{ path, data }` for regular files only (directories, symlinks, hardlinks are skipped).
 */
export function* parseTar(tarBuffer) {
  const buf = Buffer.isBuffer(tarBuffer) ? tarBuffer : Buffer.from(tarBuffer);
  let offset = 0;
  let nextLongName = null;
  let nextPax = null;

  while (offset + BLOCK_SIZE <= buf.length) {
    const header = buf.subarray(offset, offset + BLOCK_SIZE);
    let allZero = true;
    for (let i = 0; i < BLOCK_SIZE; i++) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const rawName = readNullTerminatedUtf8(header, 0, 100);
    const rawPrefix = readNullTerminatedUtf8(header, 345, 155);
    let name = rawPrefix ? `${rawPrefix}/${rawName}` : rawName;
    const typeFlag = header[156];
    let size = parseOctalOrBase256(header, 124, 12);
    const isMeta = typeFlag === 76 || typeFlag === 120 || typeFlag === 103;

    // Apply PAX / GNU LongName overrides BEFORE reading entry payload so PAX `size` aligns stream offsets.
    if (!isMeta) {
      if (nextPax?.path) name = nextPax.path;
      else if (nextLongName) name = nextLongName;
      if (nextPax?.size !== undefined) {
        const paxSize = Number.parseInt(nextPax.size, 10);
        if (Number.isFinite(paxSize) && paxSize >= 0) size = paxSize;
      }
      nextLongName = null;
      nextPax = null;
    }

    offset += BLOCK_SIZE;
    const dataStart = offset;
    const dataEnd = dataStart + size;
    if (dataEnd > buf.length) {
      throw new Error(`Truncated tar entry "${name}" (expected ${size} bytes)`);
    }
    const data = buf.subarray(dataStart, dataEnd);
    const padded = Math.ceil(size / BLOCK_SIZE) * BLOCK_SIZE;
    offset += padded;

    // GNU LongName ('L' = 76)
    if (typeFlag === 76) {
      nextLongName = readNullTerminatedUtf8(data, 0, data.length);
      continue;
    }
    // PAX extended header ('x' = 120)
    if (typeFlag === 120) {
      nextPax = parsePaxRecords(data);
      continue;
    }
    // PAX global header ('g' = 103) — ignore
    if (typeFlag === 103) {
      continue;
    }

    // Regular file: '0' (48) or NUL (0)
    if (typeFlag !== 48 && typeFlag !== 0) continue;

    yield { path: name, data: Buffer.from(data) };
  }
}

const DEFAULT_MAX_UNCOMPRESSED_BYTES = 256 * 1024 * 1024;
const DEFAULT_MAX_ENTRIES = 10_000;

/**
 * Decompress a `.tar.gz` buffer and return filtered, tar-slip-safe file entries `{ relPath, data }`.
 */
export function extractTarGzEntries(gzipBuffer, options = {}) {
  const {
    stripPrefix = '',
    excludedPrefixes = [],
    maxBytes = DEFAULT_MAX_UNCOMPRESSED_BYTES,
    maxEntries = DEFAULT_MAX_ENTRIES,
  } = options;
  const tarBuf = gunzipSync(gzipBuffer, { maxOutputLength: maxBytes });
  const out = [];

  for (const entry of parseTar(tarBuf)) {
    const safePath = sanitizeArchiveEntryPath(entry.path);
    if (!safePath) continue;
    if (stripPrefix && !safePath.startsWith(stripPrefix)) continue;
    const relPath = stripPrefix ? safePath.slice(stripPrefix.length) : safePath;
    const cleanRel = sanitizeArchiveEntryPath(relPath);
    if (!cleanRel) continue;
    if (excludedPrefixes.some((prefix) => cleanRel === prefix || cleanRel.startsWith(prefix))) {
      continue;
    }
    if (out.length >= maxEntries) {
      throw new Error(`Archive exceeds maximum entry limit (${maxEntries})`);
    }
    out.push({ relPath: cleanRel, data: entry.data });
  }
  return out;
}
