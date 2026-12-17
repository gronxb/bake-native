#include "bake_clone_codec.h"

#include <cmath>
#include <limits>

namespace bake::clone_codec {

CloneLimitStatus CloneBudget::checkDepth(int depth) const {
  if (depth > max_depth) {
    return CloneLimitStatus::MaxDepthExceeded;
  }
  return CloneLimitStatus::Ok;
}

CloneLimitStatus CloneBudget::checkNodeAllocation(size_t current_node_count) const {
  if (current_node_count >= max_nodes) {
    return CloneLimitStatus::MaxNodesExceeded;
  }
  return CloneLimitStatus::Ok;
}

std::optional<uint32_t> CloneCycleTable::find(uint64_t obj_id) const {
  auto it = seen_by_id_.find(obj_id);
  if (it != seen_by_id_.end()) {
    return it->second;
  }
  return std::nullopt;
}

void CloneCycleTable::record(uint64_t obj_id, uint32_t node_idx) {
  seen_by_id_[obj_id] = node_idx;
}

size_t CloneCycleTable::size() const {
  return seen_by_id_.size();
}

void CloneCycleTable::clear() {
  seen_by_id_.clear();
}

bool CloneTransferState::registerTransfer(uint64_t obj_id) {
  if (!transferred_ids_.insert(obj_id).second) {
    return false;
  }
  transfer_order_.push_back(obj_id);
  return true;
}

bool CloneTransferState::isTransferred(uint64_t obj_id) const {
  return transferred_ids_.find(obj_id) != transferred_ids_.end();
}

std::optional<uint32_t> CloneTransferState::findCapturedBuffer(uint64_t obj_id) const {
  auto it = captured_buffers_.find(obj_id);
  if (it != captured_buffers_.end()) {
    return it->second;
  }
  return std::nullopt;
}

void CloneTransferState::recordCapturedBuffer(uint64_t obj_id, uint32_t buffer_idx) {
  captured_buffers_[obj_id] = buffer_idx;
}

const std::vector<uint64_t> &CloneTransferState::transferOrder() const {
  return transfer_order_;
}

size_t CloneTransferState::transferCount() const {
  return transfer_order_.size();
}

bool typedArrayKindCodeFromTag(const std::string &tag, uint8_t *out_code) {
  uint8_t code = 0;
  if (tag == "Int8Array") {
    code = kCodeInt8;
  } else if (tag == "Uint8Array") {
    code = kCodeUint8;
  } else if (tag == "Uint8ClampedArray") {
    code = kCodeUint8Clamped;
  } else if (tag == "Int16Array") {
    code = kCodeInt16;
  } else if (tag == "Uint16Array") {
    code = kCodeUint16;
  } else if (tag == "Int32Array") {
    code = kCodeInt32;
  } else if (tag == "Uint32Array") {
    code = kCodeUint32;
  } else if (tag == "Float16Array") {
    code = kCodeFloat16;
  } else if (tag == "Float32Array") {
    code = kCodeFloat32;
  } else if (tag == "Float64Array") {
    code = kCodeFloat64;
  } else if (tag == "BigInt64Array") {
    code = kCodeBigInt64;
  } else if (tag == "BigUint64Array") {
    code = kCodeBigUint64;
  } else if (tag == "DataView") {
    code = kCodeDataView;
  } else {
    return false;
  }
  if (out_code) {
    *out_code = code;
  }
  return true;
}

const char *typedArrayCtorNameFromCode(uint8_t code) {
  switch (code) {
    case kCodeInt8: return "Int8Array";
    case kCodeUint8: return "Uint8Array";
    case kCodeUint8Clamped: return "Uint8ClampedArray";
    case kCodeInt16: return "Int16Array";
    case kCodeUint16: return "Uint16Array";
    case kCodeInt32: return "Int32Array";
    case kCodeUint32: return "Uint32Array";
    case kCodeFloat16: return "Float16Array";
    case kCodeFloat32: return "Float32Array";
    case kCodeFloat64: return "Float64Array";
    case kCodeBigInt64: return "BigInt64Array";
    case kCodeBigUint64: return "BigUint64Array";
    case kCodeDataView: return "DataView";
    default: return "Uint8Array";
  }
}

size_t typedArrayElementSizeFromCode(uint8_t code) {
  switch (code) {
    case kCodeInt8:
    case kCodeUint8:
    case kCodeUint8Clamped:
    case kCodeDataView:
      return 1;
    case kCodeInt16:
    case kCodeUint16:
    case kCodeFloat16:
      return 2;
    case kCodeInt32:
    case kCodeUint32:
    case kCodeFloat32:
      return 4;
    case kCodeFloat64:
    case kCodeBigInt64:
    case kCodeBigUint64:
      return 8;
    default:
      return 1;
  }
}

const char *allowedErrorCtorName(const std::u16string &name) {
  if (name == u"Error") return "Error";
  if (name == u"EvalError") return "EvalError";
  if (name == u"RangeError") return "RangeError";
  if (name == u"ReferenceError") return "ReferenceError";
  if (name == u"SyntaxError") return "SyntaxError";
  if (name == u"TypeError") return "TypeError";
  if (name == u"URIError") return "URIError";
  if (name == u"AggregateError") return "AggregateError";
  return "Error";
}

std::u16string asciiToU16(const char *s) {
  std::u16string out;
  if (!s) return out;
  while (*s) {
    out.push_back(static_cast<char16_t>(static_cast<unsigned char>(*s++)));
  }
  return out;
}

bool readBoundedSizeDouble(double value, size_t max_val, size_t *out) {
  if (!std::isfinite(value) || value < 0.0 || value > static_cast<double>(max_val)) {
    return false;
  }
  // On 64-bit targets, static_cast<double>(SIZE_MAX) rounds up to 2^64, which overflows size_t.
  if constexpr (sizeof(size_t) >= 8) {
    if (value >= 18446744073709551616.0) {
      return false;
    }
  }
  const size_t converted = static_cast<size_t>(value);
  if (converted > max_val) {
    return false;
  }
  if (out) {
    *out = converted;
  }
  return true;
}

bool isRevokedProxyMessage(const std::string &msg) {
  return msg.find("revoked") != std::string::npos ||
         msg.find("Revoked") != std::string::npos ||
         msg.find("Proxy") != std::string::npos;
}

} // namespace bake::clone_codec
