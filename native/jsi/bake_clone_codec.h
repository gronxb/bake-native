#ifndef BAKE_CLONE_CODEC_H
#define BAKE_CLONE_CODEC_H

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace bake::clone_codec {

// Conservative depth & node limits keep worker 512 KiB stacks safe and prevent OOM bombs.
inline constexpr int kMaxCloneDepth = 128;
inline constexpr size_t kMaxCloneNodes = 500000;

inline constexpr uint8_t kCodeInt8 = 0;
inline constexpr uint8_t kCodeUint8 = 1;
inline constexpr uint8_t kCodeUint8Clamped = 2;
inline constexpr uint8_t kCodeInt16 = 3;
inline constexpr uint8_t kCodeUint16 = 4;
inline constexpr uint8_t kCodeInt32 = 5;
inline constexpr uint8_t kCodeUint32 = 6;
inline constexpr uint8_t kCodeFloat16 = 7;
inline constexpr uint8_t kCodeFloat32 = 8;
inline constexpr uint8_t kCodeFloat64 = 9;
inline constexpr uint8_t kCodeBigInt64 = 10;
inline constexpr uint8_t kCodeBigUint64 = 11;
inline constexpr uint8_t kCodeDataView = 12;

enum class CloneLimitStatus : uint8_t {
  Ok = 0,
  MaxDepthExceeded,
  MaxNodesExceeded,
};

struct CloneBudget {
  int max_depth = kMaxCloneDepth;
  size_t max_nodes = kMaxCloneNodes;

  CloneLimitStatus checkDepth(int depth) const;
  CloneLimitStatus checkNodeAllocation(size_t current_node_count) const;
};

/// Maps unique runtime object IDs to serialized node indices for cycle/alias preservation.
class CloneCycleTable {
public:
  std::optional<uint32_t> find(uint64_t obj_id) const;
  void record(uint64_t obj_id, uint32_t node_idx);
  size_t size() const;
  void clear();

private:
  std::unordered_map<uint64_t, uint32_t> seen_by_id_;
};

/// Tracks transfer-list uniqueness/ordering and captured ArrayBuffer deduplication by object ID.
class CloneTransferState {
public:
  bool registerTransfer(uint64_t obj_id);
  bool isTransferred(uint64_t obj_id) const;
  std::optional<uint32_t> findCapturedBuffer(uint64_t obj_id) const;
  void recordCapturedBuffer(uint64_t obj_id, uint32_t buffer_idx);
  const std::vector<uint64_t> &transferOrder() const;
  size_t transferCount() const;

private:
  std::unordered_set<uint64_t> transferred_ids_;
  std::vector<uint64_t> transfer_order_;
  std::unordered_map<uint64_t, uint32_t> captured_buffers_;
};

/// Map a TypedArray or DataView tag string to its uint8_t code (0..12, matching TypedArrayKind).
bool typedArrayKindCodeFromTag(const std::string &tag, uint8_t *out_code);

/// Return the standard JS constructor name for a TypedArray/DataView code (defaults to "Uint8Array").
const char *typedArrayCtorNameFromCode(uint8_t code);

/// Return the element byte width for a TypedArray/DataView code (defaults to 1).
size_t typedArrayElementSizeFromCode(uint8_t code);

/// Strictly allowlist standard ECMAScript Error constructors (falls back to "Error").
const char *allowedErrorCtorName(const std::u16string &name);

/// Convert a null-terminated byte string to UTF-16 by zero-extending each byte.
std::u16string asciiToU16(const char *s);

/// Validate that `value` is a finite number within [0, max_val] and convert to size_t.
bool readBoundedSizeDouble(double value, size_t max_val, size_t *out);

/// Heuristic check for JSError messages indicating a revoked Proxy operation.
bool isRevokedProxyMessage(const std::string &msg);

} // namespace bake::clone_codec

#endif // BAKE_CLONE_CODEC_H
