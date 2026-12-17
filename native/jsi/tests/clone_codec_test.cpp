#include "pure_test_harness.h"

#include "bake_clone_codec.h"

#include <cmath>
#include <cstring>
#include <limits>
#include <string>
#include <vector>

namespace {

using namespace bake::clone_codec;

BAKE_TEST(typed_array_round_trip_all_13_kinds) {
  struct Case {
    const char *tag;
    uint8_t code;
    size_t elem_size;
  };
  const Case cases[] = {
      {"Int8Array", 0, 1},
      {"Uint8Array", 1, 1},
      {"Uint8ClampedArray", 2, 1},
      {"Int16Array", 3, 2},
      {"Uint16Array", 4, 2},
      {"Int32Array", 5, 4},
      {"Uint32Array", 6, 4},
      {"Float16Array", 7, 2},
      {"Float32Array", 8, 4},
      {"Float64Array", 9, 8},
      {"BigInt64Array", 10, 8},
      {"BigUint64Array", 11, 8},
      {"DataView", 12, 1},
  };

  for (const auto &tc : cases) {
    uint8_t code = 255;
    BAKE_CHECK(typedArrayKindCodeFromTag(tc.tag, &code));
    BAKE_CHECK_EQ(code, tc.code);
    BAKE_CHECK_EQ(std::string(typedArrayCtorNameFromCode(code)), std::string(tc.tag));
    BAKE_CHECK_EQ(typedArrayElementSizeFromCode(code), tc.elem_size);
    // Null output pointer should still validate known tags safely.
    BAKE_CHECK(typedArrayKindCodeFromTag(tc.tag, nullptr));
  }
}

BAKE_TEST(typed_array_unknown_tags_and_fallback_codes) {
  uint8_t code = 77;
  BAKE_CHECK(!typedArrayKindCodeFromTag("", &code));
  BAKE_CHECK_EQ(code, 77);
  BAKE_CHECK(!typedArrayKindCodeFromTag("ArrayBuffer", &code));
  BAKE_CHECK(!typedArrayKindCodeFromTag("SharedArrayBuffer", &code));
  BAKE_CHECK(!typedArrayKindCodeFromTag("uint8array", &code));
  BAKE_CHECK(!typedArrayKindCodeFromTag("Int64Array", &code));
  BAKE_CHECK(!typedArrayKindCodeFromTag("CustomView", nullptr));
  BAKE_CHECK_EQ(code, 77);

  // Unknown codes fall back safely to Uint8Array / width 1.
  BAKE_CHECK_EQ(std::string(typedArrayCtorNameFromCode(13)), std::string("Uint8Array"));
  BAKE_CHECK_EQ(std::string(typedArrayCtorNameFromCode(255)), std::string("Uint8Array"));
  BAKE_CHECK_EQ(typedArrayElementSizeFromCode(13), static_cast<size_t>(1));
  BAKE_CHECK_EQ(typedArrayElementSizeFromCode(255), static_cast<size_t>(1));
}

BAKE_TEST(allowed_error_ctor_name_allowlist) {
  const std::pair<std::u16string, const char *> allowed[] = {
      {u"Error", "Error"},
      {u"EvalError", "EvalError"},
      {u"RangeError", "RangeError"},
      {u"ReferenceError", "ReferenceError"},
      {u"SyntaxError", "SyntaxError"},
      {u"TypeError", "TypeError"},
      {u"URIError", "URIError"},
      {u"AggregateError", "AggregateError"},
  };
  for (const auto &tc : allowed) {
    BAKE_CHECK_EQ(std::string(allowedErrorCtorName(tc.first)), std::string(tc.second));
  }

  // Non-allowed, custom, empty, or wrong-case names must fall back to "Error".
  BAKE_CHECK_EQ(std::string(allowedErrorCtorName(u"")), std::string("Error"));
  BAKE_CHECK_EQ(std::string(allowedErrorCtorName(u"CustomError")), std::string("Error"));
  BAKE_CHECK_EQ(std::string(allowedErrorCtorName(u"DOMException")), std::string("Error"));
  BAKE_CHECK_EQ(std::string(allowedErrorCtorName(u"typeError")), std::string("Error"));
  BAKE_CHECK_EQ(std::string(allowedErrorCtorName(u"InternalError")), std::string("Error"));
  BAKE_CHECK_EQ(std::string(allowedErrorCtorName(u"Function")), std::string("Error"));
}

BAKE_TEST(ascii_to_u16_conversions) {
  BAKE_CHECK(asciiToU16(nullptr).empty());
  BAKE_CHECK(asciiToU16("").empty());
  BAKE_CHECK(asciiToU16("Hello, 123!") == u"Hello, 123!");

  // High bytes (>= 0x80) must be zero-extended, never sign-extended.
  const char high_bytes[] = {static_cast<char>(0x80), static_cast<char>(0xA5), static_cast<char>(0xFF), '\0'};
  std::u16string converted = asciiToU16(high_bytes);
  BAKE_CHECK_EQ(converted.size(), static_cast<size_t>(3));
  BAKE_CHECK_EQ(static_cast<uint16_t>(converted[0]), static_cast<uint16_t>(0x0080));
  BAKE_CHECK_EQ(static_cast<uint16_t>(converted[1]), static_cast<uint16_t>(0x00A5));
  BAKE_CHECK_EQ(static_cast<uint16_t>(converted[2]), static_cast<uint16_t>(0x00FF));
}

BAKE_TEST(read_bounded_size_double_edges) {
  size_t out = 999;

  // Non-finite and negative inputs must be rejected without modifying `out`.
  BAKE_CHECK(!readBoundedSizeDouble(std::numeric_limits<double>::quiet_NaN(), 100, &out));
  BAKE_CHECK(!readBoundedSizeDouble(std::numeric_limits<double>::infinity(), 100, &out));
  BAKE_CHECK(!readBoundedSizeDouble(-std::numeric_limits<double>::infinity(), 100, &out));
  BAKE_CHECK(!readBoundedSizeDouble(-1.0, 100, &out));
  BAKE_CHECK(!readBoundedSizeDouble(-0.0001, 100, &out));
  BAKE_CHECK_EQ(out, static_cast<size_t>(999));

  // Boundary values: 0, -0.0, max_val succeed; max_val + 1 fails.
  BAKE_CHECK(readBoundedSizeDouble(0.0, 0, &out));
  BAKE_CHECK_EQ(out, static_cast<size_t>(0));
  BAKE_CHECK(readBoundedSizeDouble(-0.0, 10, &out));
  BAKE_CHECK_EQ(out, static_cast<size_t>(0));
  BAKE_CHECK(readBoundedSizeDouble(100.0, 100, &out));
  BAKE_CHECK_EQ(out, static_cast<size_t>(100));
  BAKE_CHECK(!readBoundedSizeDouble(101.0, 100, &out));
  BAKE_CHECK_EQ(out, static_cast<size_t>(100));

  // Fractional values within [0, max_val] truncate to integer size_t.
  BAKE_CHECK(readBoundedSizeDouble(3.9, 10, &out));
  BAKE_CHECK_EQ(out, static_cast<size_t>(3));
  BAKE_CHECK(readBoundedSizeDouble(0.5, 1, &out));
  BAKE_CHECK_EQ(out, static_cast<size_t>(0));
  BAKE_CHECK(!readBoundedSizeDouble(10.1, 10, &out));

  // Null out pointer is safe.
  BAKE_CHECK(readBoundedSizeDouble(5.0, 10, nullptr));

  // On 64-bit targets, 2^64 must be rejected even when max_val == SIZE_MAX.
  if constexpr (sizeof(size_t) >= 8) {
    BAKE_CHECK(!readBoundedSizeDouble(18446744073709551616.0, std::numeric_limits<size_t>::max(), &out));
  }
}

BAKE_TEST(is_revoked_proxy_message_matching) {
  BAKE_CHECK(isRevokedProxyMessage("Cannot perform 'getPrototypeOf' on a proxy that has been revoked"));
  BAKE_CHECK(isRevokedProxyMessage("Revoked proxy access"));
  BAKE_CHECK(isRevokedProxyMessage("Proxy has been invalidated"));
  BAKE_CHECK(isRevokedProxyMessage("revoked"));
  BAKE_CHECK(isRevokedProxyMessage("Revoked"));
  BAKE_CHECK(isRevokedProxyMessage("Proxy"));

  BAKE_CHECK(!isRevokedProxyMessage(""));
  BAKE_CHECK(!isRevokedProxyMessage("Cannot read property 'foo' of undefined"));
  BAKE_CHECK(!isRevokedProxyMessage("TypeError: not a function"));
  BAKE_CHECK(!isRevokedProxyMessage("proxy without keyword"));
}

BAKE_TEST(clone_budget_defaults_and_custom_limits) {
  CloneBudget default_budget;
  BAKE_CHECK_EQ(default_budget.max_depth, kMaxCloneDepth);
  BAKE_CHECK_EQ(default_budget.max_nodes, kMaxCloneNodes);
  BAKE_CHECK_EQ(default_budget.checkDepth(0), CloneLimitStatus::Ok);
  BAKE_CHECK_EQ(default_budget.checkDepth(kMaxCloneDepth), CloneLimitStatus::Ok);
  BAKE_CHECK_EQ(default_budget.checkDepth(kMaxCloneDepth + 1), CloneLimitStatus::MaxDepthExceeded);
  BAKE_CHECK_EQ(default_budget.checkNodeAllocation(0), CloneLimitStatus::Ok);
  BAKE_CHECK_EQ(default_budget.checkNodeAllocation(kMaxCloneNodes - 1), CloneLimitStatus::Ok);
  BAKE_CHECK_EQ(default_budget.checkNodeAllocation(kMaxCloneNodes), CloneLimitStatus::MaxNodesExceeded);
  BAKE_CHECK_EQ(default_budget.checkNodeAllocation(kMaxCloneNodes + 10), CloneLimitStatus::MaxNodesExceeded);

  CloneBudget small_budget{4, 3};
  BAKE_CHECK_EQ(small_budget.checkDepth(4), CloneLimitStatus::Ok);
  BAKE_CHECK_EQ(small_budget.checkDepth(5), CloneLimitStatus::MaxDepthExceeded);
  BAKE_CHECK_EQ(small_budget.checkNodeAllocation(2), CloneLimitStatus::Ok);
  BAKE_CHECK_EQ(small_budget.checkNodeAllocation(3), CloneLimitStatus::MaxNodesExceeded);
  BAKE_CHECK_EQ(small_budget.checkNodeAllocation(4), CloneLimitStatus::MaxNodesExceeded);
}

BAKE_TEST(clone_cycle_table_operations) {
  CloneCycleTable table;
  BAKE_CHECK_EQ(table.size(), static_cast<size_t>(0));
  BAKE_CHECK(!table.find(42).has_value());

  table.record(42, 7);
  table.record(100, 12);
  BAKE_CHECK_EQ(table.size(), static_cast<size_t>(2));
  BAKE_CHECK(table.find(42).has_value());
  BAKE_CHECK_EQ(*table.find(42), static_cast<uint32_t>(7));
  BAKE_CHECK(table.find(100).has_value());
  BAKE_CHECK_EQ(*table.find(100), static_cast<uint32_t>(12));
  BAKE_CHECK(!table.find(999).has_value());

  // Overwriting an existing object ID updates its mapped node index without growing size.
  table.record(42, 19);
  BAKE_CHECK_EQ(table.size(), static_cast<size_t>(2));
  BAKE_CHECK_EQ(*table.find(42), static_cast<uint32_t>(19));

  table.clear();
  BAKE_CHECK_EQ(table.size(), static_cast<size_t>(0));
  BAKE_CHECK(!table.find(42).has_value());
  BAKE_CHECK(!table.find(100).has_value());
}

BAKE_TEST(clone_transfer_state_uniqueness_and_buffer_dedup) {
  CloneTransferState state;
  BAKE_CHECK_EQ(state.transferCount(), static_cast<size_t>(0));
  BAKE_CHECK(state.transferOrder().empty());
  BAKE_CHECK(!state.isTransferred(10));
  BAKE_CHECK(!state.findCapturedBuffer(10).has_value());

  // Unique registration preserves insertion order and rejects duplicates.
  BAKE_CHECK(state.registerTransfer(30));
  BAKE_CHECK(state.registerTransfer(10));
  BAKE_CHECK(state.registerTransfer(20));
  BAKE_CHECK(!state.registerTransfer(10));
  BAKE_CHECK(!state.registerTransfer(30));

  BAKE_CHECK_EQ(state.transferCount(), static_cast<size_t>(3));
  BAKE_CHECK(state.isTransferred(30));
  BAKE_CHECK(state.isTransferred(10));
  BAKE_CHECK(state.isTransferred(20));
  BAKE_CHECK(!state.isTransferred(99));

  const std::vector<uint64_t> expected_order = {30, 10, 20};
  BAKE_CHECK(state.transferOrder() == expected_order);

  // Captured buffer dedup maps obj_id -> buffer_idx independently of transfer list.
  state.recordCapturedBuffer(10, 0);
  state.recordCapturedBuffer(99, 1);
  BAKE_CHECK(state.findCapturedBuffer(10).has_value());
  BAKE_CHECK_EQ(*state.findCapturedBuffer(10), static_cast<uint32_t>(0));
  BAKE_CHECK(state.findCapturedBuffer(99).has_value());
  BAKE_CHECK_EQ(*state.findCapturedBuffer(99), static_cast<uint32_t>(1));
  BAKE_CHECK(!state.findCapturedBuffer(30).has_value());

  // Recording the same obj_id again updates the buffer index cleanly.
  state.recordCapturedBuffer(10, 2);
  BAKE_CHECK_EQ(*state.findCapturedBuffer(10), static_cast<uint32_t>(2));
}

} // namespace
