#ifndef BAKE_JSI_CORE_H
#define BAKE_JSI_CORE_H

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace bake::jsi_core {

// Monotonic request ID generator for module, view command, and fetch host calls.
class RequestIdSequence {
public:
  explicit RequestIdSequence(uint32_t start = 1) : next_(start) {}
  RequestIdSequence(const RequestIdSequence &) = delete;
  RequestIdSequence &operator=(const RequestIdSequence &) = delete;

  uint32_t next();

private:
  std::atomic<uint32_t> next_;
};

// Shared monotonic sequence used across runtime reloads so late mobile host
// completions from an earlier runtime cannot collide with a replacement runtime.
RequestIdSequence &sharedRequestIdSequence();

// The host ABI transports errors as "E_CODE: message". Sync callers also rely on
// the prefix in .message, while promise rejections historically omit it.
enum class ErrorSource : uint8_t { SyncModule, AsyncModule, ViewCommand };

struct ParsedHostError {
  std::string message;
  bool has_code = false;
  std::string code;
};

ParsedHostError parseHostError(const std::string &msg, ErrorSource source);

// Validate a relative lazy chunk identifier (e.g. "chunks/foo.hbc").
bool isValidChunkId(const std::string &id);

// Timer & requestAnimationFrame pure helpers.
inline constexpr double kMaxHostTimerDelayMs = 2147483647.0;

double normalizeHostTimerDelayMs(double raw);
std::optional<uint32_t> parseTimerHandleId(double raw);
uint32_t allocateNonZeroHandleId(uint32_t &counter);

// Binary U32LE form-urlencoded wire codec shared with Rust url_ffi.
void appendU32LE(std::vector<uint8_t> &buf, uint32_t v);
uint32_t readU32LE(const uint8_t *p);
std::vector<uint8_t> packFormPairs(const std::vector<std::pair<std::string, std::string>> &pairs);
std::vector<std::pair<std::string, std::string>> unpackFormPairs(const uint8_t *data, size_t len);

// Parsed CSS `font` shorthand (size in px, weight, italic flag, raw family list).
struct ParsedCssFont {
  float size_px = 16.0f;
  uint16_t weight = 400;
  bool italic = false;
  std::string families;
};

bool parseCssFontShorthand(const std::string &font, ParsedCssFont *out);

// W3C Web Crypto pure helpers.
bool isIntegerTypedArrayTag(const std::string &tag);
std::string formatUuidV4(const uint8_t random_bytes[16]);

} // namespace bake::jsi_core

#endif // BAKE_JSI_CORE_H
