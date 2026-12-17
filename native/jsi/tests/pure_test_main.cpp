#include "pure_test_harness.h"

#include <cstdio>
#include <exception>

int main() {
  int passed = 0;
  for (const auto &tc : bake::pure_test::registry()) {
    int before = bake::pure_test::failureCount();
    try {
      tc.fn();
    } catch (const std::exception &e) {
      std::fprintf(stderr, "FAIL %s: uncaught exception: %s\n", tc.name.c_str(), e.what());
      ++bake::pure_test::failureCount();
    } catch (...) {
      std::fprintf(stderr, "FAIL %s: unknown uncaught exception\n", tc.name.c_str());
      ++bake::pure_test::failureCount();
    }
    if (bake::pure_test::failureCount() == before) {
      ++passed;
    } else {
      std::fprintf(stderr, "  in test: %s\n", tc.name.c_str());
    }
  }
  const int failures = bake::pure_test::failureCount();
  std::printf("pure C++ tests: %d passed, %d failed\n", passed, failures);
  return failures == 0 ? 0 : 1;
}
