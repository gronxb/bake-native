#ifndef BAKE_JSI_PURE_TEST_HARNESS_H
#define BAKE_JSI_PURE_TEST_HARNESS_H

#include <cstdio>
#include <cstdlib>
#include <functional>
#include <string>
#include <utility>
#include <vector>

namespace bake::pure_test {

struct TestCase {
  std::string name;
  std::function<void()> fn;
};

inline std::vector<TestCase> &registry() {
  static std::vector<TestCase> cases;
  return cases;
}

inline int &failureCount() {
  static int failures = 0;
  return failures;
}

struct Registrar {
  Registrar(const char *name, std::function<void()> fn) {
    registry().push_back(TestCase{name, std::move(fn)});
  }
};

inline void fail(const char *file, int line, const char *expr) {
  std::fprintf(stderr, "FAIL %s:%d: %s\n", file, line, expr);
  ++failureCount();
}

} // namespace bake::pure_test

#define BAKE_TEST(name)                                                                            \
  static void bake_test_fn_##name();                                                               \
  static ::bake::pure_test::Registrar bake_test_reg_##name(#name, &bake_test_fn_##name);           \
  static void bake_test_fn_##name()

#define BAKE_CHECK(expr)                                                                           \
  do {                                                                                             \
    if (!(expr)) {                                                                                 \
      ::bake::pure_test::fail(__FILE__, __LINE__, #expr);                                          \
    }                                                                                              \
  } while (0)

#define BAKE_CHECK_EQ(lhs, rhs)                                                                    \
  do {                                                                                             \
    if (!((lhs) == (rhs))) {                                                                       \
      ::bake::pure_test::fail(__FILE__, __LINE__, #lhs " == " #rhs);                               \
    }                                                                                              \
  } while (0)

#endif // BAKE_JSI_PURE_TEST_HARNESS_H
