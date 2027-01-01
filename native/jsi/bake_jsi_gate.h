#ifndef BAKE_JSI_GATE_H
#define BAKE_JSI_GATE_H

#include <cstdint>
#include <cstring>

namespace bake::jsi_core {

// The host's calls into one runtime. App code that such a call reaches (a native module, a view, a commit callback) can
// close the root: the runtime is then freed when the outermost call has returned, not under its own code. Plain
// numbers: a runtime is used on one thread.
class CallGate {
public:
  // False when the runtime is closed: nothing enters it any more, not even while a call still runs.
  bool enter() {
    if (closed_) return false;
    ++calls_;
    return true;
  }
  // True when the caller has to free the runtime now.
  bool leave() { return --calls_ == 0 && free_wanted_; }
  void close() { closed_ = true; }
  // Closes, and asks for the free. True when the caller has to do it now. Asking again changes nothing.
  bool wantFree() {
    if (free_wanted_) return false;
    closed_ = free_wanted_ = true;
    return calls_ == 0;
  }
  const bool &closed() const { return closed_; }
  bool inCall() const { return calls_ > 0; }
  // Microtasks run at the end of the outermost call, and not any more when the page is closed.
  bool runsMicrotasks() const { return calls_ == 1 && !closed_; }

private:
  uint32_t calls_ = 0;
  bool closed_ = false;
  bool free_wanted_ = false;
};

// A module of the app can still be called by the code that closed the page: a save after the close must arrive. These
// modules of the host itself start something that only the closed page could use.
inline bool startsSomethingForThePage(const char *module) {
  return std::strcmp(module, "WebSocket") == 0 || std::strcmp(module, "HttpStream") == 0 ||
         std::strcmp(module, "BakeDialogs") == 0;
}

} // namespace bake::jsi_core

#endif // BAKE_JSI_GATE_H
