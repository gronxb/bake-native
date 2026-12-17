#ifndef BAKE_CLONE_H
#define BAKE_CLONE_H

#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include <jsi/jsi.h>

namespace bake {

/// Mutable byte buffer owned across threads and handed to target Hermes runtimes
/// via `jsi::Runtime::createArrayBuffer` without an extra copy on receipt.
class VecMutableBuffer final : public facebook::jsi::MutableBuffer {
public:
  explicit VecMutableBuffer(std::vector<uint8_t> data) : data_(std::move(data)) {}
  VecMutableBuffer(const uint8_t *ptr, size_t len) : data_(ptr, ptr + len) {}

  size_t size() const override { return data_.size(); }
  uint8_t *data() override { return data_.empty() ? nullptr : data_.data(); }

private:
  std::vector<uint8_t> data_;
};

enum class CloneKind : uint8_t {
  Undefined = 0,
  Null,
  Bool,
  Number,
  String,
  BigInt,
  Date,
  RegExp,
  ArrayBuffer,
  TypedArray,
  Array,
  Object,
  Map,
  Set,
  Error,
  DOMException,
  BoxedBool,
  BoxedNumber,
  BoxedString,
  BoxedBigInt,
};

enum class TypedArrayKind : uint8_t {
  Int8 = 0,
  Uint8,
  Uint8Clamped,
  Int16,
  Uint16,
  Int32,
  Uint32,
  Float16,
  Float32,
  Float64,
  BigInt64,
  BigUint64,
  DataView,
};

struct CloneNode {
  CloneKind kind = CloneKind::Undefined;
  bool boolean = false;
  double number = 0.0;
  std::u16string str;
  std::u16string str2; // RegExp flags, Error name, or DOMException name
  std::u16string str3; // Error or DOMException stack
  std::string bigint_str; // BigInt decimal string (ASCII)
  uint32_t buffer_idx = 0;
  TypedArrayKind typed_kind = TypedArrayKind::Uint8;
  size_t byte_offset = 0;
  size_t byte_length = 0;
  size_t array_length = 0;
  bool has_message = false;
  bool has_cause = false;
  uint32_t cause_idx = 0;
  bool has_errors = false;
  uint32_t errors_idx = 0;
  std::vector<uint32_t> children;
  std::vector<std::pair<std::u16string, uint32_t>> props;
  std::vector<std::pair<uint32_t, uint32_t>> entries;
};

/// Runtime-independent structured-clone graph safe to move between OS threads.
struct CloneGraph {
  std::vector<CloneNode> nodes;
  std::vector<std::shared_ptr<facebook::jsi::MutableBuffer>> buffers;

  bool empty() const { return nodes.empty(); }
};

/// Serialize a JS value into a runtime-independent structured-clone graph.
/// Optional `transfer_list` (JS Array of ArrayBuffers or `{ transfer: [...] }`)
/// validates uniqueness and detaches sender buffers via intrinsic ArrayBuffer.prototype.transfer.
/// Throws a JS `DOMException(..., "DataCloneError")` on non-cloneable values.
CloneGraph structuredCloneSerialize(
    facebook::jsi::Runtime &rt,
    const facebook::jsi::Value &value,
    const facebook::jsi::Value *transfer_list = nullptr,
    bool allow_array_transfer = true);

/// Materialize a previously serialized structured-clone graph into `rt`.
facebook::jsi::Value structuredCloneDeserialize(
    facebook::jsi::Runtime &rt,
    const CloneGraph &graph);

} // namespace bake

#endif // BAKE_CLONE_H
