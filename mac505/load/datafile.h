// The language data of a bundle: "bake-intl <version>\n", one line per record (kind, tag, offset,
// length, separated by tabs), an empty line, then the records. Mapped, never copied as a whole.
#pragma once
#include <fcntl.h>
#include <jsi/jsi.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>
#include <charconv>
#include <cstdlib>
#include <string>
#include <string_view>
namespace datafile {
inline std::string_view map(facebook::jsi::Runtime &rt) {
  static const std::string_view bytes = [&] {
    const char *path = std::getenv("BAKE_INTL_DATA");
    int fd = path ? open(path, O_RDONLY | O_CLOEXEC) : -1;
    struct stat st {};
    if (fd < 0 || fstat(fd, &st) || !st.st_size)
      throw facebook::jsi::JSError(rt, std::string("cannot open the Intl data ") + (path ? path : "(no path)"));
    void *p = mmap(nullptr, st.st_size, PROT_READ, MAP_PRIVATE, fd, 0);
    close(fd);
    if (p == MAP_FAILED) throw facebook::jsi::JSError(rt, "cannot map the Intl data");
    return std::string_view(static_cast<const char *>(p), st.st_size);
  }();
  return bytes;
}
inline std::string_view find(facebook::jsi::Runtime &rt, std::string_view kind, std::string_view tag) {
  auto bytes = map(rt);
  const auto end = bytes.find("\n\n");
  const std::string key = "\n" + std::string(kind) + "\t" + std::string(tag) + "\t";
  const auto at = bytes.substr(0, end).find(key);
  if (end == bytes.npos || at == bytes.npos) throw facebook::jsi::JSError(rt, "no " + std::string(kind) + " data for " + std::string(tag));
  size_t offset = 0, length = 0;
  const char *last = bytes.data() + end;
  auto r = std::from_chars(bytes.data() + at + key.size(), last, offset);
  std::from_chars(r.ptr + 1, last, length);
  const auto body = bytes.substr(end + 2);
  if (offset > body.size() || length > body.size() - offset) throw facebook::jsi::JSError(rt, "damaged Intl data");
  return body.substr(offset, length);
}
}  // namespace datafile
