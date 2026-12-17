package com.bakenative

/**
 * Opt-in marker for internal test-only helpers that exercise native modules without a JS runtime.
 */
@RequiresOptIn(level = RequiresOptIn.Level.ERROR)
@Retention(AnnotationRetention.BINARY)
annotation class BakeNativeTestingApi
