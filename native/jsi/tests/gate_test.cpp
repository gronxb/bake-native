#include "pure_test_harness.h"
#include "bake_jsi_gate.h"

using bake::jsi_core::CallGate;

BAKE_TEST(gate_frees_at_once_outside_a_call) {
  CallGate gate;
  BAKE_CHECK(gate.enter());
  BAKE_CHECK(!gate.leave());
  BAKE_CHECK(gate.wantFree());
}

BAKE_TEST(gate_frees_once_when_the_outermost_call_returns) {
  CallGate gate;
  BAKE_CHECK(gate.enter());
  BAKE_CHECK(gate.enter());
  BAKE_CHECK(!gate.wantFree());
  BAKE_CHECK(!gate.wantFree());
  BAKE_CHECK(!gate.enter());
  BAKE_CHECK(!gate.leave());
  BAKE_CHECK(gate.leave());
}

BAKE_TEST(gate_that_is_only_closed_leaves_the_free_to_its_owner) {
  CallGate gate;
  BAKE_CHECK(gate.enter());
  gate.close();
  BAKE_CHECK(gate.closed());
  BAKE_CHECK(!gate.enter());
  BAKE_CHECK(!gate.leave());
  BAKE_CHECK(gate.wantFree());
}

BAKE_TEST(gate_knows_the_modules_that_only_serve_the_page) {
  BAKE_CHECK(bake::jsi_core::startsSomethingForThePage("WebSocket"));
  BAKE_CHECK(bake::jsi_core::startsSomethingForThePage("BakeDialogs"));
  BAKE_CHECK(!bake::jsi_core::startsSomethingForThePage("Storage"));
}
