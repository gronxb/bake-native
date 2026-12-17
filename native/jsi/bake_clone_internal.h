#ifndef BAKE_CLONE_INTERNAL_H
#define BAKE_CLONE_INTERNAL_H

#ifndef JSI_UNSTABLE
#define JSI_UNSTABLE 1
#endif

#include "bake_clone.h"
#include "bake_clone_codec.h"

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace facebook {
namespace hermes {
class IHermes;
} // namespace hermes
} // namespace facebook

namespace bake {

static_assert(static_cast<uint8_t>(TypedArrayKind::Int8) == clone_codec::kCodeInt8, "TypedArrayKind::Int8 code mismatch");
static_assert(static_cast<uint8_t>(TypedArrayKind::Uint8) == clone_codec::kCodeUint8, "TypedArrayKind::Uint8 code mismatch");
static_assert(static_cast<uint8_t>(TypedArrayKind::Uint8Clamped) == clone_codec::kCodeUint8Clamped, "TypedArrayKind::Uint8Clamped code mismatch");
static_assert(static_cast<uint8_t>(TypedArrayKind::Int16) == clone_codec::kCodeInt16, "TypedArrayKind::Int16 code mismatch");
static_assert(static_cast<uint8_t>(TypedArrayKind::Uint16) == clone_codec::kCodeUint16, "TypedArrayKind::Uint16 code mismatch");
static_assert(static_cast<uint8_t>(TypedArrayKind::Int32) == clone_codec::kCodeInt32, "TypedArrayKind::Int32 code mismatch");
static_assert(static_cast<uint8_t>(TypedArrayKind::Uint32) == clone_codec::kCodeUint32, "TypedArrayKind::Uint32 code mismatch");
static_assert(static_cast<uint8_t>(TypedArrayKind::Float16) == clone_codec::kCodeFloat16, "TypedArrayKind::Float16 code mismatch");
static_assert(static_cast<uint8_t>(TypedArrayKind::Float32) == clone_codec::kCodeFloat32, "TypedArrayKind::Float32 code mismatch");
static_assert(static_cast<uint8_t>(TypedArrayKind::Float64) == clone_codec::kCodeFloat64, "TypedArrayKind::Float64 code mismatch");
static_assert(static_cast<uint8_t>(TypedArrayKind::BigInt64) == clone_codec::kCodeBigInt64, "TypedArrayKind::BigInt64 code mismatch");
static_assert(static_cast<uint8_t>(TypedArrayKind::BigUint64) == clone_codec::kCodeBigUint64, "TypedArrayKind::BigUint64 code mismatch");
static_assert(static_cast<uint8_t>(TypedArrayKind::DataView) == clone_codec::kCodeDataView, "TypedArrayKind::DataView code mismatch");

namespace clone_internal {

facebook::jsi::JSError makeTypeError(facebook::jsi::Runtime &rt, const std::string &msg);
facebook::jsi::JSError makeDataCloneError(facebook::jsi::Runtime &rt, const std::string &msg);

bool isJsTruthy(facebook::jsi::Runtime &rt, const facebook::jsi::Value &v);
bool readBoundedSize(const facebook::jsi::Value &v, size_t max_val, size_t *out);
bool isRevokedProxyError(const facebook::jsi::JSError &err);
std::u16string toEcmaStringU16(facebook::jsi::Runtime &rt, const facebook::jsi::Value &v);
std::string getToStringTag(facebook::jsi::Runtime &rt, const facebook::jsi::Object &obj);

inline bool typedArrayKindFromTag(const std::string &tag, TypedArrayKind *out) {
  uint8_t code = 0;
  if (!clone_codec::typedArrayKindCodeFromTag(tag, &code)) {
    return false;
  }
  if (out) {
    *out = static_cast<TypedArrayKind>(code);
  }
  return true;
}

inline const char *typedArrayCtorName(TypedArrayKind kind) {
  return clone_codec::typedArrayCtorNameFromCode(static_cast<uint8_t>(kind));
}

inline size_t typedArrayElementSize(TypedArrayKind kind) {
  return clone_codec::typedArrayElementSizeFromCode(static_cast<uint8_t>(kind));
}

class CloneSerializer {
public:
  CloneSerializer(facebook::jsi::Runtime &rt, CloneGraph &out);

  void collectTransfers(const facebook::jsi::Value *transfer_list, bool allow_array_transfer);
  uint32_t serialize(const facebook::jsi::Value &val, int depth);
  void detachTransfers();

private:
  // Brand / identity / buffer helpers (bake_clone_transfer.cpp)
  bool isErrorInstance(const facebook::jsi::Value &val, const facebook::jsi::Object &obj);
  bool isUncloneableBuiltin(const facebook::jsi::Object &obj);
  facebook::jsi::Array getOwnEnumerableKeys(const facebook::jsi::Value &val, const facebook::jsi::Object &obj);
  uint64_t objectId(const facebook::jsi::Object &obj) const;
  std::optional<uint32_t> findSeen(const facebook::jsi::Object &obj) const;
  uint32_t pushPrimitive(CloneKind kind);
  uint32_t allocNode(CloneKind kind, const facebook::jsi::Object &obj);
  uint32_t captureBuffer(const facebook::jsi::ArrayBuffer &ab);

  // Value-category serialization helpers (bake_clone_serialize.cpp)
  std::optional<uint32_t> trySerializePrimitive(const facebook::jsi::Value &val);
  std::optional<uint32_t> trySerializeArrayBufferView(
      const facebook::jsi::Value &val,
      const facebook::jsi::Object &obj);
  std::optional<uint32_t> trySerializeBoxedPrimitive(const facebook::jsi::Object &obj);
  std::optional<uint32_t> trySerializeDateOrRegExp(const facebook::jsi::Object &obj);
  std::optional<uint32_t> trySerializeMapOrSet(const facebook::jsi::Object &obj, int depth);
  std::optional<uint32_t> trySerializeErrorOrDOMException(
      const facebook::jsi::Value &val,
      const facebook::jsi::Object &obj,
      int depth);
  std::vector<std::pair<std::u16string, uint32_t>> serializeOwnProperties(
      const facebook::jsi::Object &obj,
      const facebook::jsi::Array &names,
      int depth);
  uint32_t serializeArray(
      const facebook::jsi::Value &val,
      const facebook::jsi::Object &obj,
      int depth);
  uint32_t serializePlainObject(
      const facebook::jsi::Value &val,
      const facebook::jsi::Object &obj,
      int depth);

  facebook::jsi::Runtime &rt_;
  CloneGraph &out_;
  facebook::hermes::IHermes *ihermes_;
  clone_codec::CloneBudget budget_;

  std::optional<facebook::jsi::Function> object_ctor_;
  std::optional<facebook::jsi::Function> object_keys_;
  std::optional<facebook::jsi::Function> object_get_own_prop_desc_;
  std::optional<facebook::jsi::Function> object_has_own_prop_;
  std::optional<facebook::jsi::Function> object_to_string_;
  std::optional<facebook::jsi::Function> object_get_prototype_of_;
  std::optional<facebook::jsi::Function> array_ctor_;
  std::optional<facebook::jsi::Function> array_is_array_;
  std::optional<facebook::jsi::Function> typed_array_tag_getter_;
  std::optional<facebook::jsi::Function> typed_array_buffer_getter_;
  std::optional<facebook::jsi::Function> typed_array_byte_offset_getter_;
  std::optional<facebook::jsi::Function> typed_array_byte_length_getter_;
  std::optional<facebook::jsi::Function> date_ctor_;
  std::optional<facebook::jsi::Function> date_proto_get_time_;
  std::optional<facebook::jsi::Function> regexp_ctor_;
  std::optional<facebook::jsi::Object> regexp_proto_;
  std::optional<facebook::jsi::Function> regexp_source_getter_;
  std::optional<facebook::jsi::Function> regexp_flags_getter_;
  std::vector<std::pair<char16_t, facebook::jsi::Function>> regexp_flag_getters_;
  std::optional<facebook::jsi::Function> map_ctor_;
  std::optional<facebook::jsi::Function> map_size_getter_;
  std::optional<facebook::jsi::Function> map_proto_for_each_;
  std::optional<facebook::jsi::Function> set_ctor_;
  std::optional<facebook::jsi::Function> set_size_getter_;
  std::optional<facebook::jsi::Function> set_proto_for_each_;
  std::optional<facebook::jsi::Function> error_ctor_;
  std::optional<facebook::jsi::Function> error_is_error_;
  std::optional<facebook::jsi::Function> aggregate_error_ctor_;
  std::optional<facebook::jsi::Function> dom_exception_ctor_;
  std::optional<facebook::jsi::Function> dom_ex_name_getter_;
  std::optional<facebook::jsi::Function> dom_ex_message_getter_;
  std::optional<facebook::jsi::Function> dataview_ctor_;
  std::optional<facebook::jsi::Function> dataview_buffer_getter_;
  std::optional<facebook::jsi::Function> dataview_byte_offset_getter_;
  std::optional<facebook::jsi::Function> dataview_byte_length_getter_;
  std::optional<facebook::jsi::Function> boolean_ctor_;
  std::optional<facebook::jsi::Function> boolean_value_of_;
  std::optional<facebook::jsi::Function> number_ctor_;
  std::optional<facebook::jsi::Function> number_value_of_;
  std::optional<facebook::jsi::Function> string_ctor_;
  std::optional<facebook::jsi::Function> string_value_of_;
  std::optional<facebook::jsi::Function> bigint_ctor_;
  std::optional<facebook::jsi::Function> bigint_value_of_;
  std::optional<facebook::jsi::Function> symbol_ctor_;
  std::optional<facebook::jsi::Function> symbol_value_of_;
  std::optional<facebook::jsi::Function> weakmap_ctor_;
  std::optional<facebook::jsi::Function> weakmap_has_;
  std::optional<facebook::jsi::Function> weakset_ctor_;
  std::optional<facebook::jsi::Function> weakset_has_;
  std::optional<facebook::jsi::Function> promise_ctor_;
  std::optional<facebook::jsi::Function> promise_then_;
  bool promise_then_is_strict_brand_ = true;
  std::optional<facebook::jsi::Function> weakref_ctor_;
  std::optional<facebook::jsi::Function> weakref_deref_;
  std::optional<facebook::jsi::Function> finalization_registry_ctor_;
  std::optional<facebook::jsi::Function> fr_unregister_;
  std::optional<facebook::jsi::Object> probe_obj_;
  std::optional<facebook::jsi::Function> noop_fn_;
  std::optional<facebook::jsi::Function> ab_ctor_;
  std::optional<facebook::jsi::Function> ab_is_view_;
  std::optional<facebook::jsi::Function> ab_proto_transfer_;

  clone_codec::CloneCycleTable seen_by_id_;
  std::vector<std::pair<facebook::jsi::Object, uint32_t>> seen_linear_;
  clone_codec::CloneTransferState transfer_state_;
  std::vector<std::pair<facebook::jsi::Object, uint32_t>> buf_linear_;
  std::vector<facebook::jsi::ArrayBuffer> transferred_buffers_;
};

facebook::jsi::Value deserializeCloneGraph(
    facebook::jsi::Runtime &rt,
    const CloneGraph &graph);

} // namespace clone_internal
} // namespace bake

#endif // BAKE_CLONE_INTERNAL_H
