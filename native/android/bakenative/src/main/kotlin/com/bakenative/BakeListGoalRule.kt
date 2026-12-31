package com.bakenative

/**
 * Where a scroll of the app goes on to while rows get their heights. The rule is the core's (`list_goal.rs`), as on
 * every other native host. A goal and a request are a row or one of `LIST_GOAL_*`.
 */
internal object BakeListGoalRule {
    interface Core {
        fun start(request: Int, sticky: Boolean, target: Float, maxScroll: Float): Int
        fun afterRows(goal: Int, edits: IntArray, count: Int, staysAtStart: Boolean): Int
        fun isOver(goal: Int, moving: Boolean, viewport: Float, measured: Boolean): Boolean
        fun viewEdge(pixel: Float): Float
    }

    /** JVM tests run without the native library and set their own. */
    @Volatile
    var core: Core = object : Core {
        override fun start(request: Int, sticky: Boolean, target: Float, maxScroll: Float) =
            loaded { nativeStart(request, sticky, target, maxScroll) }

        override fun afterRows(goal: Int, edits: IntArray, count: Int, staysAtStart: Boolean) =
            loaded { nativeAfterRows(goal, edits, count, staysAtStart) }

        override fun isOver(goal: Int, moving: Boolean, viewport: Float, measured: Boolean) =
            loaded { nativeIsOver(goal, moving, viewport, measured) }

        override fun viewEdge(pixel: Float) = loaded { nativeViewEdge(pixel) }
    }

    private inline fun <T> loaded(ask: () -> T): T {
        BakeNativeRootView.ensureLibsLoaded()
        return ask()
    }

    @JvmStatic private external fun nativeStart(request: Int, sticky: Boolean, target: Float, maxScroll: Float): Int
    @JvmStatic private external fun nativeAfterRows(goal: Int, edits: IntArray, count: Int, staysAtStart: Boolean): Int
    @JvmStatic private external fun nativeIsOver(goal: Int, moving: Boolean, viewport: Float, measured: Boolean): Boolean
    @JvmStatic private external fun nativeViewEdge(pixel: Float): Float
}
