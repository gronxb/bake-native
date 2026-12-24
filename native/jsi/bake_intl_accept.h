#pragma once

#include "bake_intl.h"
#include <bake_jsi_version.h>
#include <cstring>

namespace bake::intl {
// The installer of a separately built Intl library, and the JSI version that library was compiled
// from (its `bake_app_intl_jsi`). The library brings its own copy of jsi.cpp, so its calls fit this
// host only when both use the same JSI headers.
struct Library {
  Install install = nullptr;
  const char *jsi = nullptr;
};

/** The library's installer, or null when none was found. Throws before the first call into a library of another JSI. */
inline Install accept(jsi::Runtime &rt, const Library &library) {
  if (!library.install || (library.jsi && !std::strcmp(library.jsi, BAKE_JSI_VERSION))) return library.install;
  throw jsi::JSError(rt, std::string("This app's Intl library was built with JSI ") +
      (library.jsi ? library.jsi : "of an unknown version") + ", and this host has JSI " BAKE_JSI_VERSION
      ". Use the same BakeNative version for the bake-native package and the host, then rebuild the app.");
}
} // namespace bake::intl
