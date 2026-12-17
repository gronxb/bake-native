#include "bake_jsi_core.h"
#include "pure_test_harness.h"

#include <cmath>
#include <cstdint>
#include <limits>
#include <set>
#include <string>
#include <thread>
#include <utility>
#include <vector>

using namespace bake::jsi_core;

namespace {

bool approxEq(float a, float b, float eps = 1e-4f) {
  return std::fabs(a - b) <= eps;
}

} // namespace

BAKE_TEST(request_id_sequence_monotonic_and_isolated) {
  RequestIdSequence seq1;
  RequestIdSequence seq2(100);
  BAKE_CHECK_EQ(seq1.next(), 1u);
  BAKE_CHECK_EQ(seq1.next(), 2u);
  BAKE_CHECK_EQ(seq1.next(), 3u);
  BAKE_CHECK_EQ(seq2.next(), 100u);
  BAKE_CHECK_EQ(seq2.next(), 101u);
  BAKE_CHECK_EQ(seq1.next(), 4u);

  uint32_t s1 = sharedRequestIdSequence().next();
  uint32_t s2 = sharedRequestIdSequence().next();
  BAKE_CHECK(s2 == s1 + 1);
}

BAKE_TEST(request_id_sequence_multithreaded_uniqueness) {
  RequestIdSequence seq(1);
  static constexpr int kThreads = 4;
  static constexpr int kPerThread = 250;
  std::vector<std::vector<uint32_t>> results(kThreads);
  std::vector<std::thread> threads;
  threads.reserve(kThreads);
  for (int t = 0; t < kThreads; ++t) {
    threads.emplace_back([&seq, &results, t]() {
      results[t].reserve(kPerThread);
      for (int i = 0; i < kPerThread; ++i) {
        results[t].push_back(seq.next());
      }
    });
  }
  for (auto &th : threads) {
    th.join();
  }
  std::set<uint32_t> unique_ids;
  for (const auto &vec : results) {
    for (uint32_t id : vec) {
      unique_ids.insert(id);
    }
  }
  BAKE_CHECK_EQ(unique_ids.size(), static_cast<size_t>(kThreads * kPerThread));
  BAKE_CHECK_EQ(*unique_ids.begin(), 1u);
  BAKE_CHECK_EQ(*unique_ids.rbegin(), static_cast<uint32_t>(kThreads * kPerThread));
}

BAKE_TEST(parse_host_error_coded_and_uncoded) {
  // SyncModule preserves "E_CODE: " prefix in message and sets .code.
  auto sync_coded = parseHostError("E_PERMISSION_DENIED: camera denied", ErrorSource::SyncModule);
  BAKE_CHECK_EQ(sync_coded.message, std::string("E_PERMISSION_DENIED: camera denied"));
  BAKE_CHECK(sync_coded.has_code);
  BAKE_CHECK_EQ(sync_coded.code, std::string("E_PERMISSION_DENIED"));

  // AsyncModule strips "E_CODE: " prefix from message and sets .code.
  auto async_coded = parseHostError("E_TIMEOUT_2: timed out", ErrorSource::AsyncModule);
  BAKE_CHECK_EQ(async_coded.message, std::string("timed out"));
  BAKE_CHECK(async_coded.has_code);
  BAKE_CHECK_EQ(async_coded.code, std::string("E_TIMEOUT_2"));

  // ViewCommand strips prefix when coded and sets .code.
  auto view_coded = parseHostError("E_NO_VIEW: missing view", ErrorSource::ViewCommand);
  BAKE_CHECK_EQ(view_coded.message, std::string("missing view"));
  BAKE_CHECK(view_coded.has_code);
  BAKE_CHECK_EQ(view_coded.code, std::string("E_NO_VIEW"));

  // Uncoded errors: SyncModule and AsyncModule default to E_NATIVE; ViewCommand omits .code.
  auto sync_plain = parseHostError("boom", ErrorSource::SyncModule);
  BAKE_CHECK_EQ(sync_plain.message, std::string("boom"));
  BAKE_CHECK(sync_plain.has_code);
  BAKE_CHECK_EQ(sync_plain.code, std::string("E_NATIVE"));

  auto async_plain = parseHostError("boom", ErrorSource::AsyncModule);
  BAKE_CHECK_EQ(async_plain.message, std::string("boom"));
  BAKE_CHECK(async_plain.has_code);
  BAKE_CHECK_EQ(async_plain.code, std::string("E_NATIVE"));

  auto view_plain = parseHostError("boom", ErrorSource::ViewCommand);
  BAKE_CHECK_EQ(view_plain.message, std::string("boom"));
  BAKE_CHECK(!view_plain.has_code);
  BAKE_CHECK(view_plain.code.empty());
}

BAKE_TEST(parse_host_error_malformed_codes) {
  const char *malformed[] = {
      "E_: empty suffix",
      "E_bad: lowercase",
      "X_CODE: wrong prefix",
      "E_CODE:no space",
      "E_CODE",
      "E_A-B: hyphen",
  };
  for (const char *msg : malformed) {
    auto async_res = parseHostError(msg, ErrorSource::AsyncModule);
    BAKE_CHECK_EQ(async_res.message, std::string(msg));
    BAKE_CHECK(async_res.has_code);
    BAKE_CHECK_EQ(async_res.code, std::string("E_NATIVE"));

    auto view_res = parseHostError(msg, ErrorSource::ViewCommand);
    BAKE_CHECK_EQ(view_res.message, std::string(msg));
    BAKE_CHECK(!view_res.has_code);
  }
}

BAKE_TEST(chunk_id_validation) {
  BAKE_CHECK(isValidChunkId("chunks/home.hbc"));
  BAKE_CHECK(isValidChunkId("a/b/c_1-2.js"));
  BAKE_CHECK(isValidChunkId("index.hbc"));
  BAKE_CHECK(isValidChunkId(".hidden/file..ext"));
  BAKE_CHECK(isValidChunkId(std::string(256, 'a')));

  BAKE_CHECK(!isValidChunkId(""));
  BAKE_CHECK(!isValidChunkId(std::string(257, 'a')));
  BAKE_CHECK(!isValidChunkId("/leading.hbc"));
  BAKE_CHECK(!isValidChunkId("trailing/"));
  BAKE_CHECK(!isValidChunkId("double//slash.hbc"));
  BAKE_CHECK(!isValidChunkId("."));
  BAKE_CHECK(!isValidChunkId(".."));
  BAKE_CHECK(!isValidChunkId("chunks/./a.hbc"));
  BAKE_CHECK(!isValidChunkId("chunks/../a.hbc"));
  BAKE_CHECK(!isValidChunkId("chunks/a b.hbc"));
  BAKE_CHECK(!isValidChunkId("chunks\\a.hbc"));
  BAKE_CHECK(!isValidChunkId("chunks/a?b=1"));
  BAKE_CHECK(!isValidChunkId("chunks/a#hash"));
}

BAKE_TEST(timer_delay_and_handle_id_helpers) {
  const double nan = std::numeric_limits<double>::quiet_NaN();
  const double inf = std::numeric_limits<double>::infinity();

  BAKE_CHECK_EQ(normalizeHostTimerDelayMs(0.0), 0.0);
  BAKE_CHECK_EQ(normalizeHostTimerDelayMs(-5.0), 0.0);
  BAKE_CHECK_EQ(normalizeHostTimerDelayMs(nan), 0.0);
  BAKE_CHECK_EQ(normalizeHostTimerDelayMs(inf), 0.0);
  BAKE_CHECK_EQ(normalizeHostTimerDelayMs(-inf), 0.0);
  BAKE_CHECK_EQ(normalizeHostTimerDelayMs(16.5), 16.5);
  BAKE_CHECK_EQ(normalizeHostTimerDelayMs(kMaxHostTimerDelayMs), kMaxHostTimerDelayMs);
  BAKE_CHECK_EQ(normalizeHostTimerDelayMs(kMaxHostTimerDelayMs + 1.0), 0.0);

  BAKE_CHECK(!parseTimerHandleId(0.0).has_value());
  BAKE_CHECK(!parseTimerHandleId(-1.0).has_value());
  BAKE_CHECK(!parseTimerHandleId(1.5).has_value());
  BAKE_CHECK(!parseTimerHandleId(nan).has_value());
  BAKE_CHECK(!parseTimerHandleId(inf).has_value());
  BAKE_CHECK(!parseTimerHandleId(static_cast<double>(std::numeric_limits<uint32_t>::max()) + 1.0).has_value());

  auto id1 = parseTimerHandleId(1.0);
  BAKE_CHECK(id1.has_value());
  BAKE_CHECK_EQ(*id1, 1u);

  auto id_max = parseTimerHandleId(static_cast<double>(std::numeric_limits<uint32_t>::max()));
  BAKE_CHECK(id_max.has_value());
  BAKE_CHECK_EQ(*id_max, std::numeric_limits<uint32_t>::max());

  // Non-zero handle allocation including wrap-around past UINT32_MAX.
  uint32_t counter = 0;
  BAKE_CHECK_EQ(allocateNonZeroHandleId(counter), 1u);
  BAKE_CHECK_EQ(counter, 2u);

  counter = std::numeric_limits<uint32_t>::max();
  BAKE_CHECK_EQ(allocateNonZeroHandleId(counter), std::numeric_limits<uint32_t>::max());
  BAKE_CHECK_EQ(counter, 1u);
  BAKE_CHECK_EQ(allocateNonZeroHandleId(counter), 1u);
  BAKE_CHECK_EQ(counter, 2u);
}

BAKE_TEST(form_pairs_u32le_codec_roundtrip_and_truncation) {
  std::vector<uint8_t> raw;
  appendU32LE(raw, 0x12345678u);
  BAKE_CHECK_EQ(raw.size(), 4u);
  BAKE_CHECK_EQ(raw[0], 0x78u);
  BAKE_CHECK_EQ(raw[1], 0x56u);
  BAKE_CHECK_EQ(raw[2], 0x34u);
  BAKE_CHECK_EQ(raw[3], 0x12u);
  BAKE_CHECK_EQ(readU32LE(raw.data()), 0x12345678u);

  // Empty list round-trip.
  std::vector<std::pair<std::string, std::string>> empty_pairs;
  auto packed_empty = packFormPairs(empty_pairs);
  BAKE_CHECK_EQ(packed_empty.size(), 4u);
  auto unpacked_empty = unpackFormPairs(packed_empty.data(), packed_empty.size());
  BAKE_CHECK(unpacked_empty.empty());

  // Non-empty with empty keys/vals, UTF-8, and embedded NUL.
  std::vector<std::pair<std::string, std::string>> pairs = {
      {"", ""},
      {"key", ""},
      {"", "val"},
      {"lang", "\xED\x95\x9C\xEA\xB8\x80"},
      {std::string("a\0b", 3), std::string("c\0d", 3)},
  };
  auto packed = packFormPairs(pairs);
  auto unpacked = unpackFormPairs(packed.data(), packed.size());
  BAKE_CHECK_EQ(unpacked.size(), pairs.size());
  for (size_t i = 0; i < pairs.size(); ++i) {
    BAKE_CHECK_EQ(unpacked[i].first, pairs[i].first);
    BAKE_CHECK_EQ(unpacked[i].second, pairs[i].second);
  }

  // Null and short (<4 bytes) buffers.
  BAKE_CHECK(unpackFormPairs(nullptr, 100).empty());
  uint8_t short_buf[3] = {1, 0, 0};
  BAKE_CHECK(unpackFormPairs(short_buf, 3).empty());

  // Truncated at every prefix of a valid 2-pair buffer never crashes or over-reads.
  std::vector<std::pair<std::string, std::string>> two = {{"foo", "bar"}, {"baz", "qux"}};
  auto full = packFormPairs(two);
  for (size_t cut = 0; cut < full.size(); ++cut) {
    auto partial = unpackFormPairs(full.data(), cut);
    BAKE_CHECK(partial.size() <= two.size());
    for (size_t i = 0; i < partial.size(); ++i) {
      BAKE_CHECK_EQ(partial[i].first, two[i].first);
      BAKE_CHECK_EQ(partial[i].second, two[i].second);
    }
  }

  // Declared count larger than available pairs stops cleanly after valid pairs.
  std::vector<uint8_t> inflated = packFormPairs({{"k", "v"}});
  inflated[0] = 5;
  auto inflated_out = unpackFormPairs(inflated.data(), inflated.size());
  BAKE_CHECK_EQ(inflated_out.size(), 1u);
  BAKE_CHECK_EQ(inflated_out[0].first, std::string("k"));
  BAKE_CHECK_EQ(inflated_out[0].second, std::string("v"));

  // Overflowing key length stops safely without wrap-around.
  std::vector<uint8_t> malicious;
  appendU32LE(malicious, 1);
  appendU32LE(malicious, 0xFFFFFFFEu);
  appendU32LE(malicious, 0);
  BAKE_CHECK(unpackFormPairs(malicious.data(), malicious.size()).empty());
}

BAKE_TEST(css_font_shorthand_parsing_valid_cases) {
  ParsedCssFont out;

  BAKE_CHECK(parseCssFontShorthand("16px Inter", &out));
  BAKE_CHECK(approxEq(out.size_px, 16.0f));
  BAKE_CHECK_EQ(out.weight, 400);
  BAKE_CHECK(!out.italic);
  BAKE_CHECK_EQ(out.families, std::string("Inter"));

  BAKE_CHECK(parseCssFontShorthand("  italic bold 12pt/1.5 \"SF Pro\", sans-serif  ", &out));
  BAKE_CHECK(approxEq(out.size_px, 16.0f));
  BAKE_CHECK_EQ(out.weight, 700);
  BAKE_CHECK(out.italic);
  BAKE_CHECK_EQ(out.families, std::string("\"SF Pro\", sans-serif"));

  BAKE_CHECK(parseCssFontShorthand("oblique small-caps 600 1.5rem / 24px Menlo, monospace", &out));
  BAKE_CHECK(approxEq(out.size_px, 24.0f));
  BAKE_CHECK_EQ(out.weight, 600);
  BAKE_CHECK(out.italic);
  BAKE_CHECK_EQ(out.families, std::string("Menlo, monospace"));

  BAKE_CHECK(parseCssFontShorthand("lighter 2em Georgia", &out));
  BAKE_CHECK(approxEq(out.size_px, 32.0f));
  BAKE_CHECK_EQ(out.weight, 300);
  BAKE_CHECK(!out.italic);
  BAKE_CHECK_EQ(out.families, std::string("Georgia"));

  BAKE_CHECK(parseCssFontShorthand("bolder 150% Helvetica", &out));
  BAKE_CHECK(approxEq(out.size_px, 24.0f));
  BAKE_CHECK_EQ(out.weight, 700);
  BAKE_CHECK_EQ(out.families, std::string("Helvetica"));

  BAKE_CHECK(parseCssFontShorthand("normal 1 0px Arial", &out));
  BAKE_CHECK(approxEq(out.size_px, 16.0f));
  BAKE_CHECK_EQ(out.weight, 1);
  BAKE_CHECK_EQ(out.families, std::string("Arial"));

  BAKE_CHECK(parseCssFontShorthand("1000 14PX System", &out));
  BAKE_CHECK(approxEq(out.size_px, 14.0f));
  BAKE_CHECK_EQ(out.weight, 1000);
  BAKE_CHECK_EQ(out.families, std::string("System"));
}

BAKE_TEST(css_font_shorthand_parsing_rejections) {
  ParsedCssFont out;
  BAKE_CHECK(!parseCssFontShorthand("16px Inter", nullptr));
  BAKE_CHECK(!parseCssFontShorthand("", &out));
  BAKE_CHECK(!parseCssFontShorthand("   ", &out));
  BAKE_CHECK(!parseCssFontShorthand("inherit", &out));
  BAKE_CHECK(!parseCssFontShorthand("INITIAL", &out));
  BAKE_CHECK(!parseCssFontShorthand("unset", &out));
  BAKE_CHECK(!parseCssFontShorthand("revert", &out));
  BAKE_CHECK(!parseCssFontShorthand("revert-layer", &out));
  BAKE_CHECK(!parseCssFontShorthand("16px var(--font-sans)", &out));
  BAKE_CHECK(!parseCssFontShorthand("16px VAR(--x)", &out));
  BAKE_CHECK(!parseCssFontShorthand("16px Inter; color: red", &out));
  BAKE_CHECK(!parseCssFontShorthand("16px Inter { }", &out));
  BAKE_CHECK(!parseCssFontShorthand("16px", &out));
  BAKE_CHECK(!parseCssFontShorthand("16px /", &out));
  BAKE_CHECK(!parseCssFontShorthand("16px / 20px", &out));
  BAKE_CHECK(!parseCssFontShorthand("bold Inter", &out));
  BAKE_CHECK(!parseCssFontShorthand("0 16px Inter", &out));
  BAKE_CHECK(!parseCssFontShorthand("1001 16px Inter", &out));
  BAKE_CHECK(!parseCssFontShorthand("bogus 16px Inter", &out));
  BAKE_CHECK(!parseCssFontShorthand("-16px Inter", &out));
  BAKE_CHECK(!parseCssFontShorthand("16vw Inter", &out));
}

BAKE_TEST(crypto_integer_typed_array_tags) {
  const char *accepted[] = {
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
  for (const char *tag : accepted) {
    BAKE_CHECK(isIntegerTypedArrayTag(tag));
  }

  const char *rejected[] = {
      "Float16Array",
      "Float32Array",
      "Float64Array",
      "DataView",
      "ArrayBuffer",
      "SharedArrayBuffer",
      "uint8array",
      "",
  };
  for (const char *tag : rejected) {
    BAKE_CHECK(!isIntegerTypedArrayTag(tag));
  }
}

BAKE_TEST(crypto_format_uuid_v4_rfc4122) {
  const uint8_t zeros[16] = {};
  BAKE_CHECK_EQ(formatUuidV4(zeros), std::string("00000000-0000-4000-8000-000000000000"));

  const uint8_t ones[16] = {
      0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
      0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
  };
  BAKE_CHECK_EQ(formatUuidV4(ones), std::string("ffffffff-ffff-4fff-bfff-ffffffffffff"));

  const uint8_t sample[16] = {
      0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef,
      0x10, 0x32, 0x54, 0x76, 0x98, 0xba, 0xdc, 0xfe,
  };
  // sample[6] = 0xcd -> (0x0d | 0x40) = 0x4d
  // sample[8] = 0x10 -> (0x10 & 0x3f) | 0x80 = 0x90
  std::string uuid = formatUuidV4(sample);
  BAKE_CHECK_EQ(uuid.size(), 36u);
  BAKE_CHECK_EQ(uuid, std::string("01234567-89ab-4def-9032-547698badcfe"));
  // Verify version char '4' and variant char in [8, 9, a, b].
  BAKE_CHECK_EQ(uuid[14], '4');
  BAKE_CHECK(uuid[19] == '8' || uuid[19] == '9' || uuid[19] == 'a' || uuid[19] == 'b');
}
