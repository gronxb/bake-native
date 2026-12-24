#pragma once

#include "bake_intl.h"
#include <bake_jsi_version.h>
#include <algorithm>
#include <cstring>
#include <mutex>
#include <string_view>
#include <unordered_map>

namespace bake::intl {
// The installer of a separately built Intl library, and the JSI version that library was compiled
// from (its `bake_app_intl_jsi`). The library brings its own copy of jsi.cpp, so its calls fit this
// host only when both use the same JSI headers.
struct Library {
  Install install = nullptr;
  const char *jsi = nullptr;
};

/**
 * The file of the library that a bundle names. A feature package has its own, `lib<prefix>_intl.so`, so that two
 * features in one app do not share one; an app's own bundle names none. Nothing else is ever opened: no path, and
 * no other library of the process.
 */
inline std::string libraryFile(jsi::Runtime &rt, const std::string &named) {
  if (named.empty()) return "libbakeapp-intl.so";
  static constexpr std::string_view start = "lib", end = "_intl.so";
  const bool plain = std::all_of(named.begin(), named.end(), [](unsigned char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
        c == '_' || c == '+' || c == '-' || c == '.';
  });
  if (plain && named.size() > start.size() + end.size() && !named.compare(0, start.size(), start) &&
      !named.compare(named.size() - end.size(), end.size(), end)) return named;
  throw jsi::JSError(rt, "\"" + named + "\" is not the name of a feature's Intl library (lib<prefix>_intl.so)");
}

/** The library's installer, or null when none was found. Throws before the first call into a library of another JSI. */
inline Install accept(jsi::Runtime &rt, const Library &library) {
  if (!library.install || (library.jsi && !std::strcmp(library.jsi, BAKE_JSI_VERSION))) return library.install;
  throw jsi::JSError(rt, std::string("This app's Intl library was built with JSI ") +
      (library.jsi ? library.jsi : "of an unknown version") + ", and this host has JSI " BAKE_JSI_VERSION
      ". Use the same BakeNative version for the bake-native package and the host, then rebuild the app.");
}

/** The libraries that this process opened, one per feature in the app. */
class Libraries {
 public:
  /**
   * The installer of the library that a bundle names, or null when an app's own bundle has none. [open] gets the file.
   * Runtimes of several threads may ask at the same time. The lock ends before anything is thrown: a `JSError` reads the
   * stack of its error, Hermes calls the page's `Error.prepareStackTrace` for it, and that may ask for a library again.
   */
  template <typename Open>
  Install find(jsi::Runtime &rt, const std::string &named, Open open) {
    const std::string file = libraryFile(rt, named);
    const Install install = accept(rt, opened(file, open));
    if (!install && !named.empty())
      throw jsi::JSError(rt, "This app has no " + file + ", the Intl library of the feature. Use the package that `bake package android` built with this bundle");
    return install;
  }

 private:
  template <typename Open>
  Library opened(const std::string &file, Open open) {
    std::lock_guard<std::mutex> lock(mutex);
    Library &library = libraries[file];
    if (!library.install) library = open(file);
    return library;
  }

  std::mutex mutex;
  std::unordered_map<std::string, Library> libraries;
};
} // namespace bake::intl
