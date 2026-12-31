package com.bakenative

/**
 * Thin JNI bridge to `bake_core::list_masonry::MasonryLayout` (`list_masonry.rs`).
 * All shortest-column placement, column locking, gap math, and scroll anchoring live once in Rust `bake-core`.
 */
internal object BakeMasonryRule {
    interface Core {
        fun create(
            itemCount: Int,
            defaultHeight: Float,
            dynamicHeight: Boolean,
            numColumns: Int,
            columnGap: Float,
            rowGap: Float,
        ): Long

        fun destroy(handle: Long)

        fun syncConfig(
            handle: Long,
            itemCount: Int,
            defaultHeight: Float,
            dynamicHeight: Boolean,
            numColumns: Int,
            columnGap: Float,
            rowGap: Float,
            scrollY: Float,
            viewportH: Float,
            edge: Float,
        ): Float

        fun applyEdits(
            handle: Long,
            edits: IntArray,
            newCount: Int,
            scrollY: Float,
            viewportH: Float,
            keepOld: Int,
            keepNew: Int,
        ): Float

        fun setFullWidthRows(handle: Long, rows: IntArray, scrollY: Float, viewportH: Float, edge: Float): Float

        fun setMeasured(
            handle: Long,
            row: Int,
            measuredH: Float,
            scrollY: Float,
            viewportH: Float,
            edge: Float,
            outScroll: FloatArray,
        ): Boolean

        fun itemsInBand(
            handle: Long,
            minY: Float,
            maxY: Float,
            viewportW: Float,
            outIndices: IntArray,
            outFrames: FloatArray,
        ): Int

        fun itemFrame(handle: Long, row: Int, viewportW: Float, outFrame: FloatArray)

        fun totalHeight(handle: Long): Float

        fun columnWidth(handle: Long, viewportW: Float): Float

        fun topAnchor(handle: Long, scrollY: Float, viewportH: Float, edge: Float): Int

        fun isMeasured(handle: Long, row: Int): Boolean
    }

    /** JVM tests run without the native library and install their own via `CoreMasonryRule`. */
    @Volatile
    var core: Core = object : Core {
        override fun create(
            itemCount: Int,
            defaultHeight: Float,
            dynamicHeight: Boolean,
            numColumns: Int,
            columnGap: Float,
            rowGap: Float,
        ) = loaded { nativeCreate(itemCount, defaultHeight, dynamicHeight, numColumns, columnGap, rowGap) }

        override fun destroy(handle: Long) = loaded { nativeDestroy(handle) }

        override fun syncConfig(
            handle: Long,
            itemCount: Int,
            defaultHeight: Float,
            dynamicHeight: Boolean,
            numColumns: Int,
            columnGap: Float,
            rowGap: Float,
            scrollY: Float,
            viewportH: Float,
            edge: Float,
        ) = loaded {
            nativeSyncConfig(
                handle, itemCount, defaultHeight, dynamicHeight, numColumns,
                columnGap, rowGap, scrollY, viewportH, edge,
            )
        }

        override fun applyEdits(
            handle: Long,
            edits: IntArray,
            newCount: Int,
            scrollY: Float,
            viewportH: Float,
            keepOld: Int,
            keepNew: Int,
        ) = loaded { nativeApplyEdits(handle, edits, newCount, scrollY, viewportH, keepOld, keepNew) }

        override fun setFullWidthRows(handle: Long, rows: IntArray, scrollY: Float, viewportH: Float, edge: Float) =
            loaded { nativeSetFullWidthRows(handle, rows, scrollY, viewportH, edge) }

        override fun setMeasured(
            handle: Long,
            row: Int,
            measuredH: Float,
            scrollY: Float,
            viewportH: Float,
            edge: Float,
            outScroll: FloatArray,
        ) = loaded { nativeSetMeasured(handle, row, measuredH, scrollY, viewportH, edge, outScroll) }

        override fun itemsInBand(
            handle: Long,
            minY: Float,
            maxY: Float,
            viewportW: Float,
            outIndices: IntArray,
            outFrames: FloatArray,
        ) = loaded { nativeItemsInBand(handle, minY, maxY, viewportW, outIndices, outFrames) }

        override fun itemFrame(handle: Long, row: Int, viewportW: Float, outFrame: FloatArray) =
            loaded { nativeItemFrame(handle, row, viewportW, outFrame) }

        override fun totalHeight(handle: Long) = loaded { nativeTotalHeight(handle) }

        override fun columnWidth(handle: Long, viewportW: Float) = loaded { nativeColumnWidth(handle, viewportW) }

        override fun topAnchor(handle: Long, scrollY: Float, viewportH: Float, edge: Float) =
            loaded { nativeTopAnchor(handle, scrollY, viewportH, edge) }

        override fun isMeasured(handle: Long, row: Int) = loaded { nativeIsMeasured(handle, row) }
    }

    private inline fun <T> loaded(ask: () -> T): T {
        BakeNativeRootView.ensureLibsLoaded()
        return ask()
    }

    @JvmStatic
    private external fun nativeCreate(
        itemCount: Int,
        defaultHeight: Float,
        dynamicHeight: Boolean,
        numColumns: Int,
        columnGap: Float,
        rowGap: Float,
    ): Long

    @JvmStatic
    private external fun nativeDestroy(handle: Long)

    @JvmStatic
    private external fun nativeSyncConfig(
        handle: Long,
        itemCount: Int,
        defaultHeight: Float,
        dynamicHeight: Boolean,
        numColumns: Int,
        columnGap: Float,
        rowGap: Float,
        scrollY: Float,
        viewportH: Float,
        edge: Float,
    ): Float

    @JvmStatic
    private external fun nativeApplyEdits(
        handle: Long,
        edits: IntArray,
        newCount: Int,
        scrollY: Float,
        viewportH: Float,
        keepOld: Int,
        keepNew: Int,
    ): Float

    @JvmStatic
    private external fun nativeSetFullWidthRows(
        handle: Long, rows: IntArray, scrollY: Float, viewportH: Float, edge: Float,
    ): Float

    @JvmStatic
    private external fun nativeSetMeasured(
        handle: Long,
        row: Int,
        measuredH: Float,
        scrollY: Float,
        viewportH: Float,
        edge: Float,
        outScroll: FloatArray,
    ): Boolean

    @JvmStatic
    private external fun nativeItemsInBand(
        handle: Long,
        minY: Float,
        maxY: Float,
        viewportW: Float,
        outIndices: IntArray,
        outFrames: FloatArray,
    ): Int

    @JvmStatic
    private external fun nativeItemFrame(handle: Long, row: Int, viewportW: Float, outFrame: FloatArray)

    @JvmStatic
    private external fun nativeTotalHeight(handle: Long): Float

    @JvmStatic
    private external fun nativeColumnWidth(handle: Long, viewportW: Float): Float

    @JvmStatic
    private external fun nativeTopAnchor(handle: Long, scrollY: Float, viewportH: Float, edge: Float): Int

    @JvmStatic
    private external fun nativeIsMeasured(handle: Long, row: Int): Boolean
}
