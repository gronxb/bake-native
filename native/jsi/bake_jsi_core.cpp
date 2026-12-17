#include "bake_jsi_core.h"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <limits>

namespace bake::jsi_core {

uint32_t RequestIdSequence::next() {
  return next_.fetch_add(1, std::memory_order_relaxed);
}

RequestIdSequence &sharedRequestIdSequence() {
  static RequestIdSequence seq(1);
  return seq;
}

ParsedHostError parseHostError(const std::string &msg, ErrorSource source) {
  const auto sep = msg.find(": ");
  const bool coded = msg.rfind("E_", 0) == 0 && sep != std::string::npos && sep > 2 &&
      msg.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789") == sep;

  ParsedHostError out;
  out.message = (coded && source != ErrorSource::SyncModule) ? msg.substr(sep + 2) : msg;
  if (coded || source != ErrorSource::ViewCommand) {
    out.has_code = true;
    out.code = coded ? msg.substr(0, sep) : "E_NATIVE";
  }
  return out;
}

bool isValidChunkId(const std::string &id) {
  if (id.empty() || id.size() > 256) return false;
  if (id[0] == '/' || id.back() == '/') return false;
  size_t seg_start = 0;
  for (size_t i = 0; i <= id.size(); ++i) {
    if (i == id.size() || id[i] == '/') {
      size_t seg_len = i - seg_start;
      if (seg_len == 0) return false;
      if ((seg_len == 1 && id[seg_start] == '.') ||
          (seg_len == 2 && id[seg_start] == '.' && id[seg_start + 1] == '.')) {
        return false;
      }
      seg_start = i + 1;
    } else {
      unsigned char ch = static_cast<unsigned char>(id[i]);
      bool ok = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') ||
                (ch >= '0' && ch <= '9') || ch == '.' || ch == '_' || ch == '-';
      if (!ok) return false;
    }
  }
  return true;
}

double normalizeHostTimerDelayMs(double raw) {
  return (std::isfinite(raw) && raw > 0.0 && raw <= kMaxHostTimerDelayMs) ? raw : 0.0;
}

std::optional<uint32_t> parseTimerHandleId(double raw) {
  if (std::isfinite(raw) && raw > 0.0 &&
      raw <= static_cast<double>(std::numeric_limits<uint32_t>::max()) &&
      std::floor(raw) == raw) {
    return static_cast<uint32_t>(raw);
  }
  return std::nullopt;
}

uint32_t allocateNonZeroHandleId(uint32_t &counter) {
  if (counter == 0) ++counter;
  uint32_t id = counter++;
  if (counter == 0) ++counter;
  return id;
}

void appendU32LE(std::vector<uint8_t> &buf, uint32_t v) {
  buf.push_back(static_cast<uint8_t>(v & 0xff));
  buf.push_back(static_cast<uint8_t>((v >> 8) & 0xff));
  buf.push_back(static_cast<uint8_t>((v >> 16) & 0xff));
  buf.push_back(static_cast<uint8_t>((v >> 24) & 0xff));
}

uint32_t readU32LE(const uint8_t *p) {
  return static_cast<uint32_t>(p[0]) |
         (static_cast<uint32_t>(p[1]) << 8) |
         (static_cast<uint32_t>(p[2]) << 16) |
         (static_cast<uint32_t>(p[3]) << 24);
}

std::vector<uint8_t> packFormPairs(const std::vector<std::pair<std::string, std::string>> &pairs) {
  std::vector<uint8_t> packed;
  packed.reserve(4 + pairs.size() * 24);
  appendU32LE(packed, static_cast<uint32_t>(pairs.size()));
  for (const auto &kv : pairs) {
    appendU32LE(packed, static_cast<uint32_t>(kv.first.size()));
    packed.insert(packed.end(), kv.first.begin(), kv.first.end());
    appendU32LE(packed, static_cast<uint32_t>(kv.second.size()));
    packed.insert(packed.end(), kv.second.begin(), kv.second.end());
  }
  return packed;
}

std::vector<std::pair<std::string, std::string>> unpackFormPairs(const uint8_t *data, size_t len) {
  std::vector<std::pair<std::string, std::string>> out;
  if (!data || len < 4) return out;
  uint32_t pair_count = readU32LE(data);
  size_t off = 4;
  out.reserve(std::min<size_t>(pair_count, (len - 4) / 8));
  for (uint32_t i = 0; i < pair_count && off + 4 <= len; ++i) {
    uint32_t klen = readU32LE(data + off);
    off += 4;
    if (klen > len - off || (len - off - klen) < 4) break;
    std::string key(reinterpret_cast<const char *>(data + off), klen);
    off += klen;
    uint32_t vlen = readU32LE(data + off);
    off += 4;
    if (vlen > len - off) break;
    std::string val(reinterpret_cast<const char *>(data + off), vlen);
    off += vlen;
    out.emplace_back(std::move(key), std::move(val));
  }
  return out;
}

bool parseCssFontShorthand(const std::string &font, ParsedCssFont *out) {
  if (!out) return false;
  size_t a = 0;
  size_t b = font.size();
  while (a < b && std::isspace(static_cast<unsigned char>(font[a]))) ++a;
  while (b > a && std::isspace(static_cast<unsigned char>(font[b - 1]))) --b;
  if (a >= b) return false;
  std::string t = font.substr(a, b - a);
  if (t.find(';') != std::string::npos || t.find('{') != std::string::npos ||
      t.find('}') != std::string::npos) {
    return false;
  }
  std::string lower = t;
  for (char &ch : lower) {
    ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
  }
  if (lower.find("var(") != std::string::npos) return false;
  if (lower == "inherit" || lower == "initial" || lower == "unset" || lower == "revert" ||
      lower == "revert-layer") {
    return false;
  }

  size_t i = 0;
  const size_t n = t.size();
  uint16_t weight = 400;
  float size_px = 16.0f;
  bool found_size = false;
  bool italic = false;

  auto nextToken = [&](std::string &tok) -> bool {
    while (i < n && std::isspace(static_cast<unsigned char>(t[i]))) ++i;
    if (i >= n) return false;
    size_t start = i;
    while (i < n && !std::isspace(static_cast<unsigned char>(t[i]))) ++i;
    tok = t.substr(start, i - start);
    return true;
  };

  auto parseLengthPx = [](const std::string &s, float *out_px) -> bool {
    if (s.empty()) return false;
    char *end = nullptr;
    double val = std::strtod(s.c_str(), &end);
    if (end == s.c_str() || !std::isfinite(val) || val < 0.0) return false;
    std::string unit(end);
    for (char &ch : unit) {
      ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    }
    if (unit == "px") {
      *out_px = static_cast<float>(val);
      return true;
    }
    if (unit == "pt") {
      *out_px = static_cast<float>(val * (4.0 / 3.0));
      return true;
    }
    if (unit == "rem" || unit == "em") {
      *out_px = static_cast<float>(val * 16.0);
      return true;
    }
    if (unit == "%") {
      *out_px = static_cast<float>(val * 0.16);
      return true;
    }
    return false;
  };

  std::string tok;
  while (nextToken(tok)) {
    std::string ltok = tok;
    for (char &ch : ltok) {
      ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    }

    size_t slash = ltok.find('/');
    std::string size_part = (slash == std::string::npos) ? ltok : ltok.substr(0, slash);
    float parsed_px = 0.0f;
    if (parseLengthPx(size_part, &parsed_px)) {
      size_px = parsed_px;
      found_size = true;
      break;
    }
    if (ltok == "italic" || ltok == "oblique") {
      italic = true;
      continue;
    }
    if (ltok == "normal" || ltok == "small-caps") {
      continue;
    }
    if (ltok == "bold" || ltok == "bolder") {
      weight = 700;
      continue;
    }
    if (ltok == "lighter") {
      weight = 300;
      continue;
    }
    char *end = nullptr;
    long w = std::strtol(ltok.c_str(), &end, 10);
    if (end != ltok.c_str() && *end == '\0' && w >= 1 && w <= 1000) {
      weight = static_cast<uint16_t>(w);
      continue;
    }
    return false;
  }

  if (!found_size) return false;
  while (i < n && std::isspace(static_cast<unsigned char>(t[i]))) ++i;
  // `15px / 20px Inter`: the line height written apart from the size.
  if (i < n && t[i] == '/') {
    ++i;
    std::string line_height;
    if (!nextToken(line_height)) return false;
    while (i < n && std::isspace(static_cast<unsigned char>(t[i]))) ++i;
  }
  if (i >= n) return false;

  out->size_px = size_px > 0.0f ? size_px : 16.0f;
  out->weight = weight;
  out->italic = italic;
  out->families = t.substr(i);
  return true;
}

bool isIntegerTypedArrayTag(const std::string &tag) {
  static constexpr const char *kIntegerArrays[] = {
      "Int8Array",
      "Uint8Array",
      "Uint8ClampedArray",
      "Int16Array",
      "Uint16Array",
      "Int32Array",
      "Uint32Array",
      "BigInt64Array",
      "BigUint64Array",
  };
  for (const char *candidate : kIntegerArrays) {
    if (tag == candidate) return true;
  }
  return false;
}

std::string formatUuidV4(const uint8_t random_bytes[16]) {
  uint8_t b[16];
  std::memcpy(b, random_bytes, 16);
  b[6] = static_cast<uint8_t>((b[6] & 0x0f) | 0x40);
  b[8] = static_cast<uint8_t>((b[8] & 0x3f) | 0x80);
  char out[37];
  std::snprintf(
      out,
      sizeof(out),
      "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
      b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
      b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]);
  return std::string(out, 36);
}

} // namespace bake::jsi_core
