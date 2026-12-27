package com.bakenative

/** Which rows of a list lack a slot. The rule is the core's (`list_slot_need.rs`), as on every other native host. */
internal object BakeListSlotNeedRule {
    /** The facts of a row that is laid out. */
    const val HAS_SLOT = 1
    const val CLOSED = 2

    fun interface Core {
        /**
         * `SlotNeed::ask` of the core. [laidOut] has a row and its facts for each of the [count] rows that are laid out, in
         * order. [closed] has a row of each closed run near the screen that has no slot, and [short] of these runs get none
         * of the [slots]. [asked] is the number of slots of the last ask. The answer has a slot and its row for each
         * new slot, the last one first, and nothing when the need is no larger than the last one.
         */
        fun ask(laidOut: IntArray, count: Int, closed: IntArray, short: Int, slots: Int, asked: Int): IntArray
    }

    /** JVM tests run without the native library and set their own. */
    @Volatile
    var core = Core { laidOut, count, closed, short, slots, asked ->
        BakeNativeRootView.ensureLibsLoaded()
        nativeAsk(laidOut, count, closed, short, slots, asked)
    }

    @JvmStatic private external fun nativeAsk(
        laidOut: IntArray, count: Int, closed: IntArray, short: Int, slots: Int, asked: Int,
    ): IntArray
}
