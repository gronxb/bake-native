package com.bakenative

import org.junit.runner.RunWith
import org.junit.runners.Suite

/**
 * Test order only, never to land. Both classes run in one Robolectric sandbox: the first leaves text builders in Android's pool,
 * the second counts text layouts.
 */
@RunWith(Suite::class)
@Suite.SuiteClasses(TextBreakAllocationTest::class, TextDrawCallsTest::class)
class LeftBuildersOrderSuite
